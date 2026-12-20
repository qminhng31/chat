import { assertTestDatabase } from './helpers/test-database';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import knex, { type Knex } from 'knex';
import type { Express } from 'express';
import { DEFAULT_CHATBOT_SETTINGS, normalizeSettings } from '../src/modules/chatbot-settings/contracts';
import { up as removeChatbotColors } from '../src/db/migrations/008_remove_chatbot_colors';

let db:Knex,owner:Knex,app:Express,admin:string,otherAdmin:string,agent:string;
const headers={'X-Requested-With':'chat'};
const tables='chatbot_document_versions, chatbot_documents, chatbot_assets, chatbot_trials, chatbot_settings_history, chatbot_settings, ai_jobs, internal_notes, user_avatars, conversation_events, messages, conversations, chat_visitors, audit_events, auth_rate_limits, account_verifications, auth_sessions, users';
const get=(path:string,token?:string)=>{const req=request(app).get(path);return token?req.auth(token,{type:'bearer'}):req;};
const put=(body:unknown,token=admin)=>request(app).put('/api/admin/chatbot/settings').set(headers).auth(token,{type:'bearer'}).send(body);
const snapshot=async()=>(await get('/api/admin/chatbot/settings',admin).expect(200)).body;
before(async()=>{
  process.env.NODE_ENV='test';const config=await import('../src/config/db');assertTestDatabase(config.connection.database);db=config.db;
  owner=knex({client:'pg',connection:{...config.connection,user:process.env.DB_MIGRATION_USER,password:process.env.DB_MIGRATION_PASSWORD}});
  assertTestDatabase((await owner.raw('SELECT current_database() AS name')).rows[0].name);await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
  const hash=await bcrypt.hash('Chat@12345',12);
  for(const [code,name,role,phone]of[['7000','Admin thiết lập','ADMIN','+84910000000'],['7001','Admin thứ hai','ADMIN','+84910000001'],['7002','Nhân viên','AGENT','+84910000002']]){
    await owner('users').insert({code,full_name:name,role,phone,email:`${code}@settings.test`,password_hash:hash});
  }
  app=(await import('../src/app')).createApp();
  const login=async(identifier:string)=>(await request(app).post('/api/auth/login').set(headers).send({identifier,password:'Chat@12345'}).expect(200)).body.accessToken;
  [admin,otherAdmin,agent]=await Promise.all(['7000','7001','7002'].map(login));
});
after(async()=>{if(owner){await owner.raw(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);await owner.destroy();}if(db)await db.destroy();});

test('public settings expose chatbot configuration; administration and history require ADMIN',async()=>{
  const initial=(await get('/api/chatbot/settings').expect(200)).body;
  assert.deepEqual(initial,{settings:DEFAULT_CHATBOT_SETTINGS});
  await get('/api/admin/chatbot/settings').expect(401);
  await get('/api/admin/chatbot/settings',agent).expect(403);
  await get('/api/admin/chatbot/settings/history',agent).expect(403);
  await put({expectedRevision:0,settings:DEFAULT_CHATBOT_SETTINGS},agent).expect(403);
  assert.equal((await snapshot()).revision,0);
});
test('saving applies settings directly and preserves actor and exact before/after history',async()=>{
  const previous=await snapshot();const settings={...previous.settings,name:'Trợ lý Biển Xanh',greeting:'Xin chào, mình có thể hỗ trợ gì cho bạn?',languages:['vi','en'],suggestedQuestions:['Có hồ bơi không?','Giờ nhận phòng?']};
  const saved=(await put({expectedRevision:previous.revision,settings}).expect(200)).body;
  assert.equal(saved.revision,1);assert.equal(saved.updatedBy,'Admin thiết lập');assert.ok(saved.updatedAt);assert.deepEqual(saved.settings,settings);
  assert.deepEqual((await get('/api/chatbot/settings').expect(200)).body,{settings:saved.settings});
  const history=(await get('/api/admin/chatbot/settings/history',admin).expect(200)).body;
  assert.equal(history.entries.length,1);assert.equal(history.entries[0].actorName,'Admin thiết lập');assert.ok(history.entries[0].changedFields.includes('greeting'));
  const detail=(await get('/api/admin/chatbot/settings/history/'+history.entries[0].id,admin).expect(200)).body;
  assert.deepEqual(detail.previous,previous.settings);assert.deepEqual(detail.settings,saved.settings);
  const audit=await owner('audit_events').where({action:'CHATBOT_SETTINGS_UPDATED'}).first();assert.equal(audit.details.revision,1);assert.equal('settings' in audit.details,false);
});
test('unchanged saves do not add a revision or history, and CSRF remains enforced',async()=>{
  const current=await snapshot();assert.equal((await put({expectedRevision:current.revision,settings:current.settings}).expect(200)).body.revision,current.revision);
  assert.equal((await owner('chatbot_settings_history')).length,1);
  await request(app).put('/api/admin/chatbot/settings').auth(admin,{type:'bearer'}).send({expectedRevision:current.revision,settings:current.settings}).expect(403);
});
test('simultaneous editors cannot overwrite each other with stale revisions',async()=>{
  const current=await snapshot();
  const replies=await Promise.all([admin,otherAdmin].map((token,i)=>put({expectedRevision:current.revision,settings:{...current.settings,name:`Cấu hình ${i+1}`}},token)));
  assert.deepEqual(replies.map(reply=>reply.status).sort(),[200,409]);
  const updated=await snapshot();assert.equal(updated.revision,current.revision+1);
  assert.equal((await owner('chatbot_settings_history').where({revision:updated.revision})).length,1);
});
test('validation rejects invalid content, unsupported settings and unsafe logos without changing state',async()=>{
  const current=await snapshot();
  const invalid=[{name:''},{primaryColor:'#312d2a'},{backgroundColor:'#fbf9f8'},{greeting:''},{languages:[]},{languages:['vi','vi']},{languages:['invalid']},
    {suggestedQuestions:['Lặp','lặp']},{suggestedQuestions:['']},{suggestedQuestions:Array.from({length:9},(_,i)=>`Câu ${i}`)},{suggestedQuestions:['x'.repeat(121)]},
    {logoDataUrl:'data:image/svg+xml;base64,PHN2Zz4='},{logoDataUrl:'data:image/webp;base64,PHNjcmlwdD4='},{logoDataUrl:'https://example.com/logo.png'},{unexpected:true}];
  for(const fields of invalid)await put({expectedRevision:current.revision,settings:{...current.settings,...fields}}).expect(400);
  await put({settings:current.settings}).expect(400);assert.deepEqual(await snapshot(),current);
});
test('history pagination is complete, stable and restricted to admins',async()=>{
  await owner('auth_rate_limits').delete();
  let current=await snapshot();
  for(let i=0;i<22;i++)current=(await put({expectedRevision:current.revision,settings:{...current.settings,name:`Phiên bản kiểm tra ${i}`}}).expect(200)).body;
  const first=(await get('/api/admin/chatbot/settings/history',admin).expect(200)).body;assert.equal(first.entries.length,20);assert.ok(first.nextCursor);
  const second=(await get('/api/admin/chatbot/settings/history?before='+first.nextCursor,admin).expect(200)).body;assert.equal(second.nextCursor,null);
  const all=[...first.entries,...second.entries];assert.equal(new Set(all.map(entry=>entry.id)).size,24);assert.equal(all[0].revision,current.revision);
  await get('/api/admin/chatbot/settings/history?before=invalid',admin).expect(400);
  await get('/api/admin/chatbot/settings/history/99999999',admin).expect(404);
});

test('normalization strips obsolete fields while keeping defaults and supported settings',()=>{
  const legacy={...structuredClone(DEFAULT_CHATBOT_SETTINGS),name:'Tên đang sử dụng',primaryColor:'#006b8f',backgroundColor:'#f5f4f2',unexpected:true};
  assert.deepEqual(normalizeSettings(legacy),{...DEFAULT_CHATBOT_SETTINGS,name:'Tên đang sử dụng'});
  assert.deepEqual(normalizeSettings({}),DEFAULT_CHATBOT_SETTINGS);
});

test('legacy storage never exposes removed settings or history fields through the API',async()=>{
  const current=await snapshot(),history=await owner('chatbot_settings_history').orderBy('id','desc').first();
  const colors={primaryColor:'#006b8f',backgroundColor:'#f5f4f2'};
  await owner('chatbot_settings').where({id:1}).update({settings:{...current.settings,...colors}});
  await owner('chatbot_settings_history').where({id:history.id}).update({
    previous_settings:{...history.previous_settings,...colors},settings:{...history.settings,...colors},
    changed_fields:JSON.stringify([...history.changed_fields,...Object.keys(colors)]),
  });
  try{
    assert.deepEqual((await get('/api/chatbot/settings').expect(200)).body.settings,current.settings);
    assert.deepEqual(await snapshot(),current);
    const entries=(await get('/api/admin/chatbot/settings/history',admin).expect(200)).body.entries;
    assert.deepEqual(entries.find((entry:{id:string})=>entry.id===String(history.id)).changedFields,history.changed_fields);
    const detail=(await get('/api/admin/chatbot/settings/history/'+history.id,admin).expect(200)).body;
    assert.deepEqual(detail.previous,normalizeSettings(history.previous_settings));
    assert.deepEqual(detail.settings,normalizeSettings(history.settings));
    assert.deepEqual(detail.changedFields,history.changed_fields);
  }finally{
    await owner('chatbot_settings').where({id:1}).update({settings:current.settings});
    await owner('chatbot_settings_history').where({id:history.id}).update({previous_settings:history.previous_settings,settings:history.settings,changed_fields:JSON.stringify(history.changed_fields)});
  }
});

test('color cleanup migrates live, trial and historical data without losing other data or revisions',async()=>{
  const trx=await owner.transaction();
  try{
    const colors={primaryColor:'#006b8f',backgroundColor:'#f5f4f2'},trialId=randomUUID();
    const current=await trx('chatbot_settings').where({id:1}).first();
    const [live]=await trx('chatbot_settings').where({id:1}).update({settings:{...current.settings,...colors}}).returning('*');
    const [trial]=await trx('chatbot_trials').insert({id:trialId,name:'Phiên kiểm tra dọn dữ liệu',settings:{...DEFAULT_CHATBOT_SETTINGS,...colors},revision:7,created_by_name:'Admin thiết lập',expires_at:new Date(Date.now()+86400000)}).returning('*');
    const [history]=await trx('chatbot_settings_history').insert({revision:7,trial_id:trialId,actor_name:'Admin thiết lập',
      previous_settings:{...DEFAULT_CHATBOT_SETTINGS,...colors},settings:{...DEFAULT_CHATBOT_SETTINGS,...colors,greeting:'Lời chào mới'},
      changed_fields:JSON.stringify(['primaryColor','greeting','backgroundColor']),
    }).returning('*');
    await removeChatbotColors(trx);
    assert.deepEqual(await trx('chatbot_settings').where({id:1}).first(),{...live,settings:current.settings});
    assert.deepEqual(await trx('chatbot_trials').where({id:trialId}).first(),{...trial,settings:DEFAULT_CHATBOT_SETTINGS});
    const cleaned={...history,previous_settings:DEFAULT_CHATBOT_SETTINGS,settings:{...DEFAULT_CHATBOT_SETTINGS,greeting:'Lời chào mới'},changed_fields:['greeting']};
    assert.deepEqual(await trx('chatbot_settings_history').where({id:history.id}).first(),cleaned);
    await removeChatbotColors(trx);
    assert.deepEqual(await trx('chatbot_settings_history').where({id:history.id}).first(),cleaned);
  }finally{await trx.rollback();}
});
