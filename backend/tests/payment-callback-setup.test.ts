import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import dotenv from 'dotenv';

test('callback setup registers the URL and stores the Hostami secret instead of a locally generated one', () => {
  const directory=mkdtempSync(path.join(os.tmpdir(),'chat-callback-setup-'));
  try {
    mkdirSync(path.join(directory,'scripts'));
    copyFileSync(path.resolve(__dirname,'../scripts/setup-payment-callback.cjs'),path.join(directory,'scripts/setup.cjs'));
    writeFileSync(path.join(directory,'.env'),[
      'NODE_ENV=development','PORT=4100','PMS_LISTING_URL=http://localhost:3000/api/external/v1/listings/1',
      'PMS_API_KEY=hami_live_example-key','HOSTAMI_CALLBACK_SECRET=old-unregistered-secret',
    ].join('\n')+'\n');
    const preload=path.join(directory,'preload.cjs');
    writeFileSync(preload,`globalThis.fetch=async(url,options)=>{
      if(options.method==='GET')return Response.json({items:[{id:'integration-1',enabled:true,keyPrefix:'hami_live_example'}]});
      if(url!=='http://localhost:3000/api/listings/1/integrations/integration-1/payment-callback')throw new Error('Wrong registration endpoint');
      if(JSON.parse(options.body).url!=='http://127.0.0.1:4100/webhooks/hostami/payments')throw new Error('Wrong receiver URL');
      return Response.json({signingSecret:'hostami-issued-secret'});
    };`);
    const result=spawnSync(process.execPath,['--require',preload,path.join(directory,'scripts/setup.cjs')],{
      encoding:'utf8',env:{...process.env,NODE_PATH:path.resolve(__dirname,'../../node_modules'),HOSTAMI_OWNER_TOKEN:'owner-jwt-fixture',
        NODE_ENV:'development',PMS_LISTING_URL:'http://localhost:3000/api/external/v1/listings/1',PMS_API_KEY:'hami_live_example-key',HOSTAMI_CALLBACK_URL:'',PORT:'4100'},
    });
    assert.equal(result.status,0,result.stdout+result.stderr);
    assert.equal(dotenv.parse(readFileSync(path.join(directory,'.env'))).HOSTAMI_CALLBACK_SECRET,'hostami-issued-secret');
    assert.doesNotMatch(result.stdout,/hostami-issued-secret|owner-jwt-fixture/);
  } finally {rmSync(directory,{recursive:true,force:true});}
});
