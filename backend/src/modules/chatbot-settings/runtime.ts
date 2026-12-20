import type { Knex } from 'knex';
import { db } from '../../config/db';
import { AppError } from '../../lib/errors';
import { env } from '../../config/env';
import { normalizeSettings, type TrialSummary, type ChatbotSettings } from './contracts';
export const TRIAL_LIFETIME_MS=30*86400000;
declare global {namespace Express {interface Request {chatbotTrialId?:string;}}}
export function serializeTrial(row:any):TrialSummary{return {id:row.id,name:row.name,status:row.status,createdBy:row.created_by_name,createdAt:new Date(row.created_at).toISOString(),lastActivityAt:new Date(row.last_activity_at).toISOString(),expiresAt:new Date(row.expires_at).toISOString(),closedAt:row.closed_at?new Date(row.closed_at).toISOString():null,closedReason:row.closed_reason,revision:row.revision,chatboxUrl:new URL('/?trial='+row.id,process.env.CHATBOX_PUBLIC_URL||env.allowedOrigins.at(-1)||'http://127.0.0.1:4301').href};}
export async function activeTrial(trx:Knex|Knex.Transaction,id:string,touch=false){
  const query=trx('chatbot_trials').where({id});
  if(trx.isTransaction)touch?query.forUpdate():query.forShare();
  const row=await query.first();
  if(!row || row.status!=='ACTIVE' || new Date(row.expires_at).getTime()<=Date.now())throw new AppError(410,'Phiên chạy thử đã đóng hoặc hết hạn');
  if(touch){const now=new Date();await trx('chatbot_trials').where({id}).update({last_activity_at:now,expires_at:new Date(now.getTime()+TRIAL_LIFETIME_MS)});row.last_activity_at=now;row.expires_at=new Date(now.getTime()+TRIAL_LIFETIME_MS);}
  return row;
}
export async function touchTrial(id:string){return db.transaction(trx=>activeTrial(trx,id,true));}
export async function scopedSettings(trx:Knex|Knex.Transaction=db,trialId?:string|null):Promise<ChatbotSettings>{
  const row=await trx(trialId?'chatbot_trials':'chatbot_settings').where({id:trialId||1}).first();return normalizeSettings(row?.settings||{});
}
export const scopeKey=(trialId?:string|null)=>trialId||'live';
export function serializeDocument(row:any){return {id:row.id,category:row.category,title:row.title,content:row.content,assets:row.assets,revision:row.revision,updatedAt:new Date(row.updated_at).toISOString(),updatedBy:row.updated_by_name};}
export async function documentSnapshot(trx:Knex|Knex.Transaction,trialId?:string){return (await trx('chatbot_documents').where({scope_key:scopeKey(trialId)}).whereNull('deleted_at').orderBy('updated_at').orderBy('id')).map(serializeDocument);}
