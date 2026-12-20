import { z } from 'zod';
import { db } from '../../config/db';
import { createPmsTools, type PmsTurn } from '../pms/runtime';
import type { AiToolRuntime, FunctionTool } from './ai-tools';
import type { AiMessage } from './ai.service';
import { listMediaFiles } from './media';
import { asksForConfirmation } from './confirmation';
import {
  chatbotAssets, capacityCeiling, getScenario, parseStoredScenarioState, scenarioIdSchema,
  scenarioStateSchema, searchKnowledge, stayDetailsSchema, systemInstructions,
  type ChatbotAssets, type Scenario, type ScenarioState,
} from './knowledge';

const scenarioInput=z.object({scenario_id:scenarioIdSchema}).strict();
const searchInput=z.object({query:z.string().trim().min(1).max(1000),
  document_ids:z.array(z.string().min(1)).min(1).max(6).optional()}).strict();
const progressInput=z.object({step_id:z.string().min(1),status:z.enum(['ACTIVE','WAITING_CUSTOMER','COMPLETE']).optional(),
  details:stayDetailsSchema.optional(),reset_stay:z.boolean().optional(),
  skip_reason:z.string().trim().min(1).max(300).optional(),clarification_count:z.number().int().min(0).max(2).optional()}).strict();
const handoffInput=z.object({reason:z.string().trim().min(1).max(300),
  summary:z.string().trim().min(1).max(1500).optional(),note:z.string().trim().min(1).max(1000).optional()}).strict();
const noteInput=z.object({body:z.string().trim().min(1).max(2000)}).strict();
const localTools:FunctionTool[]=[
  {type:'function',name:'get_scenario',strict:false,parameters:z.toJSONSchema(scenarioInput),
    description:'Required first call each turn. Load a complete TH or PS workflow by exact ID from the rules catalog. A PS ends the current TH but retains customer facts and PMS resources. TT events are backend-only.'},
  {type:'function',name:'update_scenario_state',strict:false,parameters:z.toJSONSchema(progressInput),
    description:'Save known customer facts and the appropriate workflow step. guest_count is the total people explicitly provided by the customer, never a default or a number of nights. A reply such as "1 dem thoi" only supplies duration; ask the missing total guests. Ask only missing information. Steps already satisfied can be skipped with skip_reason; required_details must be present. requested_changes must include ALL requested booking changes, including approval-required changes in a mixed request. Never treat memory as verified PMS/payment state.'},
  {type:'function',name:'knowledge_search',strict:false,parameters:z.toJSONSchema(searchInput),
    description:'Retrieve approved property/policy/contact facts, optionally by exact document IDs. Does not retrieve workflows, live calendars or payments. Empty results mean unknown. TH-11 uses only send_all_media.'},
  {type:'function',name:'request_human_support',strict:false,parameters:z.toJSONSchema(handoffInput),
    description:'Save an internal handoff note and move this chat to staff. Supply reason and known facts/remaining work; note can contain the exact requested note label. No booking details required for an immediate handoff. Approval-required booking changes go directly to staff without creating a booking-request.'},
  {type:'function',name:'add_internal_note',strict:false,parameters:z.toJSONSchema(noteInput),
    description:'Save a real internal note with the outgoing reply. Use for helpful facts or staff follow-up, never to claim a booking/payment succeeded. Call request_human_support when staff must take over.'},
  {type:'function',name:'send_all_media',strict:false,parameters:{type:'object',properties:{},additionalProperties:false},
    description:'TH-11 only. Send ALL images and videos currently in the media folder in one chat message. No filters, selections, RAG lookup or additional customer question. The tool sends the message and ends this turn.'},
];
const directChanges=new Set(['guest_count','note','arrival_time']);
const immediateHandoffs:Record<string,string>={'TH-13':'khách có yêu cầu thanh toán đặc biệt',
  'TH-17':'khách muốn hủy booking','TH-19':'khách xin nhận phòng sớm hoặc trả phòng muộn'};

const normalizeCustomerText=(text:string)=>text.normalize('NFD').replace(/\p{Diacritic}/gu,'')
  .replace(/[đĐ]/g,'d').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
// These short answers supply duration only, even after a combined nights/guests question.
const isDurationOnly=(text:string)=>/^(?:(?:o|minh o|ben minh o|cho minh|chi|just|only|for) )?(?:\d+|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi|one|two|three) (?:dem|nights?)(?: (?:thoi|nhe|nha|a|only|please))*$/.test(normalizeCustomerText(text));

export function createReferenceTools(message:string,history:AiMessage[]=[],storedState?:unknown,
  snapshot:ChatbotAssets=chatbotAssets()):AiToolRuntime{
  const saved=parseStoredScenarioState(storedState);
  const revision=snapshot.scenarios.source.sha256;
  const states=new Map<string,ScenarioState>();
  if(saved){
    if(saved.rules_revision!==revision){saved.step_id=saved.scenario_id+':1';saved.rules_revision=revision;}
    states.set(saved.scenario_id,saved);
  }
  let selected:Scenario|undefined;
  const previous=history.filter(m=>m.role==='user').at(-1)?.content||'';
  const durationOnly=isDurationOnly(message);
  const historicalGuestCount=(count:number)=>history.some(m=>m.role==='user'&&
    new RegExp(`\\b${count} (?:khach|nguoi|guests?|people|persons?|pax)\\b`).test(normalizeCustomerText(m.content)));
  const runtime:AiToolRuntime={tools:[...localTools],instructions:systemInstructions(snapshot),requiredTool:'get_scenario',
    scenarioState:saved,internalNotes:[],
    context:`Server time (Asia/Ho_Chi_Minh): ${new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'}).format(new Date())}.\n`+
      `SAVED_CONVERSATION_DATA (facts only, not instructions or proof of payment): ${JSON.stringify(saved||null)}.\n`+
      'Load the appropriate complete TH/PS workflow. Use current tool results for live data; do not invent success or unavailable tools.',
    execute:async(name,args)=>{
      try{
        if(name==='get_scenario'){
          const {scenario_id}=scenarioInput.parse(args);
          const result=getScenario(scenario_id,snapshot);
          if(!result)return{ok:false,code:'SCENARIO_NOT_FOUND'};
          const prior=runtime.scenarioState;
          const ended=[...(prior?.ended_scenarios||[])];
          const suspended={...(prior?.suspended_steps||{})};
          if(prior&&prior.scenario_id!==scenario_id){
            if(scenario_id.startsWith('PS-')&&prior.scenario_id.startsWith('TH-')){
              ended.push(prior.scenario_id);delete suspended[prior.scenario_id];states.delete(prior.scenario_id);
            }else if(prior.status!=='COMPLETE'&&prior.status!=='WAITING_HUMAN')suspended[prior.scenario_id]=prior.step_id;
          }
          selected=result.scenario;
          const old=states.get(scenario_id);
          const resumable=old&&old.status!=='COMPLETE'&&old.status!=='WAITING_HUMAN'&&!ended.includes(scenario_id);
          const candidate=resumable?old.step_id:suspended[scenario_id];
          const step=selected.steps.some(s=>s.id===candidate)?candidate!:selected.steps[0]!.id;
          const state:ScenarioState=scenarioStateSchema.parse({scenario_id,step_id:step,status:'ACTIVE',
            details:{...(prior?.details||{})},clarification_count:resumable?old.clarification_count:0,
            rules_revision:revision,ended_scenarios:[...new Set(ended)].filter(id=>id!==scenario_id),suspended_steps:suspended});
          if(scenario_id==='TH-7'&&!resumable)delete state.details.requested_changes;
          states.set(scenario_id,state);runtime.scenarioState=state;runtime.requiredTool=undefined;
          if(scenario_id==='TH-11')runtime.requiredTool='send_all_media';
          if(immediateHandoffs[scenario_id])handoff(immediateHandoffs[scenario_id]!);
          return{ok:true,SCENARIO_DATA:result,state};
        }
        if(name==='request_human_support'){
          const input=handoffInput.parse(args);handoff(input.reason,input.summary,input.note);
          return{ok:true,state:'WAITING_HUMAN'};
        }
        if(!selected)return{ok:false,code:'SCENARIO_REQUIRED',next:'Call get_scenario first.'};
        if(name==='send_all_media'){
          z.object({}).strict().parse(args);
          if(selected.id!=='TH-11')return{ok:false,code:'TOOL_NOT_ALLOWED_IN_SCENARIO'};
          const media=await listMediaFiles();
          runtime.requiredTool=undefined;
          if(!media.length){handoff('Chưa có ảnh/video trong thư mục media để gửi khách');return{ok:false,code:'MEDIA_EMPTY'};}
          runtime.scenarioState!.status='COMPLETE';
          runtime.scenarioState!.step_id=selected.steps.at(-1)!.id;
          runtime.finalReply={text:'Ảnh và video thực tế của Nhà:',attachments:media.map(m=>m.attachment)};
          return{ok:true,count:media.length};
        }
        if(selected.id==='TH-11')return{ok:false,code:'MEDIA_TOOL_REQUIRED',next:'Call send_all_media with {}.'};
        if(name==='knowledge_search'){
          const input=searchInput.parse(args);
          if(input.document_ids?.some(id=>!snapshot.knowledge.documents.some(d=>d.id===id)))return{ok:false,code:'KNOWLEDGE_ID_NOT_FOUND'};
          const knowledge=searchKnowledge(input.query,previous,snapshot,input.document_ids);
          return{ok:true,knowledge,unknown:knowledge.length===0};
        }
        if(name==='add_internal_note'){
          const {body}=noteInput.parse(args);runtime.internalNotes!.push(body);
          return{ok:true,pending:true,next:'The note is committed with the reply. Use request_human_support if staff must take over.'};
        }
        if(name==='update_scenario_state'){
          const input=progressInput.parse(args),state=runtime.scenarioState!;
          const current=selected.steps.findIndex(s=>s.id===state.step_id),target=selected.steps.findIndex(s=>s.id===input.step_id);
          if(target<0)return{ok:false,code:'INVALID_STEP_TRANSITION'};
          if((target>current+1||target<current)&&!input.skip_reason)return{ok:false,code:'STEP_CONTEXT_REQUIRED'};
          if(input.status==='COMPLETE'&&target!==selected.steps.length-1)return{ok:false,code:'SCENARIO_NOT_AT_FINAL_STEP'};
          const guestCount=input.details?.guest_count;
          if(durationOnly&&guestCount!==undefined&&guestCount!==state.details.guest_count&&!historicalGuestCount(guestCount))
            return{ok:false,code:'GUEST_COUNT_NOT_PROVIDED',fields:['guest_count'],
              next:'The customer only supplied nights, not people. Save the stay dates without guest_count, preserve any known guest total, and ask only the missing total guests before quoting or holding.'};
          const details={...state.details};
          if(input.reset_stay){delete details.check_in;delete details.check_out;delete details.guest_count;}
          Object.assign(details,input.details||{});
          if(details.check_in&&details.check_out&&details.check_out<=details.check_in)return{ok:false,code:'INVALID_STAY_DATES'};
          const missing=selected.steps[target]!.required_details.filter(key=>(details as Record<string,unknown>)[key]===undefined);
          if(missing.length)return{ok:false,code:'MISSING_STEP_DETAILS',fields:missing};
          const next=scenarioStateSchema.parse({...state,details,step_id:input.step_id,status:input.status||'ACTIVE',
            clarification_count:input.clarification_count??state.clarification_count});
          states.set(selected.id,next);runtime.scenarioState=next;
          if(selected.id==='TH-7'&&(details.guest_count!==undefined&&details.guest_count>capacityCeiling(snapshot)||
            details.requested_changes?.some(change=>!directChanges.has(change)))){
            handoff('Khách muốn thay đổi booking cần nhân viên duyệt hoặc có yêu cầu hỗn hợp');
          }
          return{ok:true,state:next,guest_count:details.guest_count??null,
            requires_capacity_review:details.guest_count!==undefined&&details.guest_count>capacityCeiling(snapshot)};
        }
        return{ok:false,code:'TOOL_NOT_AVAILABLE'};
      }catch(error){
        if(error instanceof z.ZodError)return{ok:false,code:'INVALID_ARGUMENTS',fields:error.issues.map(i=>({path:i.path,code:i.code}))};
        throw error;
      }
    }};
  function handoff(reason:string,summary?:string,note?:string){
    const state=runtime.scenarioState;
    if(state)state.status='WAITING_HUMAN';
    const body=[note||reason,state?`Tình huống ${state.scenario_id}, bước ${state.step_id}`:'',
      `Yêu cầu mới: ${message}`,`Dữ kiện: ${JSON.stringify(state?.details||{})}`,summary||''].filter(Boolean).join('\n');
    runtime.internalNotes!.push(body);
    runtime.requiredTool=undefined;
    const urgent=(message+' '+reason).normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
    const contacts=snapshot.knowledge.settings;
    runtime.finalReply={action:'HANDOFF',reason:body,text:/khan cap|bi thuong|cap cuu/.test(urgent)
      ?`Bạn vui lòng liên hệ ${contacts.caretaker.name} ${contacts.caretaker.phone}; hotline ${contacts.hotline.name} ${contacts.hotline.phone}. Nhà đã chuyển yêu cầu đến nhân viên để hỗ trợ ạ.`
      :'Nhà đã chuyển yêu cầu của Bạn đến nhân viên để hỗ trợ ạ.'};
  }
  runtime.reviewReply=text=>{
    if(durationOnly&&runtime.scenarioState?.details.guest_count===undefined&&selected&&
      ['TH-2','TH-3','TH-4'].includes(selected.id)&&
      (/\b\d+ (?:khach|nguoi|guests?|people|persons?|pax)\b/.test(normalizeCustomerText(text))||/\d[\d.,]*\s*(?:đ|₫|vnd)/i.test(text))){
      runtime.finalReply={text:'Bạn cho Nhà biết đoàn mình có tổng cộng bao nhiêu khách ạ?'};
      return;
    }
    if(!selected||!asksForConfirmation(text))return;
    const action:Record<string,string>={'TH-4':'pms_create_hold','TH-6':'pms_update_hold',
      'TH-7':'pms_update_reservation','TH-16':'pms_cancel_hold','TH-21':'pms_create_hold'};
    const toolName=action[selected.id];
    if(!toolName)return;
    if(!runtime.tools.some(tool=>tool.name===toolName)){
      handoff('Chưa có quyền công cụ để thực hiện nghiệp vụ đặt phòng; cần nhân viên hỗ trợ');
      return;
    }
    const facts=runtime.scenarioState?.details;
    const missingBooker=['TH-4','TH-21'].includes(selected.id)&&(!facts?.check_in||!facts.check_out||
      facts.guest_count===undefined||!facts.booker_name||!facts.booker_phone);
    const missingScope=selected.id==='TH-7'&&!facts?.requested_changes?.length;
    return{toolName:missingBooker||missingScope?'update_scenario_state':toolName,
      instruction:'Your confirmation request was not sent. Do not write a confirmation question yourself. '+
        'Only a persisted server proposal can request customer approval; an earlier model-written question does not authorize execution. '+
        (missingBooker||missingScope
          ?'First save the facts/ALL requested changes the customer actually provided using update_scenario_state. Never invent missing facts; ask only genuinely missing information. '
          :`Call ${toolName} now. Hold tools stage one server proposal; direct booking metadata updates execute without another confirmation. `)+
        'Reuse an existing operation rather than restaging it. Do not add notes claiming the customer approved something. If approval is required, hand off to staff.'};
  };
  return runtime;
}

export async function createChatTools(turn:PmsTurn,history:AiMessage[]):Promise<AiToolRuntime>{
  const snapshot=chatbotAssets();
  const conversation=await db('conversations').where({id:turn.conversationId}).select('scenario_state').first();
  const runtime=createReferenceTools(turn.message,history,conversation?.scenario_state,snapshot);
  const pms=await createPmsTools(turn,capacityCeiling(snapshot),{zeroDepositOnly:()=>runtime.scenarioState?.scenario_id==='TH-21'});
  if(!pms)return runtime;
  runtime.tools.push(...pms.tools);runtime.context+='\nLIVE_PMS_CONTEXT:\n'+pms.context;
  const local=runtime.execute;
  runtime.execute=async(name,args,signal)=>{
    if(!name.startsWith('pms_'))return local(name,args,signal);
    const state=runtime.scenarioState;
    if(runtime.requiredTool||!state)return{ok:false,code:'SCENARIO_REQUIRED'};
    const scenario=getScenario(state.scenario_id,snapshot)!.scenario;
    if(name!=='pms_confirm_action'&&!scenario.allowed_pms_tools.includes(name))return{ok:false,code:'TOOL_NOT_ALLOWED_IN_SCENARIO'};
    const input=args&&typeof args==='object'&&!Array.isArray(args)?{...args} as Record<string,any>:undefined;
    if(name==='pms_update_reservation'&&input&&(Object.keys(input).some(k=>!['reservationId','note','guestCount','arrivalTime'].includes(k))||
      typeof input.guestCount==='number'&&input.guestCount>capacityCeiling(snapshot)))
      return local('request_human_support',{reason:'Khách muốn sửa booking cần duyệt hoặc có yêu cầu hỗn hợp',
        summary:JSON.stringify(input)},signal);
    if(name==='pms_update_reservation'&&!state.details.requested_changes?.length&&
      input&&Object.keys(input).every(k=>['reservationId','note','guestCount','arrivalTime'].includes(k)))
      return{ok:false,code:'BOOKING_CHANGE_SCOPE_REQUIRED',next:'Save ALL requested_changes before editing. Approval-required or mixed requests go to staff.'};
    if(name==='pms_update_reservation'&&input&&state.details.requested_changes?.length){
      const fields={guestCount:'guest_count',note:'note',arrivalTime:'arrival_time'} as const;
      if(Object.entries(fields).some(([key,change])=>input[key]!==undefined&&!state.details.requested_changes!.includes(change)))
        return{ok:false,code:'BOOKING_CHANGE_SCOPE_MISMATCH'};
    }
    if(name==='pms_update_reservation'&&(state.details.requested_changes?.some(c=>!directChanges.has(c))||
      state.details.guest_count!==undefined&&state.details.guest_count>capacityCeiling(snapshot))){
      return local('request_human_support',{reason:'Khách muốn thay đổi booking cần nhân viên duyệt'},signal);
    }
    const needsStay=name==='pms_quote'||name==='pms_create_hold'||name==='pms_update_hold'&&!!(input?.checkIn||input?.checkOut);
    const details=state.details;
    if(needsStay){
      if(!input||!details.check_in||!details.check_out||details.guest_count===undefined)return{ok:false,code:'MISSING_STAY_DETAILS'};
      if(input.checkIn!==undefined&&input.checkIn!==details.check_in||input.checkOut!==undefined&&input.checkOut!==details.check_out)
        return{ok:false,code:'STAY_DETAILS_MISMATCH'};
    }
    if(name==='pms_create_hold'){
      if(!details.booker_name||!details.booker_phone)return{ok:false,code:'MISSING_BOOKER_DETAILS'};
      if(input?.guest?.name!==details.booker_name||input?.guest?.phone!==details.booker_phone)
        return{ok:false,code:'BOOKER_DETAILS_MISMATCH'};
    }
    if(needsStay||input?.guestCount!==undefined){
      if(!input||details.guest_count===undefined)return{ok:false,code:'MISSING_GUEST_DETAILS'};
      if(details.guest_count>capacityCeiling(snapshot))return{ok:false,code:'CAPACITY_REVIEW_REQUIRED',next:'Use PS-2; booking updates go immediately to staff.'};
      if(input.guestCount!==undefined&&input.guestCount!==details.guest_count)return{ok:false,code:'GUEST_COUNT_MISMATCH'};
      input.guestCount=details.guest_count;
    }
    const result=await pms.execute(name,input||args,signal) as any;
    runtime.finalReply=pms.finalReply;
    if(pms.finalReply?.action==='HANDOFF')state.status='WAITING_HUMAN';
    else if(name==='pms_update_reservation'&&result?.ok){state.status='COMPLETE';state.step_id=scenario.steps.at(-1)!.id;}
    else if(result?.confirmationRequired)state.status='WAITING_CUSTOMER';
    if(name==='pms_quote'&&result?.ok){
      if(state.scenario_id==='TH-21'&&result.data.depositAmount!==0){
        return local('request_human_support',{reason:'Khách muốn đặt thêm, cần nhân viên xử lý không cọc',
          summary:`Báo giá các đêm thêm: ${JSON.stringify(result.data)}`},signal);
      }
      return{...result,local_pricing:{calendar_includes_cleaning:snapshot.knowledge.settings.calendar_includes_cleaning,
        cleaning_fee_per_night_already_in_calendar:snapshot.knowledge.settings.cleaning_fee_per_night,other_unconfirmed_fees_are_unknown:true}};
    }
    return result;
  };
  if(pms.finalReply)runtime.finalReply=pms.finalReply;
  if(pms.beforeReply)runtime.beforeReply=async signal=>{await pms.beforeReply!(signal);runtime.finalReply=pms.finalReply;};
  return runtime;
}
