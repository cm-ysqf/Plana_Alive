import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLANA_PLAYWRIGHT||'C:/Users/Kjscm/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(import.meta.dirname,'..');
const output=path.resolve(root,'../output/teleport-transition');
fs.mkdirSync(output,{recursive:true});
const server=await createServer({root,server:{host:'127.0.0.1',port:0}});
await server.listen();
// Warm the real entry before serving the fixture entry's optimized imports.
await server.transformRequest('/src/main.tsx');
await server.environments.client.depsOptimizer?.scanProcessing;
const browser=await chromium.launch({headless:true,executablePath:process.env.PLANA_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:420,height:640},deviceScaleFactor:1});
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
 await page.route('**/shared/**',route=>{const name=new URL(route.request().url()).pathname.split('/').pop();return route.fulfill({path:path.join(root,'public/shared',name),contentType:name.endsWith('.js')?'application/javascript':'application/json'});});
 await page.exposeFunction('fixtureResize',async active=>page.setViewportSize(active?{width:320,height:320}:{width:420,height:640}));
 const source=fs.readFileSync(path.join(root,'src/native.ts'),'utf8');
 const settings=source.match(/export const defaultSettings:Settings=(.*);/)[1];
 await page.route('**/src/main.tsx*',route=>route.fulfill({contentType:'application/javascript',body:`import React from '/node_modules/.vite/deps/react.js';import ReactDOM from '/node_modules/.vite/deps/react-dom_client.js';import {Character} from '/src/Character.tsx';import '/src/style.css';document.documentElement.dataset.surface='character';ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Character));`}));
 await page.route('**/src/native.ts*',route=>route.fulfill({contentType:'application/javascript',body:`
 export const native=false;export const characterPointer=async()=>({x:0,y:0,down:false});
 export const defaultSettings=${settings};Object.assign(defaultSettings,{developerMode:true,zoom:1,x:.1,y:-.05});
 const listeners={};window.events=[];window.fire=(name,value)=>listeners[name]?.forEach(f=>f(value));
 export const initialize=async()=>({settings:defaultSettings});
 export const on=async(name,fn)=>{(listeners[name]??=[]).push(fn);return()=>{};};
 export const emit=async(name,value)=>{window.events.push({name,value});if(name==='character-status-request')window.fire('character-chat-status',{ready:true,busy:false,status:'ready',error:''});};
 export const request=async route=>route==='/api/catalog'?fetch('/shared/catalog.json').then(r=>r.json()):({character:'plana',expression:'00',emotion:'neutral',mouthMode:'auto',mouth:0,zoom:1,x:0,y:0,subtitle:'',revision:0});
 export const characterStandbyDrag=async()=>{window.events.push({name:'drag'});};
 export const characterStandbyLayout=async active=>{window.events.push({name:'dock',active,at:performance.now(),hidden:document.querySelector('.character-original').style.visibility==='hidden'});await window.fixtureResize(active);return active?{size:280,left:320-12-280*984/1024,top:320-280*936/1024,width:320,height:320}:null;};
 export const characterViewport=async()=>({x:0,y:0,width:innerWidth,height:innerHeight});export const characterBubble=async()=>{};
 export const getCurrentWindow=()=>({startDragging:async()=>{window.events.push({name:'drag'});},close:async()=>{}});
 export const characterChat=async()=>{};export const showPanel=async()=>{};export const quitApp=async()=>{};export const characterShortcut=async()=>defaultSettings;
 `}));
 await page.goto(server.resolvedUrls.local[0],{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.modelRect,{timeout:45000});
 const rest=async()=>{await page.evaluate(()=>window.fire('character-standby',{active:true}));await page.waitForSelector('.character-rest.active');await page.waitForFunction(()=>!document.querySelector('.is-teleporting'));};
 await page.addStyleTag({content:'html[data-surface=character],html[data-surface=character] body{background:#253044!important}'});
 await page.waitForTimeout(500);
 await page.evaluate(()=>{window.started=performance.now();window.fire('character-standby',{active:true});});
 await page.waitForSelector('.is-teleporting');await page.waitForTimeout(190);
 const departure=await page.evaluate(()=>{const c=document.querySelector('.character-teleport'),p=c.getContext('2d').getImageData(0,0,c.width,c.height).data;return {visible:p.some((v,i)=>i%4===3&&v>40),hidden:document.querySelector('.character-original').style.visibility==='hidden',docked:window.events.some(e=>e.name==='dock')};});
 assert(departure.visible&&departure.hidden&&!departure.docked,JSON.stringify(departure));
 await page.screenshot({path:path.join(output,'departure.png')});
 await page.waitForSelector('.character-rest.active');await page.waitForTimeout(190);
 await page.screenshot({path:path.join(output,'arrival.png')});
 await page.waitForFunction(()=>!document.querySelector('.is-teleporting'));
 const firstDock=await page.evaluate(()=>window.events.find(e=>e.name==='dock'));
 assert(firstDock.hidden);assert(firstDock.at-await page.evaluate(()=>window.started)>=550);
 const geometry=await page.locator('.character-rest').evaluate(c=>{const r=c.getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,top:r.top,bottom:r.top+r.height*936/1024,right:r.left+r.width*984/1024,opacity:getComputedStyle(c).opacity,original:getComputedStyle(document.querySelector('.character-original')).opacity,view:[innerWidth,innerHeight]};});
 assert.equal(geometry.width,280);assert.equal(geometry.height,280);assert.equal(geometry.bottom,320);assert.equal(geometry.right,308);assert.equal(geometry.opacity,'1');assert.equal(geometry.original,'0');assert.deepEqual(geometry.view,[320,320]);
 assert.equal(await page.locator('.character-composer').count(),0);
 // Read the actual WebGL frame in the same animation frame: sleeves reach the
 // native window's lower edge, while transparent asset padding is below it.
 const pixels=await page.locator('.character-rest').evaluate(c=>new Promise(resolve=>requestAnimationFrame(()=>{const copy=document.createElement('canvas');copy.width=copy.height=280;const ctx=copy.getContext('2d');ctx.drawImage(c,0,0,280,280);const p=ctx.getImageData(0,0,280,280).data;let bottom=-1,count=0;for(let y=0;y<280;y++)for(let x=0;x<280;x++)if(p[(y*280+x)*4+3]>40){bottom=Math.max(bottom,y);count++;}resolve({bottom,count});})));
 assert(pixels.count>12000,JSON.stringify(pixels));assert(Math.abs(geometry.top+pixels.bottom-320)<=2,JSON.stringify(pixels));
 await page.screenshot({path:path.join(output,'rest.png')});
 const point={x:geometry.left+280*665/1024,y:geometry.top+280*640/1024};
 for(let i=0;i<4;i++)await page.mouse.click(point.x,point.y,{delay:25});
 assert.equal(await page.locator('.character-rest.active').count(),1);
 await page.mouse.click(point.x,point.y,{delay:25});await page.waitForFunction(()=>!document.querySelector('.is-teleporting'));
 assert.equal(await page.locator('.character-rest.active').count(),0);assert.deepEqual(page.viewportSize(),{width:420,height:640});
 assert(await page.evaluate(()=>window.events.some(e=>e.name==='dock'&&!e.active)&&window.events.some(e=>e.name==='character-wake')));
 await rest();
 for(let i=0;i<5;i++)await page.mouse.click(5,5);
 assert.equal(await page.locator('.character-rest.active').count(),1);
 await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+25,point.y+20);await page.mouse.up();
 assert(await page.evaluate(()=>window.events.some(e=>e.name==='drag')));
 for(let i=0;i<2;i++)await page.mouse.click(point.x,point.y,{delay:25});
 await page.waitForTimeout(1600);
 for(let i=0;i<3;i++)await page.mouse.click(point.x,point.y,{delay:25});
 assert.equal(await page.locator('.character-rest.active').count(),1);
 for(let i=0;i<2;i++)await page.mouse.click(point.x,point.y,{delay:25});await page.waitForFunction(()=>!document.querySelector('.is-teleporting'));
 assert.equal(await page.locator('.character-rest.active').count(),0);
 // A quick wake/standby sequence must settle in the most recent state.
 await page.evaluate(()=>{window.fire('character-standby',{active:true});window.fire('character-standby',{active:false});});
 await page.waitForFunction(()=>!document.querySelector('.is-teleporting'));assert.equal(await page.locator('.character-rest.active').count(),0);assert.deepEqual(page.viewportSize(),{width:420,height:640});
 assert.deepEqual(errors,[]);
 // Normal renderer keeps advancing while its arrival glow is visible.
 await rest();await page.evaluate(()=>window.fire('character-standby',{active:false}));
 await page.waitForSelector('.character-rest:not(.active)');
 await page.waitForFunction(()=>document.querySelector('.character-original').dataset.transitionActive==='true');
 const arrivalFrame=Number(await page.locator('.character-original').getAttribute('data-frame-count'));
 await page.waitForTimeout(180);
 assert(Number(await page.locator('.character-original').getAttribute('data-frame-count'))>arrivalFrame,'arrival renderer must keep animating');
 // Frame progress is the continuity assertion; slow hosts may finish the transition while sampling.
 await page.waitForFunction(()=>!document.querySelector('.is-teleporting'));
 // Developer preview runs the current production transition, immediately and repeatedly.
 for(const action of ['enter','enter','wake','cycle']){
  const id='preview-'+action+'-'+Date.now();
  await page.evaluate(({id,action})=>window.fire('developer-animation-preview',{id,action}),{id,action});
  await page.waitForFunction(id=>window.events.some(e=>e.name==='developer-animation-result'&&e.value.id===id),id,{timeout:25000});
  const result=await page.evaluate(id=>window.events.find(e=>e.name==='developer-animation-result'&&e.value.id===id).value,id);
  assert(!result.error,JSON.stringify(result));assert.equal(result.active,action==='enter');
 }
 await page.emulateMedia({reducedMotion:'reduce'});await rest();await page.evaluate(()=>window.fire('character-standby',{active:false}));await page.waitForFunction(()=>!document.querySelector('.is-teleporting'));
 assert.deepEqual(errors,[]);
 const report={liveArrival:true,developerPreviews:true,reducedMotion:true,departure,firstDock,geometry,pixels,fiveTapsWake:true,blankClicksIgnored:true,dragResetsTaps:true,restoredViewport:true,rapidTransition:true,errors};
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
}finally{await browser.close();await server.close();}
