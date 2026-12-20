import { assertTestDatabase } from './helpers/test-database';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import request from 'supertest';
import bcrypt from 'bcrypt';
import knex, { type Knex } from 'knex';
import { readEventStream, type StreamEvent } from '../client/chat-client';

let db: Knex, owner: Knex, server: Server, base: string;
let staffToken: string, adminToken: string, staffId: number;
let closeStreams: () => void;
const tables = 'chatbot_document_versions, chatbot_documents, chatbot_assets, chatbot_trials, chatbot_settings_history, chatbot_settings, ai_jobs, internal_notes, user_avatars, conversation_events, messages, conversations, chat_visitors, audit_events, auth_rate_limits, account_verifications, auth_sessions, users';
const headers = {'X-Requested-With':'chat'};
const post = (path: string, token?: string) => {
  const call = request(server).post(path).set(headers);
  return token ? call.auth(token,{type:'bearer'}) : call;
};
async function visitor() { return (await post('/api/widget/sessions').send({}).expect(201)).body as { token:string; conversationId:string; expiresAt:string; }; }
async function send(token: string, body: string, clientMessageId = randomUUID()) { return post('/api/widget/messages',token).send({body,clientMessageId}).expect(201); }
async function claim(id: string) {
  const conversation = await owner('conversations').where({id}).first();
  return post(`/api/conversations/${id}/claim`,staffToken).send({expectedVersion:conversation.state_version}).expect(200);
}
async function stream(path: string, token: string, cursor = '0') {
  const abort = new AbortController();
  const response = await fetch(base + path,{headers:{Authorization:`Bearer ${token}`,'Last-Event-ID':cursor},signal:abort.signal});
  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type') || '',/text\/event-stream/);
  const queue: StreamEvent[] = [];
  let changed: (()=>void) | undefined;
  const done = readEventStream(response,event=>{queue.push(event);changed?.();}).catch(error=>{if(!abort.signal.aborted)throw error;});
  return {
    async next(type: string) {
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) {
        const index = queue.findIndex(event=>event.event === type);
        if(index >= 0) return queue.splice(index,1)[0]!;
        await new Promise<void>(resolve=>{const timer=setTimeout(()=>{changed=undefined;resolve();},50);changed=()=>{clearTimeout(timer);changed=undefined;resolve();};});
      }
      throw new Error(`Timed out waiting for SSE ${type}`);
    },
    async close() { abort.abort(); await done; },
  };
}

before(async()=>{
  process.env.NODE_ENV='test';
  const config=await import('../src/config/db');
  assertTestDatabase(config.connection.database); db=config.db;
  owner=knex({client:'pg',connection:{...config.connection,user:process.env.DB_MIGRATION_USER,password:process.env.DB_MIGRATION_PASSWORD}});
  const database=await owner.raw('SELECT current_database() AS name'); assertTestDatabase(database.rows[0].name);
  await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
  const hash=await bcrypt.hash('Chat@12345',12);
  const [staff]=await owner('users').insert({code:'5001',email:'staff@chat.test',phone:'+84911111111',full_name:'CSKH nhắn tin',role:'AGENT',password_hash:hash}).returning('*'); staffId=staff.id;
  await owner('users').insert({code:'5000',email:'admin@chat.test',phone:'+84922222222',full_name:'Admin nhắn tin',role:'ADMIN',password_hash:hash});
  const app=(await import('../src/app')).createApp();
  closeStreams=(await import('../src/modules/conversations/events')).closeChatStreams;
  server=app.listen(0,'127.0.0.1'); await new Promise<void>((resolve,reject)=>{server.once('listening',()=>resolve());server.once('error',reject);});
  base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
  staffToken=(await post('/api/auth/login').send({identifier:'5001',password:'Chat@12345'}).expect(200)).body.accessToken;
  adminToken=(await post('/api/auth/login').send({identifier:'5000',password:'Chat@12345'}).expect(200)).body.accessToken;
});
after(async()=>{
  closeStreams?.();
  if(server) await new Promise<void>(resolve=>server.close(()=>resolve()));
  if(owner){await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);await owner.destroy();}
  if(db)await db.destroy();
});

test('visitor sessions are independent and empty conversations stay outside inbox',async()=>{
  const first=await visitor(), second=await visitor();
  assert.notEqual(first.token,second.token); assert.notEqual(first.conversationId,second.conversationId);
  const inbox=await request(server).get('/api/conversations').auth(staffToken,{type:'bearer'}).expect(200);
  assert.equal(inbox.body.total,0);
  const own=await request(server).get(`/api/widget/conversation?conversationId=${second.conversationId}`).auth(first.token,{type:'bearer'}).expect(200);
  assert.equal(own.body.conversation.id,first.conversationId);
  await request(server).get('/api/widget/conversation').expect(401);
  await request(server).get('/api/conversations').auth(first.token,{type:'bearer'}).expect(401);
});

test('two-way messages persist with server-assigned sender and ordered sequence',async()=>{
  const customer=await visitor();
  const first=await post('/api/widget/messages',customer.token).send({clientMessageId:randomUUID(),body:'Xin chào, tôi muốn hỏi phòng.',senderType:'STAFF',senderUserId:staffId}).expect(201);
  assert.equal(first.body.message.senderType,'VISITOR');assert.equal(first.body.message.senderUserId,null);assert.equal(first.body.message.sequence,1);
  await claim(customer.conversationId);
  const reply=await post(`/api/conversations/${customer.conversationId}/messages`,staffToken).send({clientMessageId:randomUUID(),body:'Chào bạn! Bạn dự định ở ngày nào?'}).expect(201);
  assert.equal(reply.body.message.sequence,2);assert.equal(reply.body.message.senderUserId,staffId);
  const history=await request(server).get('/api/widget/conversation').auth(customer.token,{type:'bearer'}).expect(200);
  assert.equal(history.body.messages.length,2);assert.equal(history.body.messages[1].body,reply.body.message.body);
  const inbox=await request(server).get('/api/conversations').auth(staffToken,{type:'bearer'}).expect(200);
  assert.ok(inbox.body.conversations.some((row:{id:string})=>row.id===customer.conversationId));
  const stored=await owner('messages').where({conversation_id:customer.conversationId}).orderBy('sequence');assert.equal(stored.length,2);
});

test('retries are idempotent, content conflicts reject, and simultaneous retries commit once',async()=>{
  const customer=await visitor(), clientMessageId=randomUUID();
  const calls=await Promise.all([1,2,3].map(()=>post('/api/widget/messages',customer.token).send({clientMessageId,body:'Chỉ một tin nhắn'})));
  assert.deepEqual(calls.map(call=>call.status).sort(),[200,200,201]);
  assert.equal(new Set(calls.map(call=>call.body.message.id)).size,1);
  await post('/api/widget/messages',customer.token).send({clientMessageId,body:'Nội dung khác'}).expect(409);
  const stored=await owner('messages').where({conversation_id:customer.conversationId});assert.equal(stored.length,1);
  const events=await owner('conversation_events').where({conversation_id:customer.conversationId});assert.equal(events.length,1);
  const staffIdempotency=randomUUID();
  await claim(customer.conversationId);
  await post(`/api/conversations/${customer.conversationId}/messages`,staffToken).send({clientMessageId:staffIdempotency,body:'Đã tiếp nhận'}).expect(201);
  await post(`/api/conversations/${customer.conversationId}/messages`,staffToken).send({clientMessageId:staffIdempotency,body:'Đã tiếp nhận'}).expect(200);
});

test('simultaneous messages have unique consecutive sequence numbers',async()=>{
  const customer=await visitor();
  await Promise.all(Array.from({length:8},(_,i)=>send(customer.token,`Tin ${i}`)));
  const history=await request(server).get('/api/widget/conversation').auth(customer.token,{type:'bearer'}).expect(200);
  assert.deepEqual(history.body.messages.map((message:{sequence:number})=>message.sequence),[1,2,3,4,5,6,7,8]);
});

test('message validation rejects empty, oversized and invalid request IDs',async()=>{
  const customer=await visitor();
  for(const body of ['', '   ', 'x'.repeat(4001)])await post('/api/widget/messages',customer.token).send({body,clientMessageId:randomUUID()}).expect(400);
  await post('/api/widget/messages',customer.token).send({body:'Hợp lệ',clientMessageId:'bad-id'}).expect(400);
  await post('/api/widget/messages',customer.token).send({body:'Thiếu mã gửi'}).expect(400);
  await request(server).post('/api/widget/messages').auth(customer.token,{type:'bearer'}).send({body:'Thiếu CSRF header',clientMessageId:randomUUID()}).expect(403);
  await post(`/api/conversations/${randomUUID()}/messages`,staffToken).send({body:'Không tồn tại',clientMessageId:randomUUID()}).expect(404);
});

test('history pagination retains every message without overlaps',async()=>{
  const customer=await visitor();
  for(let i=1;i<=55;i++)await send(customer.token,`Lịch sử ${i}`);
  const newest=await request(server).get('/api/widget/conversation').auth(customer.token,{type:'bearer'}).expect(200);
  assert.equal(newest.body.messages.length,50);assert.equal(newest.body.messages[0].sequence,6);assert.equal(newest.body.hasMore,true);
  const older=await request(server).get('/api/widget/conversation?before=6').auth(customer.token,{type:'bearer'}).expect(200);
  assert.deepEqual(older.body.messages.map((message:{sequence:number})=>message.sequence),[1,2,3,4,5]);assert.equal(older.body.hasMore,false);
});

test('inbox continuation loads every conversation once across timestamp ties and live reordering',async()=>{
  const fixtures=Array.from({length:65},(_,i)=>({id:randomUUID(),visitorId:randomUUID(),name:`Cuộn fixture ${String(i).padStart(2,'0')}`}));
  await owner.transaction(async trx=>{
    await trx('chat_visitors').insert(fixtures.map(item=>({id:item.visitorId,token_hash:item.visitorId,display_name:item.name,expires_at:new Date(Date.now()+86400000)})));
    await trx('conversations').insert(fixtures.map((item,i)=>({id:item.id,visitor_id:item.visitorId,last_sequence:1,last_preview:'Nội dung kiểm tra cuộn',last_message_at:i<60?'2026-01-01T00:00:00.123456Z':'2026-01-01T00:00:00.123455Z'})));
    await trx('messages').insert(fixtures.map(item=>({id:randomUUID(),conversation_id:item.id,sequence:1,client_message_id:randomUUID(),sender_key:`visitor:${item.visitorId}`,sender_type:'VISITOR',sender_name:item.name,body:'Nội dung kiểm tra cuộn'})));
  });
  const list=(before?:string)=>request(server).get('/api/conversations').query({q:'Cuộn fixture',...(before?{before}:{})}).auth(staffToken,{type:'bearer'}).expect(200);
  const first=(await list()).body;
  assert.equal(first.total,65);assert.equal(first.conversations.length,30);assert.ok(first.nextCursor);
  assert.match(JSON.parse(Buffer.from(first.nextCursor,'base64url').toString()).at,/\.123456Z$/);
  const originalIds=new Set<string>(first.conversations.map((item:{id:string})=>item.id));
  const moved=fixtures.find(item=>!originalIds.has(item.id))!;
  await claim(moved.id);
  await post(`/api/conversations/${moved.id}/messages`,staffToken).send({clientMessageId:randomUUID(),body:'Cập nhật khi đang cuộn'}).expect(201);
  const refreshed=(await list()).body;
  assert.equal(refreshed.conversations[0].id,moved.id);
  const second=(await list(first.nextCursor)).body;
  assert.equal(second.conversations.length,30);assert.ok(second.nextCursor);
  assert.ok(second.conversations.every((item:{id:string})=>!originalIds.has(item.id)));
  const third=(await list(second.nextCursor)).body;
  assert.equal(third.conversations.length,4);assert.equal(third.nextCursor,null);
  const all=[...first.conversations,...second.conversations,...third.conversations];
  assert.equal(new Set(all.map((item:{id:string})=>item.id)).size,64);
  const merged=new Set([...all,...refreshed.conversations].map((item:{id:string})=>item.id));
  assert.deepEqual(merged,new Set(fixtures.map(item=>item.id)));
  const legacy=await request(server).get('/api/conversations').query({q:'Cuộn fixture',page:2}).auth(staffToken,{type:'bearer'}).expect(200);
  assert.equal(legacy.body.conversations.length,30);
  for(const before of ['bad-token',Buffer.from('{}').toString('base64url'),'x'.repeat(513)]){
    await request(server).get('/api/conversations').query({before}).auth(staffToken,{type:'bearer'}).expect(400);
  }
  await request(server).get('/api/conversations').query({before:first.nextCursor,page:2}).auth(staffToken,{type:'bearer'}).expect(400);
});

test('SSE delivers live events and replay after a disconnected interval',async()=>{
  const customer=await visitor();
  const snapshot=await request(server).get('/api/widget/conversation').auth(customer.token,{type:'bearer'}).expect(200);
  const live=await stream('/api/widget/events',customer.token,snapshot.body.cursor);
  let cursor='';
  try {
    await live.next('ready');await send(customer.token,'Tin trực tiếp');
    const event=await live.next('message.created');assert.equal(JSON.parse(event.data).message.body,'Tin trực tiếp');cursor=event.id!;
  } finally {await live.close();}
  await send(customer.token,'Tin khi mất kết nối');
  const replay=await stream('/api/widget/events',customer.token,cursor);
  try {const event=await replay.next('message.created');assert.equal(JSON.parse(event.data).message.body,'Tin khi mất kết nối');assert.ok(BigInt(event.id!)>BigInt(cursor));}
  finally {await replay.close();}
});

test('widget SSE cannot receive another visitor conversation; inbox receives both',async()=>{
  const first=await visitor(),second=await visitor();
  const cursor=(await request(server).get('/api/conversations').auth(adminToken,{type:'bearer'}).expect(200)).body.cursor;
  const customer=await stream('/api/widget/events',first.token,cursor), inbox=await stream('/api/conversations/events',adminToken,cursor);
  try {
    await customer.next('ready');await inbox.next('ready');
    await send(second.token,'Tin riêng khách B');await send(first.token,'Tin riêng khách A');
    const own=JSON.parse((await customer.next('message.created')).data);assert.equal(own.message.conversationId,first.conversationId);
    const event1=JSON.parse((await inbox.next('message.created')).data),event2=JSON.parse((await inbox.next('message.created')).data);
    assert.deepEqual(new Set([event1.message.conversationId,event2.message.conversationId]),new Set([first.conversationId,second.conversationId]));
  } finally {await customer.close();await inbox.close();}
});

test('expiry and staff revocation stop open streams and prevent sending',async()=>{
  const customer=await visitor();const customerStream=await stream('/api/widget/events',customer.token);
  try {
    await customerStream.next('ready');
    await owner('chat_visitors').where({id:(await owner('conversations').where({id:customer.conversationId}).first()).visitor_id}).update({expires_at:new Date(Date.now()-1000)});
    await customerStream.next('auth.required');
    await post('/api/widget/messages',customer.token).send({clientMessageId:randomUUID(),body:'Đã hết hạn'}).expect(401);
  } finally {await customerStream.close();}
  const agentStream=await stream('/api/conversations/events',staffToken);
  try {
    await agentStream.next('ready');
    await request(server).patch(`/api/admin/users/${staffId}/status`).set(headers).auth(adminToken,{type:'bearer'}).send({status:'DISABLED'}).expect(200);
    await agentStream.next('auth.required');
    await post(`/api/conversations/${customer.conversationId}/messages`,staffToken).send({clientMessageId:randomUUID(),body:'Đã bị khóa'}).expect(401);
  } finally {await agentStream.close();}
});

test('event clock publishes committed IDs in order across conversations',async()=>{
  const first=await visitor(),second=await visitor();
  const clock=await owner('chat_event_clock').where({id:1}).first();
  const inbox=await stream('/api/conversations/events',adminToken,String(clock.cursor));
  try {
    await inbox.next('ready');
    await Promise.all([send(first.token,'Sự kiện A'),send(second.token,'Sự kiện B')]);
    const eventA=await inbox.next('message.created'),eventB=await inbox.next('message.created');
    assert.ok(BigInt(eventB.id!)>BigInt(eventA.id!));
    assert.deepEqual(new Set([JSON.parse(eventA.data).conversation.id,JSON.parse(eventB.data).conversation.id]),new Set([first.conversationId,second.conversationId]));
    const latest=await owner('chat_event_clock').where({id:1}).first();assert.equal(eventB.id,String(latest.cursor));
  } finally {await inbox.close();}
});

test('SSE reader handles split Unicode, CRLF and multiline data; ignores partial frames',async()=>{
  const bytes=new TextEncoder().encode(': heartbeat\r\nid: 42\r\nevent: message.created\r\ndata: Xin chào 👋\r\ndata: dòng 2\r\n\r\nid: 43\ndata: partial');
  const body=new ReadableStream({start(controller){for(const byte of bytes)controller.enqueue(Uint8Array.of(byte));controller.close();}});
  const events:StreamEvent[]=[];await readEventStream(new Response(body),event=>events.push(event));
  assert.deepEqual(events,[{id:'42',event:'message.created',data:'Xin chào 👋\ndòng 2'}]);
  const crOnly:StreamEvent[]=[];
  await readEventStream(new Response('id: 44\rdata: completed\r\r'),event=>crOnly.push(event));
  assert.deepEqual(crOnly,[{id:'44',event:'message',data:'completed'}]);
});
