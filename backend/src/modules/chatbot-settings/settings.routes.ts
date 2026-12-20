import express, { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../../lib/auth';
import { AppError, parse } from '../../lib/errors';
import { rateLimit } from '../../lib/rate-limit';
import { getSettings, listSettingsHistory, saveSettings, saveSettingsSchema, settingsHistoryDetail } from './settings.service';
import { applyTrial, createTrial, listTrials } from './trials.service';
import { categorySchema, documentHistory, documentSchema, getAsset, listDocuments, removeDocument, saveDocument, storeAsset } from './documents.service';
import { widgetRoutes } from '../conversations/conversations.routes';
import { mountNestedApi } from '../../docs/api-list';

export const publicChatbotRoutes=Router();
publicChatbotRoutes.get('/settings',async(_req,res)=>{const {settings}=await getSettings();res.json({settings});});
export const publicTrialRoutes=Router({mergeParams:true});
publicTrialRoutes.use((req,_res,next)=>{req.chatbotTrialId=parse(z.uuid(),req.params['trialId']);next();});
publicTrialRoutes.get('/settings',async(req,res)=>{const snapshot=await getSettings(req.chatbotTrialId);const trial=snapshot.trial!;res.json({settings:snapshot.settings,trial:{id:trial.id,name:trial.name,status:trial.status,expiresAt:trial.expiresAt}});});
mountNestedApi(publicTrialRoutes,'/widget',widgetRoutes);

export const adminChatbotRoutes=Router();adminChatbotRoutes.use(requireAuth,requireAdmin);
adminChatbotRoutes.get('/trials',async(req,res)=>{const {page}=parse(z.object({page:z.coerce.number().int().min(1).max(10000).default(1)}),req.query);res.json(await listTrials(page));});
adminChatbotRoutes.post('/trials',rateLimit('chatbot-trial-create',30,60),async(req,res)=>{const {name}=parse(z.object({name:z.string().trim().min(1,'Nhập tên phiên chạy thử').max(120)}).strict(),req.body);res.status(201).json(await createTrial(req.user!.id,req.sessionId!,name));});
adminChatbotRoutes.post('/trials/:trialId/apply',rateLimit('chatbot-trial-apply',30,1),async(req,res)=>{const id=parse(z.uuid(),req.params['trialId']);const {expectedRevision,expectedLiveRevision}=parse(z.object({expectedRevision:z.number().int().nonnegative(),expectedLiveRevision:z.number().int().nonnegative()}).strict(),req.body);res.json(await applyTrial(req.user!.id,req.sessionId!,id,expectedRevision,expectedLiveRevision));});

// Register both scopes explicitly so the existing API-list introspection sees every endpoint.
for(const prefix of ['', '/trials/:trialId']){
  const scope=(req:express.Request)=>prefix?parse(z.uuid(),req.params['trialId']):undefined;
  adminChatbotRoutes.get(prefix+'/settings',async(req,res)=>res.json(await getSettings(scope(req))));
  adminChatbotRoutes.put(prefix+'/settings',rateLimit('chatbot-settings-save',30,1),async(req,res)=>{const {expectedRevision,settings}=parse(saveSettingsSchema,req.body);res.json(await saveSettings(req.user!.id,req.sessionId!,expectedRevision,settings,scope(req)));});
  const historyId=z.string().regex(/^\d{1,19}$/).refine(v=>/^\d{1,19}$/.test(v)&&BigInt(v)>0n&&BigInt(v)<=9223372036854775807n);
  adminChatbotRoutes.get(prefix+'/settings/history',async(req,res)=>{const {before}=parse(z.object({before:historyId.optional()}),req.query);res.json(await listSettingsHistory(before,scope(req)));});
  adminChatbotRoutes.get(prefix+'/settings/history/:id',async(req,res)=>res.json(await settingsHistoryDetail(parse(historyId,req.params['id']),scope(req))));
  adminChatbotRoutes.get(prefix+'/documents',async(req,res)=>res.json(await listDocuments(scope(req))));
  adminChatbotRoutes.post(prefix+'/documents/assets',rateLimit('chatbot-asset-upload',60,1),express.raw({type:'application/octet-stream',limit:'10mb'}),async(req,res)=>{
    let name:string;try{name=decodeURIComponent(req.get('X-File-Name')||'tai-lieu');}catch{throw new AppError(400,'Tên tệp không hợp lệ');}
    if(!Buffer.isBuffer(req.body))throw new AppError(400,'Gửi tệp dạng application/octet-stream');
    res.status(201).json({asset:await storeAsset(req.user!.id,req.sessionId!,scope(req),name,req.get('X-File-Type')||'',req.body)});
  });
  adminChatbotRoutes.get(prefix+'/documents/assets/:id',async(req,res)=>{const row=await getAsset(parse(z.uuid(),req.params['id']));res.setHeader('Content-Type',row.mime);res.setHeader('Content-Disposition',`${row.mime.startsWith('image/')?'inline':'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`);res.send(row.data);});
  adminChatbotRoutes.post(prefix+'/documents',rateLimit('chatbot-document-save',60,1),async(req,res)=>{const input=parse(z.object({category:categorySchema,title:z.string(),content:z.string(),assets:z.array(z.unknown())}),req.body);const data=parse(documentSchema,{title:input.title,content:input.content,assets:input.assets});res.status(201).json(await saveDocument(req.user!.id,req.sessionId!,scope(req),input.category,data));});
  adminChatbotRoutes.put(prefix+'/documents/:id',rateLimit('chatbot-document-save',60,1),async(req,res)=>{const id=parse(z.uuid(),req.params['id']);const {expectedRevision}=parse(z.object({expectedRevision:z.number().int().positive()}),req.body);const data=parse(documentSchema,{title:req.body.title,content:req.body.content,assets:req.body.assets});res.json(await saveDocument(req.user!.id,req.sessionId!,scope(req),'general',data,id,expectedRevision));});
  adminChatbotRoutes.delete(prefix+'/documents/:id',async(req,res)=>{const id=parse(z.uuid(),req.params['id']);const {expectedRevision}=parse(z.object({expectedRevision:z.number().int().positive()}),req.body);await removeDocument(req.user!.id,req.sessionId!,scope(req),id,expectedRevision);res.sendStatus(204);});
  adminChatbotRoutes.get(prefix+'/documents/:id/history',async(req,res)=>res.json(await documentHistory(parse(z.uuid(),req.params['id']),scope(req))));
  adminChatbotRoutes.post(prefix+'/documents/:id/restore',async(req,res)=>{const id=parse(z.uuid(),req.params['id']);const {expectedRevision,versionId}=parse(z.object({expectedRevision:z.number().int().positive(),versionId:z.uuid()}),req.body);res.json(await saveDocument(req.user!.id,req.sessionId!,scope(req),'general',{title:'',content:'',assets:[]},id,expectedRevision,versionId));});
}
