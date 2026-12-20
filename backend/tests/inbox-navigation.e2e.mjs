import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const directory=path.join(root,'admin_system/dist/browser');
const now='2026-11-14T12:00:00.000Z';
const user={id:1,code:'0000',fullName:'Nhân viên thử nghiệm',email:'inbox@example.test',phone:'0900000000',role:'ADMIN',status:'ACTIVE',dob:null,gender:null,createdAt:now,avatarUrl:null};
const base={status:'OPEN',mode:'HUMAN',lastSequence:1,lastPreview:'Tin nhắn giữ nguyên',lastMessageAt:now,createdAt:now,revision:1,stateVersion:1,assignedUserId:1,assignedName:user.fullName,waitingSince:null,handoffReason:null,closedAt:null,botPending:false,trialId:null,requestedOutsideHours:false,nextShiftAt:null,handoffNotice:null};
const streams=new Set(),gates=[];
let conversations,history,statusHistories,notes,cursor=0,messageReads,holdSnapshot,holdAction,holdListView,holdStatusHistory,failStatusHistory,omitCurrent,conflict;
let browser,passed=0;
function reset(changes={}){
  conversations=[{...base,id:'current',visitorName:'Khách đang mở',...changes},{...base,id:'other',visitorName:'Khách khác'}];
  history=Object.fromEntries(conversations.map(c=>[c.id,[{id:c.id+'-message',conversationId:c.id,sequence:1,clientMessageId:c.id,senderType:'VISITOR',senderUserId:null,senderName:c.visitorName,body:'Tin nhắn giữ nguyên',createdAt:now}]]));
  statusHistories=Object.fromEntries(conversations.map(c=>[c.id,[historyEntry(c,1)]]));
  notes=Object.fromEntries(conversations.map(c=>[c.id,[noteEntry(c,1)]]));
  messageReads=[];holdSnapshot=false;holdAction=false;holdListView=null;holdStatusHistory=false;failStatusHistory=false;omitCurrent=false;conflict=false;
}
function historyEntry(c,id,changes={}){
  return {id:String(id),conversationId:c.id,action:'CLAIM',actorType:'STAFF',actorUserId:1,actorName:user.fullName,
    previousState:{status:'OPEN',mode:'WAITING_HUMAN',assignedUserId:null,assignedName:null},
    nextState:{status:c.status,mode:c.mode,assignedUserId:c.assignedUserId,assignedName:c.assignedName},stateVersion:id,reason:null,createdAt:now,...changes};
}
function publishHistory(entry){
  const frame='id: '+(++cursor)+'\nevent: status-history.created\ndata: '+JSON.stringify({entry})+'\n\n';
  for(const stream of streams)stream.write(frame);
}
function noteEntry(c,id,body='Ghi chú giữ nguyên'){
  return {id:String(id),conversationId:c.id,authorName:user.fullName,authorUserId:1,clientNoteId:'note-'+id,body,createdAt:now};
}
function publishNote(note){
  const frame='id: '+(++cursor)+'\nevent: note.created\ndata: '+JSON.stringify({note})+'\n\n';
  for(const stream of streams)stream.write(frame);
}
const category=c=>c.status==='CLOSED'?'closed':c.mode==='BOT'?'bot':c.mode==='WAITING_HUMAN'?'waiting':'accepted';
const matches=(c,view)=>view==='all'||(view==='mine'?c.status==='OPEN'&&c.assignedUserId===1:category(c)===view);
function update(id,changes){
  conversations=conversations.map(c=>c.id===id?{...c,...changes,revision:c.revision+1,stateVersion:c.stateVersion+1}:c);
  return conversations.find(c=>c.id===id);
}
function publish(conversation,type='conversation.updated',message){
  const payload={conversation,...(message?{message}:{})};
  const frame='id: '+(++cursor)+'\nevent: '+type+'\ndata: '+JSON.stringify(payload)+'\n\n';
  for(const stream of streams)stream.write(frame);
}
const waitGate=kind=>new Promise(resolve=>gates.push({kind,resolve}));
async function release(kind){
  await expect.poll(()=>gates.some(gate=>gate.kind===kind)).toBe(true);
  gates.splice(gates.findIndex(gate=>gate.kind===kind),1)[0].resolve();
}
const json=(res,body,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
const server=createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://127.0.0.1'),p=url.pathname;
    if(p==='/api/auth/config')return json(res,{devOtp:false,allowSignup:false,userCodeLength:4});
    if(p==='/api/auth/refresh')return json(res,{accessToken:'test-session',user});
    if(p==='/api/conversations/events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache',Connection:'keep-alive'});res.write(': connected\n\n');streams.add(res);req.on('close',()=>streams.delete(res));return;
    }
    if(p==='/api/conversations'){
      const q=(url.searchParams.get('q')||'').toLocaleLowerCase('vi'),view=url.searchParams.get('view')||'all';
      const items=conversations.filter(c=>(c.visitorName+c.lastPreview).toLocaleLowerCase('vi').includes(q));
      const counts=Object.fromEntries(['all','waiting','accepted','mine','bot','closed'].map(v=>[v,items.filter(c=>matches(c,v)).length]));
      const body={conversations:items.filter(c=>matches(c,view)&&!(omitCurrent&&c.id==='current')),total:counts[view],nextCursor:null,page:1,pageSize:30,cursor:String(cursor),counts};
      if(holdListView===view)await waitGate('list');
      return json(res,body);
    }
    const match=p.match(/^\/api\/conversations\/([^/]+)\/(messages|notes|status-history|claim|release|return-to-bot|close)$/);
    if(match){
      const [,id,action]=match,c=conversations.find(item=>item.id===id);
      if(action==='status-history'){
        if(failStatusHistory){failStatusHistory=false;return json(res,{message:'Không thể tải lịch sử trạng thái'},503);}
        const before=url.searchParams.get('before'),entries=statusHistories[id].filter(entry=>!before||BigInt(entry.id)<BigInt(before)).sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1);
        const body={entries:entries.slice(0,50),hasMore:entries.length>50};
        if(holdStatusHistory&&id==='current'){holdStatusHistory=false;await waitGate('status-history');}
        return json(res,body);
      }
      if(action==='notes'){
        const before=url.searchParams.get('before'),items=notes[id].filter(note=>!before||BigInt(note.id)<BigInt(before)).sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1);
        return json(res,{notes:items.slice(0,50).reverse(),hasMore:items.length>50});
      }
      if(action==='messages'){
        messageReads.push(id);
        const body={conversation:structuredClone(c),messages:structuredClone(history[id]),hasMore:false,cursor:String(cursor)};
        if(holdSnapshot&&id==='current'){holdSnapshot=false;await waitGate('snapshot');}
        return json(res,body);
      }
      if(conflict){conflict=false;update(id,{mode:'BOT',assignedUserId:null,assignedName:null});return json(res,{message:'Hội thoại đã được thay đổi.'},409);}
      const changes={claim:{mode:'HUMAN',assignedUserId:1,assignedName:user.fullName},release:{mode:'WAITING_HUMAN',assignedUserId:null,assignedName:null},'return-to-bot':{mode:'BOT',assignedUserId:null,assignedName:null},close:{status:'CLOSED',closedAt:now}}[action];
      const conversation=update(id,changes);
      if(holdAction)await waitGate('action');
      return json(res,{conversation});
    }
    if(p.startsWith('/api/'))return json(res,{message:'Missing test fixture: '+p},404);
    let file=path.join(directory,decodeURIComponent(p)),data;
    try{data=await readFile(file);}catch{file=path.join(directory,'index.html');data=await readFile(file);}
    res.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2'}[path.extname(file)]||'application/octet-stream'});res.end(data);
  }catch(error){json(res,{message:error.message},500);}
});

await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const chrome=process.env.CHROME_PATH||(existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
async function scenario(name,changes,callback,width=1440){
  reset(changes);
  const context=await browser.newContext({viewport:{width,height:900},locale:'vi-VN'}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
  try{await callback(page);expect(errors).toEqual([]);console.log('PASS '+name);passed++;}
  finally{for(const gate of gates.splice(0))gate.resolve();await context.close();}
}
async function open(page,view,{wait=true}={}){
  await page.goto(origin+'/inbox?view='+view+'&conversation=current&q=Khách&page=4');
  await expect(page.locator('.chat-header')).toBeVisible();
  await expect(page.locator('.inbox')).toHaveAttribute('data-connection','connected');
  if(wait)await expect(page.getByRole('log',{name:'Nội dung hội thoại',exact:true})).toContainText('Tin nhắn giữ nguyên');
}
async function followed(page,view,id='current'){
  await expect.poll(()=>new URL(page.url()).searchParams.get('view')).toBe(view);
  expect(new URL(page.url()).searchParams.get('conversation')).toBe(id);
  expect(new URL(page.url()).searchParams.get('q')).toBe('Khách');
  await expect(page.locator('[data-view="'+view+'"]')).toHaveAttribute('aria-selected','true');
  await expect(page.locator('[data-conversation-id="'+id+'"].selected')).toHaveCount(1);
  await expect(page.locator('.conversation-identity strong')).toHaveText(id==='current'?'Khách đang mở':'Khách khác');
}
async function detailPosition(viewport){
  return viewport.evaluate(node=>{
    const top=node.getBoundingClientRect().top,anchor=[...node.querySelectorAll('[data-detail-id]')].find(item=>item.getBoundingClientRect().bottom>top+1);
    return {id:anchor?.dataset.detailId,offset:Math.round((anchor?.getBoundingClientRect().top||top)-top),bottom:node.scrollHeight-node.clientHeight-node.scrollTop,top:node.scrollTop};
  });
}
async function scrollDetails(viewport,top){
  await viewport.evaluate((node,top)=>{node.dispatchEvent(new Event('pointerdown',{bubbles:true}));node.scrollTop=top==='bottom'?node.scrollHeight:top;node.dispatchEvent(new Event('scroll'));},top);
  await viewport.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}
async function expectReadingPosition(viewport,position){
  await expect.poll(()=>viewport.evaluate((node,id)=>{
    const anchor=[...node.querySelectorAll('[data-detail-id]')].find(item=>item.dataset.detailId===id);
    return anchor?Math.round(anchor.getBoundingClientRect().top-node.getBoundingClientRect().top):null;
  },position.id)).toBe(position.offset);
}

try{
  browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{})});
  for(const [name,changes,from,action,to] of [
    ['claim',{mode:'WAITING_HUMAN',assignedUserId:null},'waiting','Nhận hội thoại','accepted'],
    ['release',{},'accepted','Trả về hàng đợi','waiting'],
    ['return to bot',{},'accepted','Trả về chatbot','bot'],
    ['close',{},'accepted','Kết thúc','closed'],
  ])await scenario('local '+name+' follows category and preserves conversation/notes',changes,async page=>{
    await open(page,from);const before=await page.evaluate(()=>history.length);
    await page.getByRole('textbox',{name:'Nội dung ghi chú',exact:true}).fill('Ghi chú chưa lưu');
    await page.getByRole('button',{name:action,exact:true}).click();await followed(page,to);
    expect(new URL(page.url()).searchParams.has('page')).toBe(false);expect(await page.evaluate(()=>history.length)).toBe(before);
    await expect(page.getByRole('log',{name:'Nội dung hội thoại',exact:true})).toContainText('Tin nhắn giữ nguyên');
    await expect(page.getByRole('textbox',{name:'Nội dung ghi chú',exact:true})).toHaveValue('Ghi chú chưa lưu');
    await expect(page.locator('.internal-note')).toContainText('Ghi chú giữ nguyên');expect(messageReads).toEqual(['current']);
  });
  await scenario('all stays selected when status changes',{},async page=>{
    await open(page,'all');await page.getByRole('button',{name:'Trả về chatbot',exact:true}).click();await expect(page.locator('.chat-header')).toHaveAttribute('data-mode','BOT');
    await expect(page.locator('[data-view="all"]')).toHaveAttribute('aria-selected','true');expect(new URL(page.url()).searchParams.get('view')).toBe('all');
  });
  await scenario('SSE follows selected conversation and retains both drafts',{},async page=>{
    await open(page,'accepted');await page.getByLabel('Trả lời khách',{exact:true}).fill('Tin nhắn chưa gửi');await page.getByLabel('Nội dung ghi chú',{exact:true}).fill('Ghi chú chưa gửi');
    publish(update('current',{mode:'WAITING_HUMAN',assignedUserId:null}));await followed(page,'waiting');
    publish(update('current',{mode:'HUMAN',assignedUserId:1}));await followed(page,'accepted');
    await expect(page.getByLabel('Trả lời khách',{exact:true})).toHaveValue('Tin nhắn chưa gửi');await expect(page.getByLabel('Nội dung ghi chú',{exact:true})).toHaveValue('Ghi chú chưa gửi');expect(messageReads).toEqual(['current']);
  });
  await scenario('other conversations do not change selected category',{},async page=>{
    await open(page,'accepted');const refreshed=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/conversations');
    publish(update('other',{status:'CLOSED'}));await refreshed;await followed(page,'accepted');
  });
  await scenario('visitor message closure follows closed without losing message',{},async page=>{
    await open(page,'accepted');const conversation=update('current',{status:'CLOSED'});
    const message={...history.current[0],id:'closure',sequence:2,body:'kt'};history.current.push(message);publish(conversation,'message.created',message);
    await followed(page,'closed');await expect(page.getByRole('log',{name:'Nội dung hội thoại',exact:true})).toContainText('kt');expect(messageReads).toEqual(['current']);
  });
  await scenario('old events and workflow replies cannot move selection backwards',{mode:'WAITING_HUMAN',assignedUserId:null},async page=>{
    await open(page,'waiting');holdAction=true;await page.getByRole('button',{name:'Nhận hội thoại',exact:true}).click();
    await expect.poll(()=>gates.some(g=>g.kind==='action')).toBe(true);const claimed=structuredClone(conversations[0]);publish(claimed);await followed(page,'accepted');
    publish(update('current',{mode:'BOT',assignedUserId:null}));await followed(page,'bot');await release('action');publish(claimed);
    await expect(page.getByRole('button',{name:'Nhận hội thoại',exact:true})).toBeEnabled();await expect(page.locator('.chat-header')).toHaveAttribute('data-mode','BOT');await followed(page,'bot');
  });
  await scenario('late history snapshot cannot overwrite a newer live state',{mode:'WAITING_HUMAN',assignedUserId:null},async page=>{
    holdSnapshot=true;await open(page,'waiting',{wait:false});await expect.poll(()=>gates.some(g=>g.kind==='snapshot')).toBe(true);
    publish(update('current',{mode:'HUMAN',assignedUserId:1}));await expect.poll(()=>new URL(page.url()).searchParams.get('view')).toBe('accepted');await release('snapshot');
    await expect(page.getByRole('log',{name:'Nội dung hội thoại',exact:true})).toContainText('Tin nhắn giữ nguyên');await followed(page,'accepted');await expect(page.locator('.chat-header')).toHaveAttribute('data-mode','HUMAN');
  });
  await scenario('manual tab switch is respected during list loading',{},async page=>{
    await open(page,'accepted');holdListView='closed';await page.locator('[data-view="closed"]').click();await expect.poll(()=>gates.some(g=>g.kind==='list')).toBe(true);
    publish(update('current',{mode:'BOT',assignedUserId:null}));holdListView=null;await release('list');
    await expect(page.locator('[data-view="closed"]')).toHaveAttribute('aria-selected','true');await expect(page.locator('.chat-header')).toHaveCount(0);expect(new URL(page.url()).searchParams.has('conversation')).toBe(false);
  });
  await scenario('late action response does not steal another conversation',{},async page=>{
    await open(page,'accepted');holdAction=true;await page.getByRole('button',{name:'Trả về chatbot',exact:true}).click();await expect.poll(()=>gates.some(g=>g.kind==='action')).toBe(true);
    await page.locator('[data-conversation-id="other"]').click();await expect(page.locator('.conversation-identity strong')).toHaveText('Khách khác');await release('action');await followed(page,'accepted','other');
  });
  await scenario('conflict refresh follows the latest server state',{},async page=>{
    await open(page,'accepted');conflict=true;await page.getByRole('button',{name:'Trả về hàng đợi',exact:true}).click();await followed(page,'bot');await expect(page.locator('.chat-header')).toHaveAttribute('data-mode','BOT');
  });
  await scenario('selected row remains available outside the destination first page',{},async page=>{
    await open(page,'accepted');omitCurrent=true;await page.getByRole('button',{name:'Trả về hàng đợi',exact:true}).click();await followed(page,'waiting');
  });
  await scenario('stale category link aligns with current status',{},async page=>{await open(page,'waiting');await followed(page,'accepted');});
  await scenario('notes and status history tabs preserve the note draft and show audit details',{},async page=>{
    await open(page,'accepted');
    await page.getByLabel('Nội dung ghi chú',{exact:true}).fill('Ghi chú chưa lưu khi đổi tab');
    await page.getByRole('tab',{name:'Lịch sử trạng thái',exact:true}).click();
    await expect(page.getByRole('tabpanel',{name:'Lịch sử trạng thái',exact:true})).toBeVisible();
    await expect(page.locator('.status-history-entry')).toHaveCount(1);
    await expect(page.locator('.status-history-entry')).toContainText(user.fullName);
    await expect(page.locator('.history-transition')).toContainText('Yêu cầu tiếp nhận');
    await expect(page.locator('.history-transition')).toContainText('Đã tiếp nhận');
    await expect(page.locator('.history-owner')).toContainText('Chưa phân công');
    await expect(page.locator('.status-history-entry time')).toHaveText('19:00:00 14/11/2026');
    await expect(page.getByLabel('Nội dung ghi chú',{exact:true})).toHaveCount(0);
    await page.getByRole('tab',{name:'Lịch sử trạng thái',exact:true}).press('ArrowLeft');
    await expect(page.getByRole('tab',{name:'Ghi chú',exact:true})).toBeFocused();
    await expect(page.getByLabel('Nội dung ghi chú',{exact:true})).toHaveValue('Ghi chú chưa lưu khi đổi tab');
    await expect(page.locator('.internal-note')).toContainText('Ghi chú giữ nguyên');
  });
  await scenario('status history merges live events once and retains events received during loading',{},async page=>{
    await open(page,'accepted');holdStatusHistory=true;
    await page.getByRole('tab',{name:'Lịch sử trạng thái',exact:true}).click();
    await expect.poll(()=>gates.some(g=>g.kind==='status-history')).toBe(true);
    const entry=historyEntry(conversations[0],2,{action:'TAKEOVER',actorName:'Người tiếp quản',reason:'Lý do mới nhất'});
    publishHistory(entry);publishHistory(entry);await release('status-history');
    await expect(page.locator('.status-history-entry')).toHaveCount(2);
    await expect(page.locator('.status-history-entry').last()).toContainText('Người tiếp quản');
    await expect(page.locator('.status-history-entry').last()).toContainText('Lý do mới nhất');
    publishHistory(historyEntry(conversations[1],3,{actorName:'Nhân viên hội thoại khác'}));
    await expect(page.locator('.status-history-list')).not.toContainText('Nhân viên hội thoại khác');
  });
  await scenario('status history paginates, retries failures and survives reload',{},async page=>{
    statusHistories.current=Array.from({length:55},(_,i)=>historyEntry(conversations[0],i+1));
    await open(page,'accepted');failStatusHistory=true;
    await page.getByRole('tab',{name:'Lịch sử trạng thái',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('Không thể tải lịch sử trạng thái');
    await page.getByRole('button',{name:'Tải lại',exact:true}).click();
    await expect(page.locator('.status-history-entry')).toHaveCount(50);
    await page.getByRole('button',{name:'Tải lịch sử cũ hơn',exact:true}).click();
    await expect(page.locator('.status-history-entry')).toHaveCount(55);
    await expect(page.getByRole('button',{name:'Tải lịch sử cũ hơn',exact:true})).toHaveCount(0);
    await page.reload();await page.getByRole('tab',{name:'Lịch sử trạng thái',exact:true}).click();
    await expect(page.locator('.status-history-entry')).toHaveCount(50);
  });
  await scenario('late status history response cannot enter another conversation',{},async page=>{
    statusHistories.current=[historyEntry(conversations[0],1,{actorName:'Lịch sử khách đang mở'})];
    statusHistories.other=[historyEntry(conversations[1],2,{actorName:'Lịch sử khách khác'})];
    await open(page,'accepted');holdStatusHistory=true;
    await page.getByRole('tab',{name:'Lịch sử trạng thái',exact:true}).click();
    await expect.poll(()=>gates.some(g=>g.kind==='status-history')).toBe(true);
    await page.locator('[data-conversation-id="other"]').click();
    await expect(page.locator('.status-history-list')).toContainText('Lịch sử khách khác');
    await release('status-history');await expect(page.locator('.status-history-entry')).toHaveCount(1);
    await expect(page.locator('.status-history-list')).not.toContainText('Lịch sử khách đang mở');
    await page.screenshot({path:'/private/tmp/chat-status-history-desktop.png'});
  });
  for(const tab of ['notes','status-history'])await scenario(tab+' remembers reading within the page and resets to latest on reentry and reload',{},async page=>{
    notes.current=Array.from({length:70},(_,i)=>noteEntry(conversations[0],i+1,'Ghi chú số '+(i+1)+'\nThông tin trao đổi cần theo dõi.'));
    statusHistories.current=Array.from({length:70},(_,i)=>historyEntry(conversations[0],i+1));
    const label=tab==='notes'?'Ghi chú':'Lịch sử trạng thái',otherLabel=tab==='notes'?'Lịch sử trạng thái':'Ghi chú';
    const selector=tab==='notes'?'.notes-list':'.status-history-list',entrySelector=tab==='notes'?'.internal-note':'.status-history-entry';
    const viewport=page.locator(selector),entries=page.locator(entrySelector);
    await open(page,'accepted');if(tab!=='notes')await page.getByRole('tab',{name:label,exact:true}).click();
    await expect(entries).toHaveCount(50);await expect(entries.last()).toHaveAttribute('data-detail-id','70');
    await expect.poll(async()=>(await detailPosition(viewport)).bottom).toBeLessThanOrEqual(1);
    await scrollDetails(viewport,350);const original=await detailPosition(viewport);
    await page.getByRole('tab',{name:otherLabel,exact:true}).click();
    const otherViewport=page.locator(tab==='notes'?'.status-history-list':'.notes-list');
    await expect(otherViewport.locator('[data-detail-id]')).toHaveCount(50);
    await expect.poll(async()=>(await detailPosition(otherViewport)).bottom).toBeLessThanOrEqual(1);
    await scrollDetails(otherViewport,700);const otherPosition=await detailPosition(otherViewport);
    await page.getByRole('tab',{name:label,exact:true}).click();await expectReadingPosition(viewport,original);
    await page.getByRole('tab',{name:otherLabel,exact:true}).click();await expectReadingPosition(otherViewport,otherPosition);
    await page.getByRole('tab',{name:label,exact:true}).click();await expectReadingPosition(viewport,original);
    await page.getByRole('button',{name:'Đóng ghi chú và lịch sử',exact:true}).click();
    await page.getByRole('button',{name:'Mở ghi chú và lịch sử trạng thái',exact:true}).click();await expectReadingPosition(viewport,original);
    const append=id=>{
      if(tab==='notes'){const note=noteEntry(conversations[0],id,'Ghi chú trực tiếp số '+id);notes.current.push(note);publishNote(note);}
      else{const entry=historyEntry(conversations[0],id);statusHistories.current.push(entry);publishHistory(entry);}
    };
    append(71);await expect(entries).toHaveCount(51);await expectReadingPosition(viewport,original);
    await scrollDetails(viewport,0);const beforeOlder=await detailPosition(viewport);
    await page.getByRole('button',{name:tab==='notes'?'Tải ghi chú cũ hơn':'Tải lịch sử cũ hơn',exact:true}).click();
    await expect(entries).toHaveCount(71);await expect(entries.first()).toHaveAttribute('data-detail-id','1');await expectReadingPosition(viewport,beforeOlder);
    await scrollDetails(viewport,230);const oldPosition=await detailPosition(viewport);
    expect(Number(oldPosition.id)).toBeLessThan(21);
    await page.locator('[data-conversation-id="other"].conversation-item').click();
    await expect(page.locator('.conversation-identity strong')).toHaveText('Khách khác');await expect(entries).toHaveCount(1);
    await page.locator('[data-conversation-id="current"].conversation-item').click();
    await expect(entries).toHaveCount(71);await expectReadingPosition(viewport,oldPosition);
    await page.getByRole('link',{name:'Tổng quan',exact:true}).click();await expect(page).toHaveURL(origin+'/dashboard');
    await page.getByRole('link',{name:'Inbox CSKH',exact:true}).click();await expect(page.locator('.chat-header')).toBeVisible();
    if(tab!=='notes')await page.getByRole('tab',{name:label,exact:true}).click();
    await expect(entries).toHaveCount(50);await expect(entries.last()).toHaveAttribute('data-detail-id','71');
    await expect.poll(async()=>(await detailPosition(viewport)).bottom).toBeLessThanOrEqual(1);
    await scrollDetails(viewport,350);expect((await detailPosition(viewport)).bottom).toBeGreaterThan(1);
    await page.reload();await expect(page.locator('.chat-header')).toBeVisible();
    if(tab!=='notes')await page.getByRole('tab',{name:label,exact:true}).click();
    await expect(entries).toHaveCount(50);await expect(entries.last()).toHaveAttribute('data-detail-id','71');
    await expect.poll(async()=>(await detailPosition(viewport)).bottom).toBeLessThanOrEqual(1);
    append(72);await expect(entries).toHaveCount(51);
    await expect.poll(async()=>(await detailPosition(viewport)).bottom).toBeLessThanOrEqual(1);
  });
  await scenario('empty status history and mobile details panel fit the viewport',{},async page=>{
    statusHistories.current=[];
    await open(page,'accepted');
    await page.getByRole('button',{name:'Mở ghi chú và lịch sử trạng thái',exact:true}).click();
    await page.getByRole('tab',{name:'Lịch sử trạng thái',exact:true}).click();
    await expect(page.locator('.status-history-list')).toContainText('Chưa có thay đổi trạng thái được ghi nhận.');
    publishHistory(historyEntry(conversations[0],2,{action:'TAKEOVER',actorName:'Nguyễn Văn A với tên dài để kiểm tra bố cục',reason:'Nhân viên tiếp quản hội thoại đang được hỗ trợ'}));
    await expect(page.locator('.status-history-entry')).toHaveCount(1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const panel=await page.locator('.notes-panel').boundingBox();expect(panel.x).toBeGreaterThanOrEqual(0);expect(panel.x+panel.width).toBeLessThanOrEqual(320);
    await page.screenshot({path:'/private/tmp/chat-status-history-mobile.png'});
    await page.getByRole('button',{name:'Đóng ghi chú và lịch sử',exact:true}).click();
    await expect(page.locator('.notes-panel')).toHaveCount(0);
    await page.getByRole('button',{name:'Mở ghi chú và lịch sử trạng thái',exact:true}).click();
    await expect(page.getByRole('tab',{name:'Lịch sử trạng thái',exact:true})).toHaveAttribute('aria-selected','true');
  },320);
  await scenario('mobile follows without returning to the conversation list',{mode:'WAITING_HUMAN',assignedUserId:null},async page=>{
    await open(page,'waiting');await page.getByRole('button',{name:'Nhận hội thoại',exact:true}).click();await followed(page,'accepted');
    await expect(page.locator('.inbox')).toHaveClass(/mobile-chat/);await expect(page.locator('.chat-header')).toBeVisible();
    await page.getByRole('button',{name:'Quay lại danh sách hội thoại',exact:true}).click();await expect(page.locator('[data-view="accepted"]')).toBeVisible();
  },390);
  console.log('Passed '+passed+' inbox navigation scenarios.');
}finally{
  for(const gate of gates.splice(0))gate.resolve();await browser?.close();for(const stream of streams)stream.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
}
