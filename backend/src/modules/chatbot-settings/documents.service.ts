import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { db } from '../../config/db';
import { AppError } from '../../lib/errors';
import { audit } from '../../lib/audit';
import { configAdmin, lockConfig, recordConfigChange } from './settings.service';
import { documentSnapshot, scopeKey, serializeDocument, touchTrial } from './runtime';
import { normalizeSettings, type DocumentAsset } from './contracts';

const assetSchema=z.object({id:z.uuid(),name:z.string().max(200),mime:z.string().max(80),size:z.number().int().positive()}).strict();
export const documentSchema=z.object({title:z.string().trim().min(1,'Nhập tiêu đề').max(120),content:z.string().trim().max(20000),assets:z.array(assetSchema).max(12)}).strict().refine(v=>v.content.length>0 || v.assets.length>0,'Nhập nội dung hoặc thêm tệp tài liệu');
export const categorySchema=z.enum(['general','policies','rooms','handling']);
export async function listDocuments(trialId?:string){if(trialId)await touchTrial(trialId);return {documents:await documentSnapshot(db,trialId)};}
export async function storeAsset(userId:number,sessionId:string,trialId:string|undefined,name:string,mime:string,data:Buffer){
  if(!data.length || data.length>10*1024*1024)throw new AppError(400,'Tệp phải có dữ liệu và không vượt quá 10 MB');
  const valid=mime==='application/pdf'?data.subarray(0,5).toString()==='%PDF-':mime==='image/png'?data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):mime==='image/jpeg'?data[0]===255&&data[1]===216&&data[2]===255:mime==='image/webp'?data.subarray(0,4).toString()==='RIFF'&&data.subarray(8,12).toString()==='WEBP':mime==='text/plain'?!data.includes(0):false;
  if(!valid)throw new AppError(400,'Chọn tệp PDF, TXT, PNG, JPG hoặc WebP hợp lệ');
  return db.transaction(async trx=>{await configAdmin(trx,userId,sessionId);await lockConfig(trx,trialId);const asset={id:randomUUID(),name:name.replace(/[\r\n\\/]/g,'_').slice(0,200)||'tai-lieu',mime,size:data.length};await trx('chatbot_assets').insert({...asset,scope_key:scopeKey(trialId),data});return asset;});
}
export async function getAsset(id:string){const row=await db('chatbot_assets').where({id}).first();if(!row)throw new AppError(404,'Không tìm thấy tệp');return row;}
async function verifiedAssets(trx:any,assets:DocumentAsset[],trialId:string|undefined,existing:DocumentAsset[]=[]){
  const verified=[];for(const item of assets){const row=await trx('chatbot_assets').where({id:item.id}).first();
    if(!row || (row.scope_key!==scopeKey(trialId) && !existing.some(a=>a.id===row.id)))throw new AppError(400,'Tệp không thuộc cấu hình đang chỉnh');
    verified.push({id:row.id,name:row.name,mime:row.mime,size:row.size});}return verified;
}
export async function saveDocument(userId:number,sessionId:string,trialId:string|undefined,category:string,input:z.infer<typeof documentSchema>,id?:string,expectedRevision?:number,restoreVersionId?:string){
  return db.transaction(async trx=>{
    const user=await configAdmin(trx,userId,sessionId),config=await lockConfig(trx,trialId);
    const existing=id?await trx('chatbot_documents').where({id,scope_key:scopeKey(trialId)}).whereNull('deleted_at').forUpdate().first():null;
    if(id && !existing)throw new AppError(404,'Không tìm thấy tài liệu trong cấu hình này');
    if(existing && existing.revision!==expectedRevision)throw new AppError(409,'Tài liệu đã thay đổi, hãy tải bản mới rồi thử lại');
    let data=input;
    if(restoreVersionId){const old=await trx('chatbot_document_versions').where({id:restoreVersionId,document_id:id}).first();if(!old)throw new AppError(404,'Không tìm thấy phiên bản');data=old.snapshot;}
    const assets=restoreVersionId?data.assets:await verifiedAssets(trx,data.assets,trialId,existing?.assets||[]);
    const documentId=id||randomUUID(),revision=(existing?.revision||0)+1;
    const record={id:documentId,scope_key:scopeKey(trialId),category:existing?.category||category,title:data.title,content:data.content,assets:JSON.stringify(assets),revision,updated_by_name:user.full_name,updated_at:trx.fn.now()};
    const [row]=existing?await trx('chatbot_documents').where({id}).update(record).returning('*'):await trx('chatbot_documents').insert(record).returning('*');
    const document=serializeDocument(row);
    await trx('chatbot_document_versions').insert({id:randomUUID(),document_id:documentId,revision,snapshot:document,actor_name:user.full_name});
    await recordConfigChange(trx,config,normalizeSettings(config.settings),user,trialId,true);
    await audit(user.id,restoreVersionId?'CHATBOT_DOCUMENT_RESTORED':'CHATBOT_DOCUMENT_SAVED',documentId,{trialId:trialId||null,revision},trx);
    return {document};
  });
}
export async function removeDocument(userId:number,sessionId:string,trialId:string|undefined,id:string,expectedRevision:number){
  return db.transaction(async trx=>{const user=await configAdmin(trx,userId,sessionId),config=await lockConfig(trx,trialId);const row=await trx('chatbot_documents').where({id,scope_key:scopeKey(trialId)}).whereNull('deleted_at').forUpdate().first();
    if(!row)throw new AppError(404,'Không tìm thấy tài liệu');if(row.revision!==expectedRevision)throw new AppError(409,'Tài liệu đã thay đổi');
    await trx('chatbot_documents').where({id}).update({deleted_at:trx.fn.now()});await recordConfigChange(trx,config,normalizeSettings(config.settings),user,trialId,true);await audit(user.id,'CHATBOT_DOCUMENT_REMOVED',id,{trialId:trialId||null},trx);
  });
}
export async function documentHistory(id:string,trialId?:string){
  if(trialId)await touchTrial(trialId);const item=await db('chatbot_documents').where({id,scope_key:scopeKey(trialId)}).first();if(!item)throw new AppError(404,'Không tìm thấy tài liệu');
  return {versions:(await db('chatbot_document_versions').where({document_id:id}).orderBy('revision','desc')).map(row=>({...row.snapshot,versionId:row.id,updatedBy:row.actor_name,updatedAt:new Date(row.created_at).toISOString()}))};
}
