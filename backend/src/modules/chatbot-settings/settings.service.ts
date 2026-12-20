import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import type { Knex } from 'knex';
import { db } from '../../config/db';
import { AppError } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { validateStaff } from '../conversations/conversations.service';
import { DEFAULT_CHATBOT_SETTINGS, DEFAULT_WORKING_HOURS, normalizeSettings, type ChatbotSettings, type ChatbotSettingsSnapshot, type SettingsHistoryEntry } from './contracts';
import { activeTrial, serializeTrial } from './runtime';

const logoSchema=z.string().max(24000,'Logo quá lớn').refine(value=>{
  if(!/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
  const bytes=Buffer.from(value.slice(23),'base64');return bytes.length>=12 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP';
},'Logo phải là ảnh WebP hợp lệ').nullable();
const time=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/,'Giờ phải có dạng HH:mm');
export const settingsSchema=z.object({
  name:z.string().trim().min(1,'Nhập tên chatbot').max(80),logoDataUrl:logoSchema,
  greeting:z.string().trim().min(1,'Nhập lời chào').max(1000),
  languages:z.array(z.enum(['vi','en','zh','ja','ko'])).min(1,'Chọn ít nhất một ngôn ngữ').max(5).refine(v=>new Set(v).size===v.length,'Ngôn ngữ không được trùng nhau'),
  suggestedQuestions:z.array(z.string().trim().min(1,'Câu hỏi không được để trống').max(120)).max(8).refine(v=>new Set(v.map(x=>x.toLocaleLowerCase('vi'))).size===v.length,'Câu hỏi gợi ý không được trùng nhau'),
  workingHours:z.array(z.object({day:z.number().int().min(0).max(6),enabled:z.boolean(),start:time,end:time}).strict()).length(7).refine(v=>new Set(v.map(x=>x.day)).size===7,'Mỗi ngày trong tuần chỉ có một dòng').default(structuredClone(DEFAULT_WORKING_HOURS)),
}).strict();
export const saveSettingsSchema=z.object({expectedRevision:z.number().int().nonnegative(),settings:settingsSchema}).strict();
export function serializeSettings(row:any,trial=false):ChatbotSettingsSnapshot {
  return row?{settings:normalizeSettings(row.settings),revision:row.revision,updatedBy:row.updated_by_name,updatedAt:row.updated_at?new Date(row.updated_at).toISOString():null,...(trial?{trial:serializeTrial(row)}:{})}
    :{settings:structuredClone(DEFAULT_CHATBOT_SETTINGS),revision:0,updatedAt:null,updatedBy:null};
}
export async function getSettings(trialId?:string):Promise<ChatbotSettingsSnapshot>{
  if(trialId)return db.transaction(async trx=>serializeSettings(await activeTrial(trx,trialId,true),true));
  return serializeSettings(await db('chatbot_settings').where({id:1}).first());
}
export async function lockConfig(trx:Knex.Transaction,trialId?:string){
  if(trialId)return activeTrial(trx,trialId,true);
  await trx('chatbot_settings').insert({id:1,revision:0,settings:DEFAULT_CHATBOT_SETTINGS}).onConflict('id').ignore();
  return trx('chatbot_settings').where({id:1}).forUpdate().first();
}
export async function configAdmin(trx:Knex.Transaction,userId:number,sessionId:string){
  const user=await validateStaff(trx,userId,sessionId);if(user.role!=='ADMIN')throw new AppError(403,'Chỉ quản trị viên được thay đổi cấu hình chatbot');return user;
}
export async function recordConfigChange(trx:Knex.Transaction,row:any,settings:ChatbotSettings,user:{id:number;full_name:string},trialId?:string,documentChange=false){
  const previous=normalizeSettings(row.settings),changedFields=(Object.keys(DEFAULT_CHATBOT_SETTINGS) as (keyof ChatbotSettings)[]).filter(key=>!isDeepStrictEqual(previous[key],settings[key]));
  if(!changedFields.length && !documentChange)return serializeSettings(row,!!trialId);
  const revision=row.revision+1;
  const [updated]=await trx(trialId?'chatbot_trials':'chatbot_settings').where({id:trialId||1}).update({revision,settings,updated_by_name:user.full_name,updated_at:trx.fn.now(),...(!trialId?{updated_by:user.id}:{})}).returning('*');
  await trx('chatbot_settings_history').insert({revision,trial_id:trialId||null,actor_id:user.id,actor_name:user.full_name,previous_settings:previous,settings,changed_fields:JSON.stringify(changedFields),document_change:documentChange});
  await audit(user.id,'CHATBOT_SETTINGS_UPDATED',trialId||1,{revision,changedFields,documentChange,trialId:trialId||null},trx);
  return serializeSettings(updated,!!trialId);
}
export async function saveSettings(userId:number,sessionId:string,expectedRevision:number,settings:ChatbotSettings,trialId?:string){
  return db.transaction(async trx=>{
    const user=await configAdmin(trx,userId,sessionId),row=await lockConfig(trx,trialId);
    if(row.revision!==expectedRevision)throw new AppError(409,'Cấu hình vừa được thay đổi ở nơi khác, hãy tải bản mới trước khi lưu');
    return recordConfigChange(trx,row,settings,user,trialId);
  });
}
const serializeHistory=(row:any):SettingsHistoryEntry=>({id:String(row.id),revision:row.revision,actorName:row.actor_name,createdAt:new Date(row.created_at).toISOString(),changedFields:row.changed_fields.filter((field:string)=>Object.hasOwn(DEFAULT_CHATBOT_SETTINGS,field)),documentChange:row.document_change});
export async function listSettingsHistory(before?:string,trialId?:string){
  if(trialId)await getSettings(trialId);
  const query=db('chatbot_settings_history');trialId?query.where({trial_id:trialId}):query.whereNull('trial_id');if(before)query.andWhere('id','<',before);
  const rows=await query.orderBy('id','desc').limit(21),visible=rows.slice(0,20);return {entries:visible.map(serializeHistory),nextCursor:rows.length>20?String(visible.at(-1)!.id):null};
}
export async function settingsHistoryDetail(id:string,trialId?:string){
  if(trialId)await getSettings(trialId);
  const query=db('chatbot_settings_history').where({id});trialId?query.where({trial_id:trialId}):query.whereNull('trial_id');const row=await query.first();
  if(!row)throw new AppError(404,'Không tìm thấy thay đổi này');
  return {...serializeHistory(row),previous:normalizeSettings(row.previous_settings),settings:normalizeSettings(row.settings)};
}
