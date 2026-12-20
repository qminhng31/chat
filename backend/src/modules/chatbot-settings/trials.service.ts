import { randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { db } from '../../config/db';
import { AppError } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { chatChanges, updateState, type ConversationRow } from '../conversations/conversations.service';
import { configAdmin, lockConfig, recordConfigChange } from './settings.service';
import { activeTrial, documentSnapshot, serializeTrial, TRIAL_LIFETIME_MS } from './runtime';
import { normalizeSettings } from './contracts';

async function copyDocuments(trx:Knex.Transaction,from:string,to:string,actor:string){
  const documents=await trx('chatbot_documents').where({scope_key:from}).whereNull('deleted_at').orderBy('id');
  await trx('chatbot_documents').where({scope_key:to}).whereNull('deleted_at').update({deleted_at:trx.fn.now()});
  for(const document of documents){
    const id=randomUUID();const [row]=await trx('chatbot_documents').insert({id,scope_key:to,category:document.category,title:document.title,content:document.content,assets:JSON.stringify(document.assets),revision:1,updated_by_name:actor}).returning('*');
    await trx('chatbot_document_versions').insert({id:randomUUID(),document_id:id,revision:1,snapshot:{id,category:row.category,title:row.title,content:row.content,assets:row.assets,revision:1,updatedBy:actor,updatedAt:new Date(row.updated_at).toISOString()},actor_name:actor});
  }
  return documents.length;
}
async function closeTrial(trx:Knex.Transaction,id:string,reason:'APPLIED'|'EXPIRED'){
  const conversations=await trx<ConversationRow>('conversations').where({trial_id:id,status:'OPEN'}).orderBy('id').forUpdate();
  for(const c of conversations)await updateState(trx,c,{status:'CLOSED',closed_at:new Date()},{action:'TRIAL_CLOSE',actorType:'SYSTEM',actorName:'Hệ thống',reason:reason==='APPLIED'?'Đã áp dụng phiên chạy thử':'Phiên chạy thử đã hết hạn'});
  await trx('chatbot_trials').where({id}).update({status:'CLOSED',closed_at:new Date(),closed_reason:reason});
}
export async function createTrial(userId:number,sessionId:string,name:string){
  return db.transaction(async trx=>{
    const user=await configAdmin(trx,userId,sessionId),live=await lockConfig(trx),id=randomUUID(),now=new Date();
    const [row]=await trx('chatbot_trials').insert({id,name,settings:normalizeSettings(live.settings),created_by:user.id,created_by_name:user.full_name,expires_at:new Date(now.getTime()+TRIAL_LIFETIME_MS)}).returning('*');
    const count=await copyDocuments(trx,'live',id,user.full_name);
    await audit(user.id,'CHATBOT_TRIAL_CREATED',id,{name,liveRevision:live.revision,documents:count},trx);return {trial:serializeTrial(row)};
  });
}
export async function expireTrials(){
  let count=0;
  await db.transaction(async trx=>{
    const rows=await trx('chatbot_trials').where({status:'ACTIVE'}).where('expires_at','<=',new Date()).orderBy('id').forUpdate().skipLocked().limit(50);
    for(const row of rows){await closeTrial(trx,row.id,'EXPIRED');await audit(null,'CHATBOT_TRIAL_EXPIRED',row.id,{},trx);count++;}
  });
  if(count)chatChanges.emit('changed');return count;
}
export async function listTrials(page=1){
  await expireTrials();const count=await db('chatbot_trials').count('* as total').first();
  const rows=await db('chatbot_trials').orderBy('created_at','desc').orderBy('id').limit(20).offset((page-1)*20);
  return {trials:rows.map(serializeTrial),total:Number(count?.total||0),page,pageSize:20};
}
export async function applyTrial(userId:number,sessionId:string,id:string,expectedRevision:number,expectedLiveRevision:number){
  const result=await db.transaction(async trx=>{
    const user=await configAdmin(trx,userId,sessionId),trial=await activeTrial(trx,id,true),live=await lockConfig(trx);
    if(trial.revision!==expectedRevision || live.revision!==expectedLiveRevision)throw new AppError(409,'Cấu hình vừa thay đổi, hãy kiểm tra bản mới trước khi áp dụng');
    const previous=await documentSnapshot(trx),next=await documentSnapshot(trx,id);
    const documentChanged=JSON.stringify(previous.map(({id,revision,updatedAt,updatedBy,...value})=>value))!==JSON.stringify(next.map(({id,revision,updatedAt,updatedBy,...value})=>value));
    if(documentChanged)await copyDocuments(trx,id,'live',user.full_name);
    const current=await recordConfigChange(trx,live,normalizeSettings(trial.settings),user,undefined,documentChanged);
    await closeTrial(trx,id,'APPLIED');await audit(user.id,'CHATBOT_TRIAL_APPLIED',id,{liveRevision:current.revision,trialRevision:trial.revision},trx);
    return {configuration:current};
  });
  chatChanges.emit('changed');return result;
}
export function startTrialExpiryWorker(){
  let running:Promise<unknown>|undefined,stopped=false;
  const tick=()=>{if(stopped || running)return;running=expireTrials().catch(()=>console.error('Chưa kiểm tra được hạn phiên chạy thử.')).finally(()=>{running=undefined;});};
  const timer=setInterval(tick,60000);timer.unref();tick();
  return async()=>{stopped=true;clearInterval(timer);await running;};
}
