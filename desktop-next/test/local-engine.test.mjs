import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';
import {emotionPatch} from '../../public/emotions.js';
import {Conversation} from '../../public/conversation.js';
import {callVolumeKey} from '../src/call-volume.ts';
globalThis.Audio=class{pause(){}};
const native='data:text/javascript,'+encodeURIComponent(`export const defaultSettings={subtitleSilentSeconds:6,subtitleTailSeconds:1};export const request=(...args)=>globalThis.engineFixture.request(...args);export const on=async()=>()=>{};export const emit=async()=>{};export const setSessionConsent=async enabled=>enabled;export const providerGenerate=(...args)=>globalThis.engineFixture.provider(...args);`);
const companion='data:text/javascript,'+encodeURIComponent(`export class Companion {provider={channel:'custom',ready:true,model:'local-test'};async start(){}permissionsChanged(){}wakeForReminder(){}speech(...args){return globalThis.engineFixture.speech(...args);}}`);
const source=await fs.readFile(new URL('../src/engine.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace("'./developer-trace'",JSON.stringify('data:text/javascript,export const traceEvent=()=>{};export const beginChain=()=>"fixture";export const endChain=()=>{};')).replace("'./diagnostics'",JSON.stringify('data:text/javascript,'+encodeURIComponent('export const recordDiagnostic=(...a)=>globalThis.engineFixture?.diagnostic?.(...a);export const recordError=()=>{};export const errorMetadata=()=>({category:"unknown"});'))).replace("'./native'",JSON.stringify(native)).replace("'./companion'",JSON.stringify(companion))
  .replace("'./call-volume'",JSON.stringify(new URL('../src/call-volume.ts',import.meta.url).href))
  .replace("'./reminder-context.ts'",JSON.stringify(new URL('../src/reminder-context.ts',import.meta.url).href))
  .replace("'./reminder-chat'",JSON.stringify(new URL('../src/reminder-chat.ts',import.meta.url).href)).replace("'./reminder-model.ts'",JSON.stringify(new URL('../src/reminder-model.ts',import.meta.url).href)).replace("'./reminders'",JSON.stringify(new URL('../src/reminders.ts',import.meta.url).href));
const {ChatEngine}=await import('data:text/javascript;base64,'+Buffer.from(compiled).toString('base64'));

test('engine keeps pipeline correlation and counts without retaining model content',()=>{
 const records=[];globalThis.engineFixture={diagnostic:(...args)=>records.push(args)};
 const engine=new ChatEngine();engine.diagnostic('text_request',{traceId:'abc123',service:'text',channel:'custom',visualIncluded:true,promptVerified:true,visualCount:1,promptChars:4000,summary:'private summary',messages:['private text'],error:new Error('private upstream text')});
 assert.equal(records[0][2].traceId,'abc123');assert.equal(records[0][2].promptVerified,true);assert.equal(records[0][2].visualCount,1);
 assert.ok(!JSON.stringify(records).includes('private'));assert.ok(!engine.diagnostics().includes('private'));
});
test('configured custom channel boots and controls expressions without cloud config or SSE',async()=>{
 const requests=[];globalThis.engineFixture={request:async(route,body)=>{requests.push({route,body});if(!['/api/state','/api/control'].includes(route))throw Error('cloud unavailable');return {revision:requests.length,...body};}};
 const engine=new ChatEngine();engine.modules=async name=>({conversation:{Conversation:class{}},audio:{AudioDriver:class{}},'reply-lifetime':{ReplyLifetime:class{observe(){}}},'speech-performance':{SpeechMouth:class{}},emotions:{emotionPatch}}[name]);
 await engine.start();assert.equal(engine.read().ready,true);assert.equal(engine.read().error,'');assert.deepEqual(requests.map(r=>r.route),['/api/state']);
 await engine.pose({emotion:'happy',intensity:.3,halo:'surprised'});assert.equal(requests[1].body.expression,'15');assert.equal(requests[1].body.halo,'surprised');
});

test('session auto approval can be enabled, revoked and never revives an aborted request',async()=>{
 const engine=new ChatEngine();
 const controller=new AbortController();let pending=engine.approve('open_app','notepad',controller.signal);
 assert.ok(engine.read().approval);await engine.setSessionAutoApprove(true);assert.equal(await pending,true);assert.equal(engine.read().approval,undefined);
 assert.equal(await engine.approve('open_url','https://example.com',controller.signal),true);
 controller.abort();assert.equal(await engine.approve('open_app','notepad',controller.signal),false);
 await engine.setSessionAutoApprove(false);const next=new AbortController();pending=engine.approve('open_app','notepad',next.signal);assert.ok(engine.read().approval);next.abort();assert.equal(await pending,false);
 assert.equal(new ChatEngine().read().sessionAutoApprove,undefined);
});

test('reminder displays its caption and uses configured speech without starting a chat',async()=>{
 const calls=[];const engine=new ChatEngine();
 globalThis.engineFixture={request:async(route,body)=>{calls.push([route,body?.subtitle]);return {revision:calls.length,...body};},speech:async text=>{calls.push(['speech',text]);return {audio:'AA=='};}};
 engine.modules=async name=>({conversation:{Conversation:class{cancel(){}},startPlayback:async(_player,_signal,started)=>{calls.push(['play']);await started();}},audio:{AudioDriver:class{ensureContext(){} file(){} stop(){}}},'reply-lifetime':{ReplyLifetime:class{observe(){} cancel(){} audioEnded(){} expectAudio(){} audioStarted(){} refreshSubtitle(){}}},'speech-performance':{SpeechMouth:class{reset(){}}}}[name]);
 await engine.start();await engine.remind('喝水','お水を飲みましょう。');
 assert.deepEqual(calls,[['/api/state',undefined],['speech','お水を飲みましょう。'],['play'],['/api/control','喝水']]);
 assert.deepEqual(engine.read().messages,[]);assert.equal(engine.read().busy,false);
 calls.length=0;await engine.remind('学习');assert.deepEqual(calls,[['/api/control','学习']]);
 calls.length=0;globalThis.engineFixture.speech=async()=>{assert.deepEqual(calls,[]);throw Error('TTS offline');};
 await assert.rejects(engine.remind('晚餐','先生、夕食です。'),/offline/);
 assert.deepEqual(calls,[['/api/control','晚餐']]);assert.equal(engine.read().busy,false);
 });

test('without a ready model a natural reminder is not saved or falsely confirmed',async()=>{
 const storage=new Map();globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
 const e=new ChatEngine();e.services.cancel=()=>{};e.services.userMessage=()=>{};
 assert.equal(e.canSend('十分钟后提醒我喝水'),true);
 await e.send('十分钟后提醒我喝水');
 assert.ok(!storage.has('plana-reminders-v1'));assert.match(e.read().messages.at(-1).text,/尚未创建/);
 delete globalThis.localStorage;
});
test('chat reminder creation, confirmation voice, generation at due, reuse, dismissal and failure recovery',async()=>{
 const storage=new Map();
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
 const engine=new ChatEngine();engine.services.cancel=()=>{};engine.services.userMessage=()=>{};
 const planCalls=[],dueCalls=[],confirmationCalls=[],tts=[],captions=[];
 const nap='午休开始了，三十分之后叫醒我',exam='准备读书了，两个小时之后提醒我休息';
 const wake={title:'小睡唤醒',meaning:{v:1,action:'老师小睡半小时后，轻声叫醒他',fallback:{reply:'老师，休息的时间到了。慢慢醒一醒吧。',speech:'先生、そろそろ起きる時間です。'}},confirmation:{reply:'老师，安心休息吧。半小时后我来叫您。',speech:'先生、ゆっくり休んでください。三十分後に声をかけます。'}};
 const rest={title:'读书后休息',meaning:{v:1,action:'老师读书两小时后，提醒他暂停复习休息',fallback:{reply:'老师，合上书歇一会儿吧。',speech:'先生、本を閉じてひと休みしましょう。'}},confirmation:{reply:'我记下了，老师。两小时后陪您歇一会儿。',speech:'先生、二時間後に休憩のお時間をお知らせします。'}};
 let modelMode='ok',aborted=false;
 engine.services.planReminder=async input=>{planCalls.push(input);if(modelMode==='down')throw Error('offline');return input.utterances.at(-1).includes('读书')?rest:wake;};
 engine.services.dueReminder=async(input,signal)=>{dueCalls.push(input);if(modelMode==='block')return await new Promise((_,reject)=>signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);}));if(modelMode==='down')throw Error('offline');
 return [{reply:'老师，约定的小睡结束了。该起来了。',speech:'先生、仮眠の時間が終わりました。'},{reply:'老师，慢慢睁开眼睛吧。',speech:'先生、そろそろ目を開けてください。'}];};
 engine.services.speech=async text=>{(engine.read().reminding?tts:confirmationCalls).push(text);return {audio:'AA=='};};
 globalThis.engineFixture={request:async(route,body)=>({revision:1,...body})};
 engine.modules=async name=>({conversation:{Conversation:class{histories={plana:[]};cancel(){this.controller?.abort();}},startPlayback:async(_a,signal,started)=>{signal.throwIfAborted();await started();}},audio:{AudioDriver:class{stop(){} ensureContext(){} file(){}}},'reply-lifetime':{ReplyLifetime:class{observe(){} cancel(){} audioEnded(){} audioStarted(){} refreshSubtitle(){}}},'speech-performance':{SpeechMouth:class{reset(){}}}}[name]);
 await engine.start();engine.settings={...engine.settings,chatVoice:true};
 const before=Date.now();await engine.send(nap);
 const proposal=engine.read().reminderProposal;
 assert.equal(proposal.title,wake.title);
 assert.ok(!storage.has('plana-reminders-v1'));assert.deepEqual(confirmationCalls,[]);
 assert.equal(engine.canSend('聊聊'),false);
 await Promise.all([proposal.resolve(true),proposal.resolve(true)]);
 let [row]=JSON.parse(storage.get('plana-reminders-v1')),at=+new Date(row.when);
 assert.ok(at-before>=1800000&&at-before<1803000);
 assert.equal(row.title,wake.title);assert.equal(row.meaning.action,wake.meaning.action);
 assert.equal(JSON.stringify(row).includes(nap),false);
 assert.deepEqual(planCalls[0].utterances,[nap]);
 assert.equal(engine.read().messages.at(-1).text,wake.confirmation.reply+'\n已设好 · '+row.when.replace('T',' '));
 assert.deepEqual(confirmationCalls,[wake.confirmation.speech]);
 await engine.send(exam);await engine.read().reminderProposal.resolve(true);
 const rows=JSON.parse(storage.get('plana-reminders-v1'));assert.equal(rows[1].title,rest.title);
 assert.ok((+new Date(rows[1].when)-before)>=7200000);
 assert.deepEqual(planCalls[1].utterances,[exam]);assert.equal(engine.read().messages.at(-1).text,rest.confirmation.reply+'\n已设好 · '+rows[1].when.replace('T',' '));
 engine.tickReminders(s=>captions.push(s),at);await engine.scheduledReminder;
 assert.equal(dueCalls.length,1);assert.equal(dueCalls[0].phase,'due');assert.equal(dueCalls[0].action,wake.meaning.action);assert.ok(!JSON.stringify(dueCalls[0]).includes(nap));
 assert.notEqual(captions[0],wake.confirmation.reply);assert.equal(captions[0],'老师，约定的小睡结束了。该起来了。');
 engine.tickReminders(s=>captions.push(s),at+30000);await engine.scheduledReminder;
 assert.equal(dueCalls.length,1);assert.equal(captions[1],'老师，慢慢睁开眼睛吧。');assert.equal(tts.length,2);
 engine.perform=async()=>{};await engine.send('收到');engine.tickReminders(s=>captions.push(s),at+60000);assert.equal(captions.length,2);
 assert.deepEqual(JSON.parse(storage.get('plana-reminders-v1')).map(r=>r.title),[rest.title]);
 // A delayed due model request is cancelled before it can show a late utterance.
 modelMode='block';const examAt=+new Date(rows[1].when);engine.tickReminders(s=>captions.push(s),examAt);await new Promise(setImmediate);
 assert.equal(engine.read().reminding,true);assert.ok(engine.canSend('我在'));await engine.send('我在');assert.equal(aborted,true);
 assert.equal(captions.length,2);
 assert.equal(JSON.parse(storage.get('plana-reminders-v1'))[0].delivery.shownSlot,-1);
 modelMode='down';engine.tickReminders(s=>captions.push(s),examAt+1000);await engine.scheduledReminder;
 assert.equal(captions[2],rest.meaning.fallback.reply);
 await engine.send('收到');
 engine.tickReminders(s=>captions.push(s),examAt+32000);assert.equal(captions.length,3);
 // Never claim a write if model output or storage fails.
 modelMode='down';await engine.send('明早七点提醒我开会');assert.match(engine.read().messages.at(-1).text,/尚未创建/);
 assert.equal(JSON.parse(storage.get('plana-reminders-v1')).length,0);
 delete globalThis.localStorage;
});

for(const blocked of ['speech','subtitle'])test(`ordinary chat during the first ${blocked} request cannot acknowledge an unseen reminder`,async t=>{
 const storage=new Map(),key='plana-reminders-v1',captions=[],chats=[];
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
 t.after(()=>{delete globalThis.localStorage;});
 let now=+new Date('2030-04-10T10:00:00'),aborted=false;
 t.mock.method(Date,'now',()=>now);
 const hold=signal=>new Promise((_,reject)=>signal.addEventListener('abort',()=>{aborted=true;reject(signal.reason);},{once:true}));
 const reminder={id:'unseen',title:'取快递',kind:'auto',when:'2030-04-10T10:00',daily:false,voice:blocked==='speech',last:0,custom:'老师，该取快递了。'};
 storage.set(key,JSON.stringify([reminder]));
 const e=new ChatEngine();
 e.services.cancel=()=>{};e.services.userMessage=()=>{};
 e.services.chat=async body=>{chats.push(body.text);return {reply:'好。'};};
 e.services.speech=async(_text,signal)=>!aborted?hold(signal):{audio:'AA=='};
 globalThis.engineFixture={request:async(_route,body,signal)=>{
  if(blocked==='subtitle'&&body?.subtitle===reminder.custom&&!aborted)return hold(signal);
  return {revision:1,...body};
 }};
 e.modules=async name=>({conversation:{Conversation,startPlayback:async(_p,signal,onStarted)=>{signal.throwIfAborted();await onStarted();}},
  audio:{AudioDriver:class{ensureContext(){} file(){} stop(){}}},emotions:{emotionPatch},
  'reply-lifetime':{ReplyLifetime:class{observe(){} cancel(){} audioEnded(){} audioStarted(){} refreshSubtitle(){}}},
  'speech-performance':{SpeechMouth:class{reset(){}}}}[name]);
 e.settings={...e.settings,chatVoice:false};
 await e.start();
 if(blocked==='subtitle')e.update({ready:false});
 const tick=()=>e.tickReminders(c=>captions.push(c));
 tick();await new Promise(setImmediate);
 assert.equal(e.read().reminding,true);
 now+=1000;tick(); // a timer tick while delivery is in flight
 await e.send('你好');
 assert.equal(aborted,true);assert.deepEqual(captions,[]);
 assert.equal(e.read().messages.some(m=>m.kind==='reminder'),false);
 if(blocked==='speech')assert.deepEqual(chats,['你好']);
 else assert.doesNotMatch(e.read().messages.at(-1).text,/已停止/);
 assert.equal(JSON.parse(storage.get(key))[0].delivery.shownSlot,-1);
 now+=1000;tick();await e.scheduledReminder;
 assert.deepEqual(captions,[reminder.custom]);
 assert.equal(e.read().messages.filter(m=>m.kind==='reminder').length,1);
 assert.equal(JSON.parse(storage.get(key))[0].delivery.shownAt,now);
 await e.send('收到');
 assert.deepEqual(JSON.parse(storage.get(key)),[]);
 now+=30000;tick();await e.scheduledReminder;assert.equal(captions.length,1);
});

test('implicit requests are bounded, confirmation stays exclusive, stale or cancelled proposals never write or speak',async()=>{
 const storage=new Map(),seen=[],plans=[],spoken=[],ordinary=[];
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
 globalThis.engineFixture={provider:async params=>{
   const input=JSON.parse(params.messages.at(-1).content);seen.push(input);
   return JSON.stringify({remind:input.text.includes('别让我忘')});
 }};
 const e=new ChatEngine();
 e.services.cancel=()=>{};e.services.userMessage=()=>{};
 e.conversation={histories:{plana:[]},cancel(){},clear(){}};
 e.update({ready:true,sessionAutoApprove:true});
 e.perform=async text=>ordinary.push(text);
 e.playReminderLine=async line=>spoken.push(line);
 e.services.planReminder=async input=>{
   plans.push(input);
   return {title:'喝水',meaning:{v:1,action:'喝水'},confirmation:{reply:'老师，我记下啦。',speech:'はい。'}};
 };
 try{
  await e.send('你好');assert.equal(seen.length,0);
  await e.send('今晚八点我要开会');assert.equal(seen.length,1);assert.equal(plans.length,0);
  assert.deepEqual(ordinary,['你好','今晚八点我要开会']);
  await e.send('明早七点喝水，别让我忘了');
  const first=e.read().reminderProposal;
  assert.ok(first.when.endsWith('T07:00'));assert.equal(first.daily,false);
  assert.equal(seen.length,2);assert.deepEqual(Object.keys(seen[1]).sort(),['phase','text']);
  assert.equal(e.read().busy,false);
  assert.ok(!storage.has('plana-reminders-v1'));assert.equal(spoken.length,0);
  await first.resolve(false);await first.resolve(true);
  assert.equal(e.read().reminderProposal,undefined);assert.match(e.read().messages.at(-1).text,/没有创建/);
  await e.send('十分钟后提醒我');await e.send('不用提醒我了');
  assert.equal(e.read().reminderProposal,undefined);assert.match(e.read().messages.at(-1).text,/没有创建/);
  await e.send('十分钟后提醒我');await e.send('提醒我喝水');
  assert.deepEqual(plans.at(-1).utterances,['十分钟后提醒我','提醒我喝水']);
  assert.equal(seen.length,2);
  const second=e.read().reminderProposal;
  const original=Date.now;
  try{Date.now=()=>+new Date(second.when)+1;await second.resolve(true);}finally{Date.now=original;}
  assert.match(e.read().messages.at(-1).text,/时间已过/);
  await e.send('每天七点提醒我喝水');const stale=e.read().reminderProposal;e.clear();await stale.resolve(true);
  assert.ok(!storage.has('plana-reminders-v1'));assert.equal(spoken.length,0);
  await e.send('明天提醒我晚上八点喝水');
  const current=e.read().reminderProposal;
  assert.ok(current.when.endsWith('T20:00'));
  globalThis.localStorage.setItem=()=>{throw Error('write failed');};
  await current.resolve(true);assert.match(e.read().messages.at(-1).text,/没有保存成功/);
  assert.equal(spoken.length,0);
  e.services.provider.channel='cloud';
  await e.send('明天七点提醒我喝水');assert.match(e.read().messages.at(-1).text,/自定义文字模型/);
  assert.equal(e.read().reminderProposal,undefined);
 }finally{delete globalThis.localStorage;}
});

test('a manual task can be dismissed between repeats without a text connection or any speech request',async()=>{
 const storage=new Map(),key='plana-reminders-v1',at=Date.now();
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
 const e=new ChatEngine(),captions=[];
 e.services.cancel=()=>{};e.services.userMessage=()=>{};
 e.conversation={cancel(){this.controller?.abort();}};
 e.audio={stop(){}};e.pose=async()=>{};
 e.services.speech=()=>assert.fail('manual text-only task must not use speech');
 try{
  storage.set(key,JSON.stringify([{id:'manual',title:'取快递',custom:'',kind:'auto',when:'2026-01-01T08:00',dueAt:at,voice:false,daily:false,last:0}]));
  e.tickReminders(s=>captions.push(s),at);await e.scheduledReminder;
  assert.equal(captions.length,1);assert.match(captions[0],/取快递/);
  assert.equal(e.read().ready,false);assert.equal(e.reminderActive,true);assert.ok(e.canSend('收到'));
  await e.send('收到');assert.equal(e.reminderActive,false);
  assert.deepEqual(JSON.parse(storage.get(key)),[]);
  e.tickReminders(s=>captions.push(s),at+30000);assert.equal(captions.length,1);
 }finally{delete globalThis.localStorage;}
});

test('chat uses the original submission time and stamps each reply when it arrives',async t=>{
  let now=10_000;
  t.mock.method(Date,'now',()=>now);
  globalThis.engineFixture={request:async()=>({revision:1})};
  const engine=new ChatEngine();
  engine.modules=async name=>({
    conversation:{Conversation},audio:{AudioDriver:class{stop(){}}},
    'reply-lifetime':{ReplyLifetime:class{observe(){}cancel(){}audioEnded(){}}},
    'speech-performance':{SpeechMouth:class{reset(){}}}
  }[name]);
  engine.pose=async()=>{};
  engine.services.chat=async()=>{now+=5_000;return {reply:'收到。'};};
  await engine.start();
  await engine.perform('你好',true,false,{submittedAt:1_000});
  await engine.perform('你好',true,false);
  assert.deepEqual(engine.read().messages.map(({role,at})=>[role,at]),[
    ['user',1_000],['assistant',15_000],['user',15_000],['assistant',20_000]
  ]);
  assert.deepEqual(engine.history()[0],{role:'user',content:'你好'});
});

test('real scheduled subtitle reaches chat once; reopening before next tick restores only the reminder and stops repeats on reply',async t=>{
 const store=new Map(),requests=[],shown=[];
 const key='plana-reminders-v1',local='plana-reminder-deliveries-v1';
 const original=Date.now;
 let now=+new Date('2030-04-10T10:15:45');
 Date.now=()=>now;
 globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 t.after(()=>{Date.now=original;delete globalThis.localStorage;});
 globalThis.engineFixture={request:async(_route,body)=>({revision:1,...body})};
 const title='整理书架',custom='老师，到整理图书的时间了。';
 const row={id:'test-schedule',title,custom,kind:'study',when:'2030-04-10T10:15:00',daily:false,voice:false,last:0};
 store.set(key,JSON.stringify([row]));
 const boot=async (agentEnabled=false)=>{
  const e=new ChatEngine();
  e.modules=async name=>({conversation:{Conversation},audio:{AudioDriver:class{stop(){} dispose(){}}},'reply-lifetime':{ReplyLifetime:class{observe(){} cancel(){} audioEnded(){} refreshSubtitle(){}}},'speech-performance':{SpeechMouth:class{reset(){}}},emotions:{emotionPatch}}[name]);
  e.services.cancel=()=>{};e.services.userMessage=()=>{};e.services.dispose=()=>{};
  e.services.chat=async body=>{requests.push({via:'chat',body});return {reply:'测试回复',speech:'はい。'};};
  e.services.rawChat=async body=>{requests.push({via:'raw',body});return {reply:'测试回复',speech:'はい。'};};
  e.settings={...e.settings,chatVoice:false,agentEnabled};
  await e.start();return e;
 };
 const e=await boot();
 const tick=async engine=>{engine.tickReminders(c=>shown.push(c));await engine.scheduledReminder;};
 assert.deepEqual(e.read().messages,[]);
 await tick(e);
 const [m]=e.read().messages;
 assert.equal(m.kind,'reminder');assert.equal(m.role,'assistant');assert.equal(m.text,custom);assert.equal(m.at,now);
 assert.deepEqual(e.history(),[]);assert.equal(requests.length,0);
 now+=30000;await tick(e);
 assert.deepEqual(shown,[custom,custom]);assert.deepEqual(e.read().messages,[m]);
 assert.equal(JSON.parse(store.get(local)).length,1);
 e.dispose();
 const saved=new Map(store);
 now+=90000;
 const reopened=await boot();
 assert.deepEqual(reopened.read().messages,[m]);
 await reopened.send('好的');
 assert.equal(requests.length,1);
 const {via,body}=requests[0];
 assert.equal(via,'chat');assert.equal(body.text,'好的');assert.equal(body.history.length,1);
 assert.equal(body.history[0].role,'assistant');
 for(const token of [title,custom,'10:15:45'])assert.ok(body.history[0].content.includes(token));
 assert.deepEqual(reopened.read().messages.map(x=>x.text),[custom,'好的','测试回复']);
 assert.equal(JSON.stringify(reopened.history()).includes(custom),false);
 assert.deepEqual(JSON.parse(store.get(key)),[]);
 now+=30000;await tick(reopened);assert.equal(shown.length,2);
 await reopened.send('好的');assert.equal(JSON.stringify(requests.at(-1)).includes(custom),false);
 reopened.clear();assert.deepEqual((await boot()).read().messages,[]);
 for(const [k,v] of saved)store.set(k,v);
 const other=await boot();await other.send('聊聊数学');
 assert.deepEqual(requests.at(-1).body.history,[]);
 await (await boot()).send('好的');assert.deepEqual(requests.at(-1).body.history,[]);
 for(const [k,v] of saved)store.set(k,v);
 const agent=await boot(true);
 await agent.send('刚才你提醒我做什么？');
 assert.equal(requests.at(-1).via,'raw');
 assert.equal(requests.at(-1).body.history.length,1);assert.equal(requests.at(-1).body.desktop,undefined);
 assert.equal(agent.read().reminderProposal,undefined);
 agent.clear();assert.equal(store.has(local),false);
});

test('an unanswered reminder frees chat at 60 seconds or when due; a delayed click cannot approve it',async t=>{
 const storage=new Map(),spoken=[];
 t.mock.timers.enable({apis:['Date','setTimeout'],now:+new Date(2030,3,10,12,0)});
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
 t.after(()=>{delete globalThis.localStorage;});
 globalThis.engineFixture={request:async()=>({})};
 const e=new ChatEngine();
 e.services.cancel=()=>{};e.services.userMessage=()=>{};e.services.dispose=()=>{};
 e.services.planReminder=async()=>({title:'喝水',meaning:{v:1,action:'喝水'},confirmation:{reply:'记下了。',speech:'はい。'}});
 e.conversation={histories:{plana:[]},cancel(){},clear(){}};
 e.settings={...e.settings,chatVoice:true};
 e.playReminderLine=async line=>spoken.push(line);
 e.update({ready:true,sessionAutoApprove:true});
 const ask=async(text='十分钟后提醒我喝水')=>{
  await e.send(text);const p=e.read().reminderProposal;assert.ok(p);return p;
 };
 const expired=()=>{
  assert.equal(e.read().reminderProposal,undefined);assert.ok(e.canSend('继续聊天'));
  assert.match(e.read().status,/确认时间已过/);assert.match(e.read().messages.at(-1).text,/没有创建/);
  assert.ok(!storage.has('plana-reminders-v1'));assert.deepEqual(spoken,[]);assert.deepEqual(e.history(),[]);
 };
 const first=await ask();
 t.mock.timers.tick(59999);assert.equal(e.read().reminderProposal,first);
 t.mock.timers.tick(1);expired();
 await first.resolve(true);expired();
 await ask('十秒后提醒我喝水');t.mock.timers.tick(10000);expired();

 // Background timers can be throttled: a click may arrive first after sleep.
 const late=await ask();
 t.mock.timers.setTime(Date.now()+60000);
 await late.resolve(true);expired();
 const replacement=await ask();
 t.mock.timers.tick(1);await late.resolve(true);assert.equal(e.read().reminderProposal,replacement);
 await replacement.resolve(false);assert.match(e.read().messages.at(-1).text,/没有创建/);
 for(const reset of ['clear','stopAndReset','dispose']){
  const stale=await ask();await e[reset]();
  const after=e.read();assert.equal(after.reminderProposal,undefined);
  t.mock.timers.tick(61000);await stale.resolve(true);assert.equal(e.read(),after);
 }
 assert.ok(!storage.has('plana-reminders-v1'));assert.deepEqual(spoken,[]);
});

test('past reminders and status questions stay in chat, even during a draft or with a positive classifier',async t=>{
 const e=new ChatEngine(),normal=[],classifications=[];
 globalThis.engineFixture={provider:async p=>{classifications.push(p);return '{"remind":true}';}};
 e.services.cancel=()=>{};e.services.userMessage=()=>{};
 e.conversation={cancel(){},clear(){}};
 e.perform=async text=>normal.push(text);
 e.update({ready:true});
 t.after(()=>e.clear());
 for(const channel of ['custom','cloud']){
  e.services.provider.channel=channel;
  for(const text of ['你好','你为什么叫我老师？','你刚刚叫我起床了吗？','我昨天说了明早八点提醒我，这条建好了吗？','明天七点提醒我喝水这个任务已经设好了吗？','把「明天八点提醒我喝水」翻译成日语']){
   await e.send(text);assert.equal(normal.at(-1),text);assert.equal(e.read().reminderProposal,undefined);
  }
  await e.send('十分钟后提醒我');assert.match(e.read().messages.at(-1).text,/做什么/);
  await e.send('你刚刚叫我起床了吗？');assert.equal(normal.at(-1),'你刚刚叫我起床了吗？');
  await e.send('喝水');assert.equal(normal.at(-1),'喝水');
 }
 assert.deepEqual(classifications,[]);
});

test('ambiguous keywords require a strict positive intent, not a model clock or a stray draft',async t=>{
 const input='你每天七点都会叫我起床吗？';
 const plans=[],seen=[],ordinary=[],storage=new Map(),spoken=[];
 t.mock.timers.enable({apis:['Date','setTimeout'],now:+new Date(2030,3,10,12,0)});
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)};
 const e=new ChatEngine();
 t.after(()=>{e.clear();delete globalThis.localStorage;});
 e.services.cancel=()=>{};e.services.userMessage=()=>{};
 e.conversation={histories:{plana:[{role:'assistant',content:'private history'}]},cancel(){},clear(){}};
 e.update({ready:true,sessionAutoApprove:true,awareness:{screen:'private screen'}});
 e.perform=async text=>ordinary.push(text);
 e.playReminderLine=async line=>spoken.push(line);
 e.services.planReminder=async p=>{plans.push(p);return {title:'起床',meaning:{v:1,action:'起床'},confirmation:{reply:'记下了。',speech:'はい。'}};};
 let model;
 globalThis.engineFixture={provider:async params=>{seen.push(params);return model();}};
 for(const answer of ['{"remind":false}','{"remind":true,"when":"09:30"}','{"remind":false,"remind":true}','invalid',null]){
  model=()=>{if(answer===null)throw Error('offline');return answer;};
  await e.send(input);
  assert.equal(ordinary.length,seen.length);assert.equal(ordinary.at(-1),input);
  assert.equal(e.read().reminderProposal,undefined);
 }
 const deadline=new AbortController();
 const timeout=t.mock.method(AbortSignal,'timeout',()=>deadline.signal);
 model=()=>new Promise(()=>{});
 const waiting=e.send(input);deadline.abort();await waiting;timeout.mock.restore();
 assert.equal(ordinary.length,6);assert.equal(plans.length,0);
 e.services.provider.channel='cloud';await e.send(input);
 assert.equal(ordinary.length,7);assert.equal(seen.length,6);
 e.services.provider.channel='custom';
 await e.send('十分钟后提醒我');
 model=()=>' { "remind" : true } ';
 await e.send(input);
 for(const params of seen){
  assert.deepEqual(JSON.parse(params.messages.at(-1).content),{phase:'reminder_intent',text:input});
  assert.doesNotMatch(JSON.stringify(params),/private screen|private history/);
 }
 assert.equal(plans.length,1);
 assert.deepEqual(plans[0].utterances,[input]);assert.equal(plans[0].localWhen,'2030-04-11T07:00');
 const proposal=e.read().reminderProposal;
 assert.equal(proposal.daily,true);assert.equal(proposal.when,plans[0].localWhen);
 assert.ok(!storage.has('plana-reminders-v1'));assert.deepEqual(spoken,[]);
 await proposal.resolve(false);
 await e.send('你能不能明天八点叫我起床呀？');
 assert.equal(e.read().reminderProposal.when,'2030-04-11T08:00');assert.equal(seen.length,7);
 await e.read().reminderProposal.resolve(false);
 assert.ok(!storage.has('plana-reminders-v1'));assert.deepEqual(spoken,[]);
});

test('saved call output volume applies to playback but not ordinary chat or reminder speech',async t=>{
  const storage=new Map([[callVolumeKey,'36']]),routed=[],updates=[],routes=[];
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)
  }});
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'localStorage',original);
    else delete globalThis.localStorage;
  });
  globalThis.engineFixture={request:async(_route,body)=>({revision:1,...body})};
  const engine=new ChatEngine();
  engine.settings={...engine.settings,chatVoice:true};
  engine.services.cancel=()=>{};
  engine.services.dispose=()=>{};
  engine.services.touch=()=>{};
  engine.services.userMessage=()=>{};
  engine.services.rawChat=async args=>{routes.push(args.voiceCall?'call':'raw');return {reply:'はい、先生。',speech:'はい、先生。'};};
  engine.services.chat=async()=>{routes.push('chat');return {reply:'わかりました。',speech:'わかりました。'};};
  engine.services.speech=async()=>({audio:'AA=='});
  engine.pose=async()=>{};
  engine.modules=async name=>({
    conversation:{Conversation,startPlayback:async(_player,signal,started)=>{signal.throwIfAborted();await started();}},
    audio:{AudioDriver:class{
      ensureContext(){}
      stop(){}
      dispose(){}
      file(_player,volume){routed.push(volume?.());}
      setOutputLevel(level){updates.push(level);}
    }},
    'reply-lifetime':{ReplyLifetime:class{observe(){} cancel(){} audioEnded(){} audioStarted(){} expectAudio(){}}},
    'speech-performance':{SpeechMouth:class{reset(){}}}
  }[name]);
  t.after(()=>engine.dispose());
  await engine.start();
  assert.equal(engine.getCallOutputVolume(),36);
  assert.equal(await engine.sendCall('你好',new AbortController().signal),true,engine.read().error);
  assert.equal(engine.setCallOutputVolume(-10),false);
  assert.equal(engine.setCallOutputVolume(0),true);
  assert.equal(new ChatEngine().getCallOutputVolume(),0);
  assert.equal(await engine.sendCall('还能听见我吗',new AbortController().signal),true);
  await engine.send('今天学习什么？');
  await engine.remind('喝水','お水を飲みましょう。');
  assert.deepEqual(routes,['call','call','chat']);
  assert.deepEqual(routed,[.36,0,undefined,undefined]);
  assert.deepEqual(updates,[0]);
});
