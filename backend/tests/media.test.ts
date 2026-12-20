import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,mkdir,symlink,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import {createMediaRoutes,listMediaFiles} from '../src/modules/conversations/media';

const directories:string[]=[];
after(async()=>{for(const d of directories)await rm(d,{recursive:true,force:true});});
async function fixture(){const root=await mkdtemp(path.join(os.tmpdir(),'chat-media-'));directories.push(root);return root;}

test('the manifest sends every image/video, including nested and newly added files, but never hidden files or symlinks',async()=>{
  const root=await fixture(),outside=await fixture();await mkdir(path.join(root,'rooms'));
  await Promise.all([writeFile(path.join(root,'house.JPG'),'image'),writeFile(path.join(root,'rooms','tour.mp4'),'video'),
    writeFile(path.join(root,'notes.txt'),'not media'),writeFile(path.join(root,'.hidden.jpg'),'hidden'),
    writeFile(path.join(outside,'private.jpg'),'private')]);
  await symlink(path.join(outside,'private.jpg'),path.join(root,'linked.jpg'));
  await symlink(outside,path.join(root,'linked-directory'));
  const first=await listMediaFiles(root);assert.equal(first.length,2);
  assert.deepEqual(new Set(first.map(f=>f.attachment.kind)),new Set(['image','video']));
  assert.ok(first.every(f=>/^\/api\/media\/[a-f0-9]{64}$/.test(f.attachment.url)));
  await writeFile(path.join(root,'extra.webp'),'new image');assert.equal((await listMediaFiles(root)).length,3);
  assert.equal((await listMediaFiles(path.join(root,'missing'))).length,0);
});

test('media links serve the actual file, support video ranges and reject paths outside the manifest',async()=>{
  const root=await fixture();await writeFile(path.join(root,'tour.mp4'),'0123456789');
  const item=(await listMediaFiles(root))[0]!.attachment;
  const app=express().use('/api/media',createMediaRoutes(root));
  await request(app).get(item.url).expect(200).expect('Content-Type',/video\/mp4/).expect('Content-Length','10');
  const part=await request(app).get(item.url).set('Range','bytes=2-5').expect(206).expect('Content-Range','bytes 2-5/10');
  assert.equal(Buffer.from(part.body).toString(),'2345');
  await request(app).get('/api/media/'+ '0'.repeat(64)).expect(404);
  await request(app).get('/api/media/%2E%2E%2Fsecret').expect(404);
});
