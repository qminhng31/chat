import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { z } from 'zod';
import { db } from '../../config/db';
import { env } from '../../config/env';
import { formatChatDateTime } from '../../lib/chat-date';
import type { AiToolRuntime } from '../conversations/ai-tools';
import { PmsClient, PmsError, type PmsRequest, type PmsResult } from './client';
import { confirmTool, definitions, parseTool, pmsScopes, resourceVersion, toolDefinitions, type PmsScope } from './contracts';
import { capacityCeiling } from '../conversations/knowledge';
import { paymentQrAvailable, paymentQrAttachment, paymentSummary, paymentPollingComplete, projectPayment, rememberPayment } from './payments';
import { holdTerms } from './hold-terms';
import { bookerContact, bookerSummary, bookingSummary, staySummary } from './stay-summary';
import { saveSystemNote } from '../conversations/internal-notes';
import { isCustomerAssent } from '../conversations/confirmation';

export interface PmsTurn {
  conversationId:string; jobId:string; sourceMessageId:string; leaseToken:string; modeVersion:number; message:string;
}
interface Resource { resource_id:string; kind:string; identity:Record<string,string>|null; lookup_only:boolean; }
interface BusinessRequest extends PmsRequest {
  reviewedResource?:Record<string,any>; zeroDepositOnly?:boolean;
  proposalReplies?:{jobId:string;text:string}[];
}
const selectedFields=['id','listingId','status','version','expiresAt','reservationId','holdId','kind','checkIn','checkOut',
  'guestCount','nights','totalPrice','priceScope','currency','depositAmount','depositPercent','paidAmount','refundedAmount',
  'netPaidAmount','depositRemaining','balanceDue','balanceAfterDeposit','overpaidAmount','arrivalTime','approvedCheckInTime',
  'approvedCheckOutTime','stage','quote','resolution','result','payment','amountDue'];
const sensitive=new Set(['apiKey','api_key','authorization','token','secret','guest','guests','identity','note','summary','payload','evidenceReference']);
function clean(value:any,depth=0):any {
  if(depth>7)return undefined;
  if(typeof value==='string')return value.slice(0,2000);
  if(value===null||typeof value==='number'||typeof value==='boolean')return value;
  if(Array.isArray(value))return value.slice(0,400).map(v=>clean(v,depth+1));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!sensitive.has(k)).map(([k,v])=>[k,clean(v,depth+1)]));
  return undefined;
}
export function projectPms(data:Record<string,any>,publicRead=false,identity?:Record<string,any>|null):Record<string,any> {
  const output=clean(publicRead?data:Object.fromEntries(selectedFields.filter(k=>data[k]!==undefined).map(k=>[k,data[k]])));
  if(!publicRead){
    const booker=bookerContact(data,identity);
    if(booker.name||booker.phone)output.booker=booker;
  }
  if(data.payment)output.payment=paymentSummary(data.payment);
  return output;
}
function safeId(value:unknown):string {
  if((typeof value!=='string'&&typeof value!=='number')||!/^[A-Za-z0-9_-]{1,128}$/.test(String(value)))throw new PmsError('INVALID_PMS_RESPONSE');
  return String(value);
}
const formatMoney=(value:number)=>new Intl.NumberFormat('vi-VN').format(value)+'đ';
const confirmed=isCustomerAssent;
const sameData=(a:unknown,b:unknown):boolean=>{
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
  const left=Object.keys(a),right=Object.keys(b);
  return left.length===right.length&&left.every(key=>Object.hasOwn(b,key)&&sameData((a as any)[key],(b as any)[key]));
};
const businessIdentity=(guest:Record<string,any>)=>({
  name:String(guest.name||'').normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/g,' '),
  phone:String(guest.phone||'').replace(/\D/g,'').replace(/^84(?=\d{9}$)/,'0'),
});
const businessArguments=(name:string,{summary,reason,...args}:Record<string,any>)=>{
  if(name!=='pms_create_hold')return args;
  // Notes/default hold duration do not create a second booking operation.
  // Customer-requested edits use pms_update_hold instead of creating another hold.
  const {note,durationMinutes,guest,...stay}=args;
  return{...stay,guest:businessIdentity(guest||{})};
};
const reviewedTerms=(data:Record<string,any>)=>({status:data.status,...holdTerms(data),
  guest:data.guest,note:data.note,arrivalTime:data.arrivalTime,expiresAt:data.expiresAt,
  paidAmount:data.paidAmount,netPaidAmount:data.netPaidAmount,balanceDue:data.balanceDue,depositRemaining:data.depositRemaining});
function errorResult(error:unknown) {
  if(error instanceof z.ZodError)return {ok:false,code:'INVALID_ARGUMENTS',fields:error.issues.map(v=>({path:v.path,code:v.code}))};
  if(error instanceof PmsError)return {ok:false,code:error.code,status:error.status,uncertain:error.uncertain,
    requestId:error.requestId,retryAfterMs:error.retryAfterMs,
    next:error.status===412?'Read latest state. Reuse the approved business terms; ask again only if customer-visible terms changed. Never retry an uncertain write with a new key.':
      error.status===429?'Wait retryAfterMs before another PMS call.':
      error.uncertain?'Do not create a new operation; reconcile using the stored operation.':'Correct the input or request authorized staff; never guess success.'};
  return {ok:false,code:'PMS_INTERNAL_ERROR',next:'Request staff help; do not claim the operation succeeded.'};
}

export async function createPmsTools(turn:PmsTurn,capacityLimit=capacityCeiling(),policy:{zeroDepositOnly?:()=>boolean}={}):Promise<AiToolRuntime|undefined> {
  if(!env.pmsListingUrl||!env.pmsApiKey)return undefined;
  const client=new PmsClient({listingUrl:env.pmsListingUrl,apiKey:env.pmsApiKey,timeoutMs:env.pmsTimeoutMs});
  const scopes=env.pmsScopes.filter((s):s is PmsScope=>pmsScopes.includes(s as PmsScope));
  const c=await db('conversations').where({id:turn.conversationId}).first();
  // Trial chats never get production PMS access, including private reads.
  if(!c||c.trial_id)return undefined;
  const tools=toolDefinitions(scopes,env.pmsWritesEnabled,true);
  const pending=await db('pms_actions').where({conversation_id:turn.conversationId,listing_url:client.listingUrl})
    .whereIn('tool_name',Object.keys(definitions))
    .whereIn('state',['PENDING','EXECUTING','UNKNOWN']).orderBy('created_at','desc').first();
  if(env.pmsWritesEnabled&&scopes.includes('reservations:write')&&pending)tools.push(confirmTool);
  const completed=await db('pms_actions').where({conversation_id:turn.conversationId,listing_url:client.listingUrl,executed_job_id:turn.jobId,state:'DONE'}).first();
  const resources=await db('pms_resources').where({conversation_id:turn.conversationId,listing_url:client.listingUrl})
    .select('kind','resource_id').orderBy('created_at','desc').limit(12);
  const actions=await db('pms_actions').where({conversation_id:turn.conversationId,listing_url:client.listingUrl})
    .whereIn('state',['PENDING','DONE','EXECUTING','UNKNOWN']).orderBy('created_at','desc').limit(8)
    .select('tool_name','state','arguments');
  if(!tools.length)return undefined;
  const runtime:AiToolRuntime={tools,context:
    `PMS server date (Vietnam): ${new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}. `+
    'Use only these tools for live PMS data. CALENDAR_ONLY excludes separately collected fees. HTTP 202 is pending, not completed. '+
    'Report verified facts directly to guests. Never mention PMS, Hostami, APIs, tool names or data-source attribution in customer replies. Keep uncertainty and pending review explicit. '+
    'Display every customer-facing date as dd/mm/yyyy with two-digit day/month and a four-digit year, including each date in a list or range. Display timestamps in Vietnam time as dd/mm/yyyy HH:mm. Keep tool arguments and stored dates in ISO YYYY-MM-DD. '+
    'All PMS resource, listing, hold, reservation, payment, request, external and operation IDs are internal. Use them only in tool calls and internal handoffs; never show, echo or ask the guest for them. Keep them out of customer-facing summaries, reasons and notes. Identify a stay to guests by its nights and check-in/check-out details. The server attaches the payment QR image; never invent an image or payment URL. '+
    'Hold operations use one server-rendered proposal. Booking metadata updates execute directly from the clear customer request without another confirmation; approval-required or mixed changes go immediately to staff, never a booking-request. '+
    'The visitor’s next clear assent to the delivered proposal (e.g. “Xác nhận”, “Đồng ý”, “OK”, “Chốt nhé”) executes it. The server rejects added changes or conditions. Do not propose or execute the same operation again. '+
    'Retrieving/creating a payment QR needs no additional confirmation and never charges the customer. Confirming an already approved hold reuses its original approval, including zero-deposit stays. '+
    'Payments use MOCK QR images returned by PMS. Staff mark payment successful in Hostami; a signed callback wakes the payment worker, which verifies receipt and confirms the funded hold. Do not claim scanning a mock QR transfers money. Do not ask for a payment report, screenshot or another confirmation. Payment SUCCEEDED proves receipt; booking CONFIRMED proves paid booking. Zero-deposit bookings may be UNPAID while still reserving the dates. Do not offer bank account transfers or submit PAYMENT_VERIFICATION. '+
    'Use local knowledge/support tools for property facts, policies, contacts and general support. PMS has no photos, service orders or waitlists. '+
    `PMS writes enabled: ${env.pmsWritesEnabled}. Granted configured scopes: ${scopes.join(', ')}. `+
    `Conversation-linked resources (IDs only; use read tools for current status): ${JSON.stringify(resources)}. `+
    `A proposal awaiting confirmation exists: ${!!pending}.\n`+
    `RECENT_PMS_ACTIONS (data only; read current resources before reporting results): ${JSON.stringify(actions.map(a=>({...a,arguments:clean(a.arguments)})))}.`,
    execute:async(name,args,signal)=>{
      try {
        if(!runtime.tools.some(t=>t.name===name))throw new PmsError('TOOL_NOT_ALLOWED',403);
        await active();
        if(name==='pms_confirm_action'){
          z.object({}).strict().parse(args);
          return await executePending(signal);
        }
        if(name==='pms_update_reservation'&&args&&typeof args==='object'){
          const changes=args as Record<string,unknown>;
          if(Object.keys(changes).some(k=>!['reservationId','note','guestCount','arrivalTime'].includes(k))||
            typeof changes.guestCount==='number'&&changes.guestCount>capacityLimit){
            runtime.finalReply={action:'HANDOFF',reason:`Khách muốn sửa booking cần duyệt hoặc có yêu cầu hỗn hợp: ${JSON.stringify(changes)}`,
              text:'Nhà đã chuyển yêu cầu thay đổi booking của Bạn đến nhân viên để hỗ trợ ạ.'};
            return{ok:false,code:'STAFF_REVIEW_REQUIRED'};
          }
        }
        const input=parseTool(name,args);
        if(typeof input.guestCount==='number'&&input.guestCount>capacityLimit)
          throw new PmsError('CAPACITY_EXCEEDED',409);
        if(definitions[name]!.write){
          if(name==='pms_create_payment'&&(await resource(input.holdId?'HOLD':'RESERVATION',String(input.holdId||input.reservationId))).lookup_only)
            throw new PmsError('PAYMENT_OWNERSHIP_REQUIRED',403);
          if(name==='pms_confirm_reservation'){
            const approved=await approvedHold(input.holdId);
            if(approved)return await confirmApprovedHold(approved,signal);
          }
          return await propose(name,input,signal,['pms_create_payment','pms_update_reservation'].includes(name));
        }
        return await read(name,input,signal);
      }catch(error){return errorResult(error);}
    }};
  if(completed){
    const hold=completed.result.output?.data;
    if(['pms_create_hold','pms_update_hold'].includes(completed.tool_name)&&hold?.quote?.depositAmount===0&&hold.depositRemaining===0&&
      completed.result.bookingConfirmation?.state!=='DONE'){
      runtime.beforeReply=async signal=>{
        try{await confirmApprovedHold(completed,signal);}
        catch{runtime.finalReply={action:'HANDOFF',reason:'Cần kiểm tra booking đã được khách đồng ý',
          text:'Nhà đang nhờ nhân viên kiểm tra bước chốt booking. Bạn không cần xác nhận lại phương án cũ ạ.'};}
      };
    }else runtime.finalReply=completed.request?.zeroDepositOnly?bookingReply(completed,completed.result.text):
      await savedReply(completed.result,AbortSignal.timeout(env.pmsTimeoutMs));
  }
  if(pending&&confirmed(turn.message)&&tools.some(t=>t.name==='pms_confirm_action')){
    runtime.beforeReply=async(signal)=>{
      const result=await runtime.execute('pms_confirm_action',{},signal) as any;
      if(!runtime.finalReply)runtime.finalReply={text:result.ok?'Nhà đã tiếp nhận thao tác ạ.':
        'Phương án chưa đủ điều kiện để thực hiện. Nhà cần kiểm tra lại phương án và trạng thái đặt phòng trước khi xác nhận với Bạn ạ.'};
    };
  }

  async function active(trx:Knex|Knex.Transaction=db,lock=false):Promise<void> {
    let query=trx('conversations').where({id:turn.conversationId});
    if(lock)query=query.forUpdate();
    const conversation=await query.first();
    const job=await trx('ai_jobs').where({id:turn.jobId,conversation_id:turn.conversationId,source_message_id:turn.sourceMessageId,
      lease_token:turn.leaseToken,state:'PROCESSING',mode_version:turn.modeVersion}).first();
    const visitor=conversation&&await trx('chat_visitors').where({id:conversation.visitor_id}).where('expires_at','>',new Date()).first();
    if(!conversation||conversation.trial_id||conversation.mode!=='BOT'||conversation.status!=='OPEN'||conversation.state_version!==turn.modeVersion||!job||!visitor)
      throw new PmsError('CONVERSATION_NOT_ACTIVE',409);
    if(lock){
      const latest=await trx('messages').where({conversation_id:turn.conversationId,sender_type:'VISITOR'}).orderBy('sequence','desc').first();
      if(latest?.id!==turn.sourceMessageId)throw new PmsError('CUSTOMER_MESSAGE_SUPERSEDED',409);
    }
  }
  async function resource(kind:string,id:string,trx:Knex|Knex.Transaction=db):Promise<Resource> {
    const row=await trx('pms_resources').where({conversation_id:turn.conversationId,listing_url:client.listingUrl,kind,resource_id:id}).first();
    if(!row)throw new PmsError('RESOURCE_NOT_IN_CONVERSATION',403);
    return row;
  }
  async function remember(kind:string,data:Record<string,any>,identity?:Record<string,string>|null,lookupOnly=false,trx:Knex|Knex.Transaction=db) {
    const id=safeId(data.id);
    const row={conversation_id:turn.conversationId,listing_url:client.listingUrl,kind,resource_id:id,
      identity:identity||null,lookup_only:lookupOnly};
    const merge:Record<string,any>={listing_url:client.listingUrl};
    if(identity)merge.identity=identity;
    if(lookupOnly)merge.lookup_only=true;
    await trx('pms_resources').insert(row).onConflict(['conversation_id','kind','resource_id']).merge(merge);
    if(kind==='HOLD'&&data.reservationId)await remember('RESERVATION',{id:data.reservationId},identity,false,trx);
  }
  async function getResource(kind:string,id:string,signal:AbortSignal):Promise<PmsResult> {
    const linked=await resource(kind,id);
    if(kind==='RESERVATION'&&linked.lookup_only){
      if(!linked.identity)throw new PmsError('IDENTITY_REQUIRED',403);
      return client.request({method:'POST',path:'/reservations/lookup',body:{reservationId:id,identity:linked.identity}},signal);
    }
    const endpoint:Record<string,string>={HOLD:'holds',RESERVATION:'reservations',PAYMENT:'payments'};
    if(!endpoint[kind])throw new PmsError('TOOL_NOT_ALLOWED',403);
    return client.request({method:'GET',path:`/${endpoint[kind]}/${id}`},signal);
  }
  /** Payment PENDING can outlive its hold so late money can still be reconciled. */
  async function paymentForReply(raw:unknown,signal:AbortSignal,target?:Record<string,any>) {
    const payment=projectPayment(raw);
    if(!paymentQrAvailable(payment))return payment;
    if(runtime.finalReply?.attachments?.some(file=>file.url.startsWith('/api/media/payments/')))runtime.finalReply=undefined;
    let payable=false;
    if(payment.holdId){
      const hold=target||(await getResource('HOLD',payment.holdId,signal)).data;
      if(Object.hasOwn(hold,'payment')&&(!hold.payment||hold.payment.id!==payment.id||
        hold.payment.status!=='PENDING'||!hold.payment.qr))return {...payment,qr:null};
      const liveExpiry=Number.isFinite(Date.parse(hold.expiresAt))&&Date.parse(hold.expiresAt)>Date.now();
      payable=hold.status==='HOLD'&&liveExpiry||hold.status==='PAYMENT_REVIEW'&&(hold.expiresAt==null||liveExpiry);
      if(hold.status==='CONFIRMED'&&hold.reservationId){
        // This booking was derived from the conversation-owned hold.
        const booking=await client.request({method:'GET',path:`/reservations/${safeId(hold.reservationId)}`},signal);
        payable=booking.data.status==='UNPAID';
      }
    }else if(payment.reservationId){
      const booking=target||(await getResource('RESERVATION',payment.reservationId,signal)).data;
      payable=['UNPAID','CONFIRMED'].includes(booking.status);
    }
    return payable?payment:{...payment,qr:null};
  }
  async function savedReply(result:any,signal:AbortSignal):Promise<NonNullable<AiToolRuntime['finalReply']>> {
    const reply={text:result.text,action:result.action,reason:result.reason,attachments:result.attachments};
    const attachment=result.attachments?.find((file:{url:string})=>file.url.startsWith('/api/media/payments/'));
    if(!attachment)return reply;
    const saved=await db('pms_payments').where({id:attachment.id,conversation_id:turn.conversationId,listing_url:client.listingUrl}).first();
    const payment=saved?await paymentForReply(saved.payment,signal):null;
    return {...reply,text:payment&&paymentQrAvailable(payment)?reply.text:paymentText(payment),attachments:paymentQrAttachment(payment)};
  }
  async function read(name:string,input:Record<string,any>,signal:AbortSignal) {
    let result:PmsResult;
    let publicRead=false;
    let identity:Record<string,any>|null|undefined;
    if(name==='pms_availability'||name==='pms_rates'){
      const query=new URLSearchParams(input);
      result=await client.request({method:'GET',path:`/${name==='pms_rates'?'rates':'availability'}?${query}`},signal);publicRead=true;
    }else if(name==='pms_quote'||name==='pms_search_availability'){
      result=await client.request({method:'POST',path:name==='pms_quote'?'/quotes':'/availability/search',body:input},signal);publicRead=true;
    }else if(name==='pms_lookup_reservation'){
      result=await client.request({method:'POST',path:'/reservations/lookup',body:input},signal);
      identity=input.identity;
      await remember('RESERVATION',result.data,input.identity,true);
    }else{
      const kind=name==='pms_get_hold'?'HOLD':name==='pms_get_reservation'?'RESERVATION':'PAYMENT';
      const id=String(input.holdId||input.reservationId||input.paymentId||input.requestId);
      if(kind==='PAYMENT'){
        return db.transaction(async trx=>{
          await resource(kind,id,trx);
          const row=await trx('pms_resources').where({conversation_id:turn.conversationId,kind,resource_id:id}).forUpdate().first();
          if(row.last_polled_at&&Date.now()-new Date(row.last_polled_at).getTime()<5000&&row.last_poll_result){
            const saved=await trx('pms_payments').where({id,conversation_id:turn.conversationId,listing_url:client.listingUrl}).first();
            if(!saved)throw new PmsError('RESOURCE_NOT_IN_CONVERSATION',403);
            const payment=await paymentForReply(saved.payment,signal);
            if(payment.status==='PENDING')runtime.finalReply={text:paymentText(payment),attachments:paymentQrAttachment(payment)};
            return {...row.last_poll_result,data:paymentSummary(payment),cached:true};
          }
          const response=await getResource(kind,id,signal);
          const saved=await trx('pms_payments').where({id,conversation_id:turn.conversationId,listing_url:client.listingUrl}).first();
          if(!saved)throw new PmsError('RESOURCE_NOT_IN_CONVERSATION',403);
          await rememberPayment(trx,turn.conversationId,client.listingUrl,response.data,saved.external_id);
          const payment=await paymentForReply(response.data,signal);
          if(payment.status==='PENDING')runtime.finalReply={text:paymentText(payment),attachments:paymentQrAttachment(payment)};
          const output={ok:true,status:response.status,data:paymentSummary(payment),requestId:response.requestId,
            nextPollAfterMs:paymentPollingComplete(projectPayment(response.data))?0:5000};
          await trx('pms_resources').where({conversation_id:turn.conversationId,kind,resource_id:id})
            .update({last_polled_at:new Date(),last_poll_result:output});
          return output;
        });
      }
      result=await getResource(kind,id,signal);
      const linked=await resource(kind,id);
      identity=linked.identity;
      await remember(kind,result.data,linked.identity,linked.lookup_only);
      if(result.data.payment&&!linked.lookup_only)await rememberPayment(db,turn.conversationId,client.listingUrl,result.data.payment,result.data.externalId);
    }
    const output={ok:true,status:result.status,data:projectPms(result.data,publicRead,identity),requestId:result.requestId};
    return output;
  }

  async function prepare(name:string,args:Record<string,any>,actionId:string,signal:AbortSignal):Promise<BusinessRequest> {
    const request:BusinessRequest={method:'POST',path:'',idempotencyKey:actionId};
    const externalId='CSKH-'+actionId;
    const {holdId,reservationId,...rest}=args;
    if(name==='pms_create_hold'){
      const quote=await client.request({method:'POST',path:'/quotes',body:{checkIn:args.checkIn,checkOut:args.checkOut,guestCount:args.guestCount}},signal);
      if(quote.data.totalPrice!==args.expectedTotal)throw new PmsError('PRICE_CHANGED',409);
      if(quote.data.available!==true)throw new PmsError('AVAILABILITY_CHANGED',409);
      if(policy.zeroDepositOnly?.()){
        if(quote.data.depositAmount!==0){
          runtime.finalReply={action:'HANDOFF',reason:'Khách muốn đặt thêm, cần nhân viên xử lý không cọc',
            text:'Nhà đã chuyển yêu cầu đặt thêm đêm không cọc của Bạn đến nhân viên để hỗ trợ ạ.'};
          throw new PmsError('ZERO_DEPOSIT_UNSUPPORTED',409);
        }
        request.zeroDepositOnly=true;
      }
      request.reviewedResource=JSON.parse(JSON.stringify(holdTerms(quote.data)));
      request.path='/holds';request.body={externalId,...args};return request;
    }
    const linked=await resource(holdId?'HOLD':'RESERVATION',String(holdId||reservationId));
    const current=await getResource(holdId?'HOLD':'RESERVATION',String(holdId||reservationId),signal);
    request.version=resourceVersion.parse(current.data.version);
    request.reviewedResource=JSON.parse(JSON.stringify(reviewedTerms(current.data)));
    if(args.identity&&linked.identity&&JSON.stringify(args.identity)!==JSON.stringify(linked.identity))throw new PmsError('IDENTITY_MISMATCH',403);
    if(name==='pms_create_payment'){
      if(linked.lookup_only)throw new PmsError('PAYMENT_OWNERSHIP_REQUIRED',403);
      if(holdId&&!['HOLD','PAYMENT_REVIEW'].includes(current.data.status)||reservationId&&!['UNPAID','CONFIRMED'].includes(current.data.status))throw new PmsError('HOLD_STATE_CHANGED',409);
      request.path=`/${holdId?'holds':'reservations'}/${holdId||reservationId}/payments`;request.body={purpose:args.purpose};
    }else if(name==='pms_update_hold'||name==='pms_cancel_hold'){
      if(current.data.status!=='HOLD')throw new PmsError('HOLD_STATE_CHANGED',409);
      request.path=`/holds/${holdId}`+(name==='pms_cancel_hold'?'/cancel':'');
      request.method=name==='pms_cancel_hold'?'POST':'PATCH';request.body=name==='pms_cancel_hold'?{}:rest;
    }else if(name==='pms_confirm_reservation'){
      if(current.data.depositRemaining!==0||!['HOLD','PAYMENT_REVIEW'].includes(current.data.status))throw new PmsError('PAYMENT_VERIFICATION_REQUIRED',409);
      request.path='/reservations';request.body={holdId};
    }else if(name==='pms_update_reservation'){
      if(!['UNPAID','CONFIRMED'].includes(current.data.status))throw new PmsError('RESERVATION_CANCELLED',409);
      request.path=`/reservations/${reservationId}`;request.method='PATCH';
      request.body={...rest,...(linked.lookup_only?{identity:linked.identity}:{})};
    }else{
      throw new PmsError('TOOL_NOT_ALLOWED',403);
    }
    return request;
  }
  async function approvedHold(holdId:string) {
    return db('pms_actions').where({conversation_id:turn.conversationId,listing_url:client.listingUrl,state:'DONE'})
      .whereIn('tool_name',['pms_create_hold','pms_update_hold'])
      .whereRaw("result->'output'->'data'->>'id' = ?",[holdId]).orderBy('created_at','desc').first();
  }
  /** The reviewed hold already authorized this booking. Journal its continuation before writing. */
  async function confirmApprovedHold(approved:any,signal:AbortSignal) {
    const holdId=safeId(approved.result.output.data.id);
    const identity=(await resource('HOLD',holdId)).identity||approved.arguments?.guest;
    const current=await getResource('HOLD',holdId,signal);
    if(current.data.status==='CONFIRMED'&&current.data.reservationId){
      await remember('RESERVATION',{id:current.data.reservationId},identity);
      const booking=await getResource('RESERVATION',safeId(current.data.reservationId),signal);
      runtime.finalReply=bookingReply(approved,['CONFIRMED','UNPAID'].includes(booking.data.status)?bookingSummary(booking.data,undefined,identity):
        'Thông tin booking đã thay đổi. Nhà cần kiểm tra lại trạng thái hiện tại ạ.');
      return {ok:true,alreadyCompleted:true,confirmationRequired:false,data:projectPms(booking.data,false,identity)};
    }
    if(!sameData(holdTerms(approved.result.output.data),holdTerms(current.data)))throw new PmsError('BUSINESS_TERMS_CHANGED',409);
    const valid=['HOLD','PAYMENT_REVIEW'].includes(current.data.status)&&(current.data.expiresAt==null?
      current.data.status==='PAYMENT_REVIEW':Number.isFinite(Date.parse(current.data.expiresAt))&&Date.parse(current.data.expiresAt)>Date.now());
    if(!valid)throw new PmsError('HOLD_STATE_CHANGED',409);
    if(current.data.depositRemaining!==0)throw new PmsError('PAYMENT_VERIFICATION_REQUIRED',409);
    let continuation=approved.result.bookingConfirmation;
    if(!continuation){
      const request:PmsRequest={method:'POST',path:'/reservations',body:{holdId},
        version:resourceVersion.parse(current.data.version),idempotencyKey:'booking-'+approved.id};
      await db.transaction(async trx=>{
        await active(trx,true);
        const row=await trx('pms_actions').where({id:approved.id}).forUpdate().first();
        continuation=row.result.bookingConfirmation||{request,state:'EXECUTING'};
        await trx('pms_actions').where({id:approved.id}).update({result:{...row.result,bookingConfirmation:continuation},updated_at:new Date()});
      });
    }
    if(['UNKNOWN','FAILED'].includes(continuation.state)){
      runtime.finalReply={action:'HANDOFF',reason:'Cần kiểm tra bước chốt booking đã được khách đồng ý',
        text:'Nhà đang nhờ nhân viên kiểm tra bước chốt booking. Bạn không cần xác nhận lại phương án cũ ạ.'};
      return {ok:false,code:'PREVIOUS_OPERATION_UNRESOLVED'};
    }
    try{
      return await db.transaction(async trx=>{
        await active(trx,true);
        const row=await trx('pms_actions').where({id:approved.id}).forUpdate().first();
        const saved=row.result.bookingConfirmation;
        if(saved.state==='DONE')return saved.output;
        const result=await client.request(saved.request,signal);
        if(result.data.status!=='CONFIRMED'&&!(current.data.quote?.depositAmount===0&&result.data.status==='UNPAID'))
          throw new PmsError('RESERVATION_NOT_CONFIRMED',409);
        await remember('RESERVATION',result.data,(await resource('HOLD',holdId,trx)).identity,false,trx);
        const output={ok:true,status:result.status,data:projectPms(result.data,false,identity),requestId:result.requestId};
        const text=bookingSummary(result.data,undefined,identity);
        await trx('pms_actions').where({id:approved.id}).update({result:{...row.result,text,bookingConfirmation:{...saved,state:'DONE',output}},updated_at:new Date()});
        runtime.finalReply=bookingReply(approved,text);return output;
      });
    }catch(error){
      const uncertain=!(error instanceof PmsError)||error.uncertain||error.status>=500;
      await db.transaction(async trx=>{
        const row=await trx('pms_actions').where({id:approved.id}).forUpdate().first();
        await trx('pms_actions').where({id:approved.id}).update({result:{...row.result,
          bookingConfirmation:{...row.result.bookingConfirmation,state:uncertain?'UNKNOWN':'FAILED'}},updated_at:new Date()});
      });
      runtime.finalReply={action:'HANDOFF',reason:'Cần kiểm tra bước chốt booking đã được khách đồng ý',
        text:'Nhà đã ghi nhận phương án Bạn xác nhận và đang nhờ nhân viên kiểm tra bước chốt booking. Bạn không cần xác nhận lại ạ.'};
      return errorResult(error);
    }
  }
  function bookingReply(approved:any,text:string):NonNullable<AiToolRuntime['finalReply']>{
    return approved.request?.zeroDepositOnly?{action:'HANDOFF',
      reason:'Khách muốn đặt thêm, đã đặt lịch không cọc; nhân viên tiếp nhận phần lưu trú thêm.',
      text:text+' Nhà đã chuyển thông tin đến nhân viên để hỗ trợ tiếp ạ.'}:{text};
  }
  async function existingBusiness(name:string,args:Record<string,any>,signal:AbortSignal) {
    const query=db('pms_actions').where({conversation_id:turn.conversationId,listing_url:client.listingUrl,tool_name:name})
      .whereIn('state',['PENDING','DONE']);
    if(args.holdId)query.whereRaw("arguments->>'holdId' = ?",[args.holdId]);
    if(args.reservationId)query.whereRaw("arguments->>'reservationId' = ?",[args.reservationId]);
    const previous=(await query.orderBy('created_at','desc')).find(row=>
      sameData(businessArguments(name,row.arguments),businessArguments(name,args)));
    if(!previous)return;
    if(previous.state==='PENDING'){
      if(Date.now()-new Date(previous.created_at).getTime()>10*60000)return;
      const text=previous.summary.split('\n\nBạn gửi')[0]
        .replace(/^Nhà xin xác nhận phương án:/,'Phương án Nhà đã gửi:');
      await db.transaction(async trx=>{
        await active(trx,true);
        const row=await trx('pms_actions').where({id:previous.id}).forUpdate().first();
        if(row.state!=='PENDING')throw new PmsError('ACTION_STATE_CHANGED',409);
        const replies=(row.request.proposalReplies||[]).filter((reply:{jobId:string})=>reply.jobId!==turn.jobId);
        await trx('pms_actions').where({id:row.id}).update({request:{...row.request,
          proposalReplies:[...replies.slice(-7),{jobId:turn.jobId,text}]},updated_at:new Date()});
      });
      runtime.finalReply={text};
      return {ok:true,state:'PENDING',alreadyProposed:true,confirmationRequired:true,
        next:'The identical proposal is already awaiting the customer. Answer their question without asking for another confirmation or creating a new proposal.'};
    }
    const data=name==='pms_create_payment'?previous.result?.output?.data?.payment:previous.result?.output?.data;
    if(!data?.id)return;
    const kind=name.includes('hold')?'HOLD':name==='pms_create_payment'?'PAYMENT':'RESERVATION';
    const current=await getResource(kind,safeId(data.id),signal);
    if(name==='pms_create_payment'){
      if(paymentPollingComplete(projectPayment(current.data)))return;
    }else if(name==='pms_cancel_hold'){
      if(!['CANCELLED','EXPIRED'].includes(current.data.status))return;
    }else if(name==='pms_confirm_reservation'){
      if(!['CONFIRMED','UNPAID'].includes(current.data.status))return;
    }else{
      if(!['HOLD','CONFIRMED','UNPAID'].includes(current.data.status))return;
      if(current.data.status==='HOLD'&&(!Number.isFinite(Date.parse(current.data.expiresAt))||Date.parse(current.data.expiresAt)<=Date.now()))return;
      const quote=current.data.quote||current.data;
      for(const [key,value] of Object.entries(args)){
        if(['holdId','reservationId','identity'].includes(key))continue;
        if(name==='pms_create_hold'&&['note','durationMinutes'].includes(key))continue;
        if(name==='pms_create_hold'&&key==='guest'){
          const currentGuest=current.data.guest??quote.guest;
          if(currentGuest&&!sameData(businessIdentity(value as Record<string,any>),businessIdentity(currentGuest)))return;
          continue;
        }
        if(key==='durationMinutes'){
          if(current.data.version!==data.version)return;
        }else if(!sameData(value,key==='expectedTotal'?quote.totalPrice:current.data[key]??quote[key]))return;
      }
    }
    if(kind==='HOLD')await remember('HOLD',current.data);
    const rawPayment=kind==='PAYMENT'?current.data:current.data.payment;
    const currentPayment=rawPayment?await paymentForReply(rawPayment,signal,kind==='PAYMENT'?undefined:current.data):null;
    if(currentPayment)runtime.finalReply={text:paymentText(currentPayment),attachments:paymentQrAttachment(currentPayment)};
    const identity=kind==='PAYMENT'?null:(await resource(kind,safeId(data.id))).identity;
    return {ok:true,alreadyCompleted:true,confirmationRequired:false,status:current.status,
      data:kind==='PAYMENT'?paymentSummary(currentPayment):projectPms({...current.data,...(currentPayment?{payment:currentPayment}:{})},false,identity),
      next:'This business operation was already accepted/executed. Report the current data; do not ask again or submit a duplicate. For requests, read the linked hold/booking before claiming the change is complete.'};
  }
  function describe(name:string,args:Record<string,any>,request:BusinessRequest):string {
    const subject=args.holdId?'lịch đang giữ':args.reservationId?'đặt phòng hiện tại':'';
    let summary:string;
    if(name==='pms_create_hold')summary=`Giữ ${staySummary(args.checkIn,args.checkOut)}, ${args.guestCount} khách. Người đặt: ${args.guest.name} – ${args.guest.phone}. Tiền lưu trú: ${formatMoney(args.expectedTotal)}; các khoản thu riêng không nằm trong số này.`+
      (typeof request.reviewedResource?.depositAmount==='number'?` Tiền cọc: ${formatMoney(request.reviewedResource.depositAmount)}.`:'')+
      ' Nhà gửi QR thanh toán và tự xác nhận đặt phòng khi nhận đủ cọc trong hạn giữ.';
    else if(name==='pms_create_payment')summary=`Lấy QR thanh toán ${args.purpose==='DEPOSIT'?'cọc':'số dư lưu trú'} cho ${subject}. Số tiền do hệ thống tính từ khoản còn thiếu đã xác minh.`;
    else if(name==='pms_update_hold')summary=`Cập nhật ${subject}: ${args.checkIn||args.checkOut?staySummary(args.checkIn,args.checkOut)+'; ':''}${args.guestCount?'số khách '+args.guestCount+'; ':''}${args.expectedTotal!==undefined?'tiền lưu trú '+formatMoney(args.expectedTotal)+'; ':''}${args.guest?'người đặt '+args.guest.name+' – '+args.guest.phone+'; ':''}${args.durationMinutes?'rút hạn giữ xuống 15 phút; ':''}${args.note?'ghi chú '+args.note:''}`;
    else if(name==='pms_cancel_hold')summary=`Bỏ ${subject}, giải phóng các đêm đang giữ. Đây không phải hoàn tiền.`;
    else if(name==='pms_confirm_reservation')summary=`Xác nhận đặt phòng từ ${subject} khi đã nhận đủ cọc hoặc không yêu cầu cọc.`;
    else if(name==='pms_update_reservation')summary=`Cập nhật ${subject}: ${args.guestCount?'số khách '+args.guestCount+'; ':''}${args.arrivalTime?'giờ đến dự kiến '+args.arrivalTime+' (không phải duyệt nhận sớm); ':''}${args.note?'ghi chú '+args.note:''} Giữ nguyên giá lưu trú.`;
    else throw new PmsError('TOOL_NOT_ALLOWED',403);
    if(['pms_update_reservation','pms_create_payment'].includes(name))return summary;
    return 'Nhà xin xác nhận phương án:\n'+summary+'\n\nBạn gửi “Xác nhận” để Nhà thực hiện đúng phương án trên nhé.';
  }
  async function propose(name:string,args:Record<string,any>,signal:AbortSignal,automatic=false) {
    const existing=await db('pms_actions').where({proposed_job_id:turn.jobId}).first();
    if(existing){
      if(existing.state==='DONE'){runtime.finalReply={text:existing.result.text};return existing.result.output;}
      if(automatic&&existing.tool_name===name)return executePending(signal,existing.id);
      runtime.finalReply={text:existing.summary};return {ok:true,state:existing.state,confirmationRequired:true};
    }
    const previous=await existingBusiness(name,args,signal);
    if(previous)return previous;
    const actionId=randomUUID();
    const request=await prepare(name,args,actionId,signal);
    const summary=describe(name,args,request);
    await db.transaction(async trx=>{
      await active(trx,true);
      if(await trx('pms_actions').where({conversation_id:turn.conversationId}).where(q=>q.whereIn('state',['EXECUTING','UNKNOWN'])
        .orWhereRaw("result->'bookingConfirmation'->>'state' IN ('EXECUTING','UNKNOWN')")).first())throw new PmsError('PREVIOUS_OPERATION_UNRESOLVED',409);
      if(!automatic)await trx('pms_actions').where({conversation_id:turn.conversationId,state:'PENDING'}).update({state:'CANCELLED',updated_at:new Date()});
      await trx('pms_actions').insert({id:actionId,conversation_id:turn.conversationId,listing_url:client.listingUrl,
        proposed_job_id:turn.jobId,tool_name:name,arguments:args,request,summary,state:automatic?'EXECUTING':'PENDING'});
    });
    if(automatic)return executePending(signal,actionId);
    runtime.finalReply={text:summary};
    return {ok:true,confirmationRequired:true};
  }
  async function executePending(signal:AbortSignal,automaticActionId?:string,refreshVersion=true):Promise<any> {
    if(!automaticActionId&&!confirmed(turn.message))throw new PmsError('CUSTOMER_CONFIRMATION_REQUIRED',409);
    const action=await db.transaction(async trx=>{
      await active(trx,true);
      const done=await trx('pms_actions').where({conversation_id:turn.conversationId,listing_url:client.listingUrl,executed_job_id:turn.jobId,state:'DONE'}).first();
      if(done)return done;
      const query=trx('pms_actions').where({conversation_id:turn.conversationId,listing_url:client.listingUrl})
        .whereIn('state',['PENDING','EXECUTING','UNKNOWN']);
      if(automaticActionId)query.where({id:automaticActionId});
      const row=await query.orderBy('created_at','desc').forUpdate().first();
      if(!row)throw new PmsError('NO_PENDING_ACTION',409);
      if(!automaticActionId){
        const shown=await trx('messages').where({conversation_id:turn.conversationId,client_message_id:row.proposed_job_id,sender_type:'BOT',body:row.summary}).first();
        if(!shown||row.proposed_job_id===turn.jobId)throw new PmsError('PROPOSAL_NOT_DELIVERED',409);
        const source=await trx('messages').where({id:turn.sourceMessageId}).first();
        const preceding=await trx('messages').where({conversation_id:turn.conversationId}).where('sequence','<',source.sequence)
          .orderBy('sequence','desc').first();
        const reminder=preceding?.sender_type==='BOT'&&row.request.proposalReplies?.some(
          (reply:{jobId:string;text:string})=>reply.jobId===preceding.client_message_id&&reply.text===preceding.body);
        if(preceding?.id!==shown.id&&!reminder)throw new PmsError('PROPOSAL_NOT_CURRENT',409);
      }
      if(row.state==='PENDING'&&Date.now()-new Date(row.created_at).getTime()>10*60000)throw new PmsError('PROPOSAL_EXPIRED',409);
      if(row.started_at&&Date.now()-new Date(row.started_at).getTime()>23*3600000)throw new PmsError('REPLAY_WINDOW_EXPIRED',409);
      const definition=definitions[row.tool_name];
      if(!definition||!definition.scopes.every(s=>scopes.includes(s))||!env.pmsWritesEnabled)throw new PmsError('TOOL_NOT_ALLOWED',403);
      if(typeof row.arguments.guestCount==='number'&&row.arguments.guestCount>capacityLimit)throw new PmsError('CAPACITY_EXCEEDED',409);
      await trx('pms_actions').where({id:row.id}).update({state:'EXECUTING',executed_job_id:turn.jobId,
        started_at:row.started_at||new Date(),updated_at:new Date()});
      return {...row,state:'EXECUTING',wasUncertain:row.state==='UNKNOWN'||row.state==='EXECUTING'&&!!row.started_at};
    });
    if(action.state==='DONE'){
      runtime.finalReply=await savedReply(action.result,signal);return action.result.output;
    }
    try{
      // Journal was committed above. Holding the conversation lock fences takeover during the HTTP write.
      const outcome=await db.transaction(async trx=>{
        await active(trx,true);
        const row=await trx('pms_actions').where({id:action.id}).forUpdate().first();
        if(row.state==='DONE'){runtime.finalReply=await savedReply(row.result,signal);return row.result.output;}
        const result=await client.request(row.request,signal);
        const args=row.arguments;
        if(row.tool_name==='pms_update_reservation'&&result.status===202){
          const output={ok:false,code:'STAFF_REVIEW_REQUIRED',status:202};
          const text='Yêu cầu thay đổi cần nhân viên hỗ trợ. Nhà đã chuyển thông tin để nhân viên tiếp nhận ạ.';
          await trx('pms_actions').where({id:row.id}).update({state:'DONE',
            result:{output,text,action:'HANDOFF',reason:'API sửa booking trả kết quả cần nhân viên duyệt'},updated_at:new Date()});
          await saveSystemNote(trx,turn.conversationId,'pms:'+row.id,
            `API sửa booking trả cần duyệt; nhân viên tiếp nhận. Nội dung: ${JSON.stringify(args)}. Kết quả: ${JSON.stringify(projectPms(result.data))}`);
          runtime.finalReply={action:'HANDOFF',reason:'API sửa booking trả kết quả cần nhân viên duyệt',text};
          return output;
        }
        if(row.tool_name==='pms_update_reservation'){
          const latest=await getResource('RESERVATION',args.reservationId,signal);
          if(!['UNPAID','CONFIRMED'].includes(latest.data.status)||['guestCount','arrivalTime','note'].some(key=>
            args[key]!==undefined&&latest.data[key]!==args[key]))throw new PmsError('UPDATE_NOT_VERIFIED',409,true);
          result.data=latest.data;
        }
        const parent=args.holdId?await resource('HOLD',args.holdId,trx):args.reservationId?await resource('RESERVATION',args.reservationId,trx):null;
        const identity=args.guest||parent?.identity||args.identity||null;
        const kind=row.tool_name==='pms_create_payment'?'PAYMENT':row.tool_name.includes('hold')?'HOLD':'RESERVATION';
        if(kind!=='PAYMENT')await remember(kind,result.data,identity,parent?.lookup_only&&kind==='RESERVATION'||false,trx);
        let paymentTarget=result.data;
        if(result.data.payment){
          paymentTarget=kind==='PAYMENT'?(await getResource(args.holdId?'HOLD':'RESERVATION',args.holdId||args.reservationId,signal)).data:result.data;
          await rememberPayment(trx,turn.conversationId,client.listingUrl,result.data.payment,paymentTarget.externalId||row.request.body.externalId);
        }
        const deposit=(result.data.quote||result.data).depositAmount;
        const approvedDeposit=row.request.reviewedResource?.depositAmount;
        if(row.tool_name==='pms_create_hold'&&(row.request.zeroDepositOnly&&deposit!==0||
          typeof approvedDeposit==='number'&&typeof deposit==='number'&&deposit!==approvedDeposit)){
          const text='Điều kiện cọc vừa thay đổi so với phương án đã đồng ý. Nhà đã chuyển thông tin đến nhân viên để kiểm tra, Bạn chưa cần thanh toán ạ.';
          const reason='BOOKING_TERMS_CHANGED: mức cọc của hold khác phương án đã duyệt';
          const output={ok:false,requiresStaff:true,code:'BOOKING_TERMS_CHANGED',data:projectPms(result.data)};
          if(result.data.payment)await trx('pms_payments').where({id:result.data.payment.id})
            .update({processed_at:new Date(),error_code:'BOOKING_TERMS_CHANGED'});
          await saveSystemNote(trx,turn.conversationId,'pms:'+row.id,
            `${reason}. Hold: ${result.data.id}; cọc đã duyệt: ${approvedDeposit}; cọc thực tế: ${deposit}. Không gửi QR hoặc tự xác nhận booking.`);
          await trx('pms_actions').where({id:row.id}).update({state:'DONE',result:{output,text,action:'HANDOFF',reason},updated_at:new Date()});
          runtime.finalReply={action:'HANDOFF',reason,text};
          return output;
        }
        const replyPayment=result.data.payment?await paymentForReply(result.data.payment,signal,paymentTarget):null;
        const output={ok:true,status:result.status,data:projectPms({...result.data,...(replyPayment?{payment:replyPayment}:{})},false,identity),requestId:result.requestId,replayed:result.replayed};
        let text:string;
        if(kind==='PAYMENT')text=result.data.amountDue===0?'Khoản này không còn tiền cần thu ạ.':paymentText(replyPayment);
        else if(row.tool_name==='pms_update_reservation'){
          const changed=[args.guestCount!==undefined?`số khách: ${result.data.guestCount}`:'',
            args.arrivalTime!==undefined?`giờ đến dự kiến: ${result.data.arrivalTime}`:'',
            args.note!==undefined?`ghi chú: ${result.data.note}`:''].filter(Boolean).join('; ');
          text=`Nhà đã cập nhật booking — ${changed}. Giá lưu trú giữ nguyên ạ.\n${bookerSummary(result.data,identity)}`;
          await saveSystemNote(trx,turn.conversationId,'pms:'+row.id,
            `TH-7: đã cập nhật trực tiếp booking. ${changed}. Booking: ${args.reservationId}; version: ${result.data.version}.`);
        }
        else if(row.tool_name==='pms_cancel_hold'&&['CANCELLED','EXPIRED'].includes(result.data.status))
          text='Nhà đã bỏ giữ lịch theo yêu cầu. Cảm ơn Bạn, Nhà hẹn hỗ trợ trong lần lưu trú sau ạ.';
        else if(['CONFIRMED','UNPAID'].includes(result.data.status))text=bookingSummary({...result.data,
          checkIn:result.data.checkIn||result.data.quote?.checkIn,checkOut:result.data.checkOut||result.data.quote?.checkOut},undefined,identity);
        else if(kind==='HOLD'&&result.data.status==='HOLD'){
          const quote=result.data.quote||result.data;
          text=`Nhà đã ${row.tool_name==='pms_update_hold'?'cập nhật':'giữ'} ${staySummary(quote.checkIn||result.data.checkIn,quote.checkOut||result.data.checkOut)}. Hạn giữ theo giờ Việt Nam: ${formatChatDateTime(result.data.expiresAt)} ạ.`;
          text+='\n'+bookerSummary(result.data,identity);
          if(typeof quote.totalPrice==='number')text+=`\nTiền lưu trú: ${formatMoney(quote.totalPrice)}.`;
          if(typeof quote.depositAmount==='number')text+=` Tiền cọc: ${formatMoney(quote.depositAmount)}.`;
          if(replyPayment)text+='\n'+paymentText(replyPayment);
          else if(typeof quote.depositAmount==='number'&&quote.depositAmount>0)text+='\nChưa có QR thanh toán; Nhà cần kiểm tra trước khi hướng dẫn Bạn trả cọc ạ.';
        }
        else text='Nhà cần kiểm tra trạng thái đặt phòng trước khi thông báo kết quả ạ.';
        if(result.replayed&&row.tool_name!=='pms_update_reservation'){
          // A replay receipt is historical, not evidence that the resource is still held/confirmed now.
          text='Nhà cần kiểm tra lại lịch giữ/booking để xác nhận trạng thái hiện tại ạ.';
        }
        const attachments=result.replayed?[]:paymentQrAttachment(replyPayment);
        await trx('pms_actions').where({id:row.id}).update({state:'DONE',result:{output,text,attachments},updated_at:new Date()});
        runtime.finalReply={text,attachments};return output;
      });
      if(!outcome.requiresStaff&&['pms_create_hold','pms_update_hold'].includes(action.tool_name)&&outcome.data?.status==='HOLD'&&
        outcome.data.quote?.depositAmount===0&&outcome.data.depositRemaining===0){
        const approved=await db('pms_actions').where({id:action.id}).first();
        return await confirmApprovedHold(approved,signal);
      }
      return outcome;
    }catch(error){
      const uncertain=action.wasUncertain||!(error instanceof PmsError)||error.uncertain||error.status>=500;
      if(!uncertain&&error instanceof PmsError&&error.status===412&&refreshVersion&&action.request.reviewedResource){
        try{
          const request=await prepare(action.tool_name,action.arguments,randomUUID(),signal);
          if(sameData(request.reviewedResource,action.request.reviewedResource)){
            await db('pms_actions').where({id:action.id,state:'EXECUTING'}).update({request,state:'EXECUTING',started_at:null});
            return executePending(signal,automaticActionId,false);
          }
        }catch{ /* A changed/unknown resource must not reuse the old approval. */ }
      }
      const output=errorResult(error);
      await db('pms_actions').where({id:action.id,state:'EXECUTING'}).update({state:uncertain?'UNKNOWN':'FAILED',result:output,updated_at:new Date()});
      const directUpdate=action.tool_name==='pms_update_reservation';
      runtime.finalReply={action:uncertain||directUpdate?'HANDOFF':'REPLY',
        reason:directUpdate?`PS-5: cập nhật trực tiếp booking chưa hoàn tất; ${JSON.stringify(action.arguments)}`:uncertain?'Cần đối soát kết quả thao tác':'',
        text:uncertain?'Kết quả yêu cầu chưa xác định. Nhà cần nhờ nhân viên kiểm tra trước khi thực hiện thêm ạ.':
          error instanceof PmsError&&error.status===412?'Thông tin đặt phòng vừa thay đổi. Nhà cần kiểm tra lại; chỉ xin xác nhận mới nếu nội dung phương án thay đổi ạ.':
          'Chưa thể thực hiện yêu cầu. Nhà cần kiểm tra lại điều kiện hoặc nhờ nhân viên hỗ trợ ạ.'};
      if(!uncertain&&error instanceof PmsError&&['AVAILABILITY_CHANGED','PRICE_CHANGED'].includes(error.code))runtime.finalReply=undefined;
      return output;
    }
  }
  function paymentText(raw:unknown):string {
    if(!raw)return 'Nhà chưa có QR thanh toán; cần kiểm tra khoản còn thiếu ạ.';
    const payment=projectPayment(raw);
    if(payment.status==='SUCCEEDED')return 'Hệ thống đã nhận tiền. Nhà đang kiểm tra trạng thái đặt phòng ạ.';
    if(paymentQrAvailable(payment))return `QR thanh toán mock ${formatMoney(payment.amount)} được gửi kèm bên dưới.\nNhà sẽ báo lại khi đã nhận tiền và xác nhận đặt phòng ạ.`;
    return 'QR thanh toán đã đóng. Nhà cần kiểm tra trạng thái trước khi gửi lại ạ.';
  }
  return runtime;
}
