import { assertTestDatabase, migrateTestDatabase } from './helpers/test-database';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcrypt';
import knex, { type Knex } from 'knex';
import type { Express } from 'express';
import type { UserRow } from '../src/lib/auth';
import { hashPassword, verifyPassword } from '../src/lib/password';
import { createInitialAdmin } from '../src/db/initial-admin';
import { up as initialAdminMigration } from '../src/db/migrations/016_initial_admin';

let app: Express;
let db: Knex;
let owner: Knex;
let passwordHash: string;
let counter = 0;
const password = 'Test@12345';
const unrestrictedPasswords = ['1', 'abc', ' \t\n ', ' tiếng Việt 🔐 ', 'a'.repeat(300), 'đ'.repeat(100)];
const header = { 'X-Requested-With': 'chat' };
const tables = 'chatbot_document_versions, chatbot_documents, chatbot_assets, chatbot_trials, chatbot_settings_history, chatbot_settings, ai_jobs, internal_notes, user_avatars, conversation_events, messages, conversations, chat_visitors, audit_events, auth_rate_limits, account_verifications, auth_sessions, users';

async function fixture(role: 'ADMIN' | 'AGENT' = 'AGENT', chosenCode?: string) {
  const n = ++counter;
  const [user] = await owner<UserRow>('users').insert({
    code: chosenCode || String(1000 + n),
    email: `fixture${n}@chat.test`, phone: `+8491${String(n).padStart(7,'0')}`,
    full_name: `Nhân viên ${n}`, password_hash: passwordHash, role,
  }).returning('*');
  return user!;
}
async function signIn(user: UserRow, agent = request.agent(app)) {
  const result = await agent.post('/api/auth/login').set(header).send({ identifier: user.code, password }).expect(200);
  return { agent, token: result.body.accessToken as string, cookie: (result.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!, user: result.body.user };
}
async function verified(purpose: 'register' | 'forgot', data: object) {
  const start = await request(app).post(`/api/auth/${purpose}/start`).set(header).send(data).expect(200);
  for (const channel of ['EMAIL','PHONE']) {
    await request(app).post(`/api/auth/${purpose}/verify`).set(header).send({
      verificationId: start.body.verificationId, channel, code: start.body.devCodes[channel.toLowerCase()],
    }).expect(200);
  }
  return start.body.verificationId as string;
}

before(async () => {
  process.env.NODE_ENV = 'test';
  const config = await import('../src/config/db');
  assertTestDatabase(config.connection.database);
  db = config.db;
  owner = knex({ client: 'pg', connection: { ...config.connection, user: process.env.DB_MIGRATION_USER, password: process.env.DB_MIGRATION_PASSWORD } });
  const actual = await owner.raw('SELECT current_database() AS name');
  assertTestDatabase(actual.rows[0].name);
  await migrateTestDatabase(owner);
  await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
  passwordHash = await bcrypt.hash(password, 12);
  app = (await import('../src/app')).createApp();
});
beforeEach(async () => { await owner('auth_rate_limits').delete(); });
after(async () => {
  if (owner) { await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`); await owner.destroy(); }
  if (db) await db.destroy();
});

test('health checks PostgreSQL; runtime role has no DDL or audit-edit permissions', async () => {
  await request(app).get('/api/health').expect(200).expect(({body}) => assert.equal(body.database, 'connected'));
  const result = await db.raw("SELECT current_database() AS name, current_user AS role, has_schema_privilege(current_user, 'public', 'CREATE') AS ddl, has_table_privilege(current_user, 'audit_events', 'UPDATE') AS audit_update");
  assertTestDatabase(result.rows[0].name); assert.equal(result.rows[0].role, process.env.DB_USER);
  assert.equal(result.rows[0].ddl, false); assert.equal(result.rows[0].audit_update, false);
});

test('the migration creates only admin 0000 with password 123 and seed preserves changed credentials', async () => {
  try {
    await initialAdminMigration(owner);
    const users = await owner<UserRow>('users');
    assert.equal(users.length, 1);
    const admin = users[0]!;
    assert.equal(admin.code, '0000'); assert.equal(admin.role, 'ADMIN');
    assert.ok(await verifyPassword('123', admin.password_hash));
    const login = await request(app).post('/api/auth/login').set(header)
      .send({identifier:'0000',password:'123'}).expect(200);
    await owner('users').where({id:admin.id}).update({password_hash:await hashPassword('Changed@123')});
    await createInitialAdmin(owner);
    const preserved = await owner<UserRow>('users').where({code:'0000'}).first();
    assert.ok(await verifyPassword('Changed@123', preserved!.password_hash));
    assert.equal(Number((await owner('users').count('* as count').first())!.count), 1);
    await initialAdminMigration(owner);
    await request(app).get('/api/users/me').auth(login.body.accessToken,{type:'bearer'}).expect(401);
    await request(app).post('/api/auth/login').set(header)
      .send({identifier:'0000',password:'123'}).expect(200);
  } finally { await owner('users').where({code:'0000'}).delete(); }
});

test('login accepts four-digit code, email and local-format phone; rejects five digits', async () => {
  const user = await fixture();
  assert.match(user.code, /^\d{4}$/);
  for (const identifier of [user.code, user.email.toUpperCase(), '0' + user.phone.slice(3)]) {
    const result = await request(app).post('/api/auth/login').set(header).send({ identifier, password }).expect(200);
    assert.equal(result.body.user.id, user.id); assert.equal(result.body.user.password_hash, undefined);
    const cookie = result.headers['set-cookie'] as unknown as string[];
    assert.match(cookie[0]!, /HttpOnly/); assert.match(cookie[0]!, /SameSite=Lax/); assert.match(cookie[0]!, /Path=\/api\/auth/);
  }
  await request(app).post('/api/auth/login').set(header).send({ identifier: '01000', password }).expect(401);
  await request(app).post('/api/auth/login').set(header).send({ identifier: user.code, password: 'wrong' }).expect(401);
  await assert.rejects(() => owner('users').insert({ ...user, id: undefined, email: 'bad@chat.test', phone: '+84922222222', code: '12345' }));
});

test('refresh rotates cookie; old refresh token cannot be replayed; logout revokes access immediately', async () => {
  const user = await fixture(); const session = await signIn(user);
  const refreshed = await session.agent.post('/api/auth/refresh').set(header).send({}).expect(200);
  await request(app).post('/api/auth/refresh').set(header).set('Cookie', session.cookie).send({}).expect(401);
  await session.agent.get('/api/users/me').auth(refreshed.body.accessToken, {type:'bearer'}).expect(200);
  await session.agent.post('/api/auth/logout').set(header).send({}).expect(200);
  await request(app).get('/api/users/me').auth(session.token, {type:'bearer'}).expect(401);
  await session.agent.post('/api/auth/refresh').set(header).send({}).expect(401);
});

test('users see only their sessions; remote revocation invalidates both access and refresh', async () => {
  const user = await fixture(), other = await fixture();
  const first = await signIn(user), second = await signIn(user), outsider = await signIn(other);
  const sessions = await request(app).get('/api/auth/sessions').auth(first.token, {type:'bearer'}).expect(200);
  assert.equal(sessions.body.sessions.length, 2);
  const remote = sessions.body.sessions.find((s: {isCurrent: boolean}) => !s.isCurrent);
  await request(app).delete('/api/auth/sessions/' + remote.id).set(header).auth(outsider.token, {type:'bearer'}).expect(404);
  await request(app).delete('/api/auth/sessions/others').set(header).auth(first.token, {type:'bearer'}).expect(200);
  await request(app).get('/api/users/me').auth(second.token, {type:'bearer'}).expect(401);
  await second.agent.post('/api/auth/refresh').set(header).send({}).expect(401);
  await request(app).get('/api/users/me').auth(first.token, {type:'bearer'}).expect(200);
});

test('password change revokes other devices only when explicitly requested and preserves current/other users', async () => {
  const user = await fixture(); const first = await signIn(user), second = await signIn(user), outsider = await signIn(await fixture());
  await request(app).put('/api/auth/password').set(header).auth(first.token, {type:'bearer'}).send({currentPassword:'wrong',newPassword:'Changed@123',logoutOtherDevices:true}).expect(400);
  await request(app).get('/api/users/me').auth(second.token, {type:'bearer'}).expect(200);
  await request(app).put('/api/auth/password').set(header).auth(first.token, {type:'bearer'}).send({currentPassword:password,newPassword:'Changed@123',logoutOtherDevices:true}).expect(200);
  await request(app).get('/api/users/me').auth(first.token, {type:'bearer'}).expect(200);
  await request(app).get('/api/users/me').auth(second.token, {type:'bearer'}).expect(401);
  await second.agent.post('/api/auth/refresh').set(header).send({}).expect(401);
  await first.agent.post('/api/auth/refresh').set(header).send({}).expect(200);
  await request(app).get('/api/users/me').auth(outsider.token, {type:'bearer'}).expect(200);
  await request(app).post('/api/auth/login').set(header).send({identifier:user.code,password}).expect(401);
  await request(app).post('/api/auth/login').set(header).send({identifier:user.code,password:'Changed@123'}).expect(200);
});

test('password change keeps all sessions when logout is omitted or false', async () => {
  for (const logoutOtherDevices of [undefined, false]) {
    const user = await fixture(), first = await signIn(user), second = await signIn(user);
    const response=await request(app).put('/api/auth/password').set(header).auth(first.token, {type:'bearer'}).send({currentPassword:password,newPassword:'Changed@123',...(logoutOtherDevices===undefined?{}:{logoutOtherDevices})}).expect(200);
    assert.equal(response.body.message,'Đã đổi mật khẩu.');
    for (const session of [first,second]) {
      await request(app).get('/api/users/me').auth(session.token, {type:'bearer'}).expect(200);
      await session.agent.post('/api/auth/refresh').set(header).send({}).expect(200);
    }
    const stored=await owner<UserRow>('users').where({id:user.id}).first();
    assert.equal(await verifyPassword('Changed@123',stored!.password_hash),true);
    assert.equal(await verifyPassword(password,stored!.password_hash),false);
  }
});

test('password logout choice requires a boolean and invalid choices cannot change credentials or sessions', async () => {
  const user=await fixture(),first=await signIn(user),second=await signIn(user);
  await request(app).put('/api/auth/password').set(header).auth(first.token,{type:'bearer'}).send({currentPassword:password,newPassword:'Changed@123',logoutOtherDevices:'true'}).expect(400);
  await request(app).get('/api/users/me').auth(second.token,{type:'bearer'}).expect(200);
  const stored=await owner<UserRow>('users').where({id:user.id}).first();
  assert.equal(await bcrypt.compare(password,stored!.password_hash),true);
});

test('empty passwords are rejected without changing credentials or consuming verification', async () => {
  const user = await fixture('ADMIN'), session = await signIn(user);
  const login = await request(app).post('/api/auth/login').set(header).send({identifier:user.code, password:''}).expect(400);
  assert.equal(login.body.errors.password, 'Mật khẩu không được rỗng');

  for (const data of [{currentPassword:password, newPassword:''}, {currentPassword:'', newPassword:'1'}]) {
    const response = await request(app).put('/api/auth/password').set(header).auth(session.token, {type:'bearer'})
      .send({...data, logoutOtherDevices:true}).expect(400);
    assert.equal(response.body.errors[data.currentPassword ? 'newPassword' : 'currentPassword'], 'Mật khẩu không được rỗng');
  }
  const stored = await owner<UserRow>('users').where({id:user.id}).first();
  assert.equal(stored!.password_hash, passwordHash);
  await request(app).get('/api/users/me').auth(session.token, {type:'bearer'}).expect(200);

  const staff = {code:'4600', fullName:'Mật khẩu bắt buộc', email:'required-password@chat.test', phone:'0967890123'};
  const created = await request(app).post('/api/admin/users').set(header).auth(session.token, {type:'bearer'})
    .send({...staff, password:''}).expect(400);
  assert.equal(created.body.errors.password, 'Mật khẩu không được rỗng');
  assert.equal(await owner('users').where({code:staff.code}).first(), undefined);
  await request(app).post('/api/admin/users').set(header).auth(session.token, {type:'bearer'}).send({...staff, password:'1'}).expect(201);

  const contact = {code:'4601', email:'required-signup@chat.test', phone:'0967890124'};
  const signupId = await verified('register', contact);
  const signup = {code:contact.code, verificationId:signupId, fullName:'Đăng ký mật khẩu'};
  const registered = await request(app).post('/api/auth/register').set(header).send({...signup, password:''}).expect(400);
  assert.equal(registered.body.errors.password, 'Mật khẩu không được rỗng');
  await request(app).post('/api/auth/register').set(header).send({...signup, password:'1'}).expect(201);

  const verificationId = await verified('forgot', {fullName:user.full_name, email:user.email, phone:user.phone});
  const reset = await request(app).post('/api/auth/forgot/reset').set(header).send({verificationId, newPassword:''}).expect(400);
  assert.equal(reset.body.errors.newPassword, 'Mật khẩu không được rỗng');
  await request(app).get('/api/users/me').auth(session.token, {type:'bearer'}).expect(200);
  await request(app).post('/api/auth/login').set(header).send({identifier:user.code, password}).expect(200);
  await request(app).post('/api/auth/forgot/reset').set(header).send({verificationId, newPassword:'1'}).expect(200);
  await request(app).post('/api/auth/login').set(header).send({identifier:user.code, password:'1'}).expect(200);
});

test('password changes accept any nonempty string, preserve every character and allow reuse', async () => {
  const user = await fixture(), session = await signIn(user);
  let currentPassword = password;
  for (const newPassword of unrestrictedPasswords) {
    await request(app).put('/api/auth/password').set(header).auth(session.token, {type:'bearer'})
      .send({currentPassword, newPassword}).expect(200);
    await request(app).post('/api/auth/login').set(header).send({identifier:user.code, password:newPassword}).expect(200);
    await request(app).post('/api/auth/login').set(header).send({identifier:user.code, password:newPassword + 'x'}).expect(401);
    currentPassword = newPassword;
  }
  await request(app).put('/api/auth/password').set(header).auth(session.token, {type:'bearer'})
    .send({currentPassword, newPassword:currentPassword}).expect(200);
  await request(app).post('/api/auth/login').set(header).send({identifier:user.code, password:currentPassword}).expect(200);
  await request(app).put('/api/auth/password').set(header).auth(session.token, {type:'bearer'})
    .send({currentPassword:currentPassword + 'x', newPassword:'1'}).expect(400);
});

test('admin-created accounts accept short, whitespace, Unicode and long passwords', async () => {
  const admin = await signIn(await fixture('ADMIN'));
  for (const [index, chosenPassword] of unrestrictedPasswords.entries()) {
    const code = String(4400 + index);
    await request(app).post('/api/admin/users').set(header).auth(admin.token, {type:'bearer'})
      .send({code, fullName:'Mật khẩu tùy chọn', email:`password${index}@chat.test`, phone:`097123456${index}`, password:chosenPassword}).expect(201);
    await request(app).post('/api/auth/login').set(header).send({identifier:code, password:chosenPassword}).expect(200);
    await request(app).post('/api/auth/login').set(header).send({identifier:code, password:chosenPassword + 'x'}).expect(401);
  }
});

test('signup accepts unrestricted passwords and signs in with the complete value', async () => {
  for (const [index, chosenPassword] of unrestrictedPasswords.entries()) {
    const code = String(4500 + index);
    const verificationId = await verified('register', {code, email:`signup-password${index}@chat.test`, phone:`098123456${index}`});
    await request(app).post('/api/auth/register').set(header)
      .send({code, verificationId, fullName:'Đăng ký tùy chọn', password:chosenPassword}).expect(201);
    await request(app).post('/api/auth/login').set(header).send({identifier:code, password:chosenPassword}).expect(200);
    await request(app).post('/api/auth/login').set(header).send({identifier:code, password:chosenPassword + 'x'}).expect(401);
  }
});

test('password resets accept unrestricted passwords and sign in with the complete value', async () => {
  const user = await fixture();
  for (const newPassword of unrestrictedPasswords) {
    const verificationId = await verified('forgot', {fullName:user.full_name, email:user.email, phone:user.phone});
    await request(app).post('/api/auth/forgot/reset').set(header).send({verificationId, newPassword}).expect(200);
    await request(app).post('/api/auth/login').set(header).send({identifier:user.code, password:newPassword}).expect(200);
    await request(app).post('/api/auth/login').set(header).send({identifier:user.code, password:newPassword + 'x'}).expect(401);
  }
});

test('signup keeps the chosen code, requires both OTPs, assigns AGENT and consumes verification once', async () => {
  const contact = {code:'0099',email:'signup@chat.test', phone:'0931234567'};
  const start = await request(app).post('/api/auth/register/start').set(header).send(contact).expect(200);
  const data = {code:contact.code,verificationId:start.body.verificationId,fullName:'Người đăng ký',password,role:'ADMIN',dob:'2000-01-01',gender:'OTHER'};
  await request(app).post('/api/auth/register').set(header).send(data).expect(400);
  await request(app).post('/api/auth/register/verify').set(header).send({verificationId:data.verificationId,channel:'EMAIL',code:start.body.devCodes.email}).expect(200);
  await request(app).post('/api/auth/register').set(header).send(data).expect(400);
  await request(app).post('/api/auth/register/verify').set(header).send({verificationId:data.verificationId,channel:'PHONE',code:start.body.devCodes.phone}).expect(200);
  const result = await request(app).post('/api/auth/register').set(header).send(data).expect(201);
  assert.equal(result.body.user.role,'AGENT'); assert.equal(result.body.user.code,'0099'); assert.equal(result.body.user.dob,'2000-01-01');
  await request(app).post('/api/auth/register').set(header).send(data).expect(400);
});

test('verification accepts arbitrary numeric codes while expiry and input validation remain enforced', async () => {
  const first = await request(app).post('/api/auth/register/start').set(header).send({code:'0081',email:'otp1@chat.test',phone:'0931234568'}).expect(200);
  await owner('account_verifications').where({id:first.body.verificationId}).update({expires_at:new Date(Date.now()-1000)});
  await request(app).post('/api/auth/register/verify').set(header).send({verificationId:first.body.verificationId,channel:'EMAIL',code:first.body.devCodes.email}).expect(400);
  const second = await request(app).post('/api/auth/register/start').set(header).send({code:'0082',email:'otp2@chat.test',phone:'0931234569'}).expect(200);
  for (const code of ['', 'abc', '1.2', ' 123', '1'.repeat(65)]) {
    await request(app).post('/api/auth/register/verify').set(header).send({verificationId:second.body.verificationId,channel:'EMAIL',code}).expect(400);
  }
  await request(app).post('/api/auth/register/verify').set(header).send({verificationId:second.body.verificationId,channel:'EMAIL',code:'0'}).expect(200);
  await request(app).post('/api/auth/register/verify').set(header).send({verificationId:second.body.verificationId,channel:'PHONE',code:'9876543210'}).expect(200);
});

test('verification works without development OTP codes', async () => {
  const { env } = await import('../src/config/env');
  const previous = env.devOtp;
  env.devOtp = false;
  try {
    const user = await fixture();
    const started = await request(app).post('/api/auth/forgot/start').set(header)
      .send({fullName:user.full_name,email:user.email,phone:user.phone}).expect(200);
    assert.equal(started.body.devCodes, undefined);
    for (const channel of ['EMAIL', 'PHONE']) {
      await request(app).post('/api/auth/forgot/verify').set(header)
        .send({verificationId:started.body.verificationId,channel,code:'123'}).expect(200);
    }
    await request(app).post('/api/auth/forgot/reset').set(header)
      .send({verificationId:started.body.verificationId,newPassword:'123'}).expect(200);
    await request(app).post('/api/auth/login').set(header).send({identifier:user.code,password:'123'}).expect(200);
  } finally { env.devOtp = previous; }
});

test('password reset verifies identity/channels, revokes all sessions and cannot replay', async () => {
  const user = await fixture(), session = await signIn(user);
  const fake = await request(app).post('/api/auth/forgot/start').set(header).send({fullName:'Unknown',email:user.email,phone:user.phone}).expect(200);
  assert.equal(fake.body.devCodes,undefined);
  const verificationId = await verified('forgot',{fullName:user.full_name,email:user.email,phone:user.phone});
  await request(app).post('/api/auth/forgot/reset').set(header).send({verificationId,newPassword:'Recovered@123'}).expect(200);
  await request(app).get('/api/users/me').auth(session.token,{type:'bearer'}).expect(401);
  await session.agent.post('/api/auth/refresh').set(header).send({}).expect(401);
  await request(app).post('/api/auth/forgot/reset').set(header).send({verificationId,newPassword:'Replay@123'}).expect(400);
  await request(app).post('/api/auth/login').set(header).send({identifier:user.code,password:'Recovered@123'}).expect(200);
});

test('admin permissions, concurrent chosen codes, account lock and re-enable', async () => {
  const admin = await signIn(await fixture('ADMIN')), agent = await signIn(await fixture());
  await request(app).get('/api/admin/users').auth(agent.token,{type:'bearer'}).expect(403);
  const results = await Promise.all([1,2,3,4].map(n=>request(app).post('/api/admin/users').set(header).auth(admin.token,{type:'bearer'}).send({code:`700${n}`,fullName:`CSKH ${n}`,email:`staff${n}@chat.test`,phone:`094123456${n}`,password,role:'ADMIN'}).expect(201)));
  assert.equal(new Set(results.map(r=>r.body.user.code)).size,4);
  for (const result of results) { assert.equal(result.body.user.role,'AGENT'); assert.match(result.body.user.code,/^\d{4}$/); }
  assert.deepEqual(results.map(result => result.body.user.code), ['7001','7002','7003','7004']);
  const staff = results[0]!.body.user;
  const staffSession = await signIn({...staff,full_name:staff.fullName} as UserRow);
  await request(app).patch(`/api/admin/users/${staff.id}/status`).set(header).auth(admin.token,{type:'bearer'}).send({status:'DISABLED'}).expect(200);
  await request(app).get('/api/users/me').auth(staffSession.token,{type:'bearer'}).expect(401);
  await request(app).post('/api/auth/login').set(header).send({identifier:staff.code,password}).expect(401);
  await request(app).patch(`/api/admin/users/${staff.id}/status`).set(header).auth(admin.token,{type:'bearer'}).send({status:'ACTIVE'}).expect(200);
  await request(app).get('/api/users/me').auth(staffSession.token,{type:'bearer'}).expect(401);
  const filtered = await request(app).get(`/api/admin/users?q=${staff.code}`).auth(admin.token,{type:'bearer'}).expect(200);
  assert.equal(filtered.body.total,1); assert.equal(filtered.body.users[0].code,staff.code);
  const firstPage = await request(app).get('/api/admin/users?pageSize=5').auth(admin.token,{type:'bearer'}).expect(200);
  const secondPage = await request(app).get('/api/admin/users?pageSize=5&page=2').auth(admin.token,{type:'bearer'}).expect(200);
  assert.equal(firstPage.body.pageSize,5); assert.equal(firstPage.body.users.length,5);
  assert.equal(secondPage.body.users.length,Math.min(5,firstPage.body.total-5));
  const firstIds = new Set(firstPage.body.users.map((user: {id:number}) => user.id));
  assert.ok(secondPage.body.users.every((user: {id:number}) => !firstIds.has(user.id)));
  await request(app).get('/api/admin/users?pageSize=9999').auth(admin.token,{type:'bearer'}).expect(400);
  await request(app).patch(`/api/admin/users/${admin.user.id}/status`).set(header).auth(admin.token,{type:'bearer'}).send({status:'DISABLED'}).expect(403);
});

test('creating users requires a string of four digits and preserves leading zeros', async () => {
  const admin = await signIn(await fixture('ADMIN'));
  const body = {fullName:'Chọn mã',email:'choose-code@chat.test',phone:'0961234567',password};
  for (const code of [undefined,null,1234,'123','12345','12a4','１２３４']) {
    const response = await request(app).post('/api/admin/users').set(header).auth(admin.token,{type:'bearer'}).send({...body,code}).expect(400);
    assert.ok(response.body.errors.code);
  }
  const created = await request(app).post('/api/admin/users').set(header).auth(admin.token,{type:'bearer'}).send({...body,code:'0042'}).expect(201);
  assert.equal(created.body.user.code,'0042');
  await request(app).post('/api/auth/login').set(header).send({identifier:'0042',password}).expect(200);
  const duplicate = await request(app).post('/api/admin/users').set(header).auth(admin.token,{type:'bearer'}).send({...body,code:'0042',email:'duplicate-code@chat.test',phone:'0961234568'}).expect(409);
  assert.match(duplicate.body.errors.code,/đã được sử dụng/);
  const columns = await owner('information_schema.columns').where({table_schema:'public',table_name:'users',column_name:'code'}).first();
  assert.equal(columns.column_default,null);
});

test('simultaneous requests for the same chosen code create only one account', async () => {
  const admin = await signIn(await fixture('ADMIN'));
  const responses = await Promise.all([1,2].map(n=>request(app).post('/api/admin/users').set(header).auth(admin.token,{type:'bearer'}).send({code:'0066',fullName:`Trùng mã ${n}`,email:`race-code${n}@chat.test`,phone:`096234567${n}`,password})));
  assert.deepEqual(responses.map(response=>response.status).sort(),[201,409]);
  assert.match(responses.find(response=>response.status===409)!.body.errors.code,/đã được sử dụng/);
  const count = await owner('users').where({code:'0066'}).count('* as count').first();
  assert.equal(Number(count!.count),1);
});

test('signup rejects occupied codes and can retry a new code after an OTP-time collision', async () => {
  const contact = {email:'signup-race@chat.test',phone:'0963456789'};
  const existing = await fixture();
  const duplicate = await request(app).post('/api/auth/register/start').set(header).send({...contact,code:existing.code}).expect(409);
  assert.ok(duplicate.body.errors.code);
  await request(app).post('/api/auth/register/start').set(header).send({...contact,code:'12x4'}).expect(400);
  const verificationId = await verified('register',{...contact,code:'0070'});
  await fixture('AGENT','0070');
  const body = {verificationId,code:'0070',fullName:'Đổi mã sau xác minh',password};
  await request(app).post('/api/auth/register').set(header).send({...body,code:'123'}).expect(400);
  const collision = await request(app).post('/api/auth/register').set(header).send(body).expect(409);
  assert.ok(collision.body.errors.code);
  const retry = await request(app).post('/api/auth/register').set(header).send({...body,code:'0071'}).expect(201);
  assert.equal(retry.body.user.code,'0071');
});

test('profile validation and contact verification enforce ownership and uniqueness', async () => {
  const first = await signIn(await fixture()), second = await signIn(await fixture());
  await request(app).put('/api/users/me').set(header).auth(first.token,{type:'bearer'}).send({fullName:'Hồ sơ',dob:'2025-02-30'}).expect(400);
  const profile = await request(app).put('/api/users/me').set(header).auth(first.token,{type:'bearer'}).send({fullName:'Hồ sơ mới',dob:'2000-02-29',role:'ADMIN',email:'bypass@chat.test'}).expect(200);
  assert.equal(profile.body.user.role,'AGENT'); assert.notEqual(profile.body.user.email,'bypass@chat.test'); assert.equal(profile.body.user.dob,'2000-02-29');
  const contact = await request(app).post('/api/users/me/contact/start').set(header).auth(first.token,{type:'bearer'}).send({email:'newcontact@chat.test',phone:'0951234567'}).expect(200);
  const id = contact.body.verificationId;
  await request(app).post('/api/users/me/contact/verify').set(header).auth(second.token,{type:'bearer'}).send({verificationId:id,channel:'EMAIL',code:contact.body.devCodes.email}).expect(400);
  for(const channel of ['EMAIL','PHONE']) await request(app).post('/api/users/me/contact/verify').set(header).auth(first.token,{type:'bearer'}).send({verificationId:id,channel,code:contact.body.devCodes[channel.toLowerCase()]}).expect(200);
  const saved = await request(app).put('/api/users/me/contact').set(header).auth(first.token,{type:'bearer'}).send({verificationId:id}).expect(200);
  assert.equal(saved.body.user.email,'newcontact@chat.test');
  await request(app).put('/api/users/me/contact').set(header).auth(first.token,{type:'bearer'}).send({verificationId:id}).expect(400);
});

test('contact update verifies only changed channels and saves the profile atomically', async () => {
  const session=await signIn(await fixture());
  const start=await request(app).post('/api/users/me/contact/start').set(header).auth(session.token,{type:'bearer'}).send({email:'email-only@chat.test',phone:session.user.phone}).expect(200);
  assert.equal(start.body.emailNeedsVerification,true);assert.equal(start.body.phoneNeedsVerification,false);
  const payload={verificationId:start.body.verificationId,fullName:'Hồ sơ xác minh',dob:'2001-03-04',gender:'FEMALE'};
  await request(app).put('/api/users/me/contact').set(header).auth(session.token,{type:'bearer'}).send(payload).expect(400);
  await request(app).post('/api/users/me/contact/verify').set(header).auth(session.token,{type:'bearer'}).send({verificationId:payload.verificationId,channel:'EMAIL',code:start.body.devCodes.email}).expect(200);
  const saved=await request(app).put('/api/users/me/contact').set(header).auth(session.token,{type:'bearer'}).send(payload).expect(200);
  assert.equal(saved.body.user.email,'email-only@chat.test');assert.equal(saved.body.user.phone,session.user.phone);assert.equal(saved.body.user.fullName,'Hồ sơ xác minh');assert.equal(saved.body.user.dob,'2001-03-04');
  const phone=await request(app).post('/api/users/me/contact/start').set(header).auth(session.token,{type:'bearer'}).send({email:saved.body.user.email,phone:'0964567890'}).expect(200);
  assert.equal(phone.body.emailNeedsVerification,false);assert.equal(phone.body.phoneNeedsVerification,true);
  await request(app).post('/api/users/me/contact/verify').set(header).auth(session.token,{type:'bearer'}).send({verificationId:phone.body.verificationId,channel:'PHONE',code:phone.body.devCodes.phone}).expect(200);
  await request(app).put('/api/users/me/contact').set(header).auth(session.token,{type:'bearer'}).send({verificationId:phone.body.verificationId}).expect(200);
});

test('a stale contact verification cannot overwrite newer contact details',async()=>{
  const session=await signIn(await fixture());
  const first=await request(app).post('/api/users/me/contact/start').set(header).auth(session.token,{type:'bearer'}).send({email:'stale-first@chat.test',phone:session.user.phone}).expect(200);
  const second=await request(app).post('/api/users/me/contact/start').set(header).auth(session.token,{type:'bearer'}).send({email:'stale-second@chat.test',phone:session.user.phone}).expect(200);
  for(const challenge of [first,second])await request(app).post('/api/users/me/contact/verify').set(header).auth(session.token,{type:'bearer'}).send({verificationId:challenge.body.verificationId,channel:'EMAIL',code:challenge.body.devCodes.email}).expect(200);
  await request(app).put('/api/users/me/contact').set(header).auth(session.token,{type:'bearer'}).send({verificationId:second.body.verificationId}).expect(200);
  await request(app).put('/api/users/me/contact').set(header).auth(session.token,{type:'bearer'}).send({verificationId:first.body.verificationId}).expect(409);
  const current=await request(app).get('/api/users/me').auth(session.token,{type:'bearer'}).expect(200);assert.equal(current.body.user.email,'stale-second@chat.test');
});

test('avatars require login, validate type/size and remain private to each account',async()=>{
  const first=await signIn(await fixture()),second=await signIn(await fixture());
  await request(app).get('/api/users/me/avatar').expect(401);
  await request(app).get('/api/users/me/avatar').auth(first.token,{type:'bearer'}).expect(404);
  await request(app).put('/api/users/me/avatar').set(header).auth(first.token,{type:'bearer'}).set('Content-Type','image/png').send(Buffer.from('<svg>invalid</svg>')).expect(400);
  await request(app).put('/api/users/me/avatar').set(header).auth(first.token,{type:'bearer'}).set('Content-Type','image/png').send(Buffer.alloc(2*1024*1024+1)).expect(413);
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZ0AAAAASUVORK5CYII=','base64');
  const saved=await request(app).put('/api/users/me/avatar').set(header).auth(first.token,{type:'bearer'}).set('Content-Type','image/png').send(png).expect(200);
  assert.match(saved.body.user.avatarUrl,/^\/api\/users\/me\/avatar\?v=/);
  const image=await request(app).get(saved.body.user.avatarUrl).auth(first.token,{type:'bearer'}).expect(200).expect('Content-Type',/image\/png/);
  assert.deepEqual(image.body,png);assert.equal(image.headers['x-content-type-options'],'nosniff');
  await request(app).get(saved.body.user.avatarUrl).auth(second.token,{type:'bearer'}).expect(404);
  const user=await request(app).get('/api/users/me').auth(first.token,{type:'bearer'}).expect(200);assert.equal(user.body.user.avatarUrl,saved.body.user.avatarUrl);
});

test('mutation endpoints reject missing CSRF header and foreign origins', async () => {
  await request(app).post('/api/auth/login').send({identifier:'0000',password}).expect(403);
  await request(app).post('/api/auth/login').set(header).set('Origin','https://untrusted.example').send({identifier:'0000',password}).expect(403);
});

test('HTTPS same-origin requests work behind the local proxy and foreign origins stay blocked', async () => {
  const user = await fixture();
  const proxy = {'Host':'admin.example.com','X-Forwarded-Proto':'https','X-Forwarded-For':'203.0.113.20'};
  await request(app).post('/api/auth/login').set(header).set(proxy).set('Origin','https://admin.example.com')
    .send({identifier:user.code,password}).expect(200);
  const session = await owner('auth_sessions').where({user_id:user.id}).first();
  assert.equal(session.ip, '203.0.113.20');
  await request(app).post('/api/auth/login').set(header).set(proxy).set('Origin','https://foreign.example')
    .send({identifier:user.code,password}).expect(403);
  await request(app).post('/api/auth/login').set(proxy).set('Origin','https://admin.example.com')
    .send({identifier:user.code,password}).expect(403);
});

test('forwarded client IPs have separate login rate limits', async () => {
  const { hashToken } = await import('../src/lib/auth');
  await owner('auth_rate_limits').insert({key:hashToken('login:203.0.113.21'),attempts:30,window_end:new Date(Date.now()+60000)});
  const user = await fixture();
  await request(app).post('/api/auth/login').set(header).set('X-Forwarded-For','203.0.113.21')
    .send({identifier:user.code,password}).expect(429);
  await request(app).post('/api/auth/login').set(header).set('X-Forwarded-For','203.0.113.22')
    .send({identifier:user.code,password}).expect(200);
});

test('audit has account events without passwords, tokens or OTPs', async () => {
  const events = await db('audit_events').select('*');
  assert.ok(events.length > 0);
  const serialized = JSON.stringify(events);
  for (const secret of [password,'Recovered@123','Changed@123','refresh_token_hash','email_code_hash']) assert.equal(serialized.includes(secret),false);
});

test('authentication rate limit responds with Retry-After', async () => {
  await request(app).post('/api/auth/login').set(header).send({identifier:'9999',password:'wrong'}).expect(401);
  await owner('auth_rate_limits').where('key','in',owner('auth_rate_limits').select('key')).update({attempts:100,window_end:new Date(Date.now()+60000)});
  const response = await request(app).post('/api/auth/login').set(header).send({identifier:'9999',password:'wrong'}).expect(429);
  assert.ok(Number(response.headers['retry-after'])>0);
});
