import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLANA_PLAYWRIGHT||'C:/Users/Kjscm/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const root=path.resolve(import.meta.dirname,'..'),output=process.env.PLANA_UI_OUTPUT||path.resolve(root,'../output/tactical-ui');fs.mkdirSync(output,{recursive:true});
const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version;
const nativeSource=fs.readFileSync(path.join(root,'src/native.ts'),'utf8');
const settings=vm.runInNewContext('('+nativeSource.match(/defaultSettings:Settings=(\{[^\n]+\});/)[1]+')');
const ticket={id:'smoke-feedback-ticket-123',code:'PLANA-smoke-feedback-ticket-123',title:'合成工单：字幕停留',content:'完整原文\n第二行不应被截断',created_at:new Date().toISOString(),review_status:'accepted',review_note:'已确认',review_revision:2,implementation_status:'done',implementation_version:'0.4.0-alpha.13',hasDiagnostics:true,history:[{revision:2,created_at:new Date().toISOString(),kind:'implementation',status:'done',version:'0.4.0-alpha.13',note:'已修复并验证字幕停留'}]};
const server=http.createServer((req,res)=>{const relative=decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\//,'')||'index.html';let file=path.resolve(root,'dist',relative);if(!file.startsWith(path.join(root,'dist')+path.sep)){res.writeHead(403).end();return;}if(!fs.existsSync(file))file=path.resolve(root,'public',relative);if(!file.startsWith(path.join(root,'public')+path.sep)&&!file.startsWith(path.join(root,'dist')+path.sep)){res.writeHead(403).end();return;}if(!fs.existsSync(file)){res.writeHead(404).end();return;}const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.ogg':'audio/ogg'};res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1080,height:840}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(({settings,ticket,version})=>{
  let seen=false,speech={channel:'cloud',url:'',model:'',promptMode:'system',speechMode:'openai',voice:'alloy',hasApiKey:false,ready:false};window.isTauri=true;window.fixtureCalls=[];window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:()=>{}};window.__TAURI_INTERNALS__={metadata:{currentWindow:{label:'main'},currentWebview:{label:'main'}},transformCallback:()=>1,invoke:async(command,args={})=>{
   window.fixtureCalls.push({command,args});
   if(command==='sidebar_backdrop'){
    if(!args.enabled)return new ArrayBuffer(0);
    const width=Math.ceil(args.bounds.width/4),height=Math.ceil(args.bounds.height/4),buffer=new ArrayBuffer(12+width*height*4),view=new DataView(buffer);view.setUint32(0,width,true);view.setUint32(4,height,true);view.setUint32(8,900,true);
    const pixels=new Uint8Array(buffer,12);for(let i=0;i<pixels.length;i+=4){const lower=i/4>width*height*.55;pixels[i]=lower?160:100;pixels[i+1]=lower?130:120;pixels[i+2]=lower?150:140;pixels[i+3]=255;}return buffer;
   }
   if(command==='initialize')return {settings,version,sessionAutoApprove:false};
   if(command==='save_settings'){Object.assign(settings,args.patch);return {...settings};}
   if(command==='provider_config')return {channel:'custom',model:'fixture',url:'https://fixture.invalid/v1',ready:true};
   if(command==='vision_config')return {channel:'cloud',ready:false};
   if(command==='speech_config')return speech;
   if(command==='save_speech'){const {apiKey,...patch}=args.patch;speech={...speech,...patch,hasApiKey:apiKey===undefined?speech.hasApiKey:!!apiKey,ready:true};return speech;}
   if(command==='recent_diagnostics')return {formatVersion:2,events:[{event:'error',source:'native',status:503}]};
   if(command==='cloud_request'){
    if(args.route==='/api/feedback/mine')return {identity:'PLANA-FIXTURE',rows:[ticket],unread:seen?[]:[ticket],total:1,limit:25,page:1};
    if(args.route==='/api/feedback/seen'){seen=true;return {ok:true};}
    if(args.route==='/api/feedback')return {received:true,id:args.body.requestId,code:'PLANA-'+args.body.requestId};
    if(args.route==='/api/state')return {character:'plana',revision:1};
    if(args.route==='/api/control')return {...args.body,revision:2};
    return {};
   }
   if(command==='provider_generate')return JSON.stringify({reply:'老师，我在这里。',speech:'先生、ここにいます。',control:{emotion:'neutral'},tools:[]});
   if(command==='check_releases')return {available:false};
   if(command==='desktop_presence')return {available:false};
   return null;
  }};
 },{settings:{...settings,idleEnabled:false,chatVoice:false},ticket,version});
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.getByRole('dialog',{name:'反馈有新结果'}).waitFor();await page.screenshot({path:path.join(output,'startup-popup.png'),fullPage:true});await page.getByRole('button',{name:'我已查看'}).click();await page.getByRole('dialog',{name:'反馈有新结果'}).waitFor({state:'hidden'});
 const report={pages:[],errors};
 await page.waitForFunction(()=>document.documentElement.dataset.glassRenderer==='desktop');
 const initialGlass=await page.evaluate(()=>({renderer:document.documentElement.dataset.glassRenderer}));
 const capturesBefore=await page.evaluate(()=>window.fixtureCalls.filter(c=>c.command==='sidebar_backdrop'&&c.args.enabled).length);
 await page.waitForTimeout(650);
 const capturesAfter=await page.evaluate(()=>window.fixtureCalls.filter(c=>c.command==='sidebar_backdrop'&&c.args.enabled).length);
 assert(capturesAfter>capturesBefore&&capturesAfter-capturesBefore<=9,'desktop updates must be bounded');
 assert.equal(await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).backdropFilter),'none');
 assert(await page.locator('.sidebar-glass').evaluate(el=>el.width>0&&el.height>0));
 assert(!await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).backgroundImage.includes('data:image/')));
 const beforeMotion=await page.locator('.sidebar-glass').evaluate(el=>Number(el.dataset.frames));
 await page.evaluate(()=>Object.defineProperty(window,'screenX',{value:25,configurable:true}));await page.waitForTimeout(300);
 const afterMotion=await page.locator('.sidebar-glass').evaluate(el=>Number(el.dataset.frames));assert(afterMotion-beforeMotion>=6,'moving refresh must not retain the 180ms polling delay');

 await page.getByRole('button',{name:'桌面与角色',exact:true}).click();await page.waitForTimeout(260);
 const geometry=await page.locator('.instrument-card').evaluateAll(els=>els.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,radius:getComputedStyle(el).borderRadius};}));
 assert.equal(geometry.length,4);assert(geometry[0].width>=350);assert.equal(geometry[1].x-geometry[0].x-geometry[0].width,24);assert(geometry[2].y-geometry[0].y>=290);assert(geometry.every(r=>r.height>=276&&r.radius==='13px'));report.geometry=geometry;
 const toggleSize=await page.locator('.instrument-card .switch').first().boundingBox();assert.equal(toggleSize.width,29);assert.equal(toggleSize.height,18);
 const rowHeight=await page.locator('.instrument-row').first().evaluate(el=>el.getBoundingClientRect().height);assert(rowHeight>=50);
 const sliderSize=await page.locator('.instrument-slider input[type=range]').first().boundingBox();assert.equal(sliderSize.width,126);assert.equal(sliderSize.height,4);
 await page.getByRole('button',{name:'自定义',exact:true}).click();await page.getByRole('combobox',{name:'添加角色快捷设置'}).waitFor();await page.getByRole('button',{name:'收起',exact:true}).click();
 for(const [id,label] of [['chat','与普拉娜对话'],['character','桌面与角色'],['appearance','外观与感受'],['agent','感知与主动陪伴'],['live','直播互动'],['system','启动与更新'],['voice','语音与字幕'],['connection','连接与服务'],['developer','开发者模式'],['feedback','反馈与建议']]){
  await page.getByRole('button',{name:label,exact:true}).click();await page.waitForTimeout(260);
  const metrics=await page.evaluate(()=>{const shell=document.querySelector('.app-shell'),content=document.querySelector('.content'),sidebar=document.querySelector('.sidebar'),card=document.querySelector('.content .card,.instrument-card');return {sidebar:sidebar.getBoundingClientRect().width,shell:shell.getBoundingClientRect().width,contentWidth:content.clientWidth,scrollWidth:content.scrollWidth,card:card&&{width:card.getBoundingClientRect().width,radius:getComputedStyle(card).borderRadius},grid:document.querySelector('.settings-stack')&&getComputedStyle(document.querySelector('.settings-stack')).gridTemplateColumns};});
  assert.equal(metrics.sidebar,192);assert(metrics.scrollWidth<=metrics.contentWidth+1,`${id} horizontal overflow ${JSON.stringify(metrics)}`);
  report.pages.push({id,...metrics});await page.screenshot({path:path.join(output,`${id}.png`)});
 }
 // The native connection page must not inherit the height of its neighboring provider card.
 await page.getByRole('button',{name:'连接与服务',exact:true}).click();
 const service=page.locator('.connection-settings .card').filter({has:page.getByRole('heading',{name:'服务通道',exact:true})});
 const speech=page.locator('.connection-settings .card').filter({has:page.getByRole('heading',{name:'独立语音通道',exact:true})});
 const a=await service.boundingBox(),b=await speech.boundingBox();assert(b.y-a.y-a.height>=0&&b.y-a.y-a.height<=35,'unexpected connection gap');
 await speech.getByRole('combobox',{name:'通道',exact:true}).click();await page.getByRole('option',{name:'自定义 API',exact:true}).click();
 await speech.getByRole('combobox',{name:'接口类型',exact:true}).click();await page.getByRole('option',{name:'Fish Audio',exact:true}).click();
 assert.equal(await speech.getByRole('textbox',{name:'API 地址'}).inputValue(),'https://api.fish.audio/v1/tts');
 const fishVoice=speech.getByRole('textbox',{name:'音色 ID'});assert.equal(await fishVoice.getAttribute('placeholder'),'b44e1193256049f5ab5b39e11e370e81');assert.equal(await fishVoice.inputValue(),'');
 assert.equal(await speech.getByRole('link',{name:'Fish Audio',exact:true}).getAttribute('href'),'https://fish.audio/');
 const fishProxy=speech.getByRole('textbox',{name:'本地 HTTP / HTTPS 代理'});await fishProxy.fill('https://127.0.0.1:8443');
 await speech.getByRole('button',{name:'保存通道',exact:true}).click();await page.waitForFunction(()=>window.fixtureCalls.some(c=>c.command==='save_speech'));
 const saved=await page.evaluate(()=>window.fixtureCalls.find(c=>c.command==='save_speech').args.patch);assert.equal(saved.speechMode,'fish-audio');assert.equal(saved.voice,'');assert.equal(saved.speechProxy,'https://127.0.0.1:8443');
 await page.waitForTimeout(600);await page.screenshot({path:path.join(output,'connection-fish.png')});
 await speech.getByRole('combobox',{name:'接口类型',exact:true}).click();await page.getByRole('option',{name:'OpenAI Audio Speech',exact:true}).click();assert.equal(await fishProxy.count(),0);
 // Switch the real UI, including body-level dropdown portals, then exercise every light page.
 await page.getByRole('button',{name:'外观与感受',exact:true}).click();
 const mode=page.getByRole('combobox',{name:'明暗模式',exact:true});
 await mode.click();await page.getByRole('option',{name:'浅色',exact:true}).click();
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
 const accent=await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).getPropertyValue('--accent'));
 const lightPages=[];
 for(const [id,label] of [['chat','与普拉娜对话'],['character','桌面与角色'],['appearance','外观与感受'],['agent','感知与主动陪伴'],['live','直播互动'],['system','启动与更新'],['voice','语音与字幕'],['connection','连接与服务'],['developer','开发者模式'],['feedback','反馈与建议']]){
  await page.getByRole('button',{name:label,exact:true}).click();await page.waitForTimeout(240);
  const metrics=await page.locator('.content').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
  assert(metrics.scroll<=metrics.width+1,`light ${id} horizontal overflow`);
  assert.equal(await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(240, 237, 243)');
  await page.screenshot({path:path.join(output,`${id}-light.png`)});lightPages.push(id);
 }
 await page.getByRole('button',{name:'外观与感受',exact:true}).click();
 await page.getByRole('button',{name:'恢复洋红'}).click();
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('plana-panel-theme')).mode),'light','palette reset must preserve theme mode');
 await mode.click();
 assert.equal(await page.getByRole('listbox',{name:'明暗模式',exact:true}).evaluate(el=>getComputedStyle(el).color),'rgb(52, 45, 62)');
 await page.screenshot({path:path.join(output,'theme-select-light.png')});await page.keyboard.press('Escape');
 await page.reload();await page.getByRole('dialog',{name:'反馈有新结果'}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.theme),'light','light theme must survive restart');
 assert.equal(await page.getByRole('dialog',{name:'反馈有新结果'}).evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(251, 249, 252)');
 await page.waitForTimeout(520);await page.screenshot({path:path.join(output,'startup-popup-light.png')});await page.getByRole('button',{name:'我已查看'}).click();
 await page.getByRole('button',{name:'普拉娜工作区',exact:true}).click();await page.waitForTimeout(220);
 const accountMode=page.getByRole('combobox',{name:'外观模式',exact:true});assert.equal(await accountMode.innerText(),'浅色');
 await page.screenshot({path:path.join(output,'account-light.png')});await accountMode.click();await page.getByRole('option',{name:'深色',exact:true}).click();
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
 assert.equal(await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).getPropertyValue('--accent')),accent);
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('plana-panel-theme')).mode),'dark');
 await page.keyboard.press('Escape');
 report.themes={lightPages,persistence:true,accountSwitch:true,portalAndDialog:true,paletteResetPreservesMode:true};
 await page.getByRole('button',{name:'普拉娜工作区',exact:true}).click();await page.waitForTimeout(220);
 const account=page.getByRole('region',{name:'普拉娜工作区设置'});const bounds=await account.boundingBox();assert.equal(bounds.width,248);assert(bounds.height>=430);
 await page.screenshot({path:path.join(output,'account.png')});
 const combo=page.getByRole('combobox',{name:'界面缩放'});await combo.click();await page.getByRole('option',{name:'90%',exact:true}).click();await page.waitForTimeout(220);
 assert.equal(await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).zoom),'0.9');
 await combo.click();await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await page.waitForTimeout(100);assert.equal(await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).zoom),'1');
 await page.keyboard.press('Escape');await account.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'外观与感受',exact:true}).click();await page.waitForTimeout(260);
 const glassToggle=page.getByRole('switch',{name:'侧栏桌面毛玻璃',exact:true});
 const glassOn=await page.screenshot();await glassToggle.uncheck();
 await page.waitForFunction(()=>document.documentElement.dataset.glassRenderer==='off');
 const stoppedCount=await page.evaluate(()=>window.fixtureCalls.filter(c=>c.command==='sidebar_backdrop'&&c.args.enabled).length);
 await page.waitForTimeout(420);assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(c=>c.command==='sidebar_backdrop'&&c.args.enabled).length),stoppedCount,'turning glass off must stop desktop capture');
 assert.notDeepEqual(await page.screenshot(),glassOn,'disabling glass must change the rendered material');
 await page.getByRole('button',{name:'恢复洋红'}).click();assert.equal(await glassToggle.isChecked(),false,'palette reset must preserve glass preference');
 await page.reload();await page.getByRole('dialog',{name:'反馈有新结果'}).waitFor();await page.getByRole('button',{name:'我已查看'}).click();await page.getByRole('button',{name:'外观与感受',exact:true}).click();
 assert.equal(await glassToggle.isChecked(),false,'glass preference must survive restart');
 await glassToggle.check();await page.waitForFunction(()=>document.documentElement.dataset.glassRenderer==='desktop');
 await page.getByRole('slider',{name:'主题色相',exact:true}).fill('310');await page.waitForTimeout(50);
 assert.match(await page.evaluate(()=>localStorage.getItem('plana-panel-theme')),/310/);await page.getByRole('button',{name:'恢复洋红'}).click();
 await page.getByRole('combobox',{name:'角色渲染质量'}).scrollIntoViewIfNeeded();await page.getByRole('combobox',{name:'角色渲染质量'}).click();await page.getByRole('option',{name:'高精度',exact:true}).click();
 assert(await page.evaluate(()=>window.fixtureCalls.some(c=>c.command==='save_settings'&&c.args.patch.renderScale===2)));
 await page.getByRole('button',{name:'感知与主动陪伴',exact:true}).click();await page.waitForTimeout(260);const help=page.getByRole('button',{name:'本机助手说明'});await page.locator('summary[aria-label="本机助手说明"]').click();await page.screenshot({path:path.join(output,'help.png')});
 await page.setViewportSize({width:750,height:756});await page.getByRole('button',{name:'语音与字幕',exact:true}).click();await page.waitForTimeout(260);await page.screenshot({path:path.join(output,'canvas-750x756.png')});assert.equal(await page.locator('.instrument-grid').count(),0);const narrow=await page.locator('.settings-stack:visible').evaluate(el=>getComputedStyle(el).gridTemplateColumns);assert(!narrow.includes(' '));
 await page.emulateMedia({reducedMotion:'reduce'});assert.equal(await page.locator('.app-shell').evaluate(el=>getComputedStyle(el).animationName),'none');
 await page.setViewportSize({width:1200,height:900});await page.getByRole('button',{name:'桌面与角色',exact:true}).click();await page.waitForTimeout(260);await page.screenshot({path:path.join(output,'large.png')});
 const scaleChecks=[];
 await page.setViewportSize({width:1000,height:840});
 for(const scale of ['110%','90%','100%']){
  await page.getByRole('button',{name:'外观与感受',exact:true}).click();
  await page.getByRole('combobox',{name:'面板缩放'}).click();await page.getByRole('option',{name:scale,exact:true}).click();
  for(const label of ['桌面与角色','感知与主动陪伴','语音与字幕','连接与服务']){
   await page.getByRole('button',{name:label,exact:true}).click();await page.waitForTimeout(240);
   const result=await page.locator('.content').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
   assert(result.scroll<=result.width+1,`${scale} ${label} overflow`);
   const frame=await page.locator('.app-shell').boundingBox();assert(Math.abs(frame.width-980)<=2&&Math.abs(frame.height-820)<=2,`${scale} must scale controls without shrinking the window twice: ${JSON.stringify(frame)}`);
   const collisions=await page.locator('.instrument-slider').evaluateAll(rows=>rows.filter(row=>row.children[0].getBoundingClientRect().right>row.children[1].getBoundingClientRect().left+1).length);
   assert.equal(collisions,0,`${scale} slider labels overlap controls`);
   scaleChecks.push({scale,page:label,...result});
   if(label==='桌面与角色')await page.screenshot({path:path.join(output,`character-scale-${scale.slice(0,-1)}.png`)});
  }
 }
 const lastCapture=await page.evaluate(()=>window.fixtureCalls.filter(c=>c.command==='sidebar_backdrop'&&c.args.enabled).at(-1));
 assert(lastCapture.args.bounds.width<=192);assert(lastCapture.args.bounds.height>700);
 const fallback=await browser.newPage({viewport:{width:1080,height:840}});
 await fallback.goto(`http://127.0.0.1:${server.address().port}`);
 await fallback.waitForFunction(()=>document.documentElement.dataset.glassRenderer==='preview');
 assert.equal(await fallback.locator('.sidebar-glass').evaluate(el=>el.width),0);
 await fallback.screenshot({path:path.join(output,'browser-no-desktop-preview.png')});await fallback.close();
 assert(!fs.readFileSync(path.join(root,'src-tauri/src/main.rs'),'utf8').includes('DWMSBT_TRANSIENTWINDOW'));
 report.glass={...initialGlass,stopsWhenDisabled:true,boundedRefresh:true,togglePersists:true,sidebarOnly:true,nativeBackdrop:false,binaryFrames:true};
 report.scaleChecks=scaleChecks;report.glass.movingRefresh=true;
 assert.deepEqual(errors,[]);report.ok=true;report.popover={width:bounds.width,height:bounds.height};report.keyboardSelect=true;report.colorPersistence=true;report.reducedMotion=true;
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log('Tactical UI smoke passed');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
