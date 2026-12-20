import { installAiFixture } from './helpers/ai-fixture';
import { assertTestDatabase, migrateTestDatabase } from './helpers/test-database';
import { after, before, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import request from 'supertest';
import bcrypt from 'bcrypt';
import knex, { type Knex } from 'knex';
import { readEventStream, type StreamEvent } from '../client/chat-client';
import type { AiResponse } from '../src/modules/conversations/ai.service';

let db: Knex, owner: Knex, server: Server, base: string, closeStreams: () => void;
let runNext: typeof import('../src/modules/conversations/ai-worker').runNextAiJob;
let first: string, second: string, admin: string;
const headers = {'X-Requested-With':'chat'};
const tables = 'chatbot_document_versions, chatbot_documents, chatbot_assets, chatbot_trials, chatbot_settings_history, chatbot_settings, ai_jobs, internal_notes, user_avatars, conversation_events, messages, conversations, chat_visitors, audit_events, auth_rate_limits, account_verifications, auth_sessions, users';
const post = (path: string, token?: string) => {const call=request(server).post(path).set(headers);return token?call.auth(token,{type:'bearer'}):call;};
const get = (path:string, token:string) => request(server).get(path).auth(token,{type:'bearer'});
const send = (token:string, body:string, id=randomUUID())=>post('/api/widget/messages',token).send({body,clientMessageId:id});
const visitor = async ()=>(await post('/api/widget/sessions').send({}).expect(201)).body as {token:string;conversationId:string};
const state = async (id:string, token=first)=>(await get(`/api/conversations/${id}/messages`,token).expect(200)).body.conversation;
async function action(id:string, name:string, token=first, force=false) {
  const c=await state(id,token);
  return post(`/api/conversations/${id}/${name}`,token).send({expectedVersion:c.stateVersion,force});
}
const reply:AiResponse={provider:'openai',action:'REPLY',text:'Câu trả lời thử nghiệm'};
async function drain() { for(let i=0;i<100 && await runNext();i++){} }

let aiFixture: ReturnType<typeof installAiFixture>;
before(async()=>{
  process.env.API_KEY='test-api-key'; process.env.AI_MODEL='test-model'; aiFixture=installAiFixture();
  process.env.NODE_ENV='test';
  const config=await import('../src/config/db');assertTestDatabase(config.connection.database);db=config.db;
  owner=knex({client:'pg',connection:{...config.connection,user:process.env.DB_MIGRATION_USER,password:process.env.DB_MIGRATION_PASSWORD}});
  assertTestDatabase((await owner.raw('SELECT current_database() AS name')).rows[0].name);
  await migrateTestDatabase(owner);
  await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
  const hash=await bcrypt.hash('Chat@12345',12);
  for(const [code,name,role,phone] of [['6001','Nhân viên A','AGENT','+84911111111'],['6002','Nhân viên B','AGENT','+84922222222'],['6000','Quản trị','ADMIN','+84933333333']]) {
    await owner('users').insert({code,full_name:name,role,phone,email:`${code}@workflow.test`,password_hash:hash});
  }
  server=(await import('../src/app')).createApp().listen(0,'127.0.0.1');
  await new Promise<void>((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  const login=async(identifier:string)=>(await post('/api/auth/login').send({identifier,password:'Chat@12345'}).expect(200)).body.accessToken;
  [first,second,admin]=await Promise.all(['6001','6002','6000'].map(login));
  closeStreams=(await import('../src/modules/conversations/events')).closeChatStreams;
  runNext=(await import('../src/modules/conversations/ai-worker')).runNextAiJob;
});
after(async()=>{
  aiFixture?.restore();
  closeStreams?.();if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
  if(owner){await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);await owner.destroy();}if(db)await db.destroy();
});

test('AI API has an authenticated provider reply/handoff contract',async()=>{
  await post('/api/ai/respond').send({message:'Xin chào'}).expect(401);
  await post('/api/ai/respond',first).send({message:''}).expect(400);
  const normal=await post('/api/ai/respond',first).send({message:'Xin chào'}).expect(200);
  assert.equal(normal.body.provider,'openai');assert.equal(normal.body.action,'REPLY');assert.ok(normal.body.text);
  for(const message of ['nv', ' NV ']) {
    const human=await post('/api/ai/respond',first).send({message}).expect(200);
    assert.equal(human.body.action,'HANDOFF');
  }
  for(const message of ['nhân viên', '/human', 'tôi cần nv hỗ trợ', 'nvidia']) {
    const normal=await post('/api/ai/respond',first).send({message}).expect(200);
    assert.equal(normal.body.action,'REPLY');
  }
});

test('visitor -> durable job -> BOT reply, retry cannot create a duplicate job or response',async()=>{
  const v=await visitor(),id=randomUUID();
  await send(v.token,'Xin chào',id).expect(201);await send(v.token,'Xin chào',id).expect(200);
  assert.equal((await state(v.conversationId)).botPending,true);
  assert.equal((await owner('ai_jobs').where({conversation_id:v.conversationId})).length,1);
  assert.equal(await runNext(),true);assert.equal(await runNext(),false);
  const snapshot=(await get('/api/widget/conversation',v.token).expect(200)).body;
  assert.deepEqual(snapshot.messages.map((m:any)=>m.senderType),['VISITOR','BOT']);
  assert.equal(snapshot.messages[1].senderName,'AI chatbot');
  const botMessage=await owner('messages').where({conversation_id:v.conversationId,sender_type:'BOT'}).first();
  assert.equal(botMessage.sender_name,'AI chatbot');
  assert.equal(botMessage.sender_key,'bot:openai');
  await owner('messages').where({id:botMessage.id}).update({sender_name:'Chatbot cũ'});
  const history=(await get(`/api/conversations/${v.conversationId}/messages`,first).expect(200)).body;
  assert.equal(history.messages[1].senderName,'AI chatbot');
  const widgetHistory=(await get('/api/widget/conversation',v.token).expect(200)).body;
  assert.equal(widgetHistory.messages[1].senderName,'AI chatbot');
  assert.equal(snapshot.conversation.botPending,false);
  assert.equal('assignedUserId' in snapshot.conversation,false);assert.equal('stateVersion' in snapshot.conversation,false);
});

test('AI history includes only earlier messages from the same conversation',async()=>{
  const other=await visitor();await send(other.token,'Thông tin của khách khác').expect(201);await runNext();
  const v=await visitor();await send(v.token,'Tin đầu').expect(201);await runNext();
  await post(`/api/conversations/${v.conversationId}/notes`,first).send({clientNoteId:randomUUID(),body:'Ghi chú riêng của nhân viên'}).expect(201);
  await send(v.token,'Tin thứ hai').expect(201);await send(v.token,'Tin thứ ba').expect(201);
  const calls:{message:string;history:unknown}[]=[];
  const respond:typeof import('../src/modules/conversations/ai.service').aiRespond=async(message,history)=>{calls.push({message,history});return reply;};
  await runNext(respond);await runNext(respond);
  assert.deepEqual(calls,[
    {message:'Tin thứ hai',history:[{role:'user',content:'Tin đầu'},{role:'assistant',content:'Câu trả lời từ AI'}]},
    {message:'Tin thứ ba',history:[{role:'user',content:'Tin đầu'},{role:'assistant',content:'Câu trả lời từ AI'},{role:'user',content:'Tin thứ hai'},{role:'assistant',content:reply.text}]},
  ]);
});

test('AI context uses the original thirty-message window without shortening individual messages',async()=>{
  const v=await visitor(),opening='Hai người; nhận 22/12/2026, trả 24/12/2026.';
  await send(v.token,opening).expect(201);await runNext();
  await owner.transaction(async trx=>{
    const rows=Array.from({length:36},(_,i)=>({id:randomUUID(),conversation_id:v.conversationId,sequence:i+3,
      client_message_id:randomUUID(),sender_key:i%2?'bot:openai':`visitor:${v.conversationId}`,sender_type:i%2?'BOT':'VISITOR',
      sender_name:i%2?'AI chatbot':'Khách',body:`Nội dung trao đổi ${i}`}));
    await trx('messages').insert(rows);await trx('conversations').where({id:v.conversationId}).update({last_sequence:38});
  });
  await send(v.token,'Đổi thành ba người, giữ nguyên ngày.').expect(201);await runNext();
  const input=aiFixture.calls.filter(call=>call.body.tool_choice?.name==='get_scenario').at(-1)!.body.input;
  assert.deepEqual(input.filter((item:any)=>item.role!=='developer').slice(0,-1),Array.from({length:30},(_,i)=>({role:i%2?'assistant':'user',content:`Nội dung trao đổi ${i+6}`})));
  assert.match(input.at(-2).content,/SAVED_CONVERSATION_DATA/);
  assert.doesNotMatch(input.at(-2).content,/KNOWLEDGE_DATA/);
  assert.deepEqual(input.at(-1),{role:'user',content:'Đổi thành ba người, giữ nguyên ngày.'});
  assert.equal(input.length,32);
});

test('AI retries wait for the provider delay and permanent failures hand off immediately',async()=>{
  const {AiError}=await import('../src/modules/conversations/ai.service');
  const {env}=await import('../src/config/env');
  const v=await visitor();await send(v.token,'Câu hỏi bị giới hạn tần suất').expect(201);
  await runNext(async()=>{
    const job=await owner('ai_jobs').where({conversation_id:v.conversationId}).first();
    assert.ok(new Date(job.lease_until).getTime()>Date.now()+env.aiTimeoutMs);
    throw new AiError(502,'Giới hạn tần suất',true,10000,429);
  });
  const job=await owner('ai_jobs').where({conversation_id:v.conversationId}).first();
  assert.equal(job.state,'PENDING');assert.ok(new Date(job.next_attempt_at).getTime()>Date.now()+9000);
  assert.equal(await runNext(async()=>{throw new Error('Should wait');}),false);
  await owner('ai_jobs').where({id:job.id}).update({next_attempt_at:owner.raw("clock_timestamp() - interval '1 second'")});
  await runNext(async()=>{throw new AiError(502,'Cấu hình không hợp lệ',false,0,401);});
  assert.equal((await state(v.conversationId)).mode,'WAITING_HUMAN');
  assert.equal((await owner('messages').where({conversation_id:v.conversationId,sender_type:'BOT'})).length,0);
});

test('keyword handoff stops bot, shared queue can also receive a request before the first message',async()=>{
  const v=await visitor();await send(v.token,'nv').expect(201);await runNext();
  const c=await state(v.conversationId);assert.equal(c.mode,'WAITING_HUMAN');assert.ok(c.waitingSince);assert.equal(c.botPending,false);
  const empty=await visitor();await post('/api/widget/handoff',empty.token).send({}).expect(200);
  const queue=(await get('/api/conversations?view=waiting',first).expect(200)).body;
  assert.ok(queue.conversations.some((item:any)=>item.id===empty.conversationId));assert.ok(queue.counts.waiting>=2);
  const again=(await post('/api/widget/handoff',empty.token).send({}).expect(200)).body.conversation;
  assert.equal(again.revision,(await state(empty.conversationId)).revision);
});

test('status history records actors, state snapshots and ownership changes without logging retries or rejected actions',async()=>{
  const v=await visitor(),path=`/api/conversations/${v.conversationId}/status-history`;
  assert.deepEqual((await get(path,first).expect(200)).body,{entries:[],hasMore:false});
  await request(server).get(path).expect(401);
  await get(path,v.token).expect(401);
  await get('/api/widget/status-history',v.token).expect(404);
  for(const before of ['0','-1','1.5','9223372036854775808','abc'])await get(`${path}?before=${before}`,first).expect(400);
  await get(`/api/conversations/${randomUUID()}/status-history`,first).expect(404);
  await post('/api/widget/handoff',v.token).send({}).expect(200);
  await post('/api/widget/handoff',v.token).send({}).expect(200);
  const initial=await state(v.conversationId);
  assert.equal((await action(v.conversationId,'claim')).status,200);
  await post(`/api/conversations/${v.conversationId}/claim`,first).send({expectedVersion:initial.stateVersion}).expect(200);
  await post(`/api/conversations/${v.conversationId}/release`,first).send({expectedVersion:initial.stateVersion}).expect(409);
  assert.equal((await action(v.conversationId,'release',second)).status,409);
  assert.equal((await action(v.conversationId,'claim',second,true)).status,403);
  assert.equal((await action(v.conversationId,'claim',admin,true)).status,200);
  assert.equal((await action(v.conversationId,'release',admin)).status,200);
  assert.equal((await action(v.conversationId,'claim',second)).status,200);
  assert.equal((await action(v.conversationId,'return-to-bot',second)).status,200);
  assert.equal((await action(v.conversationId,'claim')).status,200);
  await post(`/api/conversations/${v.conversationId}/notes`,first).send({clientNoteId:randomUUID(),body:'Ghi chú không đổi trạng thái'}).expect(201);
  assert.equal((await action(v.conversationId,'close')).status,200);
  const {entries,hasMore}=(await get(path,second).expect(200)).body;
  assert.equal(hasMore,false);
  assert.deepEqual(entries.map((entry:any)=>entry.action),['CLOSE','CLAIM','RETURN_TO_BOT','CLAIM','RELEASE','TAKEOVER','CLAIM','REQUEST_HANDOFF']);
  const ordered=[...entries].reverse();
  assert.equal(ordered[0].actorType,'VISITOR');assert.match(ordered[0].actorName,/Khách/);
  assert.equal(ordered[0].previousState.mode,'BOT');assert.equal(ordered[0].nextState.mode,'WAITING_HUMAN');
  assert.equal(ordered[1].actorName,'Nhân viên A');assert.equal(ordered[1].actorUserId,ordered[1].nextState.assignedUserId);
  assert.equal(ordered[2].actorName,'Quản trị');assert.equal(ordered[2].actorType,'STAFF');
  assert.equal(ordered[2].previousState.assignedName,'Nhân viên A');assert.equal(ordered[2].nextState.assignedName,'Quản trị');
  assert.equal(ordered[3].nextState.assignedUserId,null);assert.equal(ordered.at(-1).nextState.status,'CLOSED');
  for(let i=0;i<ordered.length;i++){
    assert.equal(ordered[i].conversationId,v.conversationId);assert.equal(ordered[i].stateVersion,i+1);
    assert.ok(Number.isFinite(Date.parse(ordered[i].createdAt)));
    if(i)assert.deepEqual(ordered[i].previousState,ordered[i-1].nextState);
  }
  const older=(await get(`${path}?before=${entries[3].id}`,first).expect(200)).body;
  assert.deepEqual(older.entries.map((entry:any)=>entry.id),entries.slice(4).map((entry:any)=>entry.id));
  const auditId=entries[0].id;
  await assert.rejects(db('audit_events').where({id:auditId}).update({details:{}}),/permission denied/);
  await assert.rejects(db('audit_events').where({id:auditId}).delete(),/permission denied/);
});

test('status history paginates with stable IDs and stays isolated to each conversation',async()=>{
  const a=await visitor(),b=await visitor(),created=[];
  const {recordStatusChange}=await import('../src/modules/conversations/status-history.service');
  const bot={status:'OPEN',mode:'BOT',assignedUserId:null,assignedName:null} as const;
  const waiting={...bot,mode:'WAITING_HUMAN'} as const;
  // Seed a long history without consuming workflow rate limits.
  await owner.transaction(async trx=>{
    for(let i=1;i<=57;i++)created.push(await recordStatusChange(trx,a.conversationId,i%2?bot:waiting,i%2?waiting:bot,i,{action:i%2?'AI_HANDOFF':'RETURN_TO_BOT',actorType:'SYSTEM',actorName:'Hệ thống'}));
    await recordStatusChange(trx,b.conversationId,bot,waiting,1,{action:'AI_HANDOFF',actorType:'BOT',actorName:'AI chatbot'});
  });
  const path=`/api/conversations/${a.conversationId}/status-history`;
  const firstPage=(await get(path,first).expect(200)).body;
  assert.equal(firstPage.entries.length,50);assert.equal(firstPage.hasMore,true);
  const cursor=firstPage.entries.at(-1).id;
  const lastPage=(await get(`${path}?before=${cursor}`,first).expect(200)).body;
  assert.equal(lastPage.entries.length,7);assert.equal(lastPage.hasMore,false);
  assert.deepEqual([...firstPage.entries,...lastPage.entries].map((entry:any)=>entry.id),created.reverse().map(entry=>entry.id));
});

test('failed state transaction rolls back the conversation, audit history, AI cancellation and stream events together',async()=>{
  const v=await visitor();await send(v.token,'Công việc AI đang chờ').expect(201);
  const before=await owner('conversations').where({id:v.conversationId}).first();
  const clock=await owner('chat_event_clock').where({id:1}).first();
  const {updateState}=await import('../src/modules/conversations/conversations.service');
  await assert.rejects(owner.transaction(async trx=>{
    const c=await trx('conversations').where({id:v.conversationId}).forUpdate().first();
    await updateState(trx,c,{status:'CLOSED',closed_at:new Date()},{action:'VISITOR_CLOSE',actorType:'VISITOR',actorName:'Khách thử nghiệm'});
    throw new Error('Abort state transaction');
  }),/Abort state transaction/);
  assert.deepEqual(await owner('conversations').where({id:v.conversationId}).first(),before);
  assert.deepEqual(await owner('chat_event_clock').where({id:1}).first(),clock);
  assert.equal((await owner('ai_jobs').where({conversation_id:v.conversationId}).first()).state,'PENDING');
  assert.equal((await owner('conversation_events').where({conversation_id:v.conversationId,type:'status-history.created'})).length,0);
  assert.deepEqual((await get(`/api/conversations/${v.conversationId}/status-history`,first).expect(200)).body.entries,[]);
  await drain();
});

test('visitor, chatbot and automatic failure transitions publish history only to staff streams',async()=>{
  const v=await visitor();
  const cursor=String((await owner('chat_event_clock').where({id:1}).first()).cursor);
  await send(v.token,'nv').expect(201);await runNext();
  const firstEntry=(await get(`/api/conversations/${v.conversationId}/status-history`,first).expect(200)).body.entries[0];
  assert.equal(firstEntry.action,'AI_HANDOFF');assert.equal(firstEntry.actorType,'BOT');assert.ok(firstEntry.reason);
  await post('/api/widget/close',v.token).send({}).expect(200);
  await post('/api/widget/close',v.token).send({}).expect(200);
  await send(v.token,'Không gửi được').expect(409);
  const entries=(await get(`/api/conversations/${v.conversationId}/status-history`,first).expect(200)).body.entries;
  assert.deepEqual(entries.map((entry:any)=>entry.action),['VISITOR_CLOSE','AI_HANDOFF']);
  for(const [path,token,isStaff] of [['/api/widget/events',v.token,false],['/api/conversations/events',second,true]] as const){
    const abort=new AbortController(),events:StreamEvent[]=[];
    const response=await fetch(base+path,{headers:{Authorization:`Bearer ${token}`,'Last-Event-ID':cursor},signal:abort.signal});
    const done=readEventStream(response,event=>{events.push(event);if(isStaff?event.event==='status-history.created'&&JSON.parse(event.data).entry.action==='VISITOR_CLOSE':event.event==='conversation.updated'&&JSON.parse(event.data).conversation.status==='CLOSED')abort.abort();}).catch(error=>{if(!abort.signal.aborted)throw error;});
    const timeout=setTimeout(()=>abort.abort(),3000);await done;clearTimeout(timeout);
    assert.equal(events.some(event=>event.event==='status-history.created'),isStaff);
    if(isStaff)assert.deepEqual(events.filter(event=>event.event==='status-history.created').map(event=>JSON.parse(event.data).entry.id),entries.map((entry:any)=>entry.id).reverse());
    else assert.equal(JSON.stringify(events).includes('previousState'),false);
  }
  const failed=await visitor();await send(failed.token,'Lỗi AI').expect(201);
  const fail=async():Promise<AiResponse>=>{throw new Error('Unavailable');};
  for(let i=0;i<3;i++){await owner('ai_jobs').where({state:'PENDING'}).update({next_attempt_at:owner.raw("clock_timestamp() - interval '1 second'")});assert.equal(await runNext(fail),true);}
  const fallback=(await get(`/api/conversations/${failed.conversationId}/status-history`,first).expect(200)).body.entries;
  assert.equal(fallback.length,1);assert.equal(fallback[0].action,'AI_UNAVAILABLE');assert.equal(fallback[0].actorType,'SYSTEM');
  assert.equal(fallback[0].nextState.mode,'WAITING_HUMAN');
});

test('simultaneous claims have one owner; only owner can reply or release, colleagues can add notes',async()=>{
  const v=await visitor();await send(v.token,'Cần hỗ trợ').expect(201);
  await post('/api/widget/handoff',v.token).send({}).expect(200);
  const c=await state(v.conversationId);
  const results=await Promise.all([first,second].map(token=>post(`/api/conversations/${v.conversationId}/claim`,token).send({expectedVersion:c.stateVersion})));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const winner=results[0]!.status===200?first:second,loser=winner===first?second:first;
  await post(`/api/conversations/${v.conversationId}/messages`,loser).send({clientMessageId:randomUUID(),body:'Trả lời trái quyền'}).expect(409);
  await post(`/api/conversations/${v.conversationId}/notes`,loser).send({clientNoteId:randomUUID(),body:'Ghi chú từ đồng nghiệp'}).expect(201);
  assert.equal((await action(v.conversationId,'release',loser)).status,409);
  assert.equal((await state(v.conversationId)).mode,'HUMAN');
  const messageId=randomUUID();
  await post(`/api/conversations/${v.conversationId}/messages`,winner).send({clientMessageId:messageId,body:'Tôi đang hỗ trợ bạn'}).expect(201);
  const released=await action(v.conversationId,'release',winner);assert.equal(released.status,200);assert.equal(released.body.conversation.assignedUserId,null);
  // A committed message retry remains safe even after ownership is released.
  await post(`/api/conversations/${v.conversationId}/messages`,winner).send({clientMessageId:messageId,body:'Tôi đang hỗ trợ bạn'}).expect(200);
  assert.equal((await action(v.conversationId,'claim',loser)).status,200);
});

test('accepted inbox includes open conversations assigned to any staff and follows workflow changes',async()=>{
  const marker=`accepted-${randomUUID()}`;
  const fixtures=[];
  for(let i=0;i<5;i++){
    const v=await visitor();
    await send(v.token,marker).expect(201);
    await post('/api/widget/handoff',v.token).send({}).expect(200);
    fixtures.push(v);
  }
  const [a,b,,bot,closed]=fixtures;
  assert.equal((await action(a!.conversationId,'claim',first)).status,200);
  assert.equal((await action(b!.conversationId,'claim',second)).status,200);
  assert.equal((await action(bot!.conversationId,'claim',first)).status,200);
  assert.equal((await action(bot!.conversationId,'return-to-bot',first)).status,200);
  assert.equal((await action(closed!.conversationId,'claim',first)).status,200);
  assert.equal((await action(closed!.conversationId,'close',first)).status,200);
  const url=`/api/conversations?q=${marker}&view=accepted`;
  for(const token of [first,second,admin]){
    const inbox=(await get(url,token).expect(200)).body;
    assert.deepEqual(inbox.conversations.map((c:any)=>c.id).sort(),[a!.conversationId,b!.conversationId].sort());
    assert.equal(inbox.total,2);assert.equal(inbox.counts.accepted,2);
    assert.equal(inbox.counts.waiting,1);assert.equal(inbox.counts.bot,1);assert.equal(inbox.counts.closed,1);
  }
  const mine=(await get(`/api/conversations?q=${marker}&view=mine`,first).expect(200)).body;
  assert.deepEqual(mine.conversations.map((c:any)=>c.id),[a!.conversationId]);
  assert.equal((await action(a!.conversationId,'release',first)).status,200);
  const released=(await get(url,first).expect(200)).body;
  assert.deepEqual(released.conversations.map((c:any)=>c.id),[b!.conversationId]);
  assert.equal(released.counts.accepted,1);assert.equal(released.counts.waiting,2);
  assert.equal((await action(b!.conversationId,'close',second)).status,200);
  const empty=(await get(url,first).expect(200)).body;
  assert.equal(empty.total,0);assert.equal(empty.counts.accepted,0);assert.deepEqual(empty.conversations,[]);
});

test('takeover discards an in-flight AI response, including after return to bot',async()=>{
  const v=await visitor();await send(v.token,'Tin đang xử lý').expect(201);
  let release!:()=>void, started!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve),ready=new Promise<void>(resolve=>started=resolve);
  const running=runNext(async()=>{started();await gate;return reply;});await ready;
  try {
    assert.equal((await action(v.conversationId,'claim')).status,200);
    assert.equal((await action(v.conversationId,'return-to-bot')).status,200);
  } finally {release();}
  await running;
  let snapshot=(await get('/api/widget/conversation',v.token).expect(200)).body;
  assert.equal(snapshot.messages.length,1);assert.equal(snapshot.conversation.botPending,false);
  await send(v.token,'Tin sau khi trả bot').expect(201);await runNext();
  snapshot=(await get('/api/widget/conversation',v.token).expect(200)).body;
  assert.equal(snapshot.messages.length,3);assert.equal(snapshot.messages[2].senderType,'BOT');
});

test('ADMIN explicitly takes over; agent cannot force; close differs from return-to-bot',async()=>{
  const v=await visitor();await send(v.token,'Cần nhân viên').expect(201);
  assert.equal((await action(v.conversationId,'claim')).status,200);
  assert.equal((await action(v.conversationId,'claim',second,true)).status,403);
  assert.equal((await action(v.conversationId,'claim',admin)).status,409);
  assert.equal((await action(v.conversationId,'claim',admin,true)).status,200);
  const close=await action(v.conversationId,'close',admin);assert.equal(close.status,200);assert.equal(close.body.conversation.status,'CLOSED');assert.ok(close.body.conversation.closedAt);
  await send(v.token,'Không được gửi vào hội thoại đóng').expect(409);
  await post('/api/widget/handoff',v.token).send({}).expect(409);
  const closed=(await get('/api/conversations?view=closed',admin).expect(200)).body;
  assert.ok(closed.conversations.some((c:any)=>c.id===v.conversationId));
  await drain();assert.equal((await get('/api/widget/conversation',v.token)).body.messages.length,1);
});

test('internal notes are idempotent, separate from messages and absent from visitor REST/SSE replay',async()=>{
  const v=await visitor();await send(v.token,'Hỗ trợ ghi chú').expect(201);
  assert.equal((await action(v.conversationId,'claim')).status,200);
  const noteId=randomUUID(),secret='Ghi chú tuyệt đối chỉ dành cho đội ngũ';
  const cursor=String((await owner('chat_event_clock').where({id:1}).first()).cursor);
  const note=await post(`/api/conversations/${v.conversationId}/notes`,first).send({clientNoteId:noteId,body:secret}).expect(201);
  await post(`/api/conversations/${v.conversationId}/notes`,first).send({clientNoteId:noteId,body:secret}).expect(200);
  await post(`/api/conversations/${v.conversationId}/notes`,first).send({clientNoteId:noteId,body:'Khác'}).expect(409);
  assert.equal((await get(`/api/conversations/${v.conversationId}/notes`,second).expect(200)).body.notes[0].id,note.body.note.id);
  await get(`/api/conversations/${v.conversationId}/notes`,v.token).expect(401);
  await get('/api/widget/notes',v.token).expect(404);
  const widget=(await get('/api/widget/conversation',v.token).expect(200)).body;
  assert.equal(JSON.stringify(widget).includes(secret),false);assert.equal(widget.messages.length,1);
  await send(v.token,'Sau ghi chú').expect(201);
  for(const [path,token,isStaff] of [['/api/widget/events',v.token,false],['/api/conversations/events',second,true]] as const) {
    const abort=new AbortController(),events:StreamEvent[]=[];
    const response=await fetch(base+path,{headers:{Authorization:`Bearer ${token}`,'Last-Event-ID':cursor},signal:abort.signal});
    const done=readEventStream(response,event=>{events.push(event);if(event.event==='message.created')abort.abort();}).catch(error=>{if(!abort.signal.aborted)throw error;});
    const timeout=setTimeout(()=>abort.abort(),3000);await done;clearTimeout(timeout);
    assert.ok(events.some(event=>event.event==='message.created'));
    assert.equal(events.some(event=>event.event==='note.created'),isStaff);
    if(!isStaff){assert.equal(JSON.stringify(events).includes(secret),false);assert.equal(JSON.stringify(events).includes('handoffReason'),false);}
  }
});

test('staff can add notes without claiming or taking over an open conversation',async()=>{
  const v=await visitor();await send(v.token,'Ghi chú không cần nhận hội thoại').expect(201);
  const notesPath=`/api/conversations/${v.conversationId}/notes`;
  const note=(body:string,token=second)=>post(notesPath,token).send({clientNoteId:randomUUID(),body});
  await post(notesPath).send({clientNoteId:randomUUID(),body:'Chưa đăng nhập'}).expect(401);
  await note('Không phải tài khoản nội bộ',v.token).expect(401);
  for(const mode of ['BOT','WAITING_HUMAN','HUMAN']){
    if(mode==='WAITING_HUMAN')await post('/api/widget/handoff',v.token).send({}).expect(200);
    if(mode==='HUMAN')assert.equal((await action(v.conversationId,'claim',first)).status,200);
    const before=await state(v.conversationId);
    assert.equal(before.mode,mode);
    const created=await note(`Ghi chú khi ${mode}`).expect(201);
    assert.equal(created.body.note.authorName,'Nhân viên B');
    assert.deepEqual(await state(v.conversationId),before);
    await post(`/api/conversations/${v.conversationId}/messages`,second).send({clientMessageId:randomUUID(),body:'Không được trả lời khi chưa nhận'}).expect(409);
  }
  assert.equal((await get(notesPath,second).expect(200)).body.notes.length,3);
  assert.equal((await action(v.conversationId,'close',first)).status,200);
  await note('Hội thoại đã đóng').expect(409);
});

test('expired job lease recovers on restart and concurrent workers publish once',async()=>{
  const v=await visitor();await send(v.token,'Khôi phục sau restart').expect(201);
  await owner('ai_jobs').where({conversation_id:v.conversationId}).update({state:'PROCESSING',lease_token:randomUUID(),lease_until:new Date(Date.now()-1000)});
  await Promise.all([runNext(),runNext(),runNext()]);
  const rows=await owner('messages').where({conversation_id:v.conversationId});assert.equal(rows.length,2);assert.equal(rows.filter(m=>m.sender_type==='BOT').length,1);
});

test('AI failures retry and move conversation to the shared human queue',async()=>{
  const v=await visitor();await send(v.token,'Giả lập lỗi AI').expect(201);
  const fail=async():Promise<AiResponse>=>{throw new Error('Simulated upstream failure');};
  for(let i=0;i<3;i++){await owner('ai_jobs').where({state:'PENDING'}).update({next_attempt_at:owner.raw("clock_timestamp() - interval '1 second'")});assert.equal(await runNext(fail),true);}
  const c=await state(v.conversationId);assert.equal(c.mode,'WAITING_HUMAN');assert.equal(c.botPending,false);assert.match(c.handoffReason,/AI/);
});

test('visitor can close BOT, waiting and human conversations; retries do not duplicate closure events',async()=>{
  for(const mode of ['BOT','WAITING_HUMAN','HUMAN']) {
    const v=await visitor();await send(v.token,'Tôi muốn kết thúc cuộc trò chuyện').expect(201);
    if(mode==='WAITING_HUMAN')await post('/api/widget/handoff',v.token).send({}).expect(200);
    if(mode==='HUMAN')assert.equal((await action(v.conversationId,'claim')).status,200);
    const before=await state(v.conversationId);
    const closed=(await post('/api/widget/close',v.token).send({}).expect(200)).body.conversation;
    assert.equal(closed.status,'CLOSED');assert.ok(closed.closedAt);assert.equal(closed.botPending,false);
    assert.equal(closed.revision,before.revision+1);assert.equal('assignedUserId' in closed,false);
    const retry=(await post('/api/widget/close',v.token).send({}).expect(200)).body.conversation;
    assert.equal(retry.revision,closed.revision);assert.equal(retry.closedAt,closed.closedAt);
    assert.equal((await owner('audit_events').where({action:'CONVERSATION_CLOSED_BY_VISITOR',target_id:v.conversationId})).length,1);
    await send(v.token,'Tin mới sau kết thúc').expect(409);
    await post('/api/widget/handoff',v.token).send({}).expect(409);
    await post(`/api/conversations/${v.conversationId}/messages`,first).send({clientMessageId:randomUUID(),body:'Phản hồi sau kết thúc'}).expect(409);
    assert.equal(await runNext(),false);
  }
});

test('visitor closure is scoped to the session and rejects missing or expired tokens',async()=>{
  const own=await visitor(),other=await visitor();
  await post('/api/widget/close').send({}).expect(401);
  await post('/api/widget/close',first).send({}).expect(401);
  await request(server).post('/api/widget/close').auth(own.token,{type:'bearer'}).send({}).expect(403);
  await post('/api/widget/close',own.token).send({conversationId:other.conversationId}).expect(200);
  assert.equal((await state(own.conversationId)).status,'CLOSED');
  assert.equal((await state(other.conversationId)).status,'OPEN');
  const closed=(await get('/api/conversations?view=closed',first).expect(200)).body;
  assert.ok(closed.conversations.some((c:any)=>c.id===own.conversationId));
  const c=await owner('conversations').where({id:other.conversationId}).first();
  await owner('chat_visitors').where({id:c.visitor_id}).update({expires_at:new Date(Date.now()-1000)});
  await post('/api/widget/close',other.token).send({}).expect(401);
  assert.equal((await state(other.conversationId)).status,'OPEN');
});

test('visitor closure cancels an AI response already in flight',async()=>{
  const v=await visitor();await send(v.token,'AI chưa trả lời').expect(201);
  let release!:()=>void,started!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve),ready=new Promise<void>(resolve=>started=resolve);
  const running=runNext(async()=>{started();await gate;return reply;});await ready;
  try {await post('/api/widget/close',v.token).send({}).expect(200);} finally {release();}
  await running;
  const snapshot=(await get('/api/widget/conversation',v.token).expect(200)).body;
  assert.equal(snapshot.conversation.status,'CLOSED');assert.equal(snapshot.conversation.botPending,false);
  assert.equal(snapshot.messages.length,1);assert.equal((await owner('ai_jobs').where({conversation_id:v.conversationId}).first()).state,'CANCELED');
});

test('kt closes every visitor conversation mode atomically; concurrent retries close and save once',async()=>{
  for(const [mode,body] of [['BOT','kt'],['WAITING_HUMAN',' KT '],['HUMAN','Kt']]) {
    const v=await visitor();await send(v.token,'Tin trước khi kết thúc').expect(201);
    if(mode==='WAITING_HUMAN')await post('/api/widget/handoff',v.token).send({}).expect(200);
    if(mode==='HUMAN')assert.equal((await action(v.conversationId,'claim')).status,200);
    const before=await state(v.conversationId),clientMessageId=randomUUID();
    const results=await Promise.all([send(v.token,body!,clientMessageId),send(v.token,body!,clientMessageId)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,201]);
    assert.equal(results[0]!.body.message.id,results[1]!.body.message.id);
    for(const result of results) {
      assert.equal(result.body.conversation.status,'CLOSED');assert.equal(result.body.conversation.botPending,false);
      assert.equal('assignedUserId' in result.body.conversation,false);assert.equal('stateVersion' in result.body.conversation,false);
    }
    const snapshot=(await get('/api/widget/conversation',v.token).expect(200)).body;
    assert.equal(snapshot.conversation.status,'CLOSED');assert.ok(snapshot.conversation.closedAt);
    assert.equal(snapshot.messages.length,2);assert.equal(snapshot.messages[1].body,body!.trim());
    assert.equal((await state(v.conversationId)).stateVersion,before.stateVersion+1);
    assert.equal((await owner('ai_jobs').where({source_message_id:results[0]!.body.message.id})).length,0);
    const audits=await owner('audit_events').where({action:'CONVERSATION_CLOSED_BY_VISITOR',target_id:v.conversationId});
    assert.equal(audits.length,1);assert.equal(audits[0].details.source,'message');
    const updates=await owner('conversation_events').where({conversation_id:v.conversationId,type:'conversation.updated'});
    assert.equal(updates.filter(e=>e.payload.conversation.status==='CLOSED').length,1);
    await send(v.token,'Nhắn tiếp sau kết thúc').expect(409);
    assert.equal(await runNext(),false);
  }
});

test('kt only closes exact visitor commands; other text and staff replies remain ordinary messages',async()=>{
  const v=await visitor();
  for(const body of ['kt nhé','ticket','kthx']) {
    const result=await send(v.token,body).expect(201);assert.equal(result.body.conversation.status,'OPEN');
  }
  await drain();assert.equal((await state(v.conversationId)).status,'OPEN');
  assert.equal((await action(v.conversationId,'claim')).status,200);
  await post(`/api/conversations/${v.conversationId}/messages`,first).send({clientMessageId:randomUUID(),body:'kt'}).expect(201);
  assert.equal((await state(v.conversationId)).status,'OPEN');
});

test('kt cancels an in-flight AI reply and publishes closure plus command to the live visitor stream',async()=>{
  const v=await visitor();await send(v.token,'Đợi AI phản hồi').expect(201);
  let release!:()=>void,started!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve),ready=new Promise<void>(resolve=>started=resolve);
  const running=runNext(async()=>{started();await gate;return reply;});await ready;
  const cursor=String((await owner('chat_event_clock').where({id:1}).first()).cursor);
  const abort=new AbortController(),events:StreamEvent[]=[];
  const response=await fetch(base+'/api/widget/events',{headers:{Authorization:`Bearer ${v.token}`,'Last-Event-ID':cursor},signal:abort.signal});
  assert.equal(response.status,200);
  const stream=readEventStream(response,event=>{events.push(event);if(event.event==='message.created')abort.abort();}).catch(error=>{if(!abort.signal.aborted)throw error;});
  const timeout=setTimeout(()=>abort.abort(),5000);
  try {
    await send(v.token,'kt').expect(201);release();await running;await stream;
    const closed=events.find(event=>event.event==='conversation.updated'),command=events.find(event=>event.event==='message.created');
    assert.ok(closed);assert.ok(command);
    assert.equal(JSON.parse(closed.data).conversation.status,'CLOSED');
    assert.equal(JSON.parse(command.data).message.body,'kt');assert.equal(JSON.parse(command.data).conversation.status,'CLOSED');
    assert.equal(JSON.stringify(events).includes('stateVersion'),false);
    const snapshot=(await get('/api/widget/conversation',v.token).expect(200)).body;
    assert.deepEqual(snapshot.messages.map((m:any)=>m.senderType),['VISITOR','VISITOR']);
    assert.equal(snapshot.conversation.status,'CLOSED');assert.equal(snapshot.conversation.botPending,false);
  }finally{release();abort.abort();clearTimeout(timeout);await running;await stream;}
});


test('staff booking sync saves one internal result per version and never sends a bot reply or takes ownership',async()=>{
 const config=(await import('../src/config/env')).env;
 const saved={pmsListingUrl:config.pmsListingUrl,pmsApiKey:config.pmsApiKey,pmsScopes:config.pmsScopes};
 const url='https://staff-sync.test/api/external/v1/listings/123';
 Object.assign(config,{pmsListingUrl:url,pmsApiKey:'staff-sync-fixture-key',pmsScopes:['reservations:read']});
 const v=await visitor();assert.equal((await action(v.conversationId,'claim',first)).status,200);
 await owner('pms_resources').insert({conversation_id:v.conversationId,listing_url:url,kind:'RESERVATION',resource_id:'sync-booking'});
 const fixture=mock.method(globalThis,'fetch',async(input)=>{
  assert.equal(String(input),url+'/reservations/sync-booking');
  return Response.json({data:{id:'sync-booking',status:'CONFIRMED',version:2,guestCount:9,arrivalTime:'20:00',totalPrice:4200000,balanceDue:0}});
 });
 try{
  await post(`/api/conversations/${v.conversationId}/booking-sync`,second).send({}).expect(409);
  assert.equal(fixture.mock.callCount(),0);
  const one=await post(`/api/conversations/${v.conversationId}/booking-sync`,first).send({}).expect(200);
  assert.equal(one.body.changed,1);assert.equal(one.body.bookings[0].guestCount,9);
  const two=await post(`/api/conversations/${v.conversationId}/booking-sync`,first).send({}).expect(200);
  assert.equal(two.body.changed,0);
  const notes=await owner('internal_notes').where({conversation_id:v.conversationId});
  assert.equal(notes.length,1);assert.equal(notes[0].author_user_id,null);assert.match(notes[0].body,/TT-2/);
  const c=await state(v.conversationId,first);assert.equal(c.mode,'HUMAN');
  assert.equal((await owner('messages').where({conversation_id:v.conversationId,sender_type:'BOT'})).length,0);
 }finally{fixture.mock.restore();Object.assign(config,saved);}
});
