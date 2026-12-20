import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PmsClient, PmsError, normalizeListingUrl } from '../src/modules/pms/client';
import { definitions, parseTool, toolDefinitions } from '../src/modules/pms/contracts';
import { bookerContact, bookingSummary } from '../src/modules/pms/stay-summary';

const listingUrl='https://pms.test/api/external/v1/listings/123';
const config={listingUrl,apiKey:'unit-pms-key',timeoutMs:1000};
const identity={name:'Khách kiểm thử',phone:'0901234567'};

test('booking summaries include the current booker name and phone and only expose those contact fields',()=>{
  const guest={name:'  Nguyễn Thị Lan  ',phone:'  0912345678  ',email:'private@example.test',note:'ghi chú riêng'};
  const booking={status:'CONFIRMED',checkIn:'2027-01-10',checkOut:'2027-01-12',guestCount:8,guest};
  const text=bookingSummary(booking,1000000,identity);
  assert.match(text,/Người đặt: Nguyễn Thị Lan\.\nSố điện thoại: 0912345678\./);
  assert.doesNotMatch(text,/private@example|ghi chú riêng|0901234567/);
  assert.deepEqual(bookerContact(booking),{name:'Nguyễn Thị Lan',phone:'0912345678'});
});

test('redacted booking contacts use the saved booker and missing fields remain unknown',()=>{
  assert.match(bookingSummary({status:'UNPAID',depositAmount:0},undefined,identity),
    /Người đặt: Khách kiểm thử\.\nSố điện thoại: 0901234567\./);
  assert.deepEqual(bookerContact({guest:{name:'Lan',phone:null}},identity),{name:'Lan',phone:identity.phone});
  assert.deepEqual(bookerContact({quote:{guest:identity}}),identity);
  assert.match(bookingSummary({guest:{name:'Lan',phone:12345}}),/Người đặt: Lan\.\nSố điện thoại: Chưa có thông tin\./);
  assert.match(bookingSummary({}),/Người đặt: Chưa có thông tin\.\nSố điện thoại: Chưa có thông tin\./);
});

test('all PMS tools have serializable schemas and are filtered by granted scopes',()=>{
  assert.equal(Object.keys(definitions).length,14);
  const tools=toolDefinitions(['availability:read','rates:read'],false,true);
  assert.deepEqual(tools.map(t=>t.name).sort(),['pms_availability','pms_quote','pms_rates','pms_search_availability']);
  assert.equal(toolDefinitions(['reservations:read','reservations:write'],false,true).some(t=>definitions[t.name]!.write),false);
  assert.equal(toolDefinitions(['reservations:read','guests:read'],false,false).length,0);
  for(const definition of Object.values(definitions))assert.ok(definition.schema);
  for(const tool of toolDefinitions(['availability:read','rates:read','reservations:read','reservations:write','guests:read'],true,true)){
    assert.equal(tool.parameters.type,'object');assert.equal(tool.strict,false);JSON.stringify(tool);
  }
});

test('schema rejects impossible dates, unknown fields, wrong booking-request kinds and mixed targets',()=>{
  for(const [name,input] of [
    ['pms_quote',{checkIn:'2027-02-30',checkOut:'2027-03-02'}],
    ['pms_quote',{checkIn:'2027-03-02',checkOut:'2027-03-01'}],
    ['pms_create_hold',{checkIn:'2027-01-10',checkOut:'2027-01-11',guestCount:8,guest:identity,expectedTotal:1000,paid:true}],
    ['pms_create_booking_request',{kind:'E07',holdId:'1',summary:'Kiểm tra tiền'}],
    ['pms_create_booking_request',{kind:'CANCELLATION',holdId:'1',summary:'Hủy',requested:{}}],
    ['pms_create_booking_request',{kind:'REFUND',holdId:'1',reservationId:'2',summary:'Hoàn',requested:{amount:10}}],
    ['pms_create_booking_request',{kind:'TRANSFER',holdId:'1',summary:'Đổi',requested:{guest:identity}}],
    ['pms_create_booking_request',{kind:'REFUND',reservationId:'2',summary:'Hoàn',requested:{amount:10}}],
    ['pms_create_booking_request',{kind:'REFUND',holdId:'1',summary:'Hoàn',requested:{amount:-1}}],
    ['pms_create_booking_request',{kind:'REFUND',holdId:'1',summary:'Hoàn',requested:{amount:1,time:'10:00'}}],
    ['pms_update_hold',{holdId:'1',durationMinutes:30}],
    ['pms_update_hold',{holdId:'1',checkIn:'2027-01-01'}],
    ['pms_update_reservation',{reservationId:'1',guest:identity}],
    ['pms_create_payment',{holdId:'1',purpose:'BALANCE'}],
    ['pms_create_payment',{holdId:'1',reservationId:'2',purpose:'DEPOSIT'}],
    ['pms_create_payment',{reservationId:'2',purpose:'BALANCE',amount:1}],
    ['pms_create_payment',{reservationId:'2',purpose:'BALANCE',paymentUrl:'https://untrusted.test'}],
    ['pms_search_availability',{from:'2027-01-01',to:'2027-03-01',nights:1}],
  ] as const)assert.throws(()=>parseTool(name,input),name);
});

test('staff-review APIs are absent from chatbot tools even with every scope',()=>{
  const names=toolDefinitions(['availability:read','rates:read','reservations:read','reservations:write','guests:read'],true,true).map(t=>t.name);
  for(const name of ['pms_create_booking_request','pms_get_booking_request','pms_cancel_reservation']){
    assert.ok(!names.includes(name));assert.throws(()=>parseTool(name,{}));
  }
});

test('PMS URL is server-pinned and never accepts credentials or arbitrary model paths',async()=>{
  for(const url of ['https://user:pass@pms.test/api/external/v1/listings/1','file:///api/external/v1/listings/1',
    'https://pms.test/api/external/v1/listings/1?key=x','http://pms.test/api/external/v1/listings/1'])assert.throws(()=>normalizeListingUrl(url));
  assert.equal(normalizeListingUrl('http://localhost:3000/api/external/v1/listings/123/'),'http://localhost:3000/api/external/v1/listings/123');
  const client=new PmsClient(config,async()=>{throw new Error('Must not fetch');});
  await assert.rejects(client.request({method:'GET',path:'https://other.test/secrets'}),PmsError);
  await assert.rejects(client.request({method:'POST',path:'/holds',body:{}}),e=>e instanceof PmsError&&e.code==='IDEMPOTENCY_REQUIRED');
});

test('network retry preserves exact key, If-Match, URL and body; 202 stays pending',async()=>{
  const calls:{url:string;init:RequestInit}[]=[];
  const client=new PmsClient(config,async(input,init)=>{
    calls.push({url:String(input),init:init!});
    if(calls.length===1)throw new Error('private-transport-error');
    return Response.json({data:{id:'request-id',status:'OPEN'}},{status:202,headers:{'x-request-id':'trace-1','idempotency-replayed':'true'}});
  });
  const input={method:'POST' as const,path:'/booking-requests',version:3,idempotencyKey:'same-key',body:{kind:'CANCELLATION',holdId:'1'}};
  const result=await client.request(input);
  assert.equal(result.status,202);assert.equal(result.data.status,'OPEN');assert.equal(result.replayed,true);
  assert.equal(calls.length,2);assert.equal(calls[0]!.url,listingUrl+'/booking-requests');
  for(const call of calls){
    assert.equal(new Headers(call.init.headers).get('authorization'),'Bearer unit-pms-key');
    assert.equal(new Headers(call.init.headers).get('idempotency-key'),'same-key');
    assert.equal(new Headers(call.init.headers).get('if-match'),'"3"');
    assert.equal(call.init.body,JSON.stringify(input.body));assert.equal(call.init.redirect,'error');
  }
});

test('412 never retries automatically, errors do not leak upstream credentials',async()=>{
  let calls=0;
  const client=new PmsClient(config,async()=>{calls++;return Response.json({error:{code:'SECRET_API_KEY',message:config.apiKey}},{status:412});});
  await assert.rejects(client.request({method:'PATCH',path:'/holds/1',version:1,idempotencyKey:'test-412',body:{note:'new'}}),e=>{
    assert.ok(e instanceof PmsError);assert.equal(e.status,412);assert.equal(e.uncertain,false);
    assert.equal(e.code,'PMS_HTTP_ERROR');assert.ok(!e.message.includes(config.apiKey));return true;
  });assert.equal(calls,1);
});

test('429 cooldown is shared across clients using the same key',async()=>{
  let calls=0;
  const fetcher:typeof fetch=async()=>{calls++;return Response.json({error:{}},{status:429,headers:{'Retry-After':'10'}});};
  const a=new PmsClient({...config,apiKey:'test-rate-limit-key'},fetcher);
  const b=new PmsClient({...config,apiKey:'test-rate-limit-key'},fetcher);
  await assert.rejects(a.request({method:'GET',path:'/rates?from=2027-01-01&to=2027-01-02'}),e=>e instanceof PmsError&&e.retryAfterMs===10000);
  await assert.rejects(b.request({method:'POST',path:'/quotes',body:{}}),e=>e instanceof PmsError&&e.status===429&&e.retryAfterMs>0);
  assert.equal(calls,1);
});

test('unknown write outcomes remain uncertain after bounded retries',async()=>{
  let calls=0;
  const client=new PmsClient(config,async()=>{calls++;throw new Error(config.apiKey);});
  await assert.rejects(client.request({method:'POST',path:'/holds',idempotencyKey:'unknown',body:{}}),e=>e instanceof PmsError&&e.uncertain&&!e.message.includes(config.apiKey));
  assert.equal(calls,3);
});

test('a 429 after an uncertain write attempt cannot turn an unknown outcome into a definite failure',async()=>{
  let calls=0;
  const client=new PmsClient({...config,apiKey:'test-mixed-failure-key'},async()=>{
    calls++;
    if(calls===1)return Response.json({error:{}},{status:500});
    return Response.json({error:{}},{status:429,headers:{'retry-after':'10'}});
  });
  await assert.rejects(client.request({method:'POST',path:'/holds',idempotencyKey:'mixed-failures',body:{}}),e=>e instanceof PmsError&&e.status===429&&e.uncertain);
  assert.equal(calls,2);
});
