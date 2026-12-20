import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {chatbotAssets,parseStoredScenarioState} from '../src/modules/conversations/knowledge';
let createTools:typeof import('../src/modules/conversations/chat-tools').createReferenceTools;
const signal=()=>new AbortController().signal;
before(async()=>{process.env.NODE_ENV='test';createTools=(await import('../src/modules/conversations/chat-tools')).createReferenceTools;});
after(async()=>{await(await import('../src/config/db')).db.destroy();});
const call=async(t:ReturnType<typeof createTools>,name:string,args:unknown)=>t.execute(name,args,signal()) as Promise<any>;
const stay={check_in:'2027-01-10',check_out:'2027-01-12',guest_count:8};

test('rules require a valid TH/PS before knowledge or PMS work; backend TT cannot be selected',async()=>{
 const t=createTools('Hỏi giá');assert.equal(t.requiredTool,'get_scenario');
 assert.equal((await call(t,'knowledge_search',{query:'giá'})).code,'SCENARIO_REQUIRED');
 assert.equal((await call(t,'get_scenario',{scenario_id:'TH-999'})).code,'SCENARIO_NOT_FOUND');
 assert.equal((await call(t,'get_scenario',{scenario_id:'TT-1'})).code,'INVALID_ARGUMENTS');
 const result=await call(t,'get_scenario',{scenario_id:'TH-3'});
 assert.equal(result.SCENARIO_DATA.scenario.source.file,'product_docs/rules.xlsx');
 assert.equal(t.requiredTool,undefined);assert.equal(result.SCENARIO_DATA.scenario.steps.length,4);
});

test('known facts can select the appropriate step; skipping requires context and required details',async()=>{
 const t=createTools('Chốt lịch');await call(t,'get_scenario',{scenario_id:'TH-4'});
 assert.equal((await call(t,'update_scenario_state',{step_id:'TH-4:4'})).code,'STEP_CONTEXT_REQUIRED');
 assert.equal((await call(t,'update_scenario_state',{step_id:'TH-4:4',skip_reason:'đã có thông tin'})).code,'MISSING_STEP_DETAILS');
 const details={...stay,booker_name:'Lan',booker_phone:'0901234567'};
 assert.equal((await call(t,'update_scenario_state',{step_id:'TH-4:4',details,skip_reason:'Khách đã cung cấp đủ thông tin và đã báo giá'})).ok,true);
 assert.equal(t.scenarioState?.step_id,'TH-4:4');
 assert.equal((await call(t,'update_scenario_state',{step_id:'TH-4:5',status:'COMPLETE'})).code,'SCENARIO_NOT_AT_FINAL_STEP');
});

test('invalid dates or untrusted financial flags do not overwrite saved facts',async()=>{
 const t=createTools('Báo giá');await call(t,'get_scenario',{scenario_id:'TH-3'});
 await call(t,'update_scenario_state',{step_id:'TH-3:1',details:stay});const saved=structuredClone(t.scenarioState);
 for(const details of [{check_out:'2027-01-09'},{guest_count:-1},{guest_count:1.5},{booker_phone:'bad'},{paid:true}]){
  const result=await call(t,'update_scenario_state',{step_id:'TH-3:1',details});assert.equal(result.ok,false);assert.deepEqual(t.scenarioState,saved);
 }
});

test('a duration-only answer cannot supply or default the guest count',async()=>{
 const history=[{role:'user' as const,content:'ngay mai con phong k'},
  {role:'assistant' as const,content:'Bạn muốn ở mấy đêm, và đoàn mình có tổng cộng bao nhiêu khách ạ?'}];
 for(const message of ['1 dem thoi','1 đêm thôi','2 đêm','Một đêm thôi ạ','just 1 night']){
  const t=createTools(message,history);await call(t,'get_scenario',{scenario_id:'TH-2'});
  const dates={check_in:'2026-12-18',check_out:'2026-12-19'};
  await call(t,'update_scenario_state',{step_id:'TH-2:1',details:dates});
  const saved=structuredClone(t.scenarioState);
  for(const guest_count of [1,2]){
   const result=await call(t,'update_scenario_state',{step_id:'TH-2:1',details:{guest_count}});
   assert.equal(result.code,'GUEST_COUNT_NOT_PROVIDED',message);
   assert.deepEqual(t.scenarioState,saved);
  }
  t.reviewReply!('Đêm 18/12/2026 còn trống cho 1 khách. Giá 1 đêm là 3.500.000đ.');
  assert.equal(t.finalReply?.text,'Bạn cho Nhà biết đoàn mình có tổng cộng bao nhiêu khách ạ?');
 }
});

test('a duration-only reply preserves known guests and can recover an explicit earlier total',async()=>{
 const initial=createTools('Đoàn mình 8 khách');await call(initial,'get_scenario',{scenario_id:'TH-2'});
 await call(initial,'update_scenario_state',{step_id:'TH-2:1',details:{guest_count:8}});
 const known=createTools('1 dem thoi',[],initial.scenarioState);await call(known,'get_scenario',{scenario_id:'TH-2'});
 assert.equal((await call(known,'update_scenario_state',{step_id:'TH-2:1',details:{guest_count:1}})).code,'GUEST_COUNT_NOT_PROVIDED');
 assert.equal((await call(known,'update_scenario_state',{step_id:'TH-2:1',details:{guest_count:8}})).ok,true);
 known.reviewReply!('Nhà sẽ kiểm tra đêm Bạn muốn ở.');assert.equal(known.finalReply,undefined);
 const recovered=createTools('1 đêm thôi',[{role:'user',content:'Đoàn mình 8 khách, mai còn phòng không?'}]);
 await call(recovered,'get_scenario',{scenario_id:'TH-2'});
 assert.equal((await call(recovered,'update_scenario_state',{step_id:'TH-2:1',details:{guest_count:1}})).code,'GUEST_COUNT_NOT_PROVIDED');
 assert.equal((await call(recovered,'update_scenario_state',{step_id:'TH-2:1',details:{guest_count:8}})).ok,true);
});

test('customers can provide both duration and guests or answer the guest question with a number',async()=>{
 for(const message of ['1 đêm, 8 khách','1 dem 8 nguoi','1 night, 8 guests','8']){
  const t=createTools(message);await call(t,'get_scenario',{scenario_id:'TH-2'});
  assert.equal((await call(t,'update_scenario_state',{step_id:'TH-2:1',details:{guest_count:8}})).ok,true,message);
 }
});

test('duration-only reply review preserves availability results and questions about missing dates',async()=>{
 for(const text of ['Bạn muốn nhận nhà ngày nào ạ?','Đêm Bạn muốn ở không còn trống ạ.',
  'Đêm Bạn muốn ở còn trống. Đoàn mình có tổng cộng bao nhiêu khách ạ?']){
  const t=createTools('1 đêm thôi');await call(t,'get_scenario',{scenario_id:'TH-2'});
  t.reviewReply!(text);assert.equal(t.finalReply,undefined,text);
 }
});

test('PS ends the current TH, preserves customer facts and does not revive its old step',async()=>{
 const t=createTools('Hỏi giá');await call(t,'get_scenario',{scenario_id:'TH-3'});
 await call(t,'update_scenario_state',{step_id:'TH-3:2',details:stay});
 await call(t,'get_scenario',{scenario_id:'PS-1'});
 assert.ok(t.scenarioState?.ended_scenarios.includes('TH-3'));assert.deepEqual(t.scenarioState?.details,stay);
 await call(t,'get_scenario',{scenario_id:'TH-3'});assert.equal(t.scenarioState?.step_id,'TH-3:1');
 assert.equal(t.scenarioState?.details.guest_count,8);
});

test('a side question suspends and resumes the current TH across turns',async()=>{
 const t=createTools('Hỏi giá');await call(t,'get_scenario',{scenario_id:'TH-3'});
 await call(t,'update_scenario_state',{step_id:'TH-3:2',details:stay});await call(t,'get_scenario',{scenario_id:'TH-9'});
 const next=createTools('Tiếp tục',[],t.scenarioState);await call(next,'get_scenario',{scenario_id:'TH-3'});
 assert.equal(next.scenarioState?.step_id,'TH-3:2');assert.equal(next.scenarioState?.details.guest_count,8);
});

test('new rules revisions reset progress while retaining known facts; old workflow IDs are retired',async()=>{
 const old={scenario_id:'CS-003',step_id:'CS-003:2',status:'WAITING_CUSTOMER',clarification_count:0,
 details:{check_in:stay.check_in,check_out:stay.check_out,adults:6,children_ages:[2,7],booker_name:'Lan'}};
 const migrated=parseStoredScenarioState(old)!;assert.equal(migrated.scenario_id,'TH-1');assert.equal(migrated.details.guest_count,8);
 assert.equal(migrated.details.booker_name,'Lan');assert.equal('adults' in migrated.details,false);
 const t=createTools('Tiếp tục',[],{...migrated,scenario_id:'TH-3',step_id:'TH-3:3',rules_revision:'old'});
 assert.equal(t.scenarioState?.step_id,'TH-3:1');assert.equal(t.scenarioState?.details.check_out,stay.check_out);
});

test('capacity includes every guest and exactly 15 is permitted',async()=>{
 const t=createTools('Đoàn 15 người');await call(t,'get_scenario',{scenario_id:'PS-2'});
 assert.equal((await call(t,'update_scenario_state',{step_id:'PS-2:1',details:{guest_count:15}})).requires_capacity_review,false);
 assert.equal((await call(t,'update_scenario_state',{step_id:'PS-2:1',details:{guest_count:16}})).requires_capacity_review,true);
});

test('a mixed booking change hands off immediately with all facts and no PMS tool call',async()=>{
 const t=createTools('Đổi ngày và tăng thành 9 người');await call(t,'get_scenario',{scenario_id:'TH-7'});
 await call(t,'update_scenario_state',{step_id:'TH-7:1',details:{guest_count:9,requested_changes:['guest_count','dates']}});
 assert.equal(t.finalReply?.action,'HANDOFF');assert.equal(t.scenarioState?.status,'WAITING_HUMAN');
 assert.match(t.internalNotes!.join('\n'),/9.*requested_changes/);
 const direct=createTools('Đổi thành 9 người');await call(direct,'get_scenario',{scenario_id:'TH-7'});
 await call(direct,'update_scenario_state',{step_id:'TH-7:1',details:{guest_count:9,requested_changes:['guest_count']}});
 assert.equal(direct.finalReply,undefined);
});

test('approval-required cancellation, early checkout and special payments transfer immediately',async()=>{
 for(const scenario_id of ['TH-13','TH-17','TH-19']){
  const t=createTools('Yêu cầu hỗ trợ');await call(t,'get_scenario',{scenario_id});assert.equal(t.finalReply?.action,'HANDOFF');
  assert.ok(t.internalNotes?.length);assert.equal(t.requiredTool,undefined);
 }
});

test('invoice information and standalone internal notes are retained for staff',async()=>{
 const t=createTools('Xin hóa đơn');await call(t,'get_scenario',{scenario_id:'TH-14'});
 await call(t,'update_scenario_state',{step_id:'TH-14:1',details:{company_name:'Công ty A',tax_code:'0101234567',invoice_email:'invoice@example.test'}});
 await call(t,'request_human_support',{reason:'Khách yêu cầu xuất hóa đơn VAT'});
 assert.match(t.internalNotes!.join('\n'),/Công ty A.*0101234567.*invoice@example.test/);
 const note=createTools('Góp ý');await call(note,'get_scenario',{scenario_id:'TH-23'});
 assert.equal((await call(note,'add_internal_note',{body:'khách đánh giá: cần thay đèn'})).pending,true);
 assert.equal(note.finalReply,undefined);assert.equal(note.internalNotes?.[0],'khách đánh giá: cần thay đèn');
});

test('TH-11 requires only the send-all-media tool and does not perform RAG or filtering',async()=>{
 const t=createTools('Xin ảnh');await call(t,'get_scenario',{scenario_id:'TH-11'});
 assert.equal(t.requiredTool,'send_all_media');
 assert.equal((await call(t,'knowledge_search',{query:'ảnh'})).code,'MEDIA_TOOL_REQUIRED');
 assert.equal((await call(t,'send_all_media',{filter:'pool'})).code,'INVALID_ARGUMENTS');
 const result=await call(t,'send_all_media',{});assert.equal(result.ok,true);
 assert.ok(t.finalReply?.attachments?.length);assert.equal(t.finalReply?.attachments?.length,result.count);
 assert.equal(t.scenarioState?.status,'COMPLETE');assert.equal(t.requiredTool,undefined);
});

test('unknown knowledge remains unknown and complete topics are retrieved on demand',async()=>{
 const t=createTools('Hỏi thú cưng');await call(t,'get_scenario',{scenario_id:'TH-9'});
 assert.equal((await call(t,'knowledge_search',{query:'xyzzyunknownword'})).unknown,true);
 const found=await call(t,'knowledge_search',{query:'thanh toán',document_ids:['payment','contacts']});
 assert.equal(found.knowledge.length,2);assert.match(found.knowledge.find((d:any)=>d.id==='contacts').content,/0975945786/);
 assert.equal(chatbotAssets().scenarios.events.length,2);
});
