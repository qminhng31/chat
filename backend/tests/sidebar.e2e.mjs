import { chromium, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const directory=path.join(root,'admin_system/dist/browser');
const screenshots='/private/tmp/chat-sidebar-qa';
const now='2026-11-15T00:00:00.000Z';
const user={id:1,code:'0000',fullName:'Nhân viên kiểm tra',email:'sidebar@example.test',phone:'+84912345678',role:'ADMIN',status:'ACTIVE',dob:null,gender:'OTHER',createdAt:now,avatarUrl:null};
const settings={name:'CSKH',logoDataUrl:null,greeting:'Xin chào',languages:['vi'],suggestedQuestions:[],workingHours:Array.from({length:7},(_,day)=>({day,enabled:true,start:'00:00',end:'00:00'}))};
const streams=new Set(),missing=new Set();
let role='ADMIN',browser,passed=0;
const json=(res,body)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
const server=createServer(async(req,res)=>{
  try{
    const p=new URL(req.url,'http://127.0.0.1').pathname;
    if(p==='/api/auth/config')return json(res,{devOtp:false,allowSignup:false,userCodeLength:4});
    if(p==='/api/auth/refresh')return json(res,{accessToken:'sidebar-test-session',user:{...user,role}});
    if(p==='/api/admin/users')return json(res,{users:[],total:0,page:1,pageSize:20});
    if(p==='/api/admin/chatbot/settings')return json(res,{settings,revision:1,updatedAt:now,updatedBy:user.fullName});
    if(p==='/api/admin/chatbot/trials')return json(res,{trials:[],total:0,page:1});
    if(p==='/api/admin/chatbot/documents')return json(res,{documents:[]});
    if(p==='/api/conversations')return json(res,{conversations:[],total:0,nextCursor:null,page:1,pageSize:30,cursor:'0',counts:{all:0,waiting:0,accepted:0,mine:0,bot:0,closed:0}});
    if(p==='/api/conversations/events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.write(': connected\n\n');streams.add(res);res.on('close',()=>streams.delete(res));return;
    }
    if(p.startsWith('/api/')){missing.add(p);res.writeHead(404);res.end();return;}
    let file=path.join(directory,decodeURIComponent(p)),data;
    try{data=await readFile(file);}catch{file=path.join(directory,'index.html');data=await readFile(file);}
    res.writeHead(200,{'Content-Type':{'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2'}[path.extname(file)]||'application/octet-stream'});res.end(data);
  }catch(error){res.writeHead(500);res.end(error.message);}
});

await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const chrome=process.env.CHROME_PATH||(existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
async function scenario(name,callback,{width=1440,height=900,touch=false,userRole='ADMIN',reducedMotion='no-preference'}={}){
  role=userRole;
  const context=await browser.newContext({viewport:{width,height},isMobile:touch,hasTouch:touch,reducedMotion,locale:'vi-VN'});
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{await callback(page);expect(errors).toEqual([]);console.log('PASS '+name);passed++;}
  finally{await context.close();}
}
const sidebar=page=>page.locator('.sidebar');
const toggle=page=>page.locator('.sidebar-toggle');
const widthIs=(page,width)=>expect.poll(async()=>(await sidebar(page).boundingBox()).width).toBe(width);
const workspaceX=async page=>(await page.locator('.workspace').boundingBox()).x;
async function leave(page){await page.mouse.move(page.viewportSize().width-20,100);}
async function open(page,url){await page.goto(origin+url);await expect(page.locator('.header-title')).toBeVisible();await leave(page);}
async function go(page,label){await sidebar(page).getByRole('link',{name:label,exact:true}).click();await leave(page);}

try{
  browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{})});
  await mkdir(screenshots,{recursive:true});
  await scenario('page defaults open Overview and collapse other sections without a logo',async page=>{
    for(const [url,width] of [['/dashboard',212],['/users',80],['/inbox',80],['/chatbot',80],['/chatbot/trials',80]]){
      await open(page,url);await widthIs(page,width);
      await expect(sidebar(page).locator('img')).toHaveCount(0);
      await expect(sidebar(page).locator('a[aria-current="page"]')).toHaveCount(1);
      if(width>80)for(const label of await sidebar(page).locator('nav .sidebar-label').all())expect(await label.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
      expect(await workspaceX(page)).toBe(width);
      const bounds=await sidebar(page).boundingBox();expect(bounds.x).toBe(0);expect(bounds.y).toBe(0);expect(bounds.height).toBe(900);await expect(sidebar(page)).toHaveCSS('border-radius','0px');
    }
    await go(page,'Tổng quan');await widthIs(page,212);
    await go(page,'Inbox CSKH');await widthIs(page,80);
    await sidebar(page).hover();await widthIs(page,212);await leave(page);await widthIs(page,80);
    await go(page,'Nhân viên CSKH');await widthIs(page,80);
    await go(page,'Tổng quan');await widthIs(page,212);
    await go(page,'Inbox CSKH');await widthIs(page,80);
  });
  await scenario('hover temporarily expands labels without moving the workspace',async page=>{
    await open(page,'/users');await widthIs(page,80);const x=await workspaceX(page);
    await sidebar(page).hover();await widthIs(page,212);await expect(sidebar(page)).toHaveAttribute('data-state','preview');
    await expect(sidebar(page).locator('.sidebar-label').first()).toHaveCSS('opacity','1');expect(await workspaceX(page)).toBe(x);
    await page.screenshot({animations:'disabled',path:path.join(screenshots,'desktop-hover.png')});
    await leave(page);await widthIs(page,80);await expect(sidebar(page).locator('.sidebar-label').first()).toHaveCSS('opacity','0');expect(await workspaceX(page)).toBe(x);
    await page.screenshot({animations:'disabled',path:path.join(screenshots,'desktop-collapsed.png')});
  });
  await scenario('bottom toggle pins open and collapses immediately under the pointer',async page=>{
    await open(page,'/users');await toggle(page).click();await leave(page);await widthIs(page,212);
    await expect(toggle(page)).toHaveAttribute('aria-label','Thu gọn sidebar');await expect(sidebar(page)).toHaveAttribute('data-state','pinned');
    await expect.poll(()=>workspaceX(page)).toBe(212);
    await page.screenshot({animations:'disabled',path:path.join(screenshots,'desktop-pinned.png')});
    await toggle(page).click();await widthIs(page,80);await expect(sidebar(page)).toHaveAttribute('data-state','collapsed');
    await expect.poll(()=>workspaceX(page)).toBe(80);await leave(page);await sidebar(page).hover();await widthIs(page,212);await leave(page);await widthIs(page,80);
  });
  await scenario('the first pin choice is shared across sections and query changes',async page=>{
    await open(page,'/inbox');await toggle(page).click();await leave(page);await widthIs(page,212);
    await page.getByRole('tab',{name:/^Chờ/}).click();await widthIs(page,212);
    await go(page,'Nhân viên CSKH');await widthIs(page,212);
    await go(page,'Tổng quan');await widthIs(page,212);
    await go(page,'Cấu hình chatbot');await widthIs(page,212);
    await go(page,'Inbox CSKH');await widthIs(page,212);
    await toggle(page).click();await leave(page);await widthIs(page,80);
    await go(page,'Tổng quan');await widthIs(page,80);
    await go(page,'Nhân viên CSKH');await widthIs(page,80);
    await go(page,'Cấu hình chatbot');await widthIs(page,80);
    await toggle(page).click();await leave(page);await widthIs(page,212);
    await go(page,'Inbox CSKH');await widthIs(page,212);
    await go(page,'Tổng quan');await widthIs(page,212);await toggle(page).click();await leave(page);await widthIs(page,80);
    await page.reload();await leave(page);await widthIs(page,212);
  });
  await scenario('collapsing Overview as the first choice overrides defaults for every section',async page=>{
    await open(page,'/dashboard');await widthIs(page,212);await toggle(page).click();await leave(page);await widthIs(page,80);
    await go(page,'Inbox CSKH');await widthIs(page,80);
    await go(page,'Nhân viên CSKH');await widthIs(page,80);
    await go(page,'Tổng quan');await widthIs(page,80);
    await toggle(page).click();await leave(page);await widthIs(page,212);
    await go(page,'Inbox CSKH');await widthIs(page,212);
    await go(page,'Nhân viên CSKH');await widthIs(page,212);
  });
  await scenario('keyboard focus reveals navigation temporarily and Escape dismisses it',async page=>{
    await open(page,'/users');await widthIs(page,80);const x=await workspaceX(page);
    await page.keyboard.press('Tab');await sidebar(page).getByRole('link',{name:'Inbox CSKH',exact:true}).focus();
    await widthIs(page,212);await expect(sidebar(page)).toHaveAttribute('data-state','preview');expect(await workspaceX(page)).toBe(x);
    await page.keyboard.press('Escape');await widthIs(page,80);
    await toggle(page).focus();await toggle(page).press('Enter');await leave(page);await widthIs(page,212);await expect(sidebar(page)).toHaveAttribute('data-state','pinned');
  });
  await scenario('switching from keyboard to mouse does not leave the hover preview open',async page=>{
    await open(page,'/users');await page.keyboard.press('Tab');const link=sidebar(page).getByRole('link',{name:'Nhân viên CSKH',exact:true});await link.focus();await widthIs(page,212);
    await link.click();await leave(page);await widthIs(page,80);await expect(sidebar(page)).toHaveAttribute('data-state','collapsed');
  });
  for(const width of [1024,768])await scenario('desktop layout stays within '+width+'px',async page=>{
    await open(page,'/users');await widthIs(page,80);await toggle(page).click();await leave(page);await widthIs(page,212);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({animations:'disabled',path:path.join(screenshots,'pinned-'+width+'.png')});
  },{width});
  for(const width of [390,320])await scenario('touch drawer opens, navigates and closes at '+width+'px',async page=>{
    await open(page,'/dashboard');await expect(sidebar(page)).toBeHidden();expect(await workspaceX(page)).toBe(0);
    const menu=page.getByRole('button',{name:'Mở menu',exact:true});await menu.tap();await expect(sidebar(page)).toBeVisible();await widthIs(page,212);await expect.poll(async()=>(await sidebar(page).boundingBox()).x).toBe(0);await expect(sidebar(page)).toHaveCSS('border-radius','0px');expect((await sidebar(page).boundingBox()).height).toBe(900);
    await expect(toggle(page)).toHaveAttribute('aria-label','Đóng sidebar');
    await page.screenshot({animations:'disabled',path:path.join(screenshots,'mobile-'+width+'.png')});
    await toggle(page).tap();await expect(sidebar(page)).toBeHidden();await expect(menu).toHaveAttribute('aria-expanded','false');
    await menu.tap();await sidebar(page).getByRole('link',{name:'Inbox CSKH',exact:true}).tap();await expect(page).toHaveURL(/\/inbox/);await expect(sidebar(page)).toBeHidden();
    await menu.tap();await page.keyboard.press('Escape');await expect(sidebar(page)).toBeHidden();
    await menu.tap();await page.getByRole('button',{name:'Đóng menu',exact:true}).tap({position:{x:width-6,y:880}});await expect(sidebar(page)).toBeHidden();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  },{width,touch:true});
  await scenario('a short drawer keeps its bottom control accessible',async page=>{
    await open(page,'/users');await page.getByRole('button',{name:'Mở menu',exact:true}).tap();await expect(toggle(page)).toBeVisible();
    const box=await toggle(page).boundingBox();expect(box.y+box.height).toBeLessThanOrEqual(320);await toggle(page).tap();await expect(sidebar(page)).toBeHidden();
  },{width:390,height:320,touch:true});
  await scenario('staff navigation retains its role restrictions',async page=>{
    await open(page,'/dashboard');await expect(sidebar(page).getByRole('link')).toHaveCount(2);await expect(sidebar(page).getByRole('link',{name:'Cấu hình chatbot',exact:true})).toHaveCount(0);
    await go(page,'Inbox CSKH');await widthIs(page,80);await toggle(page).click();await leave(page);await widthIs(page,212);
  },{userRole:'AGENT'});
  await scenario('reduced motion preserves hover and pin behavior',async page=>{
    await open(page,'/users');await sidebar(page).hover();await widthIs(page,212);await toggle(page).click();await leave(page);await widthIs(page,212);
    await expect(sidebar(page)).toHaveCSS('transition-duration','0s');await toggle(page).click();await widthIs(page,80);
  },{reducedMotion:'reduce'});
  expect([...missing]).toEqual([]);console.log('Passed '+passed+' sidebar scenarios. Screenshots: '+screenshots);
}finally{
  if(browser)await browser.close();for(const stream of streams)stream.destroy();await new Promise(resolve=>server.close(resolve));
}
