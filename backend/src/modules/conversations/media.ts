import { createHash } from 'node:crypto';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import type { ChatAttachment } from './contracts';

export const mediaDirectory = path.resolve(__dirname, '../../../../media');
const types: Record<string,string> = {
  '.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.gif':'image/gif',
  '.avif':'image/avif','.bmp':'image/bmp','.heic':'image/heic','.heif':'image/heif','.tif':'image/tiff',
  '.tiff':'image/tiff','.svg':'image/svg+xml','.mp4':'video/mp4','.m4v':'video/mp4','.mov':'video/quicktime',
  '.webm':'video/webm','.ogv':'video/ogg','.ogg':'video/ogg','.mpeg':'video/mpeg','.mpg':'video/mpeg',
  '.avi':'video/x-msvideo','.mkv':'video/x-matroska','.3gp':'video/3gpp',
};
interface MediaFile { attachment: ChatAttachment; path: string; }

/** A fresh manifest includes new files on the next send without rebuilding. */
export async function listMediaFiles(directory = mediaDirectory): Promise<MediaFile[]> {
  const result: MediaFile[] = [];
  let root: string;
  try { root = await realpath(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  async function visit(current: string) {
    const entries = await readdir(current,{withFileTypes:true});
    entries.sort((a,b)=>a.name.localeCompare(b.name,'vi'));
    for (const entry of entries) {
      if(entry.name.startsWith('.') || entry.isSymbolicLink())continue;
      const filename = path.join(current,entry.name);
      if(entry.isDirectory()){await visit(filename);continue;}
      const mimeType=types[path.extname(entry.name).toLowerCase()];
      if(!entry.isFile() || !mimeType)continue;
      const resolved=await realpath(filename);
      if(!resolved.startsWith(root+path.sep))continue;
      const info=await stat(resolved);
      if(!info.isFile())continue;
      const relative=path.relative(root,resolved).split(path.sep).join('/');
      const id=createHash('sha256').update(relative).digest('hex');
      result.push({path:resolved,attachment:{id,kind:mimeType.startsWith('image/')?'image':'video',
        name:relative,mimeType,size:info.size,url:'/api/media/'+id}});
    }
  }
  await visit(root);
  return result;
}

export function createMediaRoutes(directory=mediaDirectory){
const router=express.Router();
router.get('/:id',async(req,res,next)=>{
  if(!/^[a-f0-9]{64}$/.test(String(req.params.id))){res.sendStatus(404);return;}
  const file=(await listMediaFiles(directory)).find(f=>f.attachment.id===req.params.id);
  if(!file){res.sendStatus(404);return;}
  res.type(file.attachment.mimeType);
  if(file.attachment.mimeType==='image/svg+xml')res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
  res.sendFile(file.path,{dotfiles:'deny',lastModified:true},error=>{if(error)next(error);});
});
return router;
}
export const mediaRoutes=createMediaRoutes();
