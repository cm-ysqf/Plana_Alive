import * as liveIdentity from '../../public/live-identity.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
import * as protocol from '../../public/desktop-agent.js';
import * as visualProtocol from '../../public/visual-context.js';
import * as chatProtocol from '../../public/chat-request.js';
import * as clientReply from '../../public/client-reply.js';
import {createProactiveController} from '../public/shared/proactive-controller.js';
import {createLiveController} from '../public/shared/live-controller.js';
const bridge='data:text/javascript,'+encodeURIComponent(['request','speechConfig','speechGenerate','providerConfig','providerGenerate','desktopContext','desktopPresence','desktopTool','liveCommand','emit','on','visionConfig','captureWindow'].map(n=>`export const ${n}=(...a)=>globalThis.fixture.${n}(...a);`).join('\n'));
const source=await fs.readFile(new URL('../src/companion.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("'./developer-trace'",JSON.stringify('data:text/javascript,export const traceEvent=()=>{};export const beginChain=()=>"fixture";export const endChain=()=>{};')).replace("'./native'",JSON.stringify(bridge))
  .replace("'./reminder-model.ts'",JSON.stringify(new URL('../src/reminder-model.ts',import.meta.url).href));
const {Companion}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));
globalThis.document={hasFocus:()=>false};
const provider={channel:'custom',model:'vision-fixture',ready:true,url:'https://vision.fixture/v1'};
const windowSample={app:'editor',title:'Example',fullscreen:false,idleSeconds:1,at:Date.now()};
const frame={image:'data:image/jpeg;base64,YWJj',digest:'frame-one',at:Date.now(),window:windowSample};
function fixture(){
 const sent=[],generated=[],listeners=new Map(),performed=[],diagnostics=[];
 const snapshot={ready:true,busy:false};
 const engine={settings:{agentEnabled:true,awarenessEnabled:true,visionEnabled:true,visionInterval:30,windowTextEnabled:false,timeAwareness:true,liveVision:true,awarenessPollSeconds:1,idleEnabled:true,idleInterval:60,proactiveQuietFullscreen:true},
 read:()=>snapshot,update:v=>Object.assign(snapshot,v),modules:async n=>({'live-identity':liveIdentity,'visual-context':visualProtocol,'desktop-agent':protocol,'chat-request':chatProtocol,'client-reply':clientReply,'proactive-controller':{createProactiveController},'live-controller':{createLiveController}}[n]),history:()=>[],diagnostic:(event,details)=>diagnostics.push({event,...details}),perform:async(...a)=>performed.push(a),refreshChannel:async()=>{},approve:async()=>true};
 globalThis.fixture={request:async(route,body)=>{sent.push(structuredClone(body));return {reply:'老师，我看到了。',tools:[]};},
 providerGenerate:async(parameters,signal,vision)=>{generated.push({parameters,vision});if(!vision)return JSON.stringify({reply:'老师，我看到了。',speech:'先生、確認しました。',control:{emotion:'neutral'},tools:[]});return JSON.stringify({scene:'文档编辑器',objects:['左侧目录树','中央编辑区'],layout:'目录在左，文档正文在右',interpretation:'根据光标和编辑工具栏，可能正在查看或编辑文档',visibleText:'示例段落',activity:'显示一份文档',uncertainties:'不能确认是否正在编辑',extra:{image:frame.image}});},
 desktopContext:async()=>({...windowSample,at:Date.now()}),captureWindow:async()=>structuredClone(frame),desktopPresence:async()=>({available:true,fullscreen:false,idleSeconds:1}),
 desktopTool:async()=>({ok:true}),speechConfig:async()=>({channel:'cloud'}),speechGenerate:async()=>({audio:'local-wave'}),providerConfig:async()=>({channel:'cloud'}),visionConfig:async()=>provider,
 on:async(n,fn)=>{listeners.set(n,fn);return()=>listeners.delete(n);},emit:async()=>{},liveCommand:async()=>({running:false})};
 const companion=new Companion(engine);companion.vision=provider;companion.characterVisible=true;
 return {companion,engine,sent,generated,listeners,performed,snapshot,diagnostics};
}

test('saved live mode resumes once at startup with the saved room and reply settings',async()=>{
 const f=fixture(),calls=[];
 Object.assign(f.engine.settings,{liveEnabled:true,liveRoom:'30099068',liveProbability:80,liveInterval:7});
 globalThis.fixture.liveCommand=async(action,room)=>{calls.push({action,room});return {running:true};};
 try{
  await f.companion.start();await f.companion.start();
  assert.deepEqual(calls,[{action:'start',room:'30099068'}]);
  assert.equal(f.snapshot.live.enabled,true);
  assert(f.diagnostics.some(e=>e.event==='live_restored'));
  await f.companion.stopLive();
  assert.equal(f.snapshot.live.enabled,false);assert.equal(calls.at(-1).action,'stop');
 }finally{f.companion.dispose();}
});

test('disabled live mode stays off; a failed resume keeps the app available and reports the error',async()=>{
 const f=fixture();let attempts=0;
 globalThis.fixture.liveCommand=async()=>{attempts++;throw Error('connection unavailable');};
 try{
  await f.companion.start();assert.equal(attempts,0);
 }finally{f.companion.dispose();}
 const retry=fixture();Object.assign(retry.engine.settings,{liveEnabled:true,liveRoom:'30099068'});
 globalThis.fixture.liveCommand=async()=>{throw Error('connection unavailable');};
 try{
  await assert.doesNotReject(()=>retry.companion.start());
  assert.equal(retry.snapshot.live.enabled,false);
  assert.match(retry.snapshot.live.error,/自动恢复失败/);
  assert.equal(retry.engine.settings.liveEnabled,true);
 }finally{retry.companion.dispose();}
});

test('direct live event enters the real text prompt without requesting pixels or vision',async()=>{
 const f=fixture();let calls=[];let batch=[];
 f.engine.settings.liveProbability=100;f.engine.settings.liveInterval=1;
 globalThis.fixture.liveCommand=async(action)=>{calls.push(action);return action==='poll'?{running:true,room:'30099068',source:'bilibili-direct',chatFound:true,messages:batch.splice(0)}:{running:true};};
 globalThis.fixture.captureWindow=async()=>{throw Error('Live must not capture pixels');};
 try{
  await f.companion.start();await f.companion.startLive('30099068');
  batch.push({text:'今天的直播很有趣',at:Date.now()});f.listeners.get('live-messages')();
  for(let i=0;i<30&&!f.performed.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(f.sent.length,1);assert.equal(f.sent[0].liveContext.message,'今天的直播很有趣');
  const built=chatProtocol.buildChatContext(f.sent[0],'角色设定');
  const {parameters}=chatProtocol.chatParameters(built,{model:'test',promptMode:'system'});
  assert.ok(JSON.stringify(parameters).includes('今天的直播很有趣'));
  assert.ok(!JSON.stringify(parameters).includes('data:image'));assert.ok(!calls.includes('frame'));
  assert.equal(f.generated.length,0);assert.equal(f.performed.length,1);
 }finally{f.companion.dispose();}
});
test('identity rules follow the selected sender into cloud requests and update without reconnecting',async()=>{
 const f=fixture();let batch=[];
 f.engine.settings.liveProbability=100;f.engine.settings.liveInterval=1;
 f.engine.settings.liveUserRules=[{id:'one',enabled:true,matchType:'uid',target:'123',identity:'主播本人',address:'老师'}];
 globalThis.fixture.liveCommand=async action=>action==='poll'?{running:true,room:'30099068',messages:batch.splice(0)}:{running:true};
 try{
  await f.companion.start();await f.companion.startLive('30099068');
  batch.push({text:'你好',sender:{uid:'123',name:'主播'},at:Date.now()});await f.companion.live.tick();
  assert.equal(f.sent[0].liveContext.sender.uid,'123');assert.equal(f.sent[0].liveContext.senderIdentity.identity,'主播本人');
  f.engine.settings.liveUserRules[0].enabled=false;
  f.companion.live.start({probability:1,interval:1});
  batch.push({text:'又见面了',sender:{uid:'123',name:'主播'},at:Date.now()});await f.companion.live.tick();
  assert.equal(f.sent[1].liveContext.senderIdentity,undefined);
  assert.ok(f.sent[1].history[0].content.includes('123'));
 }finally{f.companion.dispose();}
});

test('actual captured image goes only to independent vision; text receives bounded source-labelled summary',async()=>{
 const f=fixture();await f.companion.chat({text:'窗口里有什么？',character:'plana'},new AbortController().signal);
 assert.equal(f.generated.length,1);assert.equal(f.generated[0].vision,true);
 assert.equal(f.generated[0].parameters.messages[1].content[1].image_url.url,frame.image);
 assert.equal(f.sent[0].desktop.results[0].data.visual.summary.scene,'文档编辑器');
 assert.equal(f.sent[0].desktop.results[0].data.source,'vision-model');
 assert.equal(f.sent[0].desktop.results[0].data.visual.at,frame.at);
 assert.doesNotThrow(()=>chatProtocol.buildChatContext(f.sent[0],'角色设定'));
 assert.ok(!JSON.stringify(f.sent).includes('data:image'));assert.ok(!JSON.stringify(f.sent).includes('vision-fixture'));
 await f.companion.chat({text:'你觉得呢',character:'plana'},new AbortController().signal);assert.equal(f.generated.length,1);
});
test('custom text provider also receives only visual evidence and its own selected model',async()=>{
 const f=fixture();f.companion.provider={...provider,model:'text-fixture'};
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>Response.json({systemPrompt:'角色设定'});
 try{await f.companion.chat({text:'窗口里有什么？',character:'plana'},new AbortController().signal);
 assert.equal(f.generated.length,2);assert.equal(f.generated[0].vision,true);assert.equal(f.generated[1].vision,undefined);
 assert.equal(f.generated[1].parameters.model,'text-fixture');assert.ok(!JSON.stringify(f.generated[1]).includes('data:image'));assert.ok(JSON.stringify(f.generated[1]).includes('文档编辑器'));
 assert.ok(!JSON.stringify(f.sent).includes('data:image'));
 const records=f.diagnostics.filter(d=>['vision_capture','vision_response','vision_summary','text_request','text_response'].includes(d.event));
 assert.deepEqual(records.map(d=>d.event),['vision_capture','vision_response','vision_summary','text_request','text_response']);
 assert.equal(new Set(records.map(d=>d.traceId)).size,1);
 const textRequest=records.find(d=>d.event==='text_request');assert.equal(textRequest.visualIncluded,true);assert.equal(textRequest.promptVerified,true);assert.equal(textRequest.visualCount,1);
 assert.ok(!JSON.stringify(records).includes('文档编辑器'));assert.ok(!JSON.stringify(records).includes('data:image'));
 }finally{globalThis.fetch=originalFetch;}
});

test('cloud forwarding is distinguished from a verified local model prompt',async()=>{
 const f=fixture();await f.companion.chat({text:'看窗口',character:'plana'},new AbortController().signal);
 const sent=f.diagnostics.find(d=>d.event==='text_request');assert.equal(sent.channel,'cloud');assert.equal(sent.route,'/api/chat');assert.equal(sent.visualIncluded,true);assert.equal(sent.promptVerified,false);
 globalThis.fixture.captureWindow=async()=>{throw Error('capture failed');};
 await f.companion.chat({text:'重新看窗口',character:'plana'},new AbortController().signal);
 const requests=f.diagnostics.filter(d=>d.event==='text_request');assert.equal(requests[1].visualIncluded,false);assert.equal(requests[1].visualCount,0);
 assert.ok(f.diagnostics.some(d=>d.event==='vision_failed'&&d.traceId===requests[1].traceId));
});

test('invalid vision output cannot be reported as a validated summary',async()=>{
 const f=fixture();globalThis.fixture.providerGenerate=async()=>'incomplete JSON';
 await f.companion.chat({text:'看窗口',character:'plana'},new AbortController().signal);
 assert.ok(f.diagnostics.some(d=>d.event==='vision_response'));
 assert.ok(!f.diagnostics.some(d=>d.event==='vision_summary'));
 assert.equal(f.diagnostics.find(d=>d.event==='text_request').visualIncluded,false);
});
test('failed or unconfigured vision does not prevent text reply; never sends a stale summary for unknown window',async()=>{
 const f=fixture();globalThis.fixture.providerGenerate=async()=>{throw Error('HTTP 401');};
 await f.companion.chat({text:'你好',character:'plana'},new AbortController().signal);assert.equal(f.sent[0].desktop.results[0].data.status,'failed');assert.equal(f.sent[0].desktop.results[0].ok,false);
 f.companion.vision={...provider,ready:false};await f.companion.chat({text:'你好',character:'plana'},new AbortController().signal);assert.equal(f.sent.length,2);
 const g=fixture();await g.companion.chat({text:'看窗口',character:'plana'},new AbortController().signal);
 globalThis.fixture.desktopContext=async()=>null;await g.companion.chat({text:'现在呢',character:'plana'},new AbortController().signal);assert.equal(g.sent[1].desktop.results[0].data.status,'unavailable');
});
test('window switched during capture is never mislabelled as the previous window',async()=>{
 const f=fixture();globalThis.fixture.captureWindow=async()=>({...frame,window:{...windowSample,title:'Another window'}});
 await f.companion.chat({text:'看窗口',character:'plana'},new AbortController().signal);assert.equal(f.generated.length,0);assert.equal(f.sent[0].desktop.results[0].data.status,'failed');assert.match(f.snapshot.visionStatus,/目标窗口已改变/);
});
test('cancelled or changed vision provider cannot publish a delayed summary',async()=>{
 const f=fixture();await f.companion.start();let finish;
 globalThis.fixture.providerGenerate=()=>new Promise(resolve=>{finish=resolve;});
 try{const pending=f.companion.describe(frame,new AbortController().signal,'editor\nExample');
 f.listeners.get('vision-provider-changed')({...provider,model:'new-vision'});finish('{"scene":"old"}');await assert.rejects(pending,{name:'AbortError'});assert.equal(f.companion.visionCache,undefined);
 }finally{f.companion.dispose();}
 const g=fixture();let resolve;globalThis.fixture.providerGenerate=()=>new Promise(r=>resolve=r);const c=new AbortController();const pending=g.companion.chat({text:'你好',character:'plana'},c.signal);while(!resolve)await new Promise(r=>setImmediate(r));c.abort();resolve('{"scene":"late"}');await assert.rejects(pending,{name:'AbortError'});assert.equal(g.sent.length,0);
});
test('live frames use same independent vision pipeline and are removed even if vision fails',async()=>{
 const f=fixture();await f.companion.rawChat({text:'回答观众',character:'plana',liveContext:{frame,message:'你好'}},new AbortController().signal);
 assert.equal(f.generated[0].vision,true);assert.ok(!JSON.stringify(f.sent[0]).includes('data:image'));assert.equal(f.sent[0].liveContext.visual.summary.scene,'文档编辑器');assert.equal(f.sent[0].liveContext.visual.summary.layout,'目录在左，文档正文在右');
 globalThis.fixture.providerGenerate=async()=>{throw Error('offline');};await f.companion.rawChat({text:'回答观众',character:'plana',liveContext:{frame:{...frame,digest:'new'},message:'你好'}},new AbortController().signal);assert.equal(f.sent.length,2);assert.ok(!JSON.stringify(f.sent[1]).includes('data:image'));
});
test('idle respects busy/fullscreen and lets the model decide after more than two unanswered replies',async()=>{
 const f=fixture();f.companion.presence={available:true,fullscreen:true};f.companion.idleAt=0;await f.companion.idle();assert.equal(f.sent.length,0);
 f.companion.presence={available:true,fullscreen:false,idleSeconds:0};f.snapshot.busy=true;await f.companion.idle();assert.equal(f.sent.length,0);f.snapshot.busy=false;
 globalThis.fixture.request=async(_route,body)=>{f.sent.push(structuredClone(body));return {quiet:false,reply:'想分享一个新想法。',tools:[]};};
 for(let i=0;i<4;i++){f.companion.idleAt=0;await f.companion.idle();}
 assert.equal(f.sent.length,4);assert.equal(f.performed.length,4);assert.equal(f.sent[0].desktop.proactive,true);assert.deepEqual(f.sent[0].desktop.capabilities,[]);assert.match(f.sent[3].text,/未获回应 3 次/);assert.ok(f.sent.every(p=>p.text.length<=200));assert.ok(f.sent[3].history.some(m=>/新想法/.test(m.content)));
 globalThis.fixture.request=async()=>({quiet:true,reply:'',tools:[]});f.companion.idleAt=0;await f.companion.idle();assert.equal(f.performed.length,4);
 f.companion.userMessage('你好');assert.equal(f.companion.unansweredIdle,0);assert.deepEqual(f.companion.recentIdle,[]);
});

test('full tool budget cannot cause unreported actions to execute',async()=>{
 const f=fixture();let calls=0;globalThis.fixture.desktopTool=async()=>{calls++;return {ok:true};};
 globalThis.fixture.request=async(_route,body)=>{assert.ok(body.desktop.results.length<=12);return {tools:[0,1,2].map(i=>({name:'search_web',args:{query:`query-${body.desktop.round}-${i}`}}))};};
 await assert.rejects(f.companion.chat({text:'搜索',character:'plana'},new AbortController().signal),/预算/);assert.equal(calls,11);
});


test('explicit request to look again refreshes visual description within the interval',async()=>{
 const f=fixture();const signal=new AbortController().signal;
 await f.companion.chat({text:'窗口里有什么',character:'plana'},signal);
 globalThis.fixture.captureWindow=async()=>({...frame,digest:'new-frame',at:Date.now()});
 await f.companion.chat({text:'再看一下现在画面',character:'plana'},signal);
 assert.equal(f.generated.length,2);assert.equal(f.sent[1].desktop.results[0].data.visual.summary.layout,'目录在左，文档正文在右');
 assert.match(f.generated[1].parameters.messages[0].content,/不要只做 OCR/);
 assert.match(f.generated[1].parameters.messages[0].content,/interpretation/);
});

test('unconfigured vision is explicitly reported rather than silently becoming text-only',async()=>{
 const f=fixture();f.companion.vision={...provider,ready:false};
 await f.companion.chat({text:'看屏幕',character:'plana'},new AbortController().signal);
 assert.equal(f.generated.length,0);assert.equal(f.sent[0].desktop.results[0].data.status,'unconfigured');
 assert.match(f.snapshot.visionStatus,/尚未配置/);
});

test('custom reply validation and repair stay local, including a protocol retry',async()=>{
 const f=fixture();f.engine.settings.agentEnabled=false;f.companion.provider={...provider,model:'text-fixture'};
 let attempts=0;globalThis.fixture.providerGenerate=async()=>++attempts===1?'not json':JSON.stringify({reply:'完整内容有误。',speech:'全文が違います。',segments:[{reply:'老师。',speech:'先生。'},{reply:'我明白了。',speech:'分かりました。'}],control:{emotion:'happy'}});
 const previous=globalThis.fetch;globalThis.fetch=async()=>Response.json({systemPrompt:'角色设定'});
 try{const answer=await f.companion.chat({text:'你好',character:'plana'},new AbortController().signal);assert.equal(answer.reply,'老师。我明白了。');assert.equal(attempts,2);assert.equal(f.sent.length,0);}finally{globalThis.fetch=previous;}
});

test('one-segment manual and proactive DeepSeek replies succeed without a repair request',async()=>{
  const previous=globalThis.fetch;globalThis.fetch=async()=>Response.json({systemPrompt:'角色设定'});
  try{
    for(const desktop of [undefined,{round:0,budget:4,results:[],capabilities:[]},{round:0,budget:4,results:[],capabilities:[],proactive:true}]){
      const f=fixture();f.companion.provider={...provider,model:'deepseek-flash'};
      const segment={reply:'好的，我看看这个窗口。',speech:'はい、このウィンドウを確認します。',control:{emotion:'neutral'}};
      let calls=0;globalThis.fixture.providerGenerate=async()=>{calls++;return JSON.stringify({...segment,segments:[segment],...(desktop?{tools:[],...(desktop.proactive?{quiet:false}:{})}:{})});};
      const answer=await f.companion.rawChat({text:'试试看这个窗口',character:'plana',...(desktop?{desktop}:{})},new AbortController().signal);
      assert.equal(answer.reply,segment.reply);assert.equal(answer.segments.length,1);assert.equal(calls,1);assert.equal(f.sent.length,0);
      assert(!f.diagnostics.some(event=>event.event==='text_retry'));
    }
  }finally{globalThis.fetch=previous;}
});

test('blank DeepSeek replies retry once locally without empty assistant history or JSON mode',async()=>{
  const previous=globalThis.fetch;globalThis.fetch=async()=>Response.json({systemPrompt:'角色设定'});
  const content=JSON.stringify({reply:'老师。我明白了。',speech:'先生。分かりました。',segments:[{reply:'老师。',speech:'先生。'},{reply:'我明白了。',speech:'分かりました。'}],control:{emotion:'neutral'}});
  try{
    for(const first of ['                             ',Object.assign(new Error('blank'),{code:'PROVIDER_CONTENT_EMPTY'})]){
      const f=fixture();f.engine.settings.agentEnabled=false;f.companion.provider={...provider,model:'deepseek-flash'};
      const calls=[];globalThis.fixture.providerGenerate=async parameters=>{calls.push(structuredClone(parameters));if(calls.length===1){if(first instanceof Error)throw first;return first;}return content;};
      const answer=await f.companion.chat({text:'hi',character:'plana'},new AbortController().signal);
      assert.equal(answer.reply,'老师。我明白了。');assert.equal(calls.length,2);assert.equal(f.sent.length,0);
      assert(calls.every(call=>call.response_format===undefined));
      assert(calls[1].messages.every(message=>message.content.trim().length>0));
      assert.match(calls[1].messages.at(-1).content,/空白内容/);
      assert(f.diagnostics.some(event=>event.event==='text_retry'&&event.error.code==='PROVIDER_CONTENT_EMPTY'));
    }
  }finally{globalThis.fetch=previous;}
});

test('blank replies stop after one retry; authentication and cancellation never retry',async()=>{
  const previous=globalThis.fetch;globalThis.fetch=async()=>Response.json({systemPrompt:'角色设定'});
  try{
    for(const kind of ['blank','native-blank','auth','cancel']){
      const f=fixture();f.engine.settings.agentEnabled=false;f.companion.provider={...provider,model:'deepseek-flash'};
      let calls=0;const controller=new AbortController();
      globalThis.fixture.providerGenerate=async()=>{
        calls++;
        if(kind==='auth')throw Object.assign(new Error('HTTP 401'),{code:'PROVIDER_HTTP_AUTH_REJECTED'});
        if(kind==='cancel'){controller.abort();return '   ';}
        if(kind==='native-blank')throw Object.assign(new Error('blank'),{code:'PROVIDER_CONTENT_EMPTY'});
        return '   ';
      };
      await assert.rejects(f.companion.chat({text:'hi',character:'plana'},controller.signal),error=>kind==='cancel'?error.name==='AbortError':error.code===(kind==='auth'?'PROVIDER_HTTP_AUTH_REJECTED':'PROVIDER_CONTENT_EMPTY'));
      assert.equal(calls,kind==='blank'||kind==='native-blank'?2:1);
      assert.equal(f.performed.length,0);
    }
  }finally{globalThis.fetch=previous;}
});

test('DeepSeek retry still rejects invalid tools and never performs unvalidated output',async()=>{
  const previous=globalThis.fetch;globalThis.fetch=async()=>Response.json({systemPrompt:'角色设定'});
  const f=fixture();f.engine.settings.agentEnabled=false;f.companion.provider={...provider,model:'deepseek-flash'};
  let calls=0;globalThis.fixture.providerGenerate=async()=>{calls++;return JSON.stringify({reply:'老师。',speech:'先生。',tools:[{name:'arbitrary_shell',args:{command:'untrusted'}}]});};
  try{
    await assert.rejects(f.companion.rawChat({text:'hi',character:'plana',desktop:{round:0,budget:4,results:[],capabilities:[]}},new AbortController().signal));
    assert.equal(calls,2);assert.equal(f.performed.length,0);assert.equal(f.sent.length,0);
  }finally{globalThis.fetch=previous;}
});
test('denying a read prevents vision capture and continuing conversation has no stale private data',async()=>{
 const f=fixture();let reads=0,captures=0;globalThis.fixture.desktopContext=async()=>{reads++;throw Error('用户未授权');};globalThis.fixture.captureWindow=async()=>{captures++;return frame;};
 f.companion.memory=[{content:{at:Date.now(),text:'old-private-text'}}];
 await f.companion.chat({text:'你好',character:'plana'},new AbortController().signal);
 assert.equal(reads,1);assert.equal(captures,0);assert.equal(f.sent[0].desktop.observation,undefined);assert.equal(f.sent[0].desktop.previousObservations,undefined);
 await f.companion.context(true);assert.equal(reads,1);
});
test('remembered chat confirmation does not bypass the ordinary screenshot confirmation',async()=>{
 const f=fixture(),reads=[],screenshots=[];
 f.engine.settings.rememberChatAwarenessConsent=true;
 globalThis.fixture.desktopContext=async(...args)=>{reads.push(args);return windowSample;};
 globalThis.fixture.captureWindow=async(...args)=>{screenshots.push(args);throw Error('用户未授权');};
 await f.companion.chat({text:'窗口里有什么？',character:'plana'},new AbortController().signal);
 assert.deepEqual(reads,[[true,false,true]]);
 assert.deepEqual(screenshots,[[false,true]]);
 assert.equal(f.generated.length,0);
 assert.equal(f.sent[0].desktop.observation.title,windowSample.title);
 assert.equal(f.sent[0].desktop.results[0].data.source,'vision-status');
});
test('screen captures pass their authorized destination and remembered flag only to vision upload',async()=>{
 const f=fixture(),calls=[],captures=[];
 const destination='https://vision.fixture/v1/chat/completions';
 globalThis.fixture.captureWindow=async(...args)=>{
  captures.push(args);return {...frame,visionDestination:destination,rememberedVisionConsent:true};
 };
 const generate=globalThis.fixture.providerGenerate;
 globalThis.fixture.providerGenerate=async(...args)=>{calls.push(args);return generate(...args);};
 await f.companion.chat({text:'看看当前窗口',character:'plana'},new AbortController().signal);
 assert.deepEqual(captures,[[false,true]]);
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].slice(2),[true,destination,true]);
 assert.ok(!JSON.stringify(f.sent).includes(destination));
 assert.ok(!JSON.stringify(f.sent).includes('data:image'));
});
test('revoking the remembered vision scope while capture is pending prevents upload',async()=>{
 const f=fixture();let release;
 f.engine.settings.rememberChatVisionEndpoint='https://vision.fixture/v1/chat/completions';
 globalThis.fixture.captureWindow=()=>new Promise(resolve=>release=resolve);
 const pending=f.companion.chat({text:'看看当前窗口',character:'plana'},new AbortController().signal);
 while(!release)await new Promise(resolve=>setImmediate(resolve));
 const previous={...f.engine.settings};
 f.engine.settings.rememberChatVisionEndpoint='';f.companion.settingsChanged(previous);
 release({...frame,visionDestination:previous.rememberChatVisionEndpoint,rememberedVisionConsent:true});
 await pending;
 assert.equal(f.generated.length,0);
});
test('explicit window tool stays on the regular authorization path even with remembered chat consent',async()=>{
 const f=fixture(),reads=[];
 Object.assign(f.engine.settings,{rememberChatAwarenessConsent:true,visionEnabled:false});
 globalThis.fixture.desktopContext=async(...args)=>{reads.push(args);return windowSample;};
 globalThis.fixture.request=async(route,body)=>body.desktop.round===0?{tools:[{name:'current_context',args:{}}]}:{reply:'我看到了。',tools:[]};
 const result=await f.companion.chat({text:'请看当前窗口',character:'plana'},new AbortController().signal);
 assert.equal(result.reply,'我看到了。');
 assert.deepEqual(reads,[[true,false,true],[true,false,false]]);
});
test('background proactive chat neither reads windows nor reuses earlier private observations',async()=>{
 const f=fixture();let reads=0;globalThis.fixture.desktopContext=async()=>{reads++;return windowSample;};f.companion.memory=[{content:{at:Date.now(),text:'private'}}];
 await f.companion.chat({text:'主动判断',character:'plana'},new AbortController().signal,true);
 assert.equal(reads,0);assert.equal(f.generated.length,0);assert.equal(f.sent[0].desktop.observation,undefined);assert.equal(f.sent[0].desktop.previousObservations,undefined);assert.deepEqual(f.sent[0].desktop.capabilities,['time']);
});

test('scoped background permission supplies real vision without granting general tools',async()=>{
 const f=fixture(),reads=[],captures=[];f.engine.settings.backgroundAwareness=true;f.engine.settings.rememberChatAwarenessConsent=true;
 globalThis.fixture.desktopContext=async(...args)=>{reads.push(args);return windowSample;};
 globalThis.fixture.captureWindow=async(...args)=>{captures.push(args);return frame;};
 await f.companion.chat({text:'主动判断',character:'plana'},new AbortController().signal,true);
 assert.equal(f.snapshot.sessionAutoApprove,undefined);
 assert.deepEqual(reads,[[true,true,false]]);assert.deepEqual(captures,[[true,false]]);
 assert.deepEqual(f.sent[0].desktop.capabilities,['time','current_context']);
 assert.equal(f.sent[0].desktop.results[0].data.visual.summary.scene,'文档编辑器');
});

test('revoking scoped background permission aborts pending visual upload',async()=>{
 const f=fixture();f.engine.settings.backgroundAwareness=true;let release;
 globalThis.fixture.captureWindow=()=>new Promise(resolve=>release=resolve);
 const pending=f.companion.chat({text:'主动判断',character:'plana'},new AbortController().signal,true);
 while(!release)await new Promise(resolve=>setImmediate(resolve));
 const previous={...f.engine.settings};f.engine.settings.backgroundAwareness=false;f.companion.settingsChanged(previous);release(frame);
 await assert.rejects(pending,{name:'AbortError'});assert.equal(f.generated.length,0);assert.equal(f.sent.length,0);
});

test('live mode continues ambient initiative during idle gaps and yields to fresh danmaku',async()=>{
 const f=fixture();let time=Date.now();
 Object.assign(f.engine.settings,{backgroundAwareness:true,proactiveEnabled:true,visionEnabled:false,liveProbability:100,liveInterval:1,proactiveInterval:15,proactiveCooldown:60});
 const modules=f.engine.modules;f.engine.modules=async n=>n==='proactive-controller'?{createProactiveController:options=>createProactiveController({...options,now:()=>time})}:modules(n);
 globalThis.fixture.desktopContext=async()=>({...windowSample,at:time});
 globalThis.fixture.liveCommand=async()=>({running:true,room:'30099068',messages:[]});
 globalThis.fixture.request=async(_route,body)=>{f.sent.push(structuredClone(body));return {quiet:false,reply:'注意到一个新线索。',tools:[]};};
 try{
  await f.companion.start();await f.companion.startLive('30099068');
  await f.companion.tick();time+=21000;f.companion.lastSample=0;await f.companion.tick();
  assert.equal(f.performed.length,1);assert.equal(f.sent[0].desktop.proactive,true);
  f.listeners.get('live-messages')();await new Promise(resolve=>setImmediate(resolve));
  time+=121000;f.companion.lastSample=0;await f.companion.tick();
  assert.equal(f.performed.length,1);assert.match(f.snapshot.awareness.reason,/弹幕/);
  assert.equal(f.companion.resting,false);
 }finally{f.companion.dispose();}
});

test('one quiet ambient decision keeps observing and can speak on the next assessment',async()=>{
 const f=fixture();let time=Date.now(),quiet=true;
 Object.assign(f.engine.settings,{backgroundAwareness:true,proactiveEnabled:true,visionEnabled:false,proactiveInterval:15,proactiveCooldown:60});
 const modules=f.engine.modules;f.engine.modules=async n=>n==='proactive-controller'?{createProactiveController:options=>createProactiveController({...options,now:()=>time})}:modules(n);
 globalThis.fixture.desktopContext=async()=>({...windowSample,at:time});
 globalThis.fixture.request=async()=>({quiet,reply:quiet?'':'现在可以聊聊。',tools:[]});
 try{
  await f.companion.start();await f.companion.tick();time+=21000;f.companion.lastSample=0;await f.companion.tick();
  assert.equal(f.companion.resting,false);assert.equal(f.performed.length,0);
  quiet=false;time+=21000;f.companion.lastSample=0;await f.companion.tick();
  assert.equal(f.performed.length,1);assert.equal(f.companion.resting,false);
 }finally{f.companion.dispose();}
});

test('slow model inference revalidates the window before delivery rather than expiring every reply',async()=>{
 const f=fixture();let time=Date.now(),title='Document';
 Object.assign(f.engine.settings,{backgroundAwareness:true,proactiveEnabled:true,visionEnabled:false,proactiveInterval:15,proactiveCooldown:60});
 const modules=f.engine.modules;f.engine.modules=async n=>n==='proactive-controller'?{createProactiveController:options=>createProactiveController({...options,now:()=>time})}:modules(n);
 globalThis.fixture.desktopContext=async()=>({...windowSample,title,at:time});
 globalThis.fixture.request=async()=>{time+=40000;return {quiet:false,reply:'看到了一个可以讨论的地方。',tools:[]};};
 try{
  await f.companion.start();await f.companion.tick();time+=21000;f.companion.lastSample=0;await f.companion.tick();
  assert.equal(f.performed.length,1);assert.equal(f.snapshot.awareness.spoken,1);
  assert(f.diagnostics.some(d=>d.event==='initiative_delivered'));
  time+=121000;f.companion.lastSample=0;
  globalThis.fixture.request=async()=>{time+=40000;title='Changed window';return {quiet:false,reply:'这条旧窗口回复应当丢弃。',tools:[]};};
  await f.companion.tick();
  assert.equal(f.performed.length,1);assert.match(f.snapshot.awareness.lastOutcome,/场景已变化/);
 }finally{f.companion.dispose();}
});

test('ambient quiet after the idle interval enters Q mode during live and keeps observing until speech wakes it',async()=>{
 const f=fixture(),events=[];let time=Date.now(),quiet=true,reads=0;
 Object.assign(f.engine.settings,{backgroundAwareness:true,proactiveEnabled:true,visionEnabled:false,proactiveInterval:15,proactiveCooldown:60,liveProbability:100,liveInterval:1});
 const modules=f.engine.modules;f.engine.modules=async n=>n==='proactive-controller'?{createProactiveController:options=>createProactiveController({...options,now:()=>time})}:modules(n);
 globalThis.fixture.desktopContext=async()=>{reads++;return {...windowSample,at:time};};
 globalThis.fixture.emit=async(name,value)=>events.push({name,value});
 globalThis.fixture.liveCommand=async()=>({running:true,room:'30099068',messages:[]});
 globalThis.fixture.request=async()=>({quiet,reply:quiet?'':'老师，我注意到了新的内容。',tools:[]});
 try{
  await f.companion.start();await f.companion.startLive('30099068');
  f.companion.idleAt=0;f.companion.restAfter=0;
  await f.companion.tick();time+=21000;f.companion.lastSample=0;await f.companion.tick();
  assert.equal(f.companion.resting,true);assert(events.some(e=>e.name==='character-standby'&&e.value.active));
  const before=reads;quiet=false;time+=21000;f.companion.lastSample=0;await f.companion.tick();
  assert(reads>before);assert.equal(f.performed.length,1);assert.equal(f.companion.resting,false);
  assert(events.some(e=>e.name==='character-standby'&&!e.value.active));assert(f.companion.liveStatus.enabled);
 }finally{f.companion.dispose();}
});
test('custom speech goes straight to its separate provider',async()=>{
 const f=fixture();f.companion.speechProvider={...provider,model:'speech-fixture'};
 assert.deepEqual(await f.companion.speech('先生。',new AbortController().signal),{audio:'local-wave'});assert.equal(f.sent.length,0);
});


test('only Fish Audio receives the structured speech emotion',async()=>{
 const f=fixture(),calls=[],signal=new AbortController().signal;
 globalThis.fixture.speechGenerate=async(...args)=>{calls.push(args);return {audio:'local-wave'};};
 for(const speechMode of ['fish-audio','openai','gpt-sovits','plana']){
  f.companion.speechProvider={...provider,model:'speech-fixture',speechMode};
  await f.companion.speech('先生。',signal,'happy');
 }
 assert.deepEqual(calls.map(args=>[args[0],args[2]]),[['先生。','happy'],['先生。',undefined],['先生。',undefined],['先生。',undefined]]);
 f.companion.speechProvider={channel:'cloud'};
 await f.companion.speech('先生。',signal,'happy');
 assert.deepEqual(f.sent,[{text:'先生。'}]);
});

test('vision retries next conversation after a transient failure without waiting for interval',async()=>{
 const f=fixture();const original=globalThis.fixture.providerGenerate;let attempts=0;
 globalThis.fixture.providerGenerate=async(...args)=>{if(++attempts===1)throw Error('HTTP 503');return original(...args);};
 await f.companion.chat({text:'你好',character:'plana'},new AbortController().signal);
 await f.companion.chat({text:'继续',character:'plana'},new AbortController().signal);
 assert.equal(attempts,2);assert.equal(f.sent[1].desktop.results[0].data.visual.summary.scene,'文档编辑器');
});

test('a question about the screen refreshes an otherwise valid cached frame',async()=>{
 const f=fixture();let captures=0;
 globalThis.fixture.captureWindow=async()=>({...frame,digest:String(++captures),at:Date.now()});
 await f.companion.chat({text:'你好',character:'plana'},new AbortController().signal);
 await f.companion.chat({text:'你看见什么了？',character:'plana'},new AbortController().signal);
 assert.equal(captures,2);assert.equal(f.generated.length,2);
});

test('session consent enables proactive perception and closing it clears cached observations',async()=>{
 const f=fixture();f.snapshot.sessionAutoApprove=true;
 await f.companion.chat({text:'主动判断',character:'plana'},new AbortController().signal,true);
 assert.equal(f.generated.length,1);assert.equal(f.sent[0].desktop.observation.app,windowSample.app);assert.ok(f.sent[0].desktop.results[0].data.visual);assert.deepEqual(f.sent[0].desktop.capabilities,['time','current_context','system_info']);
 f.companion.permissionsChanged(false);f.snapshot.sessionAutoApprove=false;
 assert.equal(f.companion.observation,null);assert.equal(f.companion.visionCache,undefined);assert.deepEqual(f.companion.memory,[]);
 await f.companion.chat({text:'再判断',character:'plana'},new AbortController().signal,true);
 assert.equal(f.generated.length,1);assert.equal(f.sent[1].desktop.observation,undefined);assert.deepEqual(f.sent[1].desktop.capabilities,['time']);
});
test('revoking session consent while proactive screenshot is pending prevents its upload',async()=>{
 const f=fixture();f.snapshot.sessionAutoApprove=true;let release;
 globalThis.fixture.captureWindow=()=>new Promise(resolve=>release=resolve);
 const pending=f.companion.chat({text:'主动判断',character:'plana'},new AbortController().signal,true);
 while(!release)await new Promise(resolve=>setImmediate(resolve));
 f.snapshot.sessionAutoApprove=false;f.companion.permissionsChanged(false);release(frame);
 await assert.rejects(pending,{name:'AbortError'});assert.equal(f.generated.length,0);assert.equal(f.sent.length,0);
});

test('revoking consent discards a pending background text read',async()=>{
 const f=fixture();f.snapshot.sessionAutoApprove=true;let release;
 globalThis.fixture.desktopContext=()=>new Promise(resolve=>release=resolve);
 const pending=f.companion.context(true);
 f.snapshot.sessionAutoApprove=false;f.companion.permissionsChanged(false);release({...windowSample,content:{status:'readable',at:Date.now(),text:'private'}});
 assert.equal(await pending,null);assert.equal(f.companion.observation,null);assert.deepEqual(f.companion.memory,[]);
});

test('cloud Retry-After pauses both initiative and idle without extra model calls',async()=>{
 const f=fixture();f.companion.presence={available:true,fullscreen:false,idleSeconds:0};f.companion.idleAt=0;
 let calls=0;globalThis.fixture.request=async()=>{calls++;throw Object.assign(Error('rate limited'),{status:429,retryAfterSeconds:600});};
 await assert.rejects(f.companion.idle(),/rate limited/);assert.equal(calls,1);assert.match(f.companion.proactiveWait(),/60[01]/);
 f.companion.idleAt=0;await f.companion.idle();assert.equal(calls,1);assert.equal(f.snapshot.busy,false);
});


test('AI quiet decision enters local rest, preserves scheduled decisions, and wakes on explicit input',async()=>{
 const f=fixture(),events=[];globalThis.fixture.emit=async(name,value)=>events.push({name,value});
 f.companion.presence={available:true,fullscreen:false,idleSeconds:0};f.companion.idleAt=0;
 globalThis.fixture.request=async()=>({quiet:true,reply:'',tools:[]});
 await f.companion.idle();assert.equal(f.companion.resting,true);assert.ok(events.some(e=>e.name==='character-standby'&&e.value.active));
 let polls=0;globalThis.fixture.desktopPresence=async()=>{polls++;return {};};
 await f.companion.tick();assert.equal(polls,1);
 f.companion.userMessage('醒醒');assert.equal(f.companion.resting,false);assert.ok(f.companion.restAfter>Date.now());
 await f.companion.rest(true);assert.equal(f.companion.resting,false);
});

test('a late idle decision cannot undo a user wake',async()=>{
 const f=fixture();f.companion.presence={available:true,fullscreen:false,idleSeconds:0};f.companion.idleAt=0;
 let finish;globalThis.fixture.request=()=>new Promise(resolve=>finish=resolve);
 const pending=f.companion.idle();while(!finish)await new Promise(r=>setImmediate(r));
 f.companion.userMessage('你好');finish({quiet:true,reply:'',tools:[]});await pending;assert.equal(f.companion.resting,false);
});

test('wake event, disabling idle, and starting live restore the original pose',async()=>{
 const f=fixture();await f.companion.start();try{
  await f.companion.rest(true);assert.equal(f.companion.resting,true);f.listeners.get('character-wake')();assert.equal(f.companion.resting,false);
  f.companion.restAfter=0;await f.companion.rest(true);f.engine.settings.idleEnabled=false;f.companion.settingsChanged({idleEnabled:true});assert.equal(f.companion.resting,false);
  f.engine.settings.idleEnabled=true;f.companion.restAfter=0;await f.companion.rest(true);await f.companion.startLive();assert.equal(f.companion.resting,false);
 }finally{f.companion.dispose();}
});


test('local Q standby does not depend on model readiness, presence, retry, focus or AI pause',async()=>{
 const f=fixture(),events=[];globalThis.fixture.emit=async(name,value)=>events.push({name,value});
 Object.assign(f.engine.settings,{backgroundAwareness:true,proactiveEnabled:true});
 f.snapshot.ready=false;f.companion.restIdleAt=0;f.companion.proactiveRetryUntil=Date.now()+600000;
 f.companion.initiative={pausedUntil:Date.now()+600000};f.companion.presence={available:false,idleSeconds:1000,fullscreen:true};
 const previousFocus=document.hasFocus;document.hasFocus=()=>true;
 try{await f.companion.tick();assert.equal(f.companion.resting,true);assert.equal(f.sent.length,0);assert(events.some(e=>e.name==='character-standby'&&e.value.active));}
 finally{document.hasFocus=previousFocus;}
});

test('local Q standby runs even while an earlier network tick is still pending',async()=>{
 const f=fixture();f.companion.ticking=true;f.companion.restIdleAt=0;
 await f.companion.tick();assert.equal(f.companion.resting,true);assert.equal(f.sent.length,0);
});

test('local Q standby respects active conversation, draft, hidden character, setting and wake grace',async()=>{
 for(const block of ['busy','typing','characterTyping','hidden','disabled','wake','live']){
  const f=fixture();f.companion.restIdleAt=0;
  if(block==='busy')f.snapshot.busy=true;
  if(block==='typing')f.companion.typing=true;
  if(block==='characterTyping')f.companion.characterTyping=true;
  if(block==='hidden')f.companion.characterVisible=false;
  if(block==='disabled')f.engine.settings.idleEnabled=false;
  if(block==='wake')f.companion.restAfter=Date.now()+60000;
  if(block==='live'){f.companion.liveStatus.enabled=true;f.companion.lastLiveAt=Date.now();}
  await f.companion.restIfIdle();assert.equal(f.companion.resting,false,block);
 }
 const f=fixture();f.snapshot.busy=true;f.companion.restIdleAt=0;await f.companion.restIfIdle();f.snapshot.busy=false;
 await f.companion.restIfIdle();assert.equal(f.companion.resting,false,'fresh interval after speech');
 f.companion.restIdleAt=0;await f.companion.restIfIdle();assert.equal(f.companion.resting,true);
});

test('Q form still permits AI to speak after four unanswered replies and then restores full form',async()=>{
 const f=fixture();f.companion.presence={available:true,fullscreen:false,idleSeconds:0};
 globalThis.fixture.request=async()=>({quiet:false,reply:'又发现了新内容。',tools:[]});
 f.companion.restIdleAt=0;await f.companion.restIfIdle();assert.equal(f.companion.resting,true);
 for(let i=0;i<4;i++){f.companion.idleAt=0;await f.companion.idle();}
 assert.equal(f.performed.length,4);assert.equal(f.companion.resting,false);assert.equal(f.companion.unansweredIdle,4);
});

test('character input prevents standby and restarts the interval when the draft is cleared',async()=>{
 const f=fixture();await f.companion.start();
 try{
  f.listeners.get('character-input')({active:true});f.companion.restIdleAt=0;
  await f.companion.restIfIdle();assert.equal(f.companion.resting,false);
  f.listeners.get('character-input')({active:false});await f.companion.restIfIdle();assert.equal(f.companion.resting,false);
 }finally{f.companion.dispose();}
});
