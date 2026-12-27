import assert from 'node:assert/strict';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {CallDetector} from '../src/call-detection.ts';
import {CallSession} from '../src/call-session.ts';
import {openCallMic} from '../src/call-microphone.ts';

const tone=(ms=480,amp=.12)=>Float32Array.from({length:ms*16},(_,i)=>Math.sin(i*.095)*amp);
const silence=(ms=900)=>new Float32Array(ms*16);
function fixture(t,{asr,chat}={}){
  const observed=[],uploads=[],chats=[],mics=[],subscribers=new Set();
  const snap={messages:[],ready:true,busy:false,error:'',status:''};
  const update=patch=>{Object.assign(snap,patch);subscribers.forEach(f=>f());};
  const engine={
    mode:'chat',settings:{chatVoice:true},
    services:{
      provider:{channel:'custom',ready:true,url:'https://api.deepseek.com/v1',hasApiKey:true},
      speechProvider:{channel:'custom',ready:true,speechMode:'gpt-sovits'},
      touch(){}
    },
    read:()=>snap,subscribe(fn){subscribers.add(fn);return ()=>subscribers.delete(fn);},canSend:()=>true,
    async sendCall(text,signal){
      chats.push({text,signal});update({busy:true,status:'模型正在回复…'});
      try{
        await chat?.(signal,update);
        if(signal.aborted)return false;
        update({messages:[{id:chats.length,role:'assistant',text:'老师，早上好。'}],status:'正在说话…'});
        return true;
      }finally{update({busy:false});}
    }
  };
  const session=new CallSession(engine,async(signal,consume,lost)=>{
    const mic={enabled:false,signal,consume,lost,listen(value){this.enabled=value;}};
    mics.push(mic);
    return mic;
  },async(audio,signal)=>{uploads.push({audio,signal});return asr?asr(signal):'  你好  ';});
  session.subscribe(()=>observed.push(session.read().phase));
  const say=()=>{mics.at(-1).consume(tone());mics.at(-1).consume(silence());};
  t.after(()=>session.hangup());
  return {session,mics,say,observed,chats,uploads,engine,update,subscribers};
}

test('local VAD ignores silence, DC, soft noise and a keyboard tap',()=>{
  const vad=new CallDetector();
  for(const frame of [silence(),silence().fill(.1),tone(1000,.004),tone(100),silence()]){
    assert.equal(vad.feed(frame).pcm,undefined);
  }
  assert.equal(vad.feed(silence()).speech,false);
});

test('VAD tolerates a short hesitation, emits a single trimmed turn consistently at worklet and fallback packet sizes',()=>{
  for(const count of [128,1024]){
    const vad=new CallDetector(),results=[];
    for(const data of [silence(500),tone(400),silence(460),tone(500),silence(1000)]){
      for(let i=0;i<data.length;i+=count){
        const res=vad.feed(data.subarray(i,i+count));if(res.pcm)results.push(res.pcm);
      }
    }
    assert.equal(results.length,1);
    assert.equal(results[0].length,(160+400+460+500+220)*16);
  }
});
test('continuous long noise is discarded, not automatically uploaded',()=>{
  const vad=new CallDetector();
  const res=vad.feed(tone(55100));assert.equal(res.overrun,true);assert.equal(res.pcm,undefined);
  assert.equal(vad.feed(silence()).pcm,undefined);
});
test('no valid consent route => no microphone',async t=>{
  const {engine,session,mics,uploads}=fixture(t);
  engine.settings.chatVoice=false;session.start();assert.match(session.read().error,/语音回应/);
  engine.settings.chatVoice=true;engine.services.speechProvider.ready=false;session.start();assert.match(session.read().error,/本地语音/);
  engine.services.speechProvider.ready=true;engine.services.provider.url='https://fake.invalid';session.start();await delay(0);
  assert.match(session.read().error,/DeepSeek/);assert.equal(mics.length,0);assert.equal(uploads.length,0);
});
test('Fish Audio uses the existing call reply path without changing DeepSeek recognition requirements',async t=>{
  const {engine,session,mics}=fixture(t);
  engine.services.speechProvider.speechMode='fish-audio';
  session.start();await delay(0);assert.equal(session.read().active,true);assert.equal(mics.length,1);
});
test('one utterance sends one valid WAV; output is gated, then mic rearms for a second turn',async t=>{
  const {session,say,uploads,chats,mics,observed,subscribers}=fixture(t);
  session.start();session.start();await delay(0);assert.equal(mics.length,1);
  assert.equal(mics[0].enabled,true);mics[0].consume(silence(3000));assert.equal(uploads.length,0);
  say();say();assert.equal(mics[0].enabled,false);
  await delay(0);assert.equal(uploads.length,1);assert.equal(chats[0].text,'你好');
  const wav=Buffer.from(uploads[0].audio,'base64');
  assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.readUInt32LE(24),16000);
  assert.equal(session.read().reply,'老师，早上好。');assert.equal(session.read().transcript,'你好');
  assert.ok(['speaking','recognizing','replying','playing'].every(x=>observed.includes(x)));
  say();assert.equal(uploads.length,1);
  await delay(415);assert.equal(mics[0].enabled,true);
  say();await delay(0);assert.equal(chats.length,2);
  session.hangup();assert.equal(mics[0].signal.aborted,true);assert.equal(subscribers.size,0);assert.equal(session.read().active,false);
  assert.equal(session.read().reply,'');assert.equal(session.read().transcript,'');
});
test('manual end of speech uses the same audio and voice floors, and never emits a second turn',()=>{
  const vad=new CallDetector();
  for(const samples of [silence(),tone(1200,.003),tone(100),tone(220)]){
    vad.feed(samples);
    assert.equal(vad.flush(),undefined);
  }
  vad.feed(tone(375));
  const pcm=vad.flush();
  assert.equal(pcm?.length,375*16);
  assert.equal(vad.flush(),undefined);
  assert.equal(vad.feed(silence()).pcm,undefined);
});
test('mute discards quiet/too-short capture and suppresses buffered mic callbacks',async t=>{
  const {session,say,uploads,mics}=fixture(t);session.start();await delay(0);
  mics[0].consume(tone(100));assert.equal(session.read().phase,'speaking');
  session.toggleMute();say();assert.equal(session.read().phase,'muted');assert.equal(mics[0].enabled,false);
  session.toggleMute();await delay(410);mics[0].consume(silence());assert.equal(uploads.length,0);
  say();assert.equal(uploads.length,1);
});
test('mute just after a valid utterance finishes it before the endpoint pause, once only',async t=>{
  const asr=Promise.withResolvers();
  const {session,say,uploads,mics,chats}=fixture(t,{asr:()=>asr.promise});
  session.start();await delay(0);
  mics[0].consume(tone());mics[0].consume(silence(140));
  assert.equal(session.read().phase,'speaking');
  assert.equal(uploads.length,0);
  session.toggleMute();say();assert.equal(uploads.length,1);
  assert.equal(session.read().phase,'recognizing');assert.equal(session.read().muted,true);
  assert.equal(mics[0].enabled,false);assert.equal(uploads[0].signal.aborted,false);
  const wav=Buffer.from(uploads[0].audio,'base64');
  assert.equal(wav.readUInt32LE(40),(480+140)*16*2);
  asr.resolve('正常保留的识别');await delay(0);
  assert.equal(chats.length,1);assert.equal(chats[0].text,'正常保留的识别');
  assert.equal(session.read().phase,'muted');assert.equal(mics[0].enabled,false);
  say();assert.equal(uploads.length,1);
});
test('muting with microphone permission still pending cancels opening, not a turn',async t=>{
  const {session,mics,uploads}=fixture(t);
  session.start();session.toggleMute();await delay(0);
  assert.equal(mics.length,1);assert.equal(mics[0].signal.aborted,true);
  assert.equal(mics[0].enabled,false);assert.equal(uploads.length,0);
  assert.equal(session.read().phase,'muted');
});
test('mute during ASR preserves it and still reads back the response',async t=>{
  const asr=Promise.withResolvers();
  const {session,say,uploads,chats,mics,observed}=fixture(t,{asr:()=>asr.promise});
  session.start();await delay(0);say();assert.equal(session.read().phase,'recognizing');
  session.toggleMute();say();
  assert.equal(uploads.length,1);assert.equal(uploads[0].signal.aborted,false);
  assert.equal(session.read().phase,'recognizing');assert.equal(session.read().muted,true);
  assert.equal(mics[0].enabled,false);
  asr.resolve('本句不会被取消');await delay(0);
  assert.equal(chats.length,1);assert.equal(chats[0].text,'本句不会被取消');assert.equal(chats[0].signal.aborted,false);
  assert.ok(observed.includes('playing'));
  assert.equal(session.read().phase,'muted');assert.equal(mics[0].enabled,false);
});
for(const phase of ['replying','playing'])test('mute during '+phase+' leaves that turn running; unmute never reopens capture before playback ends',async t=>{
  const hold=Promise.withResolvers();
  const {session,say,uploads,chats,mics}=fixture(t,{chat:async(_signal,update)=>{
    if(phase==='playing')update({status:'正在说话…'});
    await hold.promise;
  }});
  session.start();await delay(0);say();await delay(0);
  assert.equal(session.read().phase,phase);assert.equal(chats.length,1);
  session.toggleMute();say();
  assert.equal(session.read().phase,phase);assert.equal(session.read().muted,true);
  assert.equal(chats[0].signal.aborted,false);assert.equal(mics[0].enabled,false);assert.equal(uploads.length,1);
  session.toggleMute();say();
  assert.equal(session.read().muted,false);assert.equal(mics[0].enabled,false);assert.equal(uploads.length,1);
  hold.resolve();await delay(0);
  assert.equal(mics[0].enabled,false);
  await delay(415);assert.equal(session.read().phase,'listening');assert.equal(mics[0].enabled,true);
});
for(const action of ['hangup','interrupt'])test(action+' discards even a valid utterance not yet committed',async t=>{
  const {session,mics,uploads}=fixture(t);
  session.start();await delay(0);mics[0].consume(tone());
  assert.equal(session.read().phase,'speaking');
  session[action]();mics[0].consume(silence());await delay(0);
  assert.equal(uploads.length,0);
});
for(const action of ['hangup','interrupt'])test(action+' rejects late recognition from an old turn',async t=>{
  const pending=Promise.withResolvers();
  const {session,say,uploads,chats}=fixture(t,{asr:()=>pending.promise});
  session.start();await delay(0);say();session[action]();assert.equal(uploads[0].signal.aborted,true);
  if(action==='hangup')session.start();
  pending.resolve('过时的识别');await delay(0);assert.equal(chats.length,0);assert.equal(session.read().transcript,'');
});
for(const action of ['hangup','interrupt'])test(action+' aborts in-flight playback, with no loopback or stale response',async t=>{
  const pending=Promise.withResolvers();let stopped=0;
  const {session,say,uploads,mics}=fixture(t,{chat:async(signal,update)=>{
    update({status:'正在说话…'});signal.addEventListener('abort',()=>{stopped++;pending.resolve();});await pending.promise;
  }});
  session.start();await delay(0);say();await delay(0);assert.equal(session.read().phase,'playing');
  assert.equal(mics[0].enabled,false);say();assert.equal(uploads.length,1);
  session[action]();await delay(0);assert.equal(stopped,1);assert.equal(session.read().reply,'');
  if(action==='interrupt'){await delay(415);assert.equal(session.read().phase,'listening');}
  else assert.equal(session.read().active,false);
});
test('recognition failures close the mic until explicit retry; retry does not resend audio',async t=>{
  const {session,mics,uploads,say,chats}=fixture(t,{asr:()=>{throw Error('unsafe upstream text');}});
  session.start();await delay(0);say();await delay(0);assert.equal(session.read().phase,'error');
  assert.doesNotMatch(session.read().error,/unsafe/);assert.equal(mics[0].signal.aborted,true);
  session.retry();await delay(0);assert.equal(session.read().phase,'listening');
  assert.equal(uploads.length,1);assert.equal(chats.length,0);assert.equal(mics.length,2);
});
test('external alarm pauses capture, no stale frames cross the pause; provider switch ends capture',async t=>{
  const {session,mics,uploads,say,engine,update}=fixture(t);session.start();await delay(0);
  mics[0].consume(tone());update({busy:true});assert.equal(mics[0].enabled,false);say();update({busy:false});
  await delay(415);mics[0].consume(silence());assert.equal(uploads.length,0);
  engine.services.provider={...engine.services.provider};update({});
  assert.equal(mics[0].signal.aborted,true);assert.equal(session.read().phase,'error');
});
test('microphone disconnect releases the device and stops all pending callbacks',async t=>{
  const {session,mics,say,uploads}=fixture(t);session.start();await delay(0);mics[0].lost();
  assert.equal(session.read().phase,'error');assert.equal(mics[0].signal.aborted,true);
  say();assert.equal(uploads.length,0);
});
test('late browser permission after hangup immediately stops the track',async t=>{
  const originals=['navigator','window'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  t.after(()=>{for(const [key,value] of originals){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}});
  const request=Promise.withResolvers();let stopped=0;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia:()=>request.promise}}});
  globalThis.window={AudioContext:class{}};
  const c=new AbortController(),res=openCallMic(c.signal,()=>assert.fail('no frames'),()=>{});
  c.abort();request.resolve({getTracks:()=>[{stop(){stopped++;}}]});
  await assert.rejects(res,{name:'AbortError'});assert.equal(stopped,1);
});
test('floating calls wait for a live control surface before microphone access',async t=>{
  const {session,mics}=fixture(t);
  session.start(true);await delay(0);assert.equal(mics.length,0);
  session.hangup();session.connect();assert.equal(mics.length,0);
  session.start(true);session.connect();session.connect();await delay(0);
  assert.equal(mics.length,1);assert.equal(mics[0].enabled,true);
  session.toggleMute();session.connect();assert.equal(mics[0].enabled,false);
  session.hangup();assert.equal(mics[0].signal.aborted,true);
});
for(const mute of [false,true])test('alarm during ASR waits its turn and sends the transcript once, muted='+mute,async t=>{
  const asr=Promise.withResolvers();
  const {session,say,mics,uploads,chats,update,subscribers}=fixture(t,{asr:()=>asr.promise});
  session.start();await delay(0);say();
  if(mute)session.toggleMute();
  update({busy:true,reminding:true});
  assert.equal(uploads[0].signal.aborted,false);
  asr.resolve('今晚的星星好亮');await delay(0);
  assert.equal(chats.length,0);assert.equal(mics[0].enabled,false);
  update({status:'提醒中'});say();assert.equal(uploads.length,1);
  update({busy:false,reminding:false});await delay(0);
  assert.equal(chats.length,1);assert.equal(chats[0].text,'今晚的星星好亮');
  assert.equal(uploads.length,1);assert.equal(subscribers.size,1);
  assert.equal(session.read().muted,mute);assert.equal(session.read().error,'');
  if(mute)assert.equal(mics[0].enabled,false);
});
for(const action of ['hangup','interrupt','switch'])test(action+' cancels a transcript waiting for a reminder',async t=>{
  const {session,say,uploads,chats,update,subscribers,engine}=fixture(t);
  session.start();await delay(0);say();update({busy:true,reminding:true});await delay(0);
  assert.equal(session.read().transcript,'你好');assert.equal(chats.length,0);
  if(action==='switch'){engine.services.speechProvider={...engine.services.speechProvider};update({});}
  else session[action]();
  update({busy:false,reminding:false});await delay(0);
  assert.equal(uploads[0].signal.aborted,true);assert.equal(chats.length,0);
  assert.equal(subscribers.size,action==='hangup'?0:1);
});
test('an unrelated busy state reports that the ASR turn was not sent',async t=>{
  const {session,say,uploads,chats,update}=fixture(t);
  session.start();await delay(0);say();update({busy:true});await delay(0);
  assert.match(session.read().error,/未发送/);assert.equal(uploads[0].signal.aborted,true);
  assert.equal(chats.length,0);
});
test('channel change requires explicit retry with a valid new channel and discards stale ASR',async t=>{
  const first=Promise.withResolvers();let runs=0;
  const {session,mics,say,engine,update,uploads,chats}=fixture(t,{asr:()=>++runs===1?first.promise:'新的一句'});
  session.start();await delay(0);say();
  engine.services.provider={...engine.services.provider,ready:false};update({});
  session.retry();await delay(0);
  assert.equal(session.read().phase,'error');assert.equal(mics[0].signal.aborted,true);
  engine.services.provider={...engine.services.provider,ready:true};update({});
  assert.equal(mics.length,1);
  session.retry();await delay(0);
  assert.equal(session.read().phase,'listening');assert.equal(mics.length,2);
  first.resolve('旧的一句');await delay(0);
  assert.equal(chats.length,0);assert.equal(uploads.length,1);
  say();await delay(0);assert.equal(chats.length,1);assert.equal(chats[0].text,'新的一句');
});

test('a short reminder ending before ASR resolves does not drop that turn',async t=>{
  const asr=Promise.withResolvers();
  const {session,say,chats,uploads,update}=fixture(t,{asr:()=>asr.promise});
  session.start();await delay(0);say();
  update({busy:true,reminding:true});update({busy:false,reminding:false});
  asr.resolve('保留这句');await delay(0);
  assert.equal(chats.length,1);assert.equal(chats[0].text,'保留这句');
  assert.equal(uploads.length,1);
});
test('a stalled reminder times out without uploading or sending the old turn again',async t=>{
  const {session,say,chats,uploads,update,subscribers,mics}=fixture(t);
  session.start();await delay(0);
  t.mock.timers.enable({apis:['setTimeout']});
  say();update({busy:true,reminding:true});await delay(0);
  assert.equal(session.read().transcript,'你好');
  t.mock.timers.tick(30000);
  assert.match(session.read().error,/超时.*未发送/);
  assert.equal(subscribers.size,1);assert.equal(mics[0].signal.aborted,true);
  update({busy:false,reminding:false});await delay(0);
  assert.equal(uploads.length,1);assert.equal(chats.length,0);
});
