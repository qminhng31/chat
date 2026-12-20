import { after, before, beforeEach, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import knex, { type Knex } from 'knex';
import request from 'supertest';
import { assertTestDatabase, migrateTestDatabase } from './helpers/test-database';
import { projectPayment, rememberPayment, verifyHostamiSignature } from '../src/modules/pms/payments';
import { mockPayment } from './helpers/mock-payment';

let owner: Knex, db: Knex, config: typeof import('../src/config/env').env;
let run: typeof import('../src/modules/pms/payment-worker').runNextPayment;
let app: ReturnType<typeof import('../src/app').createApp>;
let saved: Record<string, unknown>;
const url = 'https://payment-fixture.test/api/external/v1/listings/123';
const secret = 'separate-callback-signing-secret';
const conversations: string[] = [], visitors: string[] = [], eventIds: string[] = [];
const fields = ['pmsListingUrl', 'pmsApiKey', 'pmsScopes', 'pmsWritesEnabled', 'pmsTimeoutMs', 'hostamiCallbackSecret'];
before(async () => {
  process.env.NODE_ENV = 'test';
  const database = await import('../src/config/db');
  db = database.db; assertTestDatabase(database.connection.database);
  owner = knex({ client: 'pg', connection: { ...database.connection, user: process.env.DB_MIGRATION_USER, password: process.env.DB_MIGRATION_PASSWORD } });
  await migrateTestDatabase(owner);
  config = (await import('../src/config/env')).env;
  saved = Object.fromEntries(fields.map(key => [key, (config as any)[key]]));
  run = (await import('../src/modules/pms/payment-worker')).runNextPayment;
  app = (await import('../src/app')).createApp();
});
beforeEach(async () => {
  mock.restoreAll();
  Object.assign(config, { pmsListingUrl: url, pmsApiKey: 'payment-fixture-key', hostamiCallbackSecret: secret,
    pmsScopes: ['reservations:read', 'reservations:write'], pmsWritesEnabled: true, pmsTimeoutMs: 100 });
  await owner('pms_payments').whereIn('conversation_id', conversations).update({ next_attempt_at: new Date(Date.now() + 3600000) });
});
after(async () => {
  mock.restoreAll(); if (saved) Object.assign(config, saved);
  if (owner) {
    await owner('pms_payment_events').whereIn('id', eventIds).delete();
    await owner('conversations').whereIn('id', conversations).delete();
    await owner('chat_visitors').whereIn('id', visitors).delete(); await owner.destroy();
  }
  if (db) await db.destroy();
});
const payment = mockPayment;
function event(p: ReturnType<typeof payment>, overrides: Record<string, unknown> = {}) {
  const id = randomUUID(); eventIds.push(id);
  return { id, type: 'payment.succeeded', createdAt: new Date().toISOString(), data: {
    listingId: '123', externalId: 'CSKH-test-hold', holdId: p.holdId, reservationId: p.reservationId,
    paymentId: p.id, provider: 'MOCK', purpose: p.purpose, amount: p.amount,
    currency: 'VND', status: 'SUCCEEDED', requiresReview: false, ...overrides,
  } };
}
function signature(body: string, timestamp = Math.floor(Date.now() / 1000)) {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex')}`;
}
function deliver(e: ReturnType<typeof event>, body = JSON.stringify(e), signed = signature(body)) {
  return request(app).post('/webhooks/hostami/payments').set('Content-Type', 'application/json')
    .set('X-Hostami-Event-Id', e.id).set('X-Hostami-Signature', signed).send(body);
}
const approvedStay = { checkIn: '2027-01-10', checkOut: '2027-01-12', guestCount: 8, totalPrice: 2000000, depositAmount: 1000000 };
const booker={name:'Nguyễn Thị Lan',phone:'0901234567'};
async function fixture(p = payment()) {
  const visitor = randomUUID(), conversation = randomUUID(); visitors.push(visitor); conversations.push(conversation);
  await owner('chat_visitors').insert({ id: visitor, token_hash: createHash('sha256').update(visitor).digest('hex'),
    display_name: 'Khách payment', expires_at: new Date(Date.now() + 86400000) });
  await owner('conversations').insert({ id: conversation, visitor_id: visitor });
  if (p.holdId) {
    const source = randomUUID(), job = randomUUID();
    await owner('messages').insert({ id: source, conversation_id: conversation, sequence: 1, client_message_id: source,
      sender_key: 'visitor:' + visitor, sender_type: 'VISITOR', sender_name: 'Khách payment', body: 'Đồng ý phương án' });
    await owner('conversations').where({ id: conversation }).update({ last_sequence: 1 });
    await owner('ai_jobs').insert({ id: job, conversation_id: conversation, source_message_id: source, state: 'DONE', mode_version: 0 });
    await owner('pms_actions').insert({ id: randomUUID(), conversation_id: conversation, listing_url: url,
      proposed_job_id: job, executed_job_id: job, tool_name: 'pms_create_hold', arguments: {}, request: {}, summary: 'Phương án đã đồng ý', state: 'DONE',
      result: { output: { data: { id: p.holdId, quote: approvedStay } } } });
  }
  await owner('pms_resources').insert({conversation_id:conversation,listing_url:url,
    kind:p.holdId?'HOLD':'RESERVATION',resource_id:p.holdId||p.reservationId,identity:booker});
  await rememberPayment(db, conversation, url, p, 'CSKH-test-hold');
  return { p, conversation };
}
async function due(id: string) { await owner('pms_payments').where({ id }).update({ next_attempt_at: new Date(0) }); }
function intercept(p: ReturnType<typeof payment>, options: { remaining?: number; holdStatus?: string; version?:number;
  quote?: Record<string, unknown>; confirm?: (init: RequestInit) => Response | Promise<Response> } = {}) {
  const calls: { path: string; init: RequestInit }[] = [];
  const mocked = mock.method(globalThis, 'fetch', async (input, init) => {
    assert.ok(String(input).startsWith(url)); const path = String(input).slice(url.length); calls.push({ path, init: init! });
    if (path === `/payments/${p.id}`) return Response.json({ data: { ...p, status: 'SUCCEEDED' } });
    if (path === '/holds/456') return Response.json({ data: { id: '456', externalId: 'CSKH-test-hold', status: options.holdStatus || 'HOLD',
      version: options.version??3, depositRemaining: options.remaining ?? 0, quote: { ...approvedStay, ...options.quote },
      expiresAt: new Date(Date.now() + 600000).toISOString() } });
    if (path === '/reservations') return options.confirm ? options.confirm(init!) : Response.json({ data: { id: '789', status: 'CONFIRMED' } }, { status: 201 });
    if (path === '/reservations/789') return Response.json({ data: { id: '789', status: 'CONFIRMED', guestCount: 8, totalPrice: 2000000, netPaidAmount: 1000000, balanceDue: 1000000, checkIn: '2027-01-10', checkOut: '2027-01-12' } });
    throw new Error('Unexpected payment fixture path: ' + path);
  });
  return { calls, mocked };
}

test('raw-body HMAC rejects changed bytes, stale timestamps and unrelated secrets', () => {
  const body = '{"amount":1000000}';
  assert.equal(verifyHostamiSignature(secret, signature(body), Buffer.from(body)), true);
  assert.equal(verifyHostamiSignature(secret, signature(body), Buffer.from(body + ' ')), false);
  assert.equal(verifyHostamiSignature(secret, signature(body, Math.floor(Date.now() / 1000) - 301), Buffer.from(body)), false);
  assert.equal(verifyHostamiSignature('PMS-API-key', signature(body), Buffer.from(body)), false);
  assert.throws(() => projectPayment(payment({ qr: {code:'invalid',imageUrl:'javascript:alert(1)'} })));
});

test('receiver validates signature, event ID and listing before committing; duplicate deliveries ACK once', async () => {
  const e = event(payment()); const body = JSON.stringify(e);
  await deliver(e, body, signature(body + ' ')).expect(401);
  await deliver(e, body, signature(body, Math.floor(Date.now() / 1000) - 301)).expect(401);
  await deliver({ ...e, id: randomUUID() }, body).expect(400);
  await deliver(event(payment(), { listingId: '999' })).expect(400);
  assert.equal(await owner('pms_payment_events').where({ id: e.id }).first(), undefined);
  await deliver(e).expect(204); await deliver(e).expect(204);
  assert.equal((await owner('pms_payment_events').where({ id: e.id }).count('* as n').first())?.n, '1');
  await owner('pms_payment_events').where({ id: e.id }).delete();
});

test('callback arriving before hold response survives and confirms only after linked payment is stored', async () => {
  const p = payment(), e = event(p);
  await deliver(e).expect(204);
  assert.equal(await run(), false);
  const f = await fixture(p), http = intercept(p);
  assert.equal(await run(), true);
  assert.equal(http.calls.filter(c => c.path === '/reservations').length, 1);
  const write = http.calls.find(c => c.path === '/reservations')!;
  assert.equal(new Headers(write.init.headers).get('if-match'), '"3"');
  assert.deepEqual(JSON.parse(String(write.init.body)), { holdId: '456' });
  assert.ok((await owner('pms_payment_events').where({ id: e.id }).first()).processed_at);
  assert.equal((await owner('messages').where({ conversation_id: f.conversation, sender_key: 'bot:payment' })).length, 1);
  assert.match((await owner('messages').where({ conversation_id: f.conversation, sender_key: 'bot:payment' }).first()).body,
    /xác nhận đặt phòng, 2 đêm \(nhận nhà 10\/01\/2027, trả nhà 12\/01\/2027\)/);
  const reply=(await owner('messages').where({ conversation_id: f.conversation, sender_key: 'bot:payment' }).first()).body;
  assert.doesNotMatch(reply,/\b(?:789|456)\b/);
  assert.equal(reply.includes(p.id),false);
  assert.match(reply,/Nhà đã nhận 1\.000\.000đ/);
  assert.match(reply,/Người đặt: Nguyễn Thị Lan\.\nSố điện thoại: 0901234567\./);
  assert.deepEqual((await owner('pms_resources').where({conversation_id:f.conversation,kind:'RESERVATION',resource_id:'789'}).first()).identity,booker);
  assert.match(reply,/Số khách: 8/);
  assert.match(reply,/Tiền lưu trú: 2\.000\.000đ/);
  assert.match(reply,/Còn lại: 1\.000\.000đ/);
  await deliver(e).expect(204); await deliver(event(p)).expect(204); await due(p.id); await run();
  assert.equal(http.calls.filter(c => c.path === '/reservations').length, 1);
  assert.equal((await owner('messages').where({ conversation_id: f.conversation, sender_key: 'bot:payment' })).length, 1);
});

test('missing callback recovers through GET payment, while a partial deposit never confirms', async () => {
  const f = await fixture(); let http = intercept(f.p, { remaining: 500000 });
  await run(); assert.equal(http.calls.some(c => c.path === '/reservations'), false);
  assert.equal((await owner('messages').where({ conversation_id: f.conversation, sender_type: 'BOT' })).length, 0);
  http.mocked.mock.restore(); http = intercept(f.p); await due(f.p.id); await run();
  assert.equal(http.calls.filter(c => c.path === '/reservations').length, 1);
  const reply=(await owner('messages').where({ conversation_id: f.conversation, sender_type: 'BOT' }).first()).body;
  assert.match(reply,/xác nhận đặt phòng/);assert.doesNotMatch(reply,/\b(?:789|456)\b/);
});

test('late or mismatched money is routed to staff without reclaiming dates', async () => {
  for (const options of [{ event: { requiresReview: true } }, { event: { amount: 999999 } }, { holdStatus: 'EXPIRED' }]) {
    const f = await fixture(); await deliver(event(f.p, options.event)).expect(204);
    const http = intercept(f.p, options); await run();
    assert.equal(http.calls.some(c => c.path === '/reservations'), false);
    assert.equal((await owner('conversations').where({ id: f.conversation }).first()).mode, 'WAITING_HUMAN');
    http.mocked.mock.restore();
  }
});

test('confirmation timeout persists one request and retries the exact key and version', async () => {
  const f = await fixture();
  let http = intercept(f.p, { confirm: async () => { throw new Error('network lost'); } });
  await run(); const before = await owner('pms_payments').where({ id: f.p.id }).first();
  assert.equal(before.confirmation_uncertain, true); assert.equal(before.processed_at, null);
  const writes = http.calls.filter(c => c.path === '/reservations'); assert.equal(writes.length, 3);
  http.mocked.mock.restore(); http = intercept(f.p); await due(f.p.id); await run();
  const retried = http.calls.find(c => c.path === '/reservations')!;
  for (const write of [...writes, retried]) {
    assert.equal(new Headers(write.init.headers).get('idempotency-key'), before.confirmation_request.idempotencyKey);
    assert.equal(new Headers(write.init.headers).get('if-match'), '"3"');
    assert.equal(write.init.body, JSON.stringify(before.confirmation_request.body));
  }
  assert.ok((await owner('pms_payments').where({ id: f.p.id }).first()).processed_at);
});

test('balance collection only updates an existing booking and respects human takeover', async () => {
  const f = await fixture(payment({ holdId: null, reservationId: '789', purpose: 'BALANCE' }));
  let http = intercept(f.p); await run(); assert.equal(http.calls.some(c => c.path === '/reservations'), false);
  const reply=(await owner('messages').where({ conversation_id: f.conversation, sender_type: 'BOT' }).first()).body;
  assert.match(reply, /Còn lại:/);
  assert.match(reply,/Người đặt: Nguyễn Thị Lan\.\nSố điện thoại: 0901234567\./);
  http.mocked.mock.restore();
  const human = await fixture(); await owner('conversations').where({ id: human.conversation }).update({ mode: 'WAITING_HUMAN' });
  http = intercept(human.p); await run(); assert.equal(http.calls.some(c => c.path === '/reservations'), false);
  assert.equal((await owner('messages').where({ conversation_id: human.conversation, sender_type: 'BOT' })).length, 0);
  assert.equal((await owner('pms_payments').where({ id: human.p.id }).first()).error_code, 'PAYMENT_STAFF_REVIEW');
});

test('a pending mock payment sends its QR attachment once and keeps the image in history', async () => {
  const f = await fixture(); let calls = 0;
  mock.method(globalThis, 'fetch', async input => {
    calls++;
    if(String(input).endsWith('/holds/456'))return Response.json({data:{status:'HOLD',expiresAt:new Date(Date.now()+600000).toISOString()}});
    return Response.json({ data: f.p });
  });
  await run(); await due(f.p.id); await run();
  assert.equal(calls, 3);
  const messages = await owner('messages').where({ conversation_id: f.conversation, sender_type: 'BOT' });
  assert.equal(messages.length, 1); assert.match(messages[0].body, /QR thanh toán mock/);
  const image = messages[0].attachments[0];
  assert.equal(image.kind, 'image'); assert.equal(image.url, '/api/media/payments/' + f.p.id);
  const response = await request(app).get(image.url).expect(200).expect('Content-Type', /image\/png/);
  assert.equal(response.body.subarray(0,8).toString('hex'), '89504e470d0a1a0a');
  await owner('pms_payments').where({ id: f.p.id }).update({ payment: { ...f.p, status:'SUCCEEDED', qr:null }, processed_at: new Date() });
  await request(app).get(image.url).expect(200);
  await request(app).get('/api/media/payments/not-a-uuid').expect(404);
});

test('412 reads and evaluates a fresh hold before using a new confirmation key',async()=>{
  const f=await fixture();
  let http=intercept(f.p,{confirm:()=>Response.json({error:{code:'VERSION_CONFLICT'}},{status:412})});
  await run();
  const first=http.calls.find(c=>c.path==='/reservations')!;
  assert.equal((await owner('pms_payments').where({id:f.p.id}).first()).confirmation_request,null);
  http.mocked.mock.restore();http=intercept(f.p,{version:4});await due(f.p.id);await run();
  const second=http.calls.find(c=>c.path==='/reservations')!;
  assert.equal(new Headers(second.init.headers).get('if-match'),'"4"');
  assert.notEqual(new Headers(first.init.headers).get('idempotency-key'),new Headers(second.init.headers).get('idempotency-key'));
});

test('concurrent payment workers publish and confirm only once',async()=>{
  const f=await fixture(),http=intercept(f.p);
  const results=await Promise.all([run(),run()]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(http.calls.filter(c=>c.path==='/reservations').length,1);
  assert.equal((await owner('messages').where({conversation_id:f.conversation,sender_key:'bot:payment'})).length,1);
});

test('a callback for a hold with changed approved terms is reviewed without publishing a QR or confirming',async()=>{
 const {p,conversation}=await fixture();
 await owner('pms_payments').where({id:p.id}).update({processed_at:new Date(),error_code:'BOOKING_TERMS_CHANGED'});
 await deliver(event(p)).expect(204);await due(p.id);
 const http=mock.method(globalThis,'fetch',async()=>{throw new Error('Changed terms must not auto-confirm');});
 assert.equal(await run(),true);assert.equal(http.mock.callCount(),0);
 const c=await owner('conversations').where({id:conversation}).first();assert.equal(c.mode,'WAITING_HUMAN');
 const messages=await owner('messages').where({conversation_id:conversation,sender_type:'BOT'});
 assert.equal(messages.length,1);assert.doesNotMatch(messages[0].body,/https:|xác nhận đặt phòng/);
 assert.equal((await owner('pms_payments').where({id:p.id}).first()).confirmation_request,null);
});

test('payment success cannot confirm changed dates, prices, deposit or guest count', async () => {
  for (const quote of [{ checkIn: '2027-02-10', checkOut: '2027-02-12' }, { totalPrice: 3000000 },
    { depositAmount: 1200000 }, { guestCount: 9 }]) {
    const f = await fixture(), http = intercept(f.p, { quote });
    await run();
    assert.equal(http.calls.some(c => c.path === '/reservations'), false);
    const saved = await owner('pms_payments').where({ id: f.p.id }).first();
    assert.equal(saved.error_code, 'BOOKING_TERMS_CHANGED');
    assert.equal(saved.confirmation_request, null);
    assert.equal((await owner('conversations').where({ id: f.conversation }).first()).mode, 'WAITING_HUMAN');
    http.mocked.mock.restore();
  }
});

test('a payment without a saved approved hold is reviewed rather than booked', async () => {
  const f = await fixture(), http = intercept(f.p);
  await owner('pms_actions').where({ conversation_id: f.conversation }).delete();
  await run();
  assert.equal(http.calls.some(c => c.path === '/reservations'), false);
  assert.equal((await owner('pms_payments').where({ id: f.p.id }).first()).error_code, 'BOOKING_APPROVAL_MISSING');
});

test('a 412 cannot refresh confirmation onto newly changed stay terms', async () => {
  const f = await fixture();
  let http = intercept(f.p, { confirm: () => Response.json({ error: { code: 'VERSION_CONFLICT' } }, { status: 412 }) });
  await run();
  assert.equal(http.calls.filter(c => c.path === '/reservations').length, 1);
  http.mocked.mock.restore();
  http = intercept(f.p, { version: 4, quote: { checkOut: '2027-01-13' } });
  await due(f.p.id); await run();
  assert.equal(http.calls.some(c => c.path === '/reservations'), false);
  assert.equal((await owner('pms_payments').where({ id: f.p.id }).first()).error_code, 'BOOKING_TERMS_CHANGED');
});

test('terminal mock payments hide their QR and stop polling; a late success callback still reconciles', async () => {
  for (const status of ['EXPIRED', 'CANCELLED', 'FAILED']) {
    const f = await fixture(payment({ status }));
    const http = mock.method(globalThis, 'fetch', async input => {
      assert.equal(String(input), url + '/payments/' + f.p.id);
      return Response.json({ data: f.p });
    });
    assert.equal(projectPayment(f.p).qr, null);
    await run();
    assert.ok((await owner('pms_payments').where({ id: f.p.id }).first()).processed_at);
    assert.equal((await owner('messages').where({ conversation_id: f.conversation, sender_type: 'BOT' })).length, 0);
    await due(f.p.id); assert.equal(await run(), false);
    http.mock.restore();
    await deliver(event(f.p)).expect(204);
    const success = intercept(f.p);
    await run();
    assert.equal(success.calls.filter(c => c.path === '/reservations').length, 1);
    assert.equal((await owner('pms_payments').where({ id: f.p.id }).first()).error_code, null);
    success.mocked.mock.restore();
  }
});
