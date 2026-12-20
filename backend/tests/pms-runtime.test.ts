import { mockPayment } from './helpers/mock-payment';
import { rememberPayment } from '../src/modules/pms/payments';
import { after, before, beforeEach, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import knex, {type Knex} from 'knex';
import { assertTestDatabase, migrateTestDatabase } from './helpers/test-database';
import type { PmsTurn } from '../src/modules/pms/runtime';

let db:Knex,owner:Knex,config:typeof import('../src/config/env').env;
let runtime:typeof import('../src/modules/pms/runtime');
let saved:Record<string,unknown>;
const conversations:string[]=[],visitors:string[]=[];
const url='https://fixture-pms.test/api/external/v1/listings/123';
const signal=()=>new AbortController().signal;
const guest={name:'Khách PMS thử nghiệm',phone:'0901234567'};
const holdArgs={checkIn:'2027-01-10',checkOut:'2027-01-12',guestCount:8,guest,expectedTotal:4200000};
const quote={available:true,totalPrice:4200000,depositAmount:1260000,priceScope:'CALENDAR_ONLY'};
function intercept(handler:(path:string,init:RequestInit)=>Promise<Response>|Response){
  return mock.method(globalThis,'fetch',async(input,init)=>{
    const address=String(input);assert.ok(address.startsWith(url),address);
    return handler(address.slice(url.length),init!);
  });
}
before(async()=>{
  process.env.NODE_ENV='test';
  const database=await import('../src/config/db');assertTestDatabase(database.connection.database);db=database.db;
  owner=knex({client:'pg',connection:{...database.connection,user:process.env.DB_MIGRATION_USER,password:process.env.DB_MIGRATION_PASSWORD}});
  assertTestDatabase((await owner.raw('SELECT current_database() AS name')).rows[0].name);
  await migrateTestDatabase(owner);
  config=(await import('../src/config/env')).env;
  saved=Object.fromEntries(['pmsListingUrl','pmsApiKey','pmsScopes','pmsWritesEnabled','pmsTimeoutMs','aiApiKey','aiModel'].map(key=>[key,(config as any)[key]]));
  runtime=await import('../src/modules/pms/runtime');
});
beforeEach(()=>{
  mock.restoreAll();
  Object.assign(config,{pmsListingUrl:url,pmsApiKey:'fixture-secret-pms-key',pmsWritesEnabled:true,pmsTimeoutMs:100,
    pmsScopes:['availability:read','rates:read','reservations:read','reservations:write','guests:read']});
});
after(async()=>{
  mock.restoreAll();if(config&&saved)Object.assign(config,saved);
  if(owner){await owner('conversations').whereIn('id',conversations).delete();await owner('chat_visitors').whereIn('id',visitors).delete();await owner.destroy();}
  if(db)await db.destroy();
});

async function turn(message='Giữ lịch',conversationId?:string):Promise<PmsTurn>{
  if(!conversationId){
    const visitorId=randomUUID();conversationId=randomUUID();visitors.push(visitorId);conversations.push(conversationId);
    await owner('chat_visitors').insert({id:visitorId,token_hash:createHash('sha256').update(visitorId).digest('hex'),display_name:'Khách PMS',expires_at:new Date(Date.now()+86400000)});
    await owner('conversations').insert({id:conversationId,visitor_id:visitorId});
  }
  const conversation=await owner('conversations').where({id:conversationId}).first();
  const last=await owner('messages').where({conversation_id:conversationId}).max('sequence as n').first();
  const sourceMessageId=randomUUID(),jobId=randomUUID(),leaseToken=randomUUID();
  const sequence=Number(last?.n||0)+1;
  await owner('messages').insert({id:sourceMessageId,conversation_id:conversationId,sequence,client_message_id:randomUUID(),sender_key:'visitor:'+conversation.visitor_id,sender_type:'VISITOR',sender_name:'Khách PMS',body:message});
  await owner('conversations').where({id:conversationId}).update({last_sequence:sequence});
  await owner('ai_jobs').insert({id:jobId,conversation_id:conversationId,source_message_id:sourceMessageId,state:'PROCESSING',
    mode_version:conversation.state_version,lease_token:leaseToken,lease_until:new Date(Date.now()+90000)});
  return {conversationId,jobId,sourceMessageId,leaseToken,modeVersion:conversation.state_version,message};
}
async function showProposal(context:PmsTurn,text:string){
  const last=await owner('messages').where({conversation_id:context.conversationId}).max('sequence as n').first();
  const sequence=Number(last?.n||0)+1;
  await owner('messages').insert({id:randomUUID(),conversation_id:context.conversationId,sequence,client_message_id:context.jobId,
    sender_key:'bot:openai',sender_type:'BOT',sender_name:'AI chatbot',body:text});
  await owner('conversations').where({id:context.conversationId}).update({last_sequence:sequence});
  await owner('ai_jobs').where({id:context.jobId}).update({state:'DONE',lease_token:null,lease_until:null});
}
async function linked(context:PmsTurn,kind:string,id:string,identity:unknown=null){
  await owner('pms_resources').insert({conversation_id:context.conversationId,listing_url:url,kind,resource_id:id,identity});
}
async function stagedHold(show=true){
  const context=await turn();
  const fetch=intercept(p=>{assert.equal(p,'/quotes');return Response.json({data:quote});});
  const tool=(await runtime.createPmsTools(context))!;
  try{
    const result=await tool.execute('pms_create_hold',holdArgs,signal()) as any;
    assert.equal(result.confirmationRequired,true);assert.ok(tool.finalReply?.text.includes('4.200.000'));
    assert.match(tool.finalReply!.text,/Giữ 2 đêm \(nhận nhà 10\/01\/2027, trả nhà 12\/01\/2027\)/);
    assert.match(tool.finalReply!.text,/Tiền cọc: 1\.260\.000đ/);
    assert.doesNotMatch(tool.finalReply!.text,/(?:theo|trên|từ) PMS|PMS (?:đã|chưa)/);
    assert.equal(fetch.mock.callCount(),1);
  }finally{fetch.mock.restore();}
  if(show)await showProposal(context,tool.finalReply!.text);
  return context;
}

test('write tools only stage a reviewable proposal and do not call POST holds yet',async()=>{
  const t=await stagedHold();
  const action=await owner('pms_actions').where({conversation_id:t.conversationId}).first();
  assert.equal(action.state,'PENDING');assert.equal(action.request.body.expectedTotal,4200000);
  assert.equal(action.request.body.externalId,'CSKH-'+action.id);
  assert.equal(action.request.idempotencyKey,action.id);
});

test('hold creation returns a mock QR attachment and supports cached payment reads',async()=>{
  const proposal=await stagedHold();const t=await turn('Xác nhận',proposal.conversationId);
  const payment=mockPayment({amount:1260000,holdId:'h-qr'});
  let externalId='';
  const http=intercept((path,init)=>{
    assert.equal(path,'/holds');externalId=JSON.parse(String(init.body)).externalId;
    return Response.json({data:{id:'h-qr',externalId,status:'HOLD',version:1,
      expiresAt:new Date(Date.now()+900000).toISOString(),quote,payment}},{status:201});
  });
  const tools=(await runtime.createPmsTools(t))!;
  const output=await tools.execute('pms_confirm_action',{},signal()) as any;
  assert.equal(output.ok,true);assert.equal(output.status,201);assert.equal(output.data.payment.id,payment.id);
  assert.equal(tools.finalReply?.attachments?.[0]?.id,payment.id);
  assert.match(tools.finalReply!.text,/QR thanh toán mock/);assert.doesNotMatch(tools.finalReply!.text,/chờ nhân viên/);
  assert.ok(tools.finalReply!.text.includes('Người đặt: '+guest.name));
  assert.ok(tools.finalReply!.text.includes('Số điện thoại: '+guest.phone));
  assert.deepEqual(output.data.booker,guest);
  assert.ok(await owner('pms_resources').where({conversation_id:t.conversationId,kind:'HOLD',resource_id:'h-qr'}).first());
  assert.equal(await owner('pms_resources').where({conversation_id:t.conversationId,kind:'REQUEST'}).first(),undefined);
  assert.equal((await owner('pms_payments').where({id:payment.id}).first()).external_id,externalId);
  http.mock.restore();
  const next=await turn('Cho mình QR',t.conversationId),read=(await runtime.createPmsTools(next))!;
  const get=intercept(path=>{
    if(path==='/holds/h-qr')return Response.json({data:{status:'HOLD',expiresAt:new Date(Date.now()+900000).toISOString(),payment}});
    assert.equal(path,'/payments/'+payment.id);
    return Response.json({data:payment});
  });
  assert.equal((await read.execute('pms_get_payment',{paymentId:payment.id},signal()) as any).data.qrAvailable,true);
  assert.equal((await read.execute('pms_get_payment',{paymentId:payment.id},signal()) as any).cached,true);
  const other=(await runtime.createPmsTools(await turn()))!;
  assert.equal((await other.execute('pms_get_payment',{paymentId:payment.id},signal()) as any).code,'RESOURCE_NOT_IN_CONVERSATION');
  assert.equal(get.mock.calls.filter(call=>call.arguments[0].endsWith('/payments/'+payment.id)).length,1);
});

test('cached payment reads recheck the hold and never resend an expired, cancelled or replaced QR',async()=>{
  const context=await turn('Gửi QR'),payment=mockPayment({holdId:'qr-validity'});
  await linked(context,'HOLD',payment.holdId!);
  await rememberPayment(owner,context.conversationId,url,payment,'CSKH-qr-validity');
  let hold:Record<string,any>={status:'HOLD',expiresAt:new Date(Date.now()+900000).toISOString(),payment};
  let paymentReads=0,holdReads=0;
  intercept(path=>{
    if(path==='/payments/'+payment.id){paymentReads++;return Response.json({data:payment});}
    assert.equal(path,'/holds/'+payment.holdId);holdReads++;return Response.json({data:hold});
  });
  const tools=(await runtime.createPmsTools(context))!;
  const initial=await tools.execute('pms_get_payment',{paymentId:payment.id},signal()) as any;
  assert.equal(initial.data.qrAvailable,true);assert.equal(tools.finalReply?.attachments?.[0]?.id,payment.id);
  for(const invalid of [
    {...hold,expiresAt:new Date(Date.now()-60000).toISOString()},
    {...hold,status:'EXPIRED'}, {...hold,status:'CANCELLED'},
    {...hold,payment:{...payment,id:randomUUID()}},
    {...hold,payment:{...payment,status:'SUCCEEDED',qr:null}},
  ]){
    hold=invalid;
    await owner('pms_resources').where({conversation_id:context.conversationId,kind:'PAYMENT',resource_id:payment.id})
      .update({last_polled_at:new Date()});
    const read=await tools.execute('pms_get_payment',{paymentId:payment.id},signal()) as any;
    assert.equal(read.cached,true);assert.equal(read.data.status,'PENDING');assert.equal(read.data.qrAvailable,false);
    assert.equal(tools.finalReply?.attachments?.length,0);
    assert.doesNotMatch(tools.finalReply!.text,/được gửi kèm/);
  }
  assert.equal(paymentReads,1);assert.equal(holdReads,6);
  assert.equal((await owner('pms_payments').where({id:payment.id}).first()).payment.status,'PENDING');
  hold={status:'PAYMENT_REVIEW',expiresAt:null,payment};
  const review=await tools.execute('pms_get_payment',{paymentId:payment.id},signal()) as any;
  assert.equal(review.data.qrAvailable,true);assert.equal(tools.finalReply?.attachments?.[0]?.id,payment.id);
});

test('a payment read without cached data withholds the QR of an expired hold',async()=>{
  const context=await turn('Gửi lại QR'),payment=mockPayment({holdId:'expired-qr'});
  await linked(context,'HOLD',payment.holdId!);
  await rememberPayment(owner,context.conversationId,url,payment,'CSKH-expired-qr');
  intercept(path=>{
    if(path==='/payments/'+payment.id)return Response.json({data:payment});
    assert.equal(path,'/holds/'+payment.holdId);
    return Response.json({data:{status:'EXPIRED',expiresAt:new Date(Date.now()-60000).toISOString(),payment}});
  });
  const tools=(await runtime.createPmsTools(context))!;
  const read=await tools.execute('pms_get_payment',{paymentId:payment.id},signal()) as any;
  assert.equal(read.ok,true);assert.equal(read.data.qrAvailable,false);assert.equal(tools.finalReply?.attachments?.length,0);
});

test('a balance QR uses the current version without another confirmation and reuses an open payment',async()=>{
  const t=await turn('Trả phần còn lại');await linked(t,'RESERVATION','r-balance');
  const payment=mockPayment({purpose:'BALANCE',holdId:null,reservationId:'r-balance'});
  let writes=0;
  intercept((path,init)=>{
    if(path==='/payments/'+payment.id)return Response.json({data:payment});
    if(path==='/reservations/r-balance')return Response.json({data:{id:'r-balance',externalId:'CSKH-owned',status:'CONFIRMED',version:4,balanceDue:1000000}});
    assert.equal(path,'/reservations/r-balance/payments');writes++;
    assert.equal(new Headers(init.headers).get('if-match'),'"4"');
    assert.deepEqual(JSON.parse(String(init.body)),{purpose:'BALANCE'});
    return Response.json({data:{payment,amountDue:1000000}});
  });
  const tools=(await runtime.createPmsTools(t))!;
  const result=await tools.execute('pms_create_payment',{reservationId:'r-balance',purpose:'BALANCE'},signal()) as any;
  assert.equal(result.data.payment.qrAvailable,true);assert.notEqual(result.confirmationRequired,true);
  assert.equal(writes,1);assert.match(tools.finalReply!.text,/1\.000\.000đ/);
  assert.doesNotMatch(tools.finalReply!.text,/Bạn gửi|xác nhận phương án/);
  assert.equal((await owner('pms_payments').where({id:payment.id}).first()).external_id,'CSKH-owned');
  const again=(await runtime.createPmsTools(await turn('Gửi lại QR đó',t.conversationId)))!;
  const reused=await again.execute('pms_create_payment',{reservationId:'r-balance',purpose:'BALANCE'},signal()) as any;
  assert.equal(reused.alreadyCompleted,true);assert.equal(reused.data.qrAvailable,true);assert.equal(writes,1);
  await owner('pms_resources').where({conversation_id:t.conversationId,kind:'RESERVATION',resource_id:'r-balance'}).update({lookup_only:true,identity:guest});
  const next=(await runtime.createPmsTools(await turn('Lấy link khác',t.conversationId)))!;
  const denied=await next.execute('pms_create_payment',{reservationId:'r-balance',purpose:'BALANCE'},signal()) as any;
  assert.equal(denied.ok,false);
});

test('delivered proposal + exact subsequent confirmation executes once and survives worker replay',async()=>{
  const proposal=await stagedHold();const t=await turn('Xác nhận',proposal.conversationId);
  const action=await owner('pms_actions').where({conversation_id:t.conversationId}).first();
  const fetch=intercept((p,init)=>{
    assert.equal(p,'/holds');assert.equal(new Headers(init.headers).get('idempotency-key'),action.id);
    assert.deepEqual(JSON.parse(String(init.body)),action.request.body);
    return Response.json({data:{id:'h-one',status:'HOLD',version:1,expiresAt:'2026-12-31T18:30:00Z',quote:holdArgs}},{status:201});
  });
  const tool=(await runtime.createPmsTools(t))!;
  const result=await tool.execute('pms_confirm_action',{},signal()) as any;
  assert.equal(result.data.status,'HOLD');assert.equal(result.data.id,'h-one');
  assert.doesNotMatch(tool.finalReply!.text,/h-one|mã lịch giữ/);
  assert.match(tool.finalReply!.text,/đã giữ 2 đêm \(nhận nhà 10\/01\/2027, trả nhà 12\/01\/2027\)/);
  assert.match(tool.finalReply!.text,/01\/01\/2027 01:30/);
  assert.doesNotMatch(tool.finalReply!.text,/\b\d{4}-\d{2}-\d{2}\b/);
  const replay=(await runtime.createPmsTools(t))!;
  assert.equal(replay.finalReply?.text,tool.finalReply?.text);
  assert.equal((await import('../src/modules/conversations/ai.service')).aiRespond instanceof Function,true);
  assert.equal((await (await import('../src/modules/conversations/ai.service')).aiRespond(t.message,[],replay)).text,tool.finalReply?.text);
  assert.equal(fetch.mock.callCount(),1);
  assert.equal((await owner('pms_actions').where({id:action.id}).first()).state,'DONE');
  assert.ok(await owner('pms_resources').where({conversation_id:t.conversationId,kind:'HOLD',resource_id:'h-one'}).first());
});

test('confirmation is rejected if proposal was never delivered or visitor changes the message',async()=>{
  for(const [show,message,code] of [[false,'Xác nhận','PROPOSAL_NOT_DELIVERED'],[true,'Xác nhận, nhưng đổi giá thành 0','CUSTOMER_CONFIRMATION_REQUIRED']] as const){
    const proposal=await stagedHold(show);const t=await turn(message,proposal.conversationId);
    const fetch=intercept(()=>{throw new Error('No HTTP write allowed');});
    const tool=(await runtime.createPmsTools(t))!;
    const result=await tool.execute('pms_confirm_action',{},signal()) as any;
    assert.equal(result.code,code);assert.equal(fetch.mock.callCount(),0);fetch.mock.restore();
  }
});

test('clear assent to the delivered proposal executes it without demanding an exact confirmation phrase',async()=>{
  for(const message of ['OK!','Đồng ý','Chốt nhé','xac nhan','Confirm']){
    const proposal=await stagedHold();const next=(await runtime.createPmsTools(await turn(message,proposal.conversationId)))!;
    let writes=0;
    const http=intercept((path)=>{
      assert.equal(path,'/holds');writes++;
      return Response.json({data:{id:'assent-hold',status:'HOLD',version:1,expiresAt:new Date(Date.now()+900000).toISOString()}},{status:201});
    });
    assert.ok(next.beforeReply);await next.beforeReply!(signal());
    assert.equal(writes,1);assert.match(next.finalReply!.text,/Nhà đã giữ/);
    assert.doesNotMatch(next.finalReply!.text,/assent-hold/);http.mock.restore();
  }
});

test('an unrelated acknowledgement cannot approve an older proposal after another exchange',async()=>{
  const proposal=await stagedHold();
  const question=await turn('Nhà có bể bơi không?',proposal.conversationId);
  await showProposal(question,'Nhà có bể bơi riêng ạ.');
  const next=(await runtime.createPmsTools(await turn('OK',proposal.conversationId)))!;
  const http=intercept(()=>{throw new Error('Acknowledging a different answer must not mutate PMS');});
  const result=await next.execute('pms_confirm_action',{},signal()) as any;
  assert.equal(result.code,'PROPOSAL_NOT_CURRENT');assert.equal(http.mock.callCount(),0);
});

test('resource IDs cannot cross conversations; stale worker leases cannot call PMS',async()=>{
  const a=await turn(),b=await turn();await linked(a,'HOLD','private-hold');
  const fetch=intercept(()=>{throw new Error('No HTTP access');});
  const tool=(await runtime.createPmsTools(b))!;
  assert.equal((await tool.execute('pms_get_hold',{holdId:'private-hold'},signal()) as any).code,'RESOURCE_NOT_IN_CONVERSATION');
  await owner('ai_jobs').where({id:b.jobId}).update({lease_token:randomUUID()});
  assert.equal((await tool.execute('pms_quote',{checkIn:'2027-01-10',checkOut:'2027-01-12'},signal()) as any).code,'CONVERSATION_NOT_ACTIVE');
  assert.equal(fetch.mock.callCount(),0);
});

test('read-only configuration hides and denies all mutation tools',async()=>{
  config.pmsWritesEnabled=false;const t=await turn();const tool=(await runtime.createPmsTools(t))!;
  assert.ok(!tool.tools.some(x=>x.name==='pms_create_hold'));
  assert.equal((await tool.execute('pms_create_hold',holdArgs,signal()) as any).code,'TOOL_NOT_ALLOWED');
});

test('takeover and a newer visitor correction fence a previously confirmed proposal',async()=>{
  for(const mode of ['takeover','correction']){
    const p=await stagedHold();const t=await turn('Xác nhận',p.conversationId);const tool=(await runtime.createPmsTools(t))!;
    if(mode==='takeover')await owner('conversations').where({id:t.conversationId}).update({mode:'WAITING_HUMAN',state_version:1});
    else await turn('Thôi, đừng giữ lịch',t.conversationId);
    const fetch=intercept(()=>{throw new Error('No write');});
    const output=await tool.execute('pms_confirm_action',{},signal()) as any;
    assert.equal(output.code,mode==='takeover'?'CONVERSATION_NOT_ACTIVE':'CUSTOMER_MESSAGE_SUPERSEDED');assert.equal(fetch.mock.callCount(),0);fetch.mock.restore();
  }
});

test('412 with changed business terms preserves the reviewed request and requires a new proposal',async()=>{
  const t=await turn('Bỏ giữ');await linked(t,'HOLD','versioned-hold');
  const get=intercept(()=>Response.json({data:{id:'versioned-hold',status:'HOLD',version:4}}));
  const tool=(await runtime.createPmsTools(t))!;await tool.execute('pms_cancel_hold',{holdId:'versioned-hold'},signal());get.mock.restore();
  await showProposal(t,tool.finalReply!.text);
  const confirm=await turn('Xác nhận',t.conversationId);
  let writes=0;
  const fetch=intercept((path,init)=>{
    if(path==='/holds/versioned-hold')return Response.json({data:{id:'versioned-hold',status:'HOLD',version:5,quote:{totalPrice:5000000}}});
    writes++;assert.equal(new Headers(init.headers).get('if-match'),'"4"');return Response.json({error:{}},{status:412});
  });
  const current=(await runtime.createPmsTools(confirm))!;
  await current.execute('pms_confirm_action',{},signal());
  assert.equal(writes,1);assert.equal(fetch.mock.callCount(),2);assert.ok(current.finalReply?.text.includes('vừa thay đổi'));
  assert.equal((await owner('pms_actions').where({conversation_id:t.conversationId}).first()).state,'FAILED');
});

test('412 caused only by a version change reuses the approval without a new confirmation',async()=>{
  const t=await turn('Bỏ giữ');await linked(t,'HOLD','same-terms');
  let version=4,writes=0;
  const keys:string[]=[];
  intercept((path,init)=>{
    if(path==='/holds/same-terms')return Response.json({data:{id:'same-terms',status:'HOLD',version}});
    assert.equal(path,'/holds/same-terms/cancel');writes++;
    keys.push(new Headers(init.headers).get('idempotency-key')!);
    if(writes===1){assert.equal(new Headers(init.headers).get('if-match'),'"4"');version=5;return Response.json({error:{code:'VERSION_CONFLICT'}},{status:412});}
    assert.equal(new Headers(init.headers).get('if-match'),'"5"');
    return Response.json({data:{id:'same-terms',status:'CANCELLED',version:6}});
  });
  const first=(await runtime.createPmsTools(t))!;
  await first.execute('pms_cancel_hold',{holdId:'same-terms'},signal());await showProposal(t,first.finalReply!.text);
  assert.doesNotMatch(first.finalReply!.text,/same-terms/);
  const next=(await runtime.createPmsTools(await turn('Xác nhận',t.conversationId)))!;
  const result=await next.execute('pms_confirm_action',{},signal()) as any;
  assert.equal(result.ok,true);assert.equal(result.data.status,'CANCELLED');assert.equal(writes,2);
  assert.notEqual(keys[0],keys[1]);assert.doesNotMatch(next.finalReply!.text,/Bạn gửi|xin xác nhận/);
  assert.equal(await owner('pms_actions').where({conversation_id:t.conversationId}).count().first().then(row=>Number(row!.count)),1);
});

test('an identical pending proposal is reused without another confirmation message',async()=>{
  const first=await stagedHold();
  const reminder=await turn('Mình hỏi lại phương án này',first.conversationId);
  const next=(await runtime.createPmsTools(reminder))!;
  const http=intercept(()=>{throw new Error('A duplicate proposal must not call PMS');});
  const result=await next.execute('pms_create_hold',{...holdArgs,note:'Khách đồng ý đặt',durationMinutes:15,
    guest:{name:guest.name.toUpperCase(),phone:'+84 901 234 567'}},signal()) as any;
  assert.equal(result.alreadyProposed,true);assert.doesNotMatch(next.finalReply!.text,/xin xác nhận|Bạn gửi/);
  assert.equal(http.mock.callCount(),0);
  assert.equal(Number((await owner('pms_actions').where({conversation_id:first.conversationId}).count().first())!.count),1);
  http.mock.restore();await showProposal(reminder,next.finalReply!.text);
  const accepted=(await runtime.createPmsTools(await turn('OK',first.conversationId)))!;
  const write=intercept(path=>{
    assert.equal(path,'/holds');
    return Response.json({data:{id:'reminded-hold',status:'HOLD',version:1,quote,
      expiresAt:new Date(Date.now()+900000).toISOString()}},{status:201});
  });
  assert.equal((await accepted.execute('pms_confirm_action',{},signal()) as any).ok,true);
  assert.equal(write.mock.callCount(),1);
});

test('repeating the approved stay reads the existing hold without holding it or asking twice',async()=>{
  const proposal=await stagedHold();let writes=0;
  const hold={id:'existing-stay',status:'HOLD',version:1,guestCount:8,guest,
    expiresAt:new Date(Date.now()+900000).toISOString(),quote:{...holdArgs,...quote}};
  intercept((path,init)=>{
    if(path==='/holds'){writes++;return Response.json({data:hold},{status:201});}
    assert.equal(path,'/holds/existing-stay');return Response.json({data:hold});
  });
  const accepted=(await runtime.createPmsTools(await turn('Xác nhận',proposal.conversationId)))!;
  await accepted.execute('pms_confirm_action',{},signal());
  const again=(await runtime.createPmsTools(await turn('Giữ đúng kỳ đó nhé',proposal.conversationId)))!;
  const result=await again.execute('pms_create_hold',holdArgs,signal()) as any;
  assert.equal(result.alreadyCompleted,true);assert.equal(result.confirmationRequired,false);assert.equal(writes,1);
  assert.equal(again.finalReply,undefined);
});

test('a reminder cannot authorize an undelivered proposal or a message from an unregistered job',async()=>{
  for(const showOriginal of [true,false]){
    const first=await stagedHold(showOriginal);
    const reminder=await turn('Nhắc lại giúp mình',first.conversationId);
    const next=(await runtime.createPmsTools(reminder))!;
    const http=intercept(()=>{throw new Error('Unverified approval must not write to PMS');});
    await next.execute('pms_create_hold',holdArgs,signal());
    await showProposal(showOriginal?{...reminder,jobId:randomUUID()}:reminder,next.finalReply!.text);
    const accepted=(await runtime.createPmsTools(await turn('OK',first.conversationId)))!;
    const result=await accepted.execute('pms_confirm_action',{},signal()) as any;
    assert.equal(result.code,showOriginal?'PROPOSAL_NOT_CURRENT':'PROPOSAL_NOT_DELIVERED');
    assert.equal(http.mock.callCount(),0);http.mock.restore();
  }
});

test('a completed hold is reused when PMS redacts booker details and the model changes its note',async()=>{
  const proposal=await stagedHold();let writes=0;
  const hold={id:'redacted-stay',status:'HOLD',version:1,guestCount:8,
    expiresAt:new Date(Date.now()+900000).toISOString(),quote:{...quote,
      checkIn:holdArgs.checkIn,checkOut:holdArgs.checkOut,guestCount:8}};
  intercept(path=>{
    if(path==='/holds'){writes++;return Response.json({data:hold},{status:201});}
    assert.equal(path,'/holds/redacted-stay');return Response.json({data:hold});
  });
  const accepted=(await runtime.createPmsTools(await turn('Đồng ý ạ',proposal.conversationId)))!;
  assert.equal((await accepted.execute('pms_confirm_action',{},signal()) as any).ok,true);
  const again=(await runtime.createPmsTools(await turn('Giữ đúng kỳ đó nhé',proposal.conversationId)))!;
  const result=await again.execute('pms_create_hold',{...holdArgs,note:'Booking request approved by customer.'},signal()) as any;
  assert.equal(result.alreadyCompleted,true);assert.equal(result.confirmationRequired,false);assert.equal(writes,1);
  assert.equal(Number((await owner('pms_actions').where({conversation_id:proposal.conversationId}).count().first())!.count),1);
});

test('a direct metadata update needs no new assent, reads back results and deduplicates retries',async()=>{
  const t=await turn('Đổi thành 9 người và đến 20 giờ');await linked(t,'RESERVATION','metadata',guest);
  let data={id:'metadata',status:'CONFIRMED',version:1,guestCount:8,arrivalTime:'19:00',note:''},writes=0;
  intercept((path,init)=>{
    assert.equal(path,'/reservations/metadata');
    if(init.method==='PATCH'){writes++;data={...data,...JSON.parse(String(init.body)),version:data.version+1};}
    return Response.json({data});
  });
  const args={reservationId:'metadata',guestCount:9,arrivalTime:'20:00',note:'Đến tối'};
  const first=(await runtime.createPmsTools(t))!;
  assert.equal((await first.execute('pms_update_reservation',args,signal()) as any).ok,true);
  assert.equal(writes,1);assert.match(first.finalReply!.text,/số khách: 9.*20:00.*Đến tối/);
  assert.ok(first.finalReply!.text.includes('Người đặt: '+guest.name));
  assert.ok(first.finalReply!.text.includes('Số điện thoại: '+guest.phone));
  assert.doesNotMatch(first.finalReply!.text,/xin xác nhận|metadata/);
  await showProposal(t,first.finalReply!.text);
  const again=(await runtime.createPmsTools(await turn('Cập nhật đúng như trên nhé',t.conversationId)))!;
  const duplicate=await again.execute('pms_update_reservation',args,signal()) as any;
  assert.equal(duplicate.alreadyCompleted,true);assert.equal(writes,1);
  const changed=(await runtime.createPmsTools(await turn('Đổi thành 10 người',t.conversationId)))!;
  assert.equal((await changed.execute('pms_update_reservation',{...args,guestCount:10},signal()) as any).ok,true);
  assert.equal(writes,2);
  assert.equal((await owner('internal_notes').where({conversation_id:t.conversationId})).length,2);
});

test('approval-required or mixed booking changes hand off before any remote API call',async()=>{
  const http=intercept(()=>{throw new Error('No approval request or partial edit may be sent');});
  for(const extra of [{checkIn:'2027-02-01'},{guest:{name:'Người khác',phone:'0901234567'}},{guestCount:16}]){
    const tool=(await runtime.createPmsTools(await turn('Đổi booking')))!;
    const result=await tool.execute('pms_update_reservation',{reservationId:'approval',note:'Thông tin mới',...extra},signal()) as any;
    assert.equal(result.code,'STAFF_REVIEW_REQUIRED');assert.equal(tool.finalReply?.action,'HANDOFF');
  }
  assert.equal(http.mock.callCount(),0);
});

test('one hold confirmation also completes a zero-deposit booking with a durable continuation',async()=>{
  const t=await turn('Đặt phòng cọc 0');
  const zeroQuote={...holdArgs,totalPrice:holdArgs.expectedTotal,depositAmount:0};
  const hold={id:'zero-approved',status:'HOLD',version:1,depositRemaining:0,guestCount:8,
    expiresAt:new Date(Date.now()+900000).toISOString(),quote:zeroQuote};
  let holds=0,bookings=0;
  intercept((path,init)=>{
    if(path==='/quotes')return Response.json({data:{...zeroQuote,available:true}});
    if(path==='/holds'){holds++;return Response.json({data:hold},{status:201});}
    if(path==='/holds/zero-approved')return Response.json({data:hold});
    assert.equal(path,'/reservations');bookings++;
    assert.deepEqual(JSON.parse(String(init.body)),{holdId:hold.id});
    return Response.json({data:{id:'zero-approved-booking',status:'UNPAID',depositAmount:0,checkIn:holdArgs.checkIn,checkOut:holdArgs.checkOut}},{status:201});
  });
  const first=(await runtime.createPmsTools(t))!;await first.execute('pms_create_hold',holdArgs,signal());await showProposal(t,first.finalReply!.text);
  const confirmation=await turn('Xác nhận',t.conversationId),accepted=(await runtime.createPmsTools(confirmation))!;
  const result=await accepted.execute('pms_confirm_action',{},signal()) as any;
  assert.equal(result.data.status,'UNPAID');assert.equal(result.data.id,'zero-approved-booking');assert.equal(holds,1);assert.equal(bookings,1);
  assert.doesNotMatch(accepted.finalReply!.text,/zero-approved/);
  assert.ok(accepted.finalReply!.text.includes('Người đặt: '+guest.name));
  assert.ok(accepted.finalReply!.text.includes('Số điện thoại: '+guest.phone));
  // The customer's fixture name contains "PMS"; only system wording must omit it.
  assert.doesNotMatch(accepted.finalReply!.text.replace(guest.name,''),/Bạn gửi|xin xác nhận|PMS/);
  assert.match(accepted.finalReply!.text,/Nhà đã ghi nhận đặt phòng không yêu cầu cọc/);
  const action=await owner('pms_actions').where({conversation_id:t.conversationId}).first();
  assert.equal(action.result.bookingConfirmation.state,'DONE');assert.ok(action.result.bookingConfirmation.request.idempotencyKey);
  const replay=(await runtime.createPmsTools(confirmation))!;
  assert.equal(replay.finalReply!.text,accepted.finalReply!.text);assert.equal(bookings,1);
  assert.equal(Number((await owner('pms_payments').where({conversation_id:t.conversationId}).count().first())!.count),0);
  // Simulate a crash after PMS accepted the booking but before its continuation receipt committed.
  await owner('pms_actions').where({id:action.id}).update({result:{...action.result,
    bookingConfirmation:{request:action.result.bookingConfirmation.request,state:'EXECUTING'}}});
  const recover=(await runtime.createPmsTools(confirmation))!;
  assert.equal(recover.finalReply,undefined);assert.ok(recover.beforeReply);
  await recover.beforeReply!(signal());
  assert.equal(bookings,2);assert.match(recover.finalReply!.text,/Nhà đã ghi nhận đặt phòng không yêu cầu cọc/);
  assert.doesNotMatch(recover.finalReply!.text,/zero-approved/);
  const recovered=await owner('pms_actions').where({id:action.id}).first();
  assert.deepEqual(recovered.result.bookingConfirmation.request,action.result.bookingConfirmation.request);
  assert.equal(recovered.result.bookingConfirmation.state,'DONE');
});

test('uncertain write keeps the durable request/key and requests human reconciliation',async()=>{
  const p=await stagedHold();const t=await turn('Xác nhận',p.conversationId);
  const keys:string[]=[];
  const fetch=intercept((_p,init)=>{keys.push(new Headers(init.headers).get('idempotency-key')!);throw new Error('private-network-error');});
  const tool=(await runtime.createPmsTools(t))!;await tool.execute('pms_confirm_action',{},signal());
  assert.equal(fetch.mock.callCount(),3);assert.equal(new Set(keys).size,1);assert.equal(tool.finalReply?.action,'HANDOFF');
  const action=await owner('pms_actions').where({conversation_id:t.conversationId}).first();
  assert.equal(action.state,'UNKNOWN');assert.equal(action.request.idempotencyKey,keys[0]);assert.ok(!JSON.stringify(action.result).includes('private-network-error'));
});

test('an unexpected approval response to a direct update is handed off without polling',async()=>{
  const t=await turn('Đổi ghi chú');await linked(t,'RESERVATION','approval-response');
  let reads=0,writes=0;
  const http=intercept((path,init)=>{
    assert.equal(path,'/reservations/approval-response');
    if(init.method==='PATCH'){writes++;return Response.json({data:{id:randomUUID(),status:'OPEN',kind:'DATE_CHANGE'}},{status:202});}
    reads++;return Response.json({data:{id:'approval-response',status:'CONFIRMED',version:1,note:''}});
  });
  const tool=(await runtime.createPmsTools(t))!;
  const result=await tool.execute('pms_update_reservation',{reservationId:'approval-response',note:'Đến tối'},signal()) as any;
  assert.equal(result.code,'STAFF_REVIEW_REQUIRED');assert.equal(tool.finalReply?.action,'HANDOFF');
  assert.equal(reads,1);assert.equal(writes,1);assert.equal(http.mock.callCount(),2);
  assert.equal((await owner('internal_notes').where({conversation_id:t.conversationId})).length,1);
  assert.equal((await owner('pms_resources').where({conversation_id:t.conversationId,kind:'REQUEST'})).length,0);
});

test('zero-deposit confirmation is permitted by PMS without fabricating a payment',async()=>{
  const t=await turn('Đặt phòng');await linked(t,'HOLD','zero-hold',guest);
  const get=intercept(()=>Response.json({data:{id:'zero-hold',status:'HOLD',version:3,depositRemaining:0,quote:{depositAmount:0}}}));
  const tool=(await runtime.createPmsTools(t))!;await tool.execute('pms_confirm_reservation',{holdId:'zero-hold'},signal());get.mock.restore();
  await showProposal(t,tool.finalReply!.text);const current=(await runtime.createPmsTools(await turn('Xác nhận',t.conversationId)))!;
  const fetch=intercept((p,init)=>{assert.equal(p,'/reservations');assert.deepEqual(JSON.parse(String(init.body)),{holdId:'zero-hold'});assert.equal(new Headers(init.headers).get('if-match'),'"3"');
    return Response.json({data:{id:'zero-booking',status:'CONFIRMED',checkIn:'2027-01-10',checkOut:'2027-01-12',depositAmount:0,paidAmount:0}},{status:201});});
  const result=await current.execute('pms_confirm_action',{},signal()) as any;
  assert.equal(result.data.status,'CONFIRMED');assert.equal(result.data.id,'zero-booking');assert.equal(result.data.paidAmount,0);
  assert.match(current.finalReply!.text,/Nhà đã xác nhận đặt phòng/);assert.doesNotMatch(current.finalReply!.text,/zero-booking|zero-hold/);assert.equal(fetch.mock.callCount(),1);
  assert.ok(current.finalReply!.text.includes('Người đặt: '+guest.name));
  assert.ok(current.finalReply!.text.includes('Số điện thoại: '+guest.phone));
});

test('external-channel lookup stays identity-bound; null money and legacy scope are preserved',async()=>{
  const t=await turn('Tìm booking');let calls=0;
  const fetch=intercept((p,init)=>{assert.equal(p,'/reservations/lookup');const body=JSON.parse(String(init.body));assert.deepEqual(body.identity,guest);calls++;
    return Response.json({data:{id:'external-booking',status:'CONFIRMED',version:1,priceScope:'LEGACY_RECORDED',balanceDue:null,paidAmount:null,
      guest:{name:guest.name,phone:guest.phone,email:'private@example.test',secret:'must-not-expose'},note:'Ghi chú riêng',apiKey:'must-not-expose'}});});
  const tool=(await runtime.createPmsTools(t))!;
  await tool.execute('pms_lookup_reservation',{identity:guest},signal());
  const result=await tool.execute('pms_get_reservation',{reservationId:'external-booking'},signal()) as any;
  assert.equal(result.data.balanceDue,null);assert.equal(result.data.priceScope,'LEGACY_RECORDED');
  assert.deepEqual(result.data.booker,guest);
  assert.equal(result.data.guest,undefined);assert.equal(result.data.note,undefined);assert.equal(result.data.apiKey,undefined);assert.equal(calls,2);
  assert.equal(fetch.mock.callCount(),2);
});

test('a redacted booking read includes only the contact linked to that booking',async()=>{
  const t=await turn('Thông tin đặt phòng');await linked(t,'RESERVATION','redacted-booking',guest);
  await linked(t,'RESERVATION','other-booking',{name:'Khách khác',phone:'0999999999'});
  intercept(path=>{
    assert.equal(path,'/reservations/redacted-booking');
    return Response.json({data:{id:'redacted-booking',status:'CONFIRMED',version:1,guest:null}});
  });
  const tools=(await runtime.createPmsTools(t))!;
  const result=await tools.execute('pms_get_reservation',{reservationId:'redacted-booking'},signal()) as any;
  assert.deepEqual(result.data.booker,guest);assert.equal(result.data.guest,undefined);
});

test('an exact visitor confirmation runs the stored action without an OpenAI request',async()=>{
  const p=await stagedHold();const t=await turn('Xác nhận',p.conversationId);
  config.aiApiKey='';config.aiModel='';
  const fetch=intercept((endpoint)=>{assert.equal(endpoint,'/holds');return Response.json({data:{id:'no-llm-hold',status:'HOLD',version:1,expiresAt:'2027-01-10T08:15:00Z'}},{status:201});});
  const tool=await (await import('../src/modules/conversations/chat-tools')).createChatTools(t,[]);
  const result=await (await import('../src/modules/conversations/ai.service')).aiRespond(t.message,[],tool);
  assert.match(result.text,/Nhà đã giữ/);assert.doesNotMatch(result.text,/no-llm-hold/);
  assert.ok(result.text.includes('10/01/2027 15:15'));assert.equal(fetch.mock.callCount(),1);
});

test('a model-written pre-confirmation is replaced by one persisted proposal, then one OK executes it',async()=>{
  config.aiApiKey='fixture-openai-key';config.aiModel='test-model';
  const t=await turn('Chốt 10/1/2027 đến 12/1/2027, 8 khách. Tên '+guest.name+', số điện thoại '+guest.phone);
  await owner('ai_jobs').where({id:t.jobId}).update({state:'PENDING',lease_token:null,lease_until:null});
  const unsaved='Nhà xin xác nhận phương án đặt phòng. Nếu đồng ý đúng phương án này, Bạn xác nhận giúp Nhà nhé.';
  let providerCalls=0,quotes=0,writes=0;
  mock.method(globalThis,'fetch',async(input,init)=>{
    if(String(input)==='https://api.openai.com/v1/responses'){
      providerCalls++;const body=JSON.parse(String(init?.body));
      const call=(name:string,args:unknown)=>Response.json({id:'confirmation-response-'+providerCalls,status:'completed',output:[{
        type:'function_call',call_id:'confirmation-call-'+providerCalls,name,arguments:JSON.stringify(args),
      }]});
      if(providerCalls===1)return call('get_scenario',{scenario_id:'TH-4'});
      if(providerCalls===2)return call('update_scenario_state',{step_id:'TH-4:4',skip_reason:'Khách đã cung cấp đủ thông tin',
        details:{check_in:holdArgs.checkIn,check_out:holdArgs.checkOut,guest_count:8,booker_name:guest.name,booker_phone:guest.phone}});
      if(providerCalls===3)return Response.json({id:'confirmation-response-3',status:'completed',output:[{
        type:'message',role:'assistant',content:[{type:'output_text',text:unsaved}],
      }]});
      assert.equal(providerCalls,4);assert.equal(body.previous_response_id,'confirmation-response-3');
      assert.deepEqual(body.tool_choice,{type:'function',name:'pms_create_hold'});
      assert.equal(body.input[0].role,'developer');assert.match(body.input[0].content,/was not sent/);
      return call('pms_create_hold',holdArgs);
    }
    if(String(input)===url+'/quotes'){quotes++;return Response.json({data:quote});}
    assert.equal(String(input),url+'/holds');writes++;
    return Response.json({data:{id:'single-confirmation',status:'HOLD',version:1,quote,
      expiresAt:new Date(Date.now()+900000).toISOString()}},{status:201});
  });
  const worker=await import('../src/modules/conversations/ai-worker');
  assert.equal(await worker.runNextAiJob(),true);
  const replies=await owner('messages').where({conversation_id:t.conversationId,sender_type:'BOT'});
  const actions=await owner('pms_actions').where({conversation_id:t.conversationId});
  assert.equal(replies.length,1);assert.equal(actions.length,1);assert.notEqual(replies[0].body,unsaved);
  assert.equal(replies[0].body,actions[0].summary);assert.equal(actions[0].proposed_job_id,t.jobId);
  assert.equal(actions[0].state,'PENDING');assert.equal(providerCalls,4);assert.equal(quotes,1);assert.equal(writes,0);
  const assent=await turn('OK',t.conversationId);
  await owner('ai_jobs').where({id:assent.jobId}).update({state:'PENDING',lease_token:null,lease_until:null});
  assert.equal(await worker.runNextAiJob(),true);
  assert.equal(providerCalls,4);assert.equal(writes,1);
  const after=await owner('messages').where({conversation_id:t.conversationId,sender_type:'BOT'}).orderBy('sequence');
  assert.equal(after.length,2);assert.match(after[1].body,/Nhà đã giữ/);
  assert.doesNotMatch(after[1].body,/xin xác nhận|Bạn gửi/);
  assert.equal((await owner('pms_actions').where({id:actions[0].id}).first()).state,'DONE');
});

test('a model confirmation question for a direct booking edit is replaced with execution and verified results',async()=>{
  config.aiApiKey='fixture-openai-key';config.aiModel='test-model';
  const t=await turn('Đổi booking của mình thành 9 khách');await linked(t,'RESERVATION','direct-confirmation');
  await owner('ai_jobs').where({id:t.jobId}).update({state:'PENDING',lease_token:null,lease_until:null});
  let providerCalls=0,writes=0;
  let data={id:'direct-confirmation',status:'CONFIRMED',version:1,guestCount:8};
  mock.method(globalThis,'fetch',async(input,init)=>{
    if(String(input)==='https://api.openai.com/v1/responses'){
      providerCalls++;const body=JSON.parse(String(init?.body));
      const call=(name:string,args:unknown)=>Response.json({id:'direct-response-'+providerCalls,status:'completed',output:[{
        type:'function_call',call_id:'direct-call-'+providerCalls,name,arguments:JSON.stringify(args),
      }]});
      if(providerCalls===1)return call('get_scenario',{scenario_id:'TH-7'});
      if(providerCalls===2)return call('update_scenario_state',{step_id:'TH-7:1',
        details:{requested_changes:['guest_count'],guest_count:9}});
      if(providerCalls===3)return Response.json({id:'direct-response-3',status:'completed',output:[{
        type:'message',role:'assistant',content:[{type:'output_text',text:'Bạn xác nhận giúp Nhà để cập nhật thành 9 khách nhé.'}],
      }]});
      assert.equal(providerCalls,4);assert.deepEqual(body.tool_choice,{type:'function',name:'pms_update_reservation'});
      return call('pms_update_reservation',{reservationId:'direct-confirmation',guestCount:9});
    }
    assert.equal(String(input),url+'/reservations/direct-confirmation');
    if(init?.method==='PATCH'){writes++;data={...data,...JSON.parse(String(init.body)),version:2};}
    return Response.json({data});
  });
  assert.equal(await (await import('../src/modules/conversations/ai-worker')).runNextAiJob(),true);
  const replies=await owner('messages').where({conversation_id:t.conversationId,sender_type:'BOT'});
  assert.equal(replies.length,1);assert.match(replies[0].body,/số khách: 9/);
  assert.doesNotMatch(replies[0].body,/xin xác nhận|Bạn xác nhận/);assert.equal(writes,1);assert.equal(providerCalls,4);
  assert.equal((await owner('conversations').where({id:t.conversationId}).first()).scenario_state.status,'COMPLETE');
});

test('worker loads a scenario, collects details, retrieves facts, quotes and commits reply/state together',async()=>{
  config.aiApiKey='fixture-openai-key';config.aiModel='test-model';
  const t=await turn('Báo giá nhận 10/1/2027 trả 12/1/2027, 8 khách');
  await owner('ai_jobs').where({id:t.jobId}).update({state:'PENDING',lease_token:null,lease_until:null});
  let providerCalls=0,pmsCalls=0,instructions='';
  const fetch=mock.method(globalThis,'fetch',async(input,init)=>{
    if(String(input)==='https://api.openai.com/v1/responses'){
      providerCalls++;const body=JSON.parse(String(init?.body));assert.ok(body.tools.some((x:any)=>x.name==='pms_quote'));
      assert.ok(!JSON.stringify(body).includes(config.pmsApiKey));
      if(!instructions)instructions=body.instructions;
      assert.equal(body.instructions,instructions);
      const call=(name:string,args:unknown)=>Response.json({id:'worker-response-'+providerCalls,status:'completed',output:[{
        type:'function_call',call_id:'worker-call-'+providerCalls,name,arguments:JSON.stringify(args),
      }]});
      if(providerCalls===1){
        assert.deepEqual(body.tool_choice,{type:'function',name:'get_scenario'});
        return call('get_scenario',{scenario_id:'TH-3'});
      }
      const previous=JSON.parse(body.input[0].output);
      assert.equal(previous.ok,true);
      assert.equal(body.previous_response_id,'worker-response-'+(providerCalls-1));
      assert.equal(body.input[0].call_id,'worker-call-'+(providerCalls-1));
      if(providerCalls===2){
        assert.equal(previous.SCENARIO_DATA.scenario.steps.length,4);
        return call('update_scenario_state',{step_id:'TH-3:2',details:{check_in:'2027-01-10',check_out:'2027-01-12',guest_count:8}});
      }
      if(providerCalls===3)return call('knowledge_search',{query:'giá và vệ sinh',document_ids:['calendar-price','payment']});
      if(providerCalls===4){
        assert.ok(previous.knowledge.some((d:any)=>d.id==='calendar-price'&&d.content.includes('không thu thêm')));
        assert.ok(previous.knowledge.every((d:any)=>!d.sources));
        return call('pms_quote',{checkIn:'2027-01-10',checkOut:'2027-01-12',guestCount:8});
      }
      if(providerCalls===5){
        assert.equal(previous.data.totalPrice,4200000);
        assert.equal(previous.local_pricing.calendar_includes_cleaning,true);
        return call('update_scenario_state',{step_id:'TH-3:3',status:'WAITING_CUSTOMER'});
      }
      return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Tiền lưu trú theo lịch là 4.200.000đ.'}]}]});
    }
    assert.equal(String(input),url+'/quotes');pmsCalls++;
    assert.deepEqual(JSON.parse(String(init?.body)),{checkIn:'2027-01-10',checkOut:'2027-01-12',guestCount:8});
    return Response.json({data:{...quote,depositAmount:2100000,depositPercent:50}});
  });
  assert.equal(await (await import('../src/modules/conversations/ai-worker')).runNextAiJob(),true);
  const messages=await owner('messages').where({conversation_id:t.conversationId}).orderBy('sequence');
  assert.equal(messages.length,2);assert.equal(messages[1].body,'Tiền lưu trú theo lịch là 4.200.000đ.');assert.equal(providerCalls,6);assert.equal(pmsCalls,1);
  const conversation=await owner('conversations').where({id:t.conversationId}).first();
  assert.equal(conversation.scenario_state.scenario_id,'TH-3');assert.equal(conversation.scenario_state.step_id,'TH-3:3');
  assert.equal(conversation.scenario_state.details.guest_count,8);
  assert.equal(conversation.scenario_state.status,'WAITING_CUSTOMER');
  assert.equal((await owner('ai_jobs').where({id:t.jobId}).first()).state,'DONE');
  assert.equal(await (await import('../src/modules/conversations/ai-worker')).runNextAiJob(),false);
  assert.equal(fetch.mock.callCount(),7);
});

test('capacity is enforced before quoting, holding or changing guest counts',async()=>{
  const t=await turn('16 người');
  const tool=(await runtime.createPmsTools(t))!;
  const fetch=intercept(()=>{throw new Error('Over-capacity requests must not reach PMS');});
  for(const [name,args] of [
    ['pms_quote',{checkIn:'2027-01-10',checkOut:'2027-01-12',guestCount:16}],
    ['pms_create_hold',{...holdArgs,guestCount:16}],
    ['pms_update_reservation',{reservationId:'1',guestCount:16}],
  ] as const){
    assert.equal((await tool.execute(name,args,signal()) as any).code,name==='pms_update_reservation'?'STAFF_REVIEW_REQUIRED':'CAPACITY_EXCEEDED');
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('human-support tool commits a real queue handoff without sending a PMS service order',async()=>{
  config.aiApiKey='fixture-openai-key';config.aiModel='test-model';
  const t=await turn('Cho mình gặp nhân viên, không cần đặt phòng');
  await owner('ai_jobs').where({id:t.jobId}).update({state:'PENDING',lease_token:null,lease_until:null});
  let calls=0;
  const summary='Khách muốn người thật hỗ trợ. '+ 'Chi tiết cần chuyển nhân viên. '.repeat(15);
  const fetch=mock.method(globalThis,'fetch',async(input,init)=>{
    assert.equal(String(input),'https://api.openai.com/v1/responses');
    const body=JSON.parse(String(init?.body));
    assert.ok(body.tools.some((tool:any)=>tool.name==='request_human_support'));
    assert.ok(body.tools.some((tool:any)=>tool.name==='knowledge_search'));
    calls++;
    if(calls===1){
      assert.equal(body.tool_choice.name,'get_scenario');
      return Response.json({id:'support-select',status:'completed',output:[{
        type:'function_call',call_id:'support-select-call',name:'get_scenario',arguments:JSON.stringify({scenario_id:'TH-8'}),
      }]});
    }
    return Response.json({id:'support-response',status:'completed',output:[{
      type:'function_call',call_id:'support-call',name:'request_human_support',arguments:JSON.stringify({reason:'Khách muốn gặp nhân viên',summary}),
    }]});
  });
  await (await import('../src/modules/conversations/ai-worker')).runNextAiJob();
  const conversation=await owner('conversations').where({id:t.conversationId}).first();
  assert.equal(conversation.mode,'WAITING_HUMAN');
  assert.match(conversation.handoff_reason,/^Khách muốn gặp nhân viên/);
  assert.ok(Array.from(conversation.handoff_reason).length<=200);
  assert.equal(conversation.scenario_state.status,'WAITING_HUMAN');
  const audit=await owner('audit_events').where({action:'CONVERSATION_STATE_CHANGED',target_id:t.conversationId}).first();
  assert.ok(audit.details.reason.includes(summary.trim()));
  assert.equal(fetch.mock.callCount(),2);
  assert.equal((await owner('pms_actions').where({conversation_id:t.conversationId})).length,0);
});

test('chat tools deny missing scenarios, wrong workflows and incomplete or mismatched stay details before HTTP', async () => {
  const t = await turn('Hỏi giá');
  const tool = await (await import('../src/modules/conversations/chat-tools')).createChatTools(t, []);
  const fetch = intercept(() => { throw new Error('Rejected calls must not reach PMS'); });
  const args = { checkIn: '2027-01-10', checkOut: '2027-01-12', guestCount: 8 };
  assert.equal((await tool.execute('pms_quote', args, signal()) as any).code, 'SCENARIO_REQUIRED');
  await tool.execute('get_scenario', { scenario_id: 'TH-9' }, signal());
  assert.equal((await tool.execute('pms_quote', args, signal()) as any).code, 'TOOL_NOT_ALLOWED_IN_SCENARIO');
  await tool.execute('get_scenario', { scenario_id: 'TH-3' }, signal());
  assert.equal((await tool.execute('pms_quote', args, signal()) as any).code, 'MISSING_STAY_DETAILS');
  await tool.execute('update_scenario_state', { step_id: 'TH-3:1', details: { check_in: args.checkIn, check_out: args.checkOut } }, signal());
  assert.equal((await tool.execute('pms_quote', args, signal()) as any).code, 'MISSING_STAY_DETAILS');
  await tool.execute('update_scenario_state', { step_id: 'TH-3:1', details: { guest_count: 8 } }, signal());
  assert.equal((await tool.execute('pms_quote', { ...args, guestCount: 7 }, signal()) as any).code, 'GUEST_COUNT_MISMATCH');
  assert.equal((await tool.execute('pms_quote', { ...args, checkIn: '2027-01-11' }, signal()) as any).code, 'STAY_DETAILS_MISMATCH');
  await tool.execute('update_scenario_state', { step_id: 'TH-3:1', details: { guest_count: 16 } }, signal());
  assert.equal((await tool.execute('pms_quote', { ...args, guestCount: 16 }, signal()) as any).code, 'CAPACITY_REVIEW_REQUIRED');
  assert.equal(fetch.mock.callCount(), 0);
});

test('a duration-only answer can check availability but cannot quote an invented guest count',async()=>{
 const context=await turn('1 dem thoi');
 const tools=await(await import('../src/modules/conversations/chat-tools')).createChatTools(context,[
  {role:'user',content:'ngay mai con phong k'},
  {role:'assistant',content:'Bạn muốn ở mấy đêm, và đoàn mình có tổng cộng bao nhiêu khách ạ?'},
 ]);
 await tools.execute('get_scenario',{scenario_id:'TH-2'},signal());
 const dates={check_in:'2027-01-10',check_out:'2027-01-11'};
 await tools.execute('update_scenario_state',{step_id:'TH-2:1',details:dates},signal());
 const http=intercept(path=>{
  assert.equal(path,'/availability?from=2027-01-10&to=2027-01-10');
  return Response.json({data:{days:[{date:'2027-01-10',available:true}]}});
 });
 assert.equal((await tools.execute('pms_availability',{from:dates.check_in,to:dates.check_in},signal()) as any).ok,true);
 assert.equal((await tools.execute('update_scenario_state',{step_id:'TH-2:1',details:{guest_count:1}},signal()) as any).code,'GUEST_COUNT_NOT_PROVIDED');
 assert.equal((await tools.execute('pms_quote',{checkIn:dates.check_in,checkOut:dates.check_out,guestCount:1},signal()) as any).code,'MISSING_STAY_DETAILS');
 assert.equal(tools.scenarioState?.details.guest_count,undefined);assert.equal(http.mock.callCount(),1);
});

test('a date-change workflow cannot submit a refund or an unrelated staff-review kind', async () => {
  const tool = await (await import('../src/modules/conversations/chat-tools')).createChatTools(await turn('Đổi ngày'), []);
  await tool.execute('get_scenario', { scenario_id: 'TH-7' }, signal());
  const fetch = intercept(() => { throw new Error('Wrong request kind must not reach PMS'); });
  for (const kind of ['REFUND', 'PAYMENT_VERIFICATION', 'EARLY_CHECKIN']) {
    assert.equal((await tool.execute('pms_create_booking_request', {
      kind, reservationId: 'r-one', identity: guest, summary: 'Yêu cầu', requested: { amount: 100000 },
    }, signal()) as any).code, 'TOOL_NOT_ALLOWED_IN_SCENARIO');
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('mock QR payment workflows block manual verification without calling PMS', async () => {
  const tool = await (await import('../src/modules/conversations/chat-tools')).createChatTools(await turn('Đã thanh toán qua link'), []);
  const fetch = intercept(() => { throw new Error('Manual payment review must not reach PMS'); });
  for (const scenario_id of ['TH-5', 'TH-15', 'PS-7']) {
    await tool.execute('get_scenario', { scenario_id }, signal());
    const result = await tool.execute('pms_create_booking_request', {
      kind: 'PAYMENT_VERIFICATION', holdId: 'h-one', summary: 'Khách đã trả qua link', requested: { amountReported: 1000000 },
    }, signal()) as any;
    assert.equal(result.code, 'TOOL_NOT_ALLOWED_IN_SCENARIO');
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('the total guest count alone enables quotes and holds without adding cleaning again', async () => {
  const tool = await (await import('../src/modules/conversations/chat-tools')).createChatTools(await turn('Báo giá'), []);
  await tool.execute('get_scenario', { scenario_id: 'TH-3' }, signal());
  await tool.execute('update_scenario_state', {
    step_id: 'TH-3:1', details: { check_in: '2027-01-10', check_out: '2027-01-12', guest_count: 8 },
  }, signal());
  const fetch = intercept((endpoint, init) => {
    assert.equal(endpoint, '/quotes'); assert.equal(JSON.parse(String(init.body)).guestCount, 8);
    return Response.json({ data: quote });
  });
  const result = await tool.execute('pms_quote', { checkIn: '2027-01-10', checkOut: '2027-01-12' }, signal()) as any;
  assert.equal(result.ok, true); assert.equal(result.data.totalPrice, 4200000);
  assert.equal(result.local_pricing.calendar_includes_cleaning, true);
  assert.equal(result.local_pricing.cleaning_fee_per_night_already_in_calendar, 300000);
  assert.equal(fetch.mock.callCount(), 1);
  await tool.execute('get_scenario', { scenario_id: 'TH-4' }, signal());
  await tool.execute('update_scenario_state',{step_id:'TH-4:1',details:{booker_name:guest.name,booker_phone:guest.phone}},signal());
  const hold = await tool.execute('pms_create_hold', holdArgs, signal()) as any;
  assert.equal(hold.confirmationRequired, true);
  assert.equal(fetch.mock.callCount(), 2);
});

test('an ongoing legacy conversation can quote using its known total without recollecting ages', async () => {
  const t = await turn('Báo giá kỳ đã trao đổi');
  await owner('conversations').where({ id: t.conversationId }).update({ scenario_state: {
    scenario_id: 'CS-003', step_id: 'CS-003:2', status: 'WAITING_CUSTOMER', clarification_count: 0,
    details: { check_in: holdArgs.checkIn, check_out: holdArgs.checkOut, adults: 6, children_ages: [2, 7] },
  } });
  const tool = await (await import('../src/modules/conversations/chat-tools')).createChatTools(t, []);
  await tool.execute('get_scenario', { scenario_id: 'TH-3' }, signal());
  const http = intercept((path, init) => {
    assert.equal(path, '/quotes');assert.equal(JSON.parse(String(init.body)).guestCount, 8);
    return Response.json({ data: quote });
  });
  const result = await tool.execute('pms_quote', { checkIn: holdArgs.checkIn, checkOut: holdArgs.checkOut }, signal()) as any;
  assert.equal(result.ok, true);assert.equal(tool.scenarioState?.details.guest_count, 8);assert.equal(http.mock.callCount(), 1);
});

test('scenario progress is not saved when AI fails before publishing its reply', async () => {
  const t = await turn('Đổi thành chín người');
  const initial = { scenario_id: 'TH-3', step_id: 'TH-3:1', status: 'WAITING_CUSTOMER',
    details: { check_in: '2027-01-10', check_out: '2027-01-12', guest_count: 8 }, clarification_count: 0 };
  await owner('conversations').where({ id: t.conversationId }).update({ scenario_state: initial });
  await owner('ai_jobs').where({ id: t.jobId }).update({ state: 'PENDING', lease_token: null, lease_until: null });
  const worker = await import('../src/modules/conversations/ai-worker');
  const { AiError } = await import('../src/modules/conversations/ai.service');
  await worker.runNextAiJob(async (_message, _history, tools) => {
    await tools!.execute('get_scenario', { scenario_id: 'TH-3' }, signal());
    await tools!.execute('update_scenario_state', { step_id: 'TH-3:2', details: { guest_count: 9 } }, signal());
    throw new AiError(502, 'Fixture temporary failure', true);
  });
  assert.deepEqual((await owner('conversations').where({ id: t.conversationId }).first()).scenario_state, initial);
  assert.equal((await owner('messages').where({ conversation_id: t.conversationId, sender_type: 'BOT' })).length, 0);
  assert.equal((await owner('ai_jobs').where({ id: t.jobId }).first()).state, 'PENDING');
  await owner('ai_jobs').where({ id: t.jobId }).update({ state: 'CANCELED', lease_token: null, lease_until: null });
});

test('a takeover discards both an in-flight reply and its new scenario progress', async () => {
  const t = await turn('Báo giá');
  await owner('ai_jobs').where({ id: t.jobId }).update({ state: 'PENDING', lease_token: null, lease_until: null });
  const worker = await import('../src/modules/conversations/ai-worker');
  await worker.runNextAiJob(async (_message, _history, tools) => {
    await tools!.execute('get_scenario', { scenario_id: 'TH-3' }, signal());
    await tools!.execute('update_scenario_state', { step_id: 'TH-3:2', details: { guest_count: 8 } }, signal());
    await owner('conversations').where({ id: t.conversationId }).update({ mode: 'WAITING_HUMAN', state_version: 1 });
    return { provider: 'openai', action: 'REPLY', text: 'Không được xuất bản' };
  });
  assert.equal((await owner('conversations').where({ id: t.conversationId }).first()).scenario_state, null);
  assert.equal((await owner('messages').where({ conversation_id: t.conversationId, sender_type: 'BOT' })).length, 0);
  assert.equal((await owner('ai_jobs').where({ id: t.jobId }).first()).state, 'CANCELED');
});

test('TH-11 publishes every media attachment once and preserves them in history',async()=>{
  config.aiApiKey='fixture-openai-key';config.aiModel='test-model';
  const t=await turn('Gửi tất cả ảnh và video');
  await owner('ai_jobs').where({id:t.jobId}).update({state:'PENDING',lease_token:null,lease_until:null});
  let calls=0;
  const http=mock.method(globalThis,'fetch',async(input)=>{
    assert.equal(String(input),'https://api.openai.com/v1/responses');calls++;
    return Response.json({id:'media-response-'+calls,status:'completed',output:[{type:'function_call',
      call_id:'media-call-'+calls,name:calls===1?'get_scenario':'send_all_media',
      arguments:JSON.stringify(calls===1?{scenario_id:'TH-11'}:{})}]});
  });
  const worker=await import('../src/modules/conversations/ai-worker');assert.equal(await worker.runNextAiJob(),true);
  const sent=await owner('messages').where({conversation_id:t.conversationId,sender_type:'BOT'});
  const expected=await(await import('../src/modules/conversations/media')).listMediaFiles();
  assert.equal(sent.length,1);assert.deepEqual(sent[0].attachments,expected.map(m=>m.attachment));
  assert.equal(sent[0].body,'Ảnh và video thực tế của Nhà:');assert.equal(http.mock.callCount(),2);
  assert.equal(await worker.runNextAiJob(),false);
  assert.equal((await owner('messages').where({conversation_id:t.conversationId,sender_type:'BOT'})).length,1);
});

test('TH-21 refuses to bypass a positive deposit and leaves booking to staff',async()=>{
  const t=await turn('Đang ở muốn thêm 2 đêm không cọc');
  const tool=await(await import('../src/modules/conversations/chat-tools')).createChatTools(t,[]);
  await tool.execute('get_scenario',{scenario_id:'TH-21'},signal());
  await tool.execute('update_scenario_state',{step_id:'TH-21:1',details:{check_in:holdArgs.checkIn,check_out:holdArgs.checkOut,guest_count:8}},signal());
  const http=intercept(path=>{assert.equal(path,'/quotes');return Response.json({data:quote});});
  await tool.execute('pms_quote',{checkIn:holdArgs.checkIn,checkOut:holdArgs.checkOut},signal());
  assert.equal(tool.finalReply?.action,'HANDOFF');assert.match(tool.internalNotes!.join('\n'),/không cọc/);
  assert.equal(http.mock.callCount(),1);assert.equal((await owner('pms_actions').where({conversation_id:t.conversationId})).length,0);
});

test('a hold in the zero-deposit-only extension policy cannot create a paid QR',async()=>{
  const t=await turn('Đặt thêm không cọc');
  const tools=(await runtime.createPmsTools(t,15,{zeroDepositOnly:()=>true}))!;
  const http=intercept(path=>{assert.equal(path,'/quotes');return Response.json({data:quote});});
  const result=await tools.execute('pms_create_hold',holdArgs,signal()) as any;
  assert.equal(result.code,'ZERO_DEPOSIT_UNSUPPORTED');assert.equal(tools.finalReply?.action,'HANDOFF');
  assert.equal(http.mock.callCount(),1);assert.equal((await owner('pms_actions').where({conversation_id:t.conversationId})).length,0);
});

test('chat tools require the declared booking change scope and verified booker facts',async()=>{
 const t=await turn('Đổi booking');
 const tools=await(await import('../src/modules/conversations/chat-tools')).createChatTools(t,[]);
 await tools.execute('get_scenario',{scenario_id:'TH-7'},signal());
 const http=intercept(()=>{throw new Error('Rejected changes cannot reach PMS');});
 assert.equal((await tools.execute('pms_update_reservation',{reservationId:'scope',guestCount:9},signal()) as any).code,'BOOKING_CHANGE_SCOPE_REQUIRED');
 await tools.execute('update_scenario_state',{step_id:'TH-7:1',details:{requested_changes:['note'],guest_count:9}},signal());
 assert.equal((await tools.execute('pms_update_reservation',{reservationId:'scope',guestCount:9},signal()) as any).code,'BOOKING_CHANGE_SCOPE_MISMATCH');
 await tools.execute('pms_update_reservation',{reservationId:'scope',note:'Đến tối',checkIn:'2027-02-01'},signal());
 assert.equal(tools.finalReply?.action,'HANDOFF');assert.equal(http.mock.callCount(),0);
 const hold=await(await import('../src/modules/conversations/chat-tools')).createChatTools(await turn('Giữ lịch'),[]);
 await hold.execute('get_scenario',{scenario_id:'TH-4'},signal());
 await hold.execute('update_scenario_state',{step_id:'TH-4:1',details:{check_in:holdArgs.checkIn,check_out:holdArgs.checkOut,guest_count:8}},signal());
 assert.equal((await hold.execute('pms_create_hold',holdArgs,signal()) as any).code,'MISSING_BOOKER_DETAILS');
 await hold.execute('update_scenario_state',{step_id:'TH-4:1',details:{booker_name:guest.name,booker_phone:'0911111111'}},signal());
 assert.equal((await hold.execute('pms_create_hold',holdArgs,signal()) as any).code,'BOOKER_DETAILS_MISMATCH');
 assert.equal(http.mock.callCount(),0);
});

test('TH-7 executes the declared direct change and completes its workflow without a confirmation proposal',async()=>{
 const t=await turn('Đổi số khách thành 9 người');await linked(t,'RESERVATION','direct-flow');
 const tools=await(await import('../src/modules/conversations/chat-tools')).createChatTools(t,[]);
 await tools.execute('get_scenario',{scenario_id:'TH-7'},signal());
 await tools.execute('update_scenario_state',{step_id:'TH-7:1',details:{guest_count:9,requested_changes:['guest_count']}},signal());
 let writes=0,data={id:'direct-flow',status:'CONFIRMED',version:1,guestCount:8,totalPrice:4200000};
 intercept((path,init)=>{
  assert.equal(path,'/reservations/direct-flow');
  if(init.method==='PATCH'){writes++;data={...data,...JSON.parse(String(init.body)),version:2};}
  return Response.json({data});
 });
 const result=await tools.execute('pms_update_reservation',{reservationId:'direct-flow',guestCount:9},signal()) as any;
 assert.equal(result.ok,true);assert.equal(writes,1);assert.match(tools.finalReply!.text,/số khách: 9/);
 assert.equal(tools.scenarioState?.status,'COMPLETE');assert.equal(tools.scenarioState?.step_id,'TH-7:6');
 const actions=await owner('pms_actions').where({conversation_id:t.conversationId});
 assert.equal(actions.length,1);assert.equal(actions[0].state,'DONE');assert.doesNotMatch(actions[0].summary,/xin xác nhận/);
});

test('a deposit changed after approval cannot turn a zero-deposit extension into a payment request',async()=>{
 const t=await turn('Đặt thêm đêm không cọc');
 let zero=true,externalId='';
 const payment=mockPayment({holdId:'changed-deposit'});
 const http=intercept((path,init)=>{
  if(path==='/quotes')return Response.json({data:{...quote,depositAmount:0}});
  assert.equal(path,'/holds');externalId=JSON.parse(String(init.body)).externalId;
  return Response.json({data:{id:'changed-deposit',externalId,status:'HOLD',version:1,
    expiresAt:new Date(Date.now()+900000).toISOString(),quote:{...quote,depositAmount:1000000},payment}});
 });
 const initial=(await runtime.createPmsTools(t,15,{zeroDepositOnly:()=>zero}))!;
 await initial.execute('pms_create_hold',holdArgs,signal());await showProposal(t,initial.finalReply!.text);
 const approved=await turn('Xác nhận',t.conversationId);
 const next=(await runtime.createPmsTools(approved,15,{zeroDepositOnly:()=>zero}))!;
 const result=await next.execute('pms_confirm_action',{},signal()) as any;
 assert.equal(result.requiresStaff,true);assert.equal(next.finalReply?.action,'HANDOFF');
 assert.doesNotMatch(next.finalReply!.text,/https:|đã xác nhận đặt phòng/);
 const saved=await owner('pms_payments').where({id:payment.id}).first();
 assert.equal(saved.error_code,'BOOKING_TERMS_CHANGED');assert.ok(saved.processed_at);assert.equal(saved.qr_sent_at,null);
 assert.equal(http.mock.callCount(),2);
});

async function approvedQr() {
  const proposal = await stagedHold(), context = await turn('Xác nhận', proposal.conversationId);
  const payment=mockPayment({amount:1260000,holdId:'delivery-hold'});
  let externalId = '', holdWrites = 0;
  const hold = { id: payment.holdId, status: 'HOLD', version: 1, depositRemaining: payment.amount,
    expiresAt: new Date(Date.now() + 900000).toISOString(), quote: { ...quote, ...holdArgs }, payment };
  intercept((path, init) => {
    if (path === '/holds') {
      holdWrites++; externalId = JSON.parse(String(init.body)).externalId;
      return Response.json({ data: { ...hold, externalId } }, { status: 201 });
    }
    if (path === '/payments/' + payment.id) return Response.json({ data: payment });
    assert.equal(path, '/holds/' + payment.holdId);
    return Response.json({ data: { ...hold, externalId } });
  });
  const tools = (await runtime.createPmsTools(context))!;
  assert.equal((await tools.execute('pms_confirm_action', {}, signal()) as any).ok, true);
  await owner('pms_payments').whereIn('conversation_id', conversations).whereNot({ id: payment.id })
    .update({ next_attempt_at: new Date(Date.now() + 3600000) });
  return { context, payment, tools, holdWrites: () => holdWrites };
}

test('restoring a completed hold reply does not replay its QR after the hold closes',async()=>{
  const f=await approvedQr();
  mock.restoreAll();
  intercept(path=>{
    assert.equal(path,'/holds/'+f.payment.holdId);
    return Response.json({data:{status:'EXPIRED',expiresAt:new Date(Date.now()-60000).toISOString(),payment:f.payment}});
  });
  const resumed=(await runtime.createPmsTools(f.context))!;
  assert.equal(resumed.finalReply?.attachments?.length,0);
  assert.doesNotMatch(resumed.finalReply!.text,/được gửi kèm/);
  const action=await owner('pms_actions').where({conversation_id:f.context.conversationId,state:'DONE'}).first();
  assert.equal(action.result.attachments[0].id,f.payment.id);
});

test('reusing a pending payment rechecks its expired hold instead of returning the old QR',async()=>{
  const context=await turn('Gửi QR thanh toán'),payment=mockPayment({holdId:'reuse-qr'});
  await linked(context,'HOLD',payment.holdId!);
  let status='HOLD',writes=0;
  intercept((path,init)=>{
    if(path==='/holds/'+payment.holdId)return Response.json({data:{id:payment.holdId,externalId:'CSKH-reuse-qr',status,version:1,
      expiresAt:new Date(Date.now()+900000).toISOString(),payment}});
    if(path==='/payments/'+payment.id)return Response.json({data:payment});
    assert.equal(path,'/holds/'+payment.holdId+'/payments');assert.equal(init.method,'POST');writes++;
    return Response.json({data:{payment,amountDue:payment.amount}});
  });
  const initial=(await runtime.createPmsTools(context))!;
  await initial.execute('pms_create_payment',{holdId:payment.holdId,purpose:'DEPOSIT'},signal());
  assert.equal(initial.finalReply?.attachments?.[0]?.id,payment.id);
  status='EXPIRED';
  const next=(await runtime.createPmsTools(await turn('Gửi lại QR',context.conversationId)))!;
  const reused=await next.execute('pms_create_payment',{holdId:payment.holdId,purpose:'DEPOSIT'},signal()) as any;
  assert.equal(reused.alreadyCompleted,true);assert.equal(reused.data.qrAvailable,false);
  assert.equal(next.finalReply?.attachments?.length,0);assert.equal(writes,1);
});

test('a staff-approved unpaid booking keeps its required deposit instead of claiming it is waived',async()=>{
  for(const depositAmount of [1260000,null]){
    const f=await approvedQr();
    mock.restoreAll();
    intercept(path=>{
      if(path==='/holds/'+f.payment.holdId)return Response.json({data:{status:'CONFIRMED',reservationId:'staff-approved'}});
      assert.equal(path,'/reservations/staff-approved');
      return Response.json({data:{id:'staff-approved',status:'UNPAID',depositAmount,checkIn:holdArgs.checkIn,
        checkOut:holdArgs.checkOut,guestCount:8,totalPrice:4200000,netPaidAmount:0,balanceDue:4200000}});
    });
    const tools=(await runtime.createPmsTools(await turn('Kiểm tra đặt phòng',f.context.conversationId)))!;
    const result=await tools.execute('pms_confirm_reservation',{holdId:f.payment.holdId},signal()) as any;
    assert.equal(result.ok,true);assert.equal(result.data.status,'UNPAID');
    assert.match(tools.finalReply!.text,/đang chờ xác nhận thanh toán/);
    assert.doesNotMatch(tools.finalReply!.text,/không yêu cầu cọc|đã nhận|đã xác nhận đặt phòng/);
    if(depositAmount!==null)assert.match(tools.finalReply!.text,/Tiền cọc yêu cầu: 1\.260\.000đ/);
  }
});

test('a canceled hold reply does not lose its payment QR when the conversation returns to BOT', async () => {
  const f = await approvedQr(), id = f.context.conversationId;
  assert.equal((await owner('pms_payments').where({ id: f.payment.id }).first()).qr_sent_at, null);
  await owner('conversations').where({ id }).update({ mode: 'WAITING_HUMAN', state_version: 1 });
  await owner('ai_jobs').where({ id: f.context.jobId }).update({ state: 'CANCELED', lease_token: null, lease_until: null });
  const worker = await import('../src/modules/pms/payment-worker');
  await worker.runNextPayment();
  assert.equal((await owner('messages').where({ conversation_id: id, sender_key: 'bot:payment-qr' })).length, 0);
  await owner('conversations').where({ id }).update({ mode: 'BOT', state_version: 2 });
  await owner('pms_payments').where({ id: f.payment.id }).update({ next_attempt_at: new Date(0) });
  await worker.runNextPayment();
  await owner('pms_payments').where({ id: f.payment.id }).update({ next_attempt_at: new Date(0) });
  await worker.runNextPayment();
  const messages = await owner('messages').where({ conversation_id: id, sender_key: 'bot:payment-qr' });
  assert.equal(messages.length, 1); assert.equal(messages[0].attachments[0].id,f.payment.id);
  assert.ok((await owner('pms_payments').where({ id: f.payment.id }).first()).qr_sent_at);
  assert.equal(f.holdWrites(), 1);
});

test('the AI reply records QR delivery atomically and the payment worker does not duplicate it', async () => {
  const f = await approvedQr(), id = f.context.conversationId;
  const worker = await import('../src/modules/pms/payment-worker');
  await worker.runNextPayment();
  assert.equal((await owner('messages').where({ conversation_id: id, sender_key: 'bot:payment-qr' })).length, 0);
  assert.equal((await owner('pms_payments').where({ id: f.payment.id }).first()).qr_sent_at, null);
  await owner('ai_jobs').whereIn('conversation_id', conversations).whereNot({ id: f.context.jobId })
    .update({ state: 'CANCELED', lease_token: null, lease_until: null });
  await owner('ai_jobs').where({ id: f.context.jobId }).update({ state: 'PENDING', lease_token: null, lease_until: null });
  await (await import('../src/modules/conversations/ai-worker')).runNextAiJob(async (_message, _history, tools) => {
    assert.equal(tools?.finalReply?.attachments?.[0]?.id,f.payment.id);
    return { provider: 'openai', action: 'REPLY', text: tools!.finalReply!.text,attachments:tools!.finalReply!.attachments };
  });
  const delivered = await owner('messages').where({ conversation_id: id, sender_key: 'bot:openai' }).whereRaw('attachments @> ?::jsonb',[JSON.stringify([{id:f.payment.id}])]);
  assert.equal(delivered.length, 1);
  assert.ok((await owner('pms_payments').where({ id: f.payment.id }).first()).qr_sent_at);
  await owner('pms_payments').where({ id: f.payment.id }).update({ next_attempt_at: new Date(0) });
  await worker.runNextPayment();
  assert.equal((await owner('messages').where({ conversation_id: id, sender_key: 'bot:payment-qr' })).length, 0);
});
