import { installAiFixture } from './helpers/ai-fixture';
import { assertTestDatabase, migrateTestDatabase } from './helpers/test-database';
import {after,before,beforeEach,test,mock} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import request from 'supertest';
import bcrypt from 'bcrypt';
import knex,{type Knex} from 'knex';
import {DEFAULT_CHATBOT_SETTINGS,workingStatus} from '../src/modules/chatbot-settings/contracts';
import {readEventStream,type StreamEvent} from '../client/chat-client';
let db:Knex,owner:Knex,server:Server,base:string,admin:string,agent:string;
let expire:typeof import('../src/modules/chatbot-settings/trials.service').expireTrials;
let runNext:typeof import('../src/modules/conversations/ai-worker').runNextAiJob;
let closeStreams:()=>void;
const headers={'X-Requested-With':'chat'};
const workspaceTables='chatbot_document_versions, chatbot_documents, chatbot_assets, chatbot_trials, chatbot_settings_history, chatbot_settings, ai_jobs, internal_notes, conversation_events, messages, conversations, chat_visitors, audit_events, auth_rate_limits';
const tables=workspaceTables+', user_avatars, account_verifications, auth_sessions, users';
const get=(path:string,token?:string)=>{const r=request(server).get(path);return token?r.auth(token,{type:'bearer'}):r;};
const post=(path:string,body:object={},token=admin)=>request(server).post(path).set(headers).auth(token,{type:'bearer'}).send(body);
const snapshot=async(prefix='/api/admin/chatbot')=>(await get(prefix+'/settings',admin).expect(200)).body;
const save=async(settings:object,prefix='/api/admin/chatbot')=>{const current=await snapshot(prefix);return (await request(server).put(prefix+'/settings').set(headers).auth(admin,{type:'bearer'}).send({expectedRevision:current.revision,settings}).expect(200)).body;};
const trial=async(name='Phiên thử')=>(await post('/api/admin/chatbot/trials',{name}).expect(201)).body.trial;
const session=async(id?:string)=>(await post((id?'/api/trials/'+id:'/api')+'/widget/sessions',{},'').expect(201)).body;
const send=(visitor:{token:string},body:string,id?:string)=>post((id?'/api/trials/'+id:'/api')+'/widget/messages',{clientMessageId:randomUUID(),body},visitor.token);
const createDocument=async(title:string,content:string,prefix='/api/admin/chatbot',category='general',assets:unknown[]=[])=> (await post(prefix+'/documents',{category,title,content,assets}).expect(201)).body.document;
async function stream(path:string,token:string,cursor:string){
 const abort=new AbortController(),events:StreamEvent[]=[];
 const response=await fetch(base+path,{headers:{Authorization:`Bearer ${token}`,'Last-Event-ID':cursor},signal:abort.signal});assert.equal(response.status,200);
 let notify:()=>void=()=>{};const done=readEventStream(response,event=>{events.push(event);notify();}).catch(error=>{if(!abort.signal.aborted)throw error;});
 return {events,async waitFor(type:string){const until=Date.now()+5000;while(Date.now()<until){const event=events.find(e=>e.event===type);if(event)return event;await new Promise<void>(resolve=>{const timer=setTimeout(resolve,40);notify=()=>{clearTimeout(timer);resolve();};});}throw new Error('Missing SSE '+type);},async close(){abort.abort();await done;}};
}
let aiFixture: ReturnType<typeof installAiFixture>;
before(async()=>{
  process.env.API_KEY='test-api-key'; process.env.AI_MODEL='test-model'; aiFixture=installAiFixture();
 process.env.NODE_ENV='test';const config=await import('../src/config/db');assertTestDatabase(config.connection.database);db=config.db;
 owner=knex({client:'pg',connection:{...config.connection,user:process.env.DB_MIGRATION_USER,password:process.env.DB_MIGRATION_PASSWORD}});assertTestDatabase((await owner.raw('SELECT current_database() AS name')).rows[0].name);await migrateTestDatabase(owner);await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
 const hash=await bcrypt.hash('Work@12345',12);
 await owner('users').insert([{code:'8000',full_name:'Admin cấu hình',role:'ADMIN',email:'admin@workspace.test',phone:'+84980000000',password_hash:hash},{code:'8001',full_name:'Nhân viên',role:'AGENT',email:'agent@workspace.test',phone:'+84980000001',password_hash:hash}]);
 server=(await import('../src/app')).createApp().listen(0,'127.0.0.1');await new Promise<void>((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
 admin=(await post('/api/auth/login',{identifier:'8000',password:'Work@12345'},'').expect(200)).body.accessToken;
 agent=(await post('/api/auth/login',{identifier:'8001',password:'Work@12345'},'').expect(200)).body.accessToken;
 expire=(await import('../src/modules/chatbot-settings/trials.service')).expireTrials;runNext=(await import('../src/modules/conversations/ai-worker')).runNextAiJob;closeStreams=(await import('../src/modules/conversations/events')).closeChatStreams;
});
beforeEach(async()=>{closeStreams();await owner.raw(`TRUNCATE ${workspaceTables} RESTART IDENTITY CASCADE`);});
after(async()=>{
  aiFixture?.restore();closeStreams?.();if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));if(owner){await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);await owner.destroy();}if(db)await db.destroy();});

test('Vietnam hours have start-inclusive/end-exclusive boundaries, overnight shifts and no timezone setting',async()=>{
 const settings=structuredClone(DEFAULT_CHATBOT_SETTINGS);settings.workingHours.forEach(s=>{s.enabled=s.day===1;s.start='09:00';s.end='17:00';});
 const before=workingStatus(settings,new Date('2026-11-09T01:59:00Z'));assert.equal(before.isOpen,false);assert.equal(before.nextShiftAt,'2026-11-09T02:00:00.000Z');
 assert.equal(workingStatus(settings,new Date('2026-11-09T02:00:00Z')).isOpen,true);
 assert.equal(workingStatus(settings,new Date('2026-11-09T10:00:00Z')).nextShiftAt,'2026-11-16T02:00:00.000Z');
 settings.workingHours.forEach(s=>{s.enabled=s.day===5;s.start='22:00';s.end='06:00';});
 assert.equal(workingStatus(settings,new Date('2026-11-13T18:00:00Z')).isOpen,true);assert.equal(workingStatus(settings,new Date('2026-11-13T23:00:00Z')).isOpen,false);
 settings.workingHours.forEach(s=>s.enabled=false);assert.equal(workingStatus(settings).nextShiftAt,null);
 await save(settings);await request(server).put('/api/admin/chatbot/settings').set(headers).auth(admin,{type:'bearer'}).send({expectedRevision:1,settings:{...settings,timezone:'UTC'}}).expect(400);
 const invalid=structuredClone(settings);invalid.workingHours[1]!.day=invalid.workingHours[0]!.day;await request(server).put('/api/admin/chatbot/settings').set(headers).auth(admin,{type:'bearer'}).send({expectedRevision:1,settings:invalid}).expect(400);
});
test('documents use four fixed categories, keep old versions on errors and restore as a new version',async()=>{
 const doc=await createDocument('Deluxe','Thông tin phòng',undefined,'rooms');
 await createDocument('Đơn vị','Thông tin chung');await createDocument('Quy định','Không hút thuốc',undefined,'policies');await createDocument('Tình huống','Liên hệ lễ tân',undefined,'handling');
 await post('/api/admin/chatbot/documents',{category:'custom',title:'Không hợp lệ',content:'x',assets:[]}).expect(400);
 await post('/api/admin/chatbot/documents',{category:'general',title:'Không quyền',content:'x',assets:[]},agent).expect(403);
 const updated=(await request(server).put('/api/admin/chatbot/documents/'+doc.id).set(headers).auth(admin,{type:'bearer'}).send({title:'Deluxe mới',content:'Nội dung mới',assets:[],expectedRevision:1}).expect(200)).body.document;
 await request(server).put('/api/admin/chatbot/documents/'+doc.id).set(headers).auth(admin,{type:'bearer'}).send({title:'',content:'',assets:[],expectedRevision:2}).expect(400);
 await request(server).put('/api/admin/chatbot/documents/'+doc.id).set(headers).auth(admin,{type:'bearer'}).send({title:'Ghi đè',content:'x',assets:[],expectedRevision:1}).expect(409);
 const history=(await get('/api/admin/chatbot/documents/'+doc.id+'/history',admin).expect(200)).body.versions;assert.equal(history.length,2);
 const restored=(await post('/api/admin/chatbot/documents/'+doc.id+'/restore',{expectedRevision:updated.revision,versionId:history[1].versionId}).expect(200)).body.document;
 assert.equal(restored.title,'Deluxe');assert.equal(restored.revision,3);assert.equal((await get('/api/admin/chatbot/documents',admin)).body.documents.length,4);
});
test('assets are private, validated and copied immutably with room snapshots',async()=>{
 const file=Buffer.from('Tài liệu phòng');
 const uploaded=await request(server).post('/api/admin/chatbot/documents/assets').set(headers).set('Content-Type','application/octet-stream').set('X-File-Name',encodeURIComponent('thông tin.txt')).set('X-File-Type','text/plain').auth(admin,{type:'bearer'}).send(file).expect(201);
 const asset=uploaded.body.asset;await createDocument('Phòng Suite','Mô tả',undefined,'rooms',[asset]);
 await get('/api/admin/chatbot/documents/assets/'+asset.id).expect(401);await get('/api/admin/chatbot/documents/assets/'+asset.id,agent).expect(403);
 const downloaded=await get('/api/admin/chatbot/documents/assets/'+asset.id,admin).expect(200);assert.match(downloaded.headers['content-disposition'],/attachment/);
 const t=await trial();const docs=(await get('/api/admin/chatbot/trials/'+t.id+'/documents',admin).expect(200)).body.documents;assert.equal(docs[0].assets[0].id,asset.id);
 await request(server).post('/api/admin/chatbot/documents/assets').set(headers).set('Content-Type','application/octet-stream').set('X-File-Type','image/png').auth(admin,{type:'bearer'}).send(Buffer.from('<svg onload=alert(1)>')).expect(400);
});
test('trials snapshot settings, hours and documents without synchronization in either direction',async()=>{
 const current=await snapshot();await save({...current.settings,name:'Bản thật đầu tiên'});const liveDoc=await createDocument('Thông tin','Nội dung ban đầu');
 const t=await trial('Kiểm tra bản sao'),prefix='/api/admin/chatbot/trials/'+t.id;
 const copy=await snapshot(prefix);assert.equal(copy.settings.name,'Bản thật đầu tiên');assert.deepEqual(copy.settings.workingHours,current.settings.workingHours);
 await save({...current.settings,name:'Bản thật đã đổi'});
 await request(server).put('/api/admin/chatbot/documents/'+liveDoc.id).set(headers).auth(admin,{type:'bearer'}).send({title:'Thông tin',content:'Đã đổi ở ngoài',assets:[],expectedRevision:1}).expect(200);
 assert.equal((await snapshot(prefix)).settings.name,'Bản thật đầu tiên');assert.equal((await get(prefix+'/documents',admin)).body.documents[0].content,'Nội dung ban đầu');
 await save({...copy.settings,name:'Chỉ trong phiên'},prefix);await createDocument('Chỉ phiên','Nội dung riêng',prefix);
 assert.equal((await snapshot()).settings.name,'Bản thật đã đổi');assert.equal((await get('/api/admin/chatbot/documents',admin)).body.documents.length,1);
 await get(prefix+'/settings/history',agent).expect(403);await post(prefix+'/trials',{name:'Lồng phiên'}).expect(404);
 const publicData=(await get('/api/trials/'+t.id+'/settings').expect(200)).body;assert.equal(publicData.settings.name,'Chỉ trong phiên');assert.equal('createdBy' in publicData.trial,false);
});
test('trial widgets stay isolated and staff cannot view or manually handle trial conversations',async()=>{
 const a=await trial('A'),b=await trial('B'),va=await session(a.id),vb=await session(b.id),live=await session();
 await get('/api/widget/conversation',va.token).expect(401);await get('/api/trials/'+a.id+'/widget/conversation',live.token).expect(401);await get('/api/trials/'+b.id+'/widget/conversation',va.token).expect(401);
 const cursor=String((await owner('chat_event_clock').where({id:1}).first()).cursor),streamLive=await stream('/api/conversations/events',admin,cursor);
 try{await send(va,'Tin thử A',a.id).expect(201);await send(vb,'Tin thử B',b.id).expect(201);await send(live,'Tin đang vận hành').expect(201);await streamLive.waitFor('message.created');assert.equal(JSON.stringify(streamLive.events).includes('Tin thử'),false);}finally{await streamLive.close();}
 const list=(await get('/api/conversations',admin).expect(200)).body;assert.equal(list.total,1);assert.equal(list.conversations[0].id,live.conversationId);
 const before=await owner('conversations').where({id:va.conversationId}).first();
 for(const token of [admin,agent]){
  await get('/api/conversations?trial='+a.id,token).expect(400);
  await get('/api/conversations/events?trial='+a.id,token).expect(400);
  await get('/api/conversations/'+va.conversationId+'/messages',token).expect(404);
  await get('/api/conversations/'+va.conversationId+'/notes',token).expect(404);
  await get('/api/conversations/'+va.conversationId+'/status-history',token).expect(404);
  await post('/api/conversations/'+va.conversationId+'/messages',{clientMessageId:randomUUID(),body:'Không nhắn thủ công vào phiên chạy thử'},token).expect(404);
  await post('/api/conversations/'+va.conversationId+'/notes',{clientNoteId:randomUUID(),body:'Không ghi chú vào phiên chạy thử'},token).expect(404);
  for(const action of ['claim','release','return-to-bot','close'])await post('/api/conversations/'+va.conversationId+'/'+action,{expectedVersion:before.state_version,force:true},token).expect(404);
 }
 assert.deepEqual(await owner('conversations').where({id:va.conversationId}).first(),before);
 assert.equal((await owner('internal_notes').where({conversation_id:va.conversationId})).length,0);
 while(await runNext()){}
 const widget=(await get('/api/trials/'+a.id+'/widget/conversation',va.token).expect(200)).body;
 assert.equal(widget.conversation.mode,'BOT');assert.equal(widget.messages.length,2);assert.equal(widget.messages[1].senderType,'BOT');
});
test('applying checks both revisions and atomically replaces the live workspace, closes only that trial',async()=>{
 const initial=await snapshot();await save({...initial.settings,name:'Nguồn tạo phiên'});await createDocument('Bản gốc','Cũ');
 const a=await trial('Áp dụng'),b=await trial('Giữ nguyên'),prefix='/api/admin/chatbot/trials/'+a.id;
 const trialSnapshot=await snapshot(prefix);await save({...trialSnapshot.settings,name:'Được áp dụng'},prefix);await createDocument('Phòng mới','Dữ liệu thử',prefix,'rooms');
 const ready=await snapshot(prefix),live=await snapshot();
 await post(prefix+'/apply',{expectedRevision:ready.revision,expectedLiveRevision:live.revision-1}).expect(409);assert.equal((await snapshot()).settings.name,'Nguồn tạo phiên');assert.equal((await snapshot(prefix)).trial.status,'ACTIVE');
 const replies=await Promise.all([post(prefix+'/apply',{expectedRevision:ready.revision,expectedLiveRevision:live.revision}),post(prefix+'/apply',{expectedRevision:ready.revision,expectedLiveRevision:live.revision})]);assert.deepEqual(replies.map(r=>r.status).sort(),[200,410]);
 assert.equal((await snapshot()).settings.name,'Được áp dụng');assert.equal((await get('/api/admin/chatbot/documents',admin)).body.documents.length,2);
 await get('/api/trials/'+a.id+'/settings').expect(410);await post('/api/trials/'+a.id+'/widget/sessions',{},'').expect(410);assert.equal((await snapshot('/api/admin/chatbot/trials/'+b.id)).settings.name,'Nguồn tạo phiên');
 assert.equal((await owner('audit_events').where({action:'CHATBOT_TRIAL_APPLIED',target_id:a.id})).length,1);
});
test('real editor/widget access extends 30 days; list and background expiry do not keep trials alive',async()=>{
 const t=await trial(),old=new Date(Date.now()-10*86400000);await owner('chatbot_trials').where({id:t.id}).update({last_activity_at:old,expires_at:new Date(Date.now()+86400000)});
 await get('/api/admin/chatbot/trials',admin).expect(200);assert.equal(new Date((await owner('chatbot_trials').where({id:t.id}).first()).last_activity_at).getTime(),old.getTime());
 await snapshot('/api/admin/chatbot/trials/'+t.id);const touched=await owner('chatbot_trials').where({id:t.id}).first();assert.ok(new Date(touched.expires_at).getTime()>Date.now()+29*86400000);
 await expire();assert.equal(new Date((await owner('chatbot_trials').where({id:t.id}).first()).last_activity_at).getTime(),new Date(touched.last_activity_at).getTime());
});
test('expiry closes existing streams and discards in-flight AI without applying or deleting history',async()=>{
 const t=await trial(),v=await session(t.id);await send(v,'Đang xử lý',t.id).expect(201);
 let release!:()=>void,started!:()=>void;const gate=new Promise<void>(r=>release=r),ready=new Promise<void>(r=>started=r);const processing=runNext(async()=>{started();await gate;return {provider:'openai',action:'REPLY',text:'Không được xuất hiện'};});await ready;
 const cursor=String((await owner('chat_event_clock').where({id:1}).first()).cursor),events=await stream('/api/trials/'+t.id+'/widget/events',v.token,cursor);
 try{await owner('chatbot_trials').where({id:t.id}).update({expires_at:new Date(Date.now()-1000)});assert.equal(await expire(),1);await events.waitFor('trial.closed');release();await processing;
   assert.equal((await owner('messages').where({conversation_id:v.conversationId})).length,1);assert.equal((await owner('conversations').where({id:v.conversationId}).first()).status,'CLOSED');
   const row=await owner('chatbot_trials').where({id:t.id}).first();assert.equal(row.closed_reason,'EXPIRED');assert.equal(row.status,'CLOSED');assert.ok(row.closed_at);
   await get('/api/trials/'+t.id+'/settings').expect(410);await send(v,'Nhắn tiếp',t.id).expect(410);assert.equal(await expire(),0);
 }finally{release();await processing;await events.close();}
});
test('outside-hours handoff uses the schedule of the trial instead of the live schedule',async()=>{
 const t=await trial(),prefix='/api/admin/chatbot/trials/'+t.id,current=await snapshot(prefix),settings=structuredClone(current.settings);settings.workingHours.forEach((s:any)=>s.enabled=false);await save(settings,prefix);
 const v=await session(t.id);await send(v,'nv',t.id).expect(201);await runNext();const result=(await get('/api/trials/'+t.id+'/widget/conversation',v.token).expect(200)).body;
 assert.equal(result.conversation.mode,'WAITING_HUMAN');assert.equal(result.conversation.requestedOutsideHours,true);assert.match(result.messages.at(-1).body,/ngoài giờ trực/);
 assert.equal(workingStatus((await snapshot()).settings).isOpen,true);
});

test('outside-hours emergency handoff keeps contacts and does not promise when staff will respond', async () => {
 const t=await trial(),prefix='/api/admin/chatbot/trials/'+t.id,current=await snapshot(prefix),settings=structuredClone(current.settings);
 settings.workingHours.forEach((shift:any)=>shift.enabled=false);await save(settings,prefix);
 const v=await session(t.id);await send(v,'Có người bị thương, cần hỗ trợ ngay',t.id).expect(201);
 let calls=0;
 const fixture=mock.method(globalThis,'fetch',async(input,init)=>{
  assert.equal(String(input),'https://api.openai.com/v1/responses');calls++;
  const body=JSON.parse(String(init?.body));
  if(calls===1){
   assert.equal(body.tool_choice.name,'get_scenario');
   return Response.json({id:'emergency-selected',status:'completed',output:[{type:'function_call',call_id:'emergency-select',name:'get_scenario',arguments:JSON.stringify({scenario_id:'TH-1'})}]});
  }
  return Response.json({id:'emergency-support',status:'completed',output:[{type:'function_call',call_id:'emergency-handoff',name:'request_human_support',arguments:JSON.stringify({reason:'Khách báo có người bị thương'})}]});
 });
 try{
  assert.equal(await runNext(),true);
  const result=(await get('/api/trials/'+t.id+'/widget/conversation',v.token).expect(200)).body;
  assert.equal(result.conversation.mode,'WAITING_HUMAN');assert.equal(result.conversation.requestedOutsideHours,true);
  const reply=result.messages.at(-1).body;
  assert.match(reply,/0975945786.*0903096688/);assert.match(reply,/ngoài giờ trực/);
  assert.doesNotMatch(reply,/15 phút|một giờ|sáng hôm sau|sẽ tiếp quản.*từ/);
  assert.equal(calls,2);
 }finally{fixture.mock.restore();}
});
