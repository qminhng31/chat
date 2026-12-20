import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {chatbotAssets} from '../src/modules/conversations/knowledge';

const root=path.resolve(__dirname,'../..');
const importer=path.join(root,'backend/scripts/import-rules.mjs');
test('the deployed rules snapshot matches the approved workbook byte-for-byte and retains source rows',()=>{
 const check=spawnSync(process.execPath,[importer,'--check'],{encoding:'utf8'});
 assert.equal(check.status,0,check.stdout+check.stderr);
 const assets=chatbotAssets();
 assert.equal(assets.scenarios.source.sha256,createHash('sha256').update(readFileSync(path.join(root,'product_docs/rules.xlsx'))).digest('hex'));
 assert.equal(assets.scenarios.scenarios.find(s=>s.id==='TH-11')!.steps.length,1);
 for(const s of assets.scenarios.scenarios)assert.ok(s.source.row>1);
});

test('an invalid workbook reference cannot replace the last valid runtime snapshot',()=>{
 const dir=mkdtempSync(path.join(os.tmpdir(),'chat-rules-import-'));
 try{
  const input=path.join(dir,'invalid.xlsx'),output=path.join(dir,'scenarios.json');
  const script=`from zipfile import ZipFile\nfrom pathlib import PurePosixPath\nimport sys, xml.etree.ElementTree as E\nn={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}\nwith ZipFile(sys.argv[1]) as original, ZipFile(sys.argv[2], 'w') as modified:\n rels={r.attrib['Id']:r.attrib['Target'] for r in E.fromstring(original.read('xl/_rels/workbook.xml.rels'))}\n sheet=next(s for s in E.fromstring(original.read('xl/workbook.xml')).findall('s:sheets/s:sheet',n) if s.attrib['name']=='TH')\n target=rels[sheet.attrib['{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id']]\n target=target.lstrip('/') if target.startswith('/') else str(PurePosixPath('xl')/target)\n for item in original.infolist():\n  data=original.read(item.filename)\n  if item.filename==target: data=data.replace(b'PS-1',b'PS-999',1)\n  modified.writestr(item,data)\n`;
  const create=spawnSync('/usr/bin/python3',['-c',script,path.join(root,'product_docs/rules.xlsx'),input],{encoding:'utf8'});
  assert.equal(create.status,0,create.stderr);
  writeFileSync(output,'previous valid snapshot');
  const result=spawnSync(process.execPath,[importer,'--input',input,'--output',output],{encoding:'utf8'});
  assert.notEqual(result.status,0);assert.match(result.stderr,/PS-999/);
  assert.equal(readFileSync(output,'utf8'),'previous valid snapshot');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
