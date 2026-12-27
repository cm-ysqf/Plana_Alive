import type {ChatEngine} from './engine.ts';
import {CallDetector} from './call-detection.ts';
import type {CallMic,MicFactory} from './call-microphone.ts';
import {encodeVoice,isDeepSeek} from './ptt-audio.ts';

type CallPhase='idle'|'opening'|'listening'|'speaking'|'recognizing'|'replying'|'playing'|'muted'|'error';
export type CallState={
  active:boolean;muted:boolean;phase:CallPhase;level:number;
  error:string;transcript:string;reply:string;
};
type ASR=(audio:string,signal:AbortSignal)=>Promise<string>;
const initial=():CallState=>({active:false,muted:false,phase:'idle',level:0,error:'',transcript:'',reply:''});
const timeoutMessage='麦克风未就绪，请检查权限后重试。';

function microphoneError(e:unknown){
  if(e instanceof DOMException){
    if(e.name==='NotAllowedError'||e.name==='SecurityError')return '请允许应用使用麦克风，再重试。';
    if(e.name==='NotReadableError')return '麦克风正被占用，请关闭其他录音再重试。';
    if(e.name==='NotFoundError')return '未找到麦克风，请连接后重试。';
  }
  return timeoutMessage;
}

// An AbortController per open mic and per turn prevents stale recognition,
// playback and timers from crossing a mute / interrupt / hangup boundary.
export class CallSession{
  private state=initial();
  private observers=new Set<()=>void>();
  private engine:ChatEngine;
  private factory:MicFactory;
  private recognize:ASR;
  private detector=new CallDetector();
  private unsubscribe?:()=>void;
  private provider?:ChatEngine['services']['provider'];
  private speech?:ChatEngine['services']['speechProvider'];
  private capture?:AbortController;
  private mic?:CallMic;
  private turn?:AbortController;
  private turnStage?:'asr'|'chat';
  private firstMessage=0;
  private openingTimer?:ReturnType<typeof setTimeout>;
  private resumeTimer?:ReturnType<typeof setTimeout>;
  private lastMeter=0;
  private waiting=false;
  private connected=false;

  constructor(engine:ChatEngine,factory:MicFactory,recognize:ASR){
    this.engine=engine;this.factory=factory;this.recognize=recognize;
  }
  subscribe=(fn:()=>void)=>{this.observers.add(fn);return ()=>{this.observers.delete(fn);};};
  read=()=>this.state;
  private publish(patch:Partial<CallState>){
    if(!Object.entries(patch).some(([k,v])=>this.state[k as keyof CallState]!==v))return;
    this.state={...this.state,...patch};
    this.observers.forEach(fn=>fn());
  }
  private check(reconnecting=false){
    const engine=this.engine,s=engine.read();
    if(!s.ready||!isDeepSeek(engine.services.provider))return '请先设置 DeepSeek 官方文本通道和 API Key。';
    if(engine.mode!=='chat')return '请切换到角色对话。';
    if(!engine.settings.chatVoice)return '请先开启语音回应。';
    const voice=engine.services.speechProvider;
    if(!voice?.ready||voice.channel!=='custom'||!['gpt-sovits','fish-audio'].includes(voice.speechMode||''))return '请先连接普拉娜本地语音，或配置 Fish Audio。';
    if(s.updating)return '请等待更新完成。';
    if(!reconnecting&&this.state.active&&(this.provider!==engine.services.provider||this.speech!==voice))return '通道已变化，请确认新通道后点重试。';
    return '';
  }
  start=(waitForSurface=false)=>{
    if(this.state.active)return;
    const snap=this.engine.read();
    const message=this.check()||(snap.busy||snap.reminderProposal||snap.approval?'请先结束当前对话或确认请求。':'');
    if(message){this.publish({error:message});return;}
    this.provider=this.engine.services.provider;
    this.speech=this.engine.services.speechProvider;
    this.unsubscribe=this.engine.subscribe(this.changed);
    this.publish({...initial(),active:true,phase:'opening'});
    this.engine.services.initiative?.interrupt?.();
    this.engine.services.touch();
    if(!waitForSurface)this.connect();
  };
  // The action surface must be visible and controllable before any microphone
  // access. Recurring ready/heartbeat messages must not rearm after a mute.
  connect=()=>{
    if(!this.state.active||this.connected)return;
    this.connected=true;this.listen();
  };
  private async open(){
    if(!this.state.active||this.state.muted||this.capture)return;
    const c=new AbortController();
    this.capture=c;
    this.publish({phase:'opening',level:0,error:''});
    this.openingTimer=setTimeout(()=>{
      if(this.capture===c&&!this.mic)this.fail(timeoutMessage);
    },25000);
    try{
      const mic=await this.factory(c.signal,chunk=>{if(this.capture===c)this.frame(chunk);},()=>{
        if(this.capture===c)this.fail('麦克风已断开，请检查后重试。');
      });
      if(this.capture!==c)return;
      clearTimeout(this.openingTimer);
      this.mic=mic;
      this.listen();
    }catch(e){if(this.capture===c)this.fail(microphoneError(e));}
  }
  private pause(){
    clearTimeout(this.resumeTimer);
    this.resumeTimer=undefined;
    this.mic?.listen(false);
    this.detector.reset();
    this.lastMeter=0;
  }
  private closeMic(){
    this.pause();
    clearTimeout(this.openingTimer);
    const c=this.capture;
    this.capture=undefined;this.mic=undefined;
    c?.abort();
  }
  private cancelTurn(){
    const turn=this.turn;
    this.turn=undefined;this.turnStage=undefined;
    turn?.abort();
  }
  private fail(error:string){
    if(!this.state.active)return;
    this.closeMic();
    this.waiting=false;
    this.publish({phase:'error',error,level:0});
    this.cancelTurn();
  }
  private blocked(){
    const snap=this.engine.read();
    return !!(snap.busy||snap.approval||snap.reminderProposal);
  }
  private reminderPlaying(){
    const snap=this.engine.read();
    return snap.busy&&snap.reminding&&!snap.approval&&!snap.reminderProposal;
  }
  // A scheduled reminder may start during recognition. Let it finish without
  // uploading the audio twice, and never send a stale transcript on cancellation.
  private waitForReminder(turn:AbortController){
    return new Promise<void>(resolve=>{
      const finish=()=>{
        clearTimeout(timer);
        turn.signal.removeEventListener('abort',finish);
        off();
        resolve();
      };
      const off=this.engine.subscribe(()=>{if(!this.reminderPlaying())finish();});
      const timer=setTimeout(()=>{
        if(this.turn===turn)this.fail('提醒播放超时，本段未发送，请重试。');
        else finish();
      },30000);
      turn.signal.addEventListener('abort',finish,{once:true});
      if(turn.signal.aborted||!this.reminderPlaying())finish();
    });
  }
  private listen(){
    if(!this.connected||!this.state.active||this.state.phase==='error'||this.turn)return;
    const message=this.check();
    if(message){this.fail(message);return;}
    if(this.state.muted){this.publish({phase:'muted',level:0});return;}
    if(this.blocked()){
      this.waiting=true;
      this.pause();
      this.publish({phase:'replying',level:0});return;
    }
    this.waiting=false;
    if(!this.mic){void this.open();return;}
    this.detector.reset();
    this.mic.listen(true);
    this.publish({phase:'listening',level:0,error:''});
  }
  private afterSound(){
    this.pause();
    if(!this.state.active||this.state.phase==='error')return;
    if(this.state.muted){this.publish({phase:'muted',level:0});return;}
    this.publish({phase:'opening',level:0});
    // Drop room reverberation and queued worklet messages after playout.
    this.resumeTimer=setTimeout(()=>{this.resumeTimer=undefined;this.listen();},380);
  }
  private changed=()=>{
    if(!this.state.active||this.state.phase==='error')return;
    const issue=this.check();
    if(issue){this.fail(issue);return;}
    const snap=this.engine.read();
    if(this.turnStage==='asr'){
      if(this.blocked()&&!this.reminderPlaying())this.fail('当前对话忙碌，本段未发送。');
      return;
    }
    if(this.turnStage==='chat'){
      const latest=snap.messages.at(-1);
      if(latest&&latest.id>this.firstMessage&&latest.role==='assistant'&&!latest.kind)this.publish({reply:latest.text});
      if(snap.busy)this.publish({phase:snap.status.startsWith('正在说话')?'playing':'replying'});
      return;
    }
    if(this.blocked()){
      // An unrelated alarm or other app activity owns the speaker. A partial
      // utterance must never be spliced to subsequent microphone input.
      if(!this.waiting&&!this.state.muted){
        this.waiting=true;this.pause();this.cancelTurn();
        this.publish({phase:'replying',level:0});
      }
    }else if(this.waiting){
      this.waiting=false;this.afterSound();
    }
  };
  private frame(chunk:Float32Array){
    const {active,phase,muted}=this.state;
    if(!active||muted||this.turn||!this.mic||(phase!=='listening'&&phase!=='speaking'))return;
    const detected=this.detector.feed(chunk);
    if(detected.overrun){this.fail('连续声音过长，已丢弃。请重试，讲话时适当停顿。');return;}
    if(detected.pcm){void this.submit(detected.pcm);return;}
    const next=detected.speech?'speaking':'listening';
    if(next!==phase||performance.now()-this.lastMeter>85){
      this.lastMeter=performance.now();
      this.publish({phase:next,level:Math.round(detected.level*100)/100});
    }
  }
  private async submit(pcm:Int16Array){
    this.pause();
    const issue=this.check();
    if(issue){this.fail(issue);return;}
    if(this.blocked()){this.changed();return;}
    const turn=new AbortController();
    this.turn=turn;this.turnStage='asr';
    this.publish({phase:'recognizing',level:0,transcript:'',reply:''});
    try{
      turn.signal.throwIfAborted();
      const text=(await this.recognize(encodeVoice(pcm),turn.signal)).trim();
      if(this.turn!==turn||turn.signal.aborted)return;
      if(!text||text.length>2000){this.fail('未识别到有效的语音，请重试。');return;}
      if(this.reminderPlaying()){
        this.publish({transcript:text});
        await this.waitForReminder(turn);
        if(this.turn!==turn||turn.signal.aborted)return;
      }
      const issue=this.check();
      if(issue||this.blocked()||!this.engine.canSend(text)){this.fail(issue||'当前对话忙碌，本段未发送。');return;}
      this.turnStage='chat';
      this.firstMessage=this.engine.read().messages.at(-1)?.id??0;
      this.publish({phase:'replying',transcript:text});
      const accepted=await this.engine.sendCall(text,turn.signal);
      if(this.turn!==turn||turn.signal.aborted)return;
      const snap=this.engine.read();
      if(!accepted||snap.error){this.fail('本轮回复未完成，请检查通道后重试。');return;}
    }catch(e){
      if(this.turn!==turn||turn.signal.aborted)return;
      // Native ASR errors are sanitized in provider/asr.rs. Never expose a
      // transcript, body, credential or unsanitized chat response in errors.
      this.fail(this.turnStage==='asr'&&typeof e==='string'&&e.length<100&&/[\u4e00-\u9fff]/.test(e)?
        e:'本轮通话未完成，请重试。');
    }finally{
      if(this.turn===turn){this.turn=undefined;this.turnStage=undefined;this.afterSound();}
    }
  }
  toggleMute=()=>{
    if(!this.state.active)return;
    if(!this.state.muted){
      // Muting is an input action. An accepted turn keeps its original abort
      // signal through transcription, model reply and playback.
      const captured=!this.turn&&this.state.phase==='speaking'&&!this.blocked()
        ?this.detector.flush():undefined;
      this.pause();
      if(!this.mic)this.closeMic();
      this.publish({muted:true,level:0,...(this.turn||captured||this.state.phase==='error'?{}:{phase:'muted'})});
      if(captured)void this.submit(captured);
    }else{
      this.publish({muted:false});
      if(!this.turn&&this.state.phase!=='error')this.afterSound();
    }
  };
  interrupt=()=>{
    if(!this.state.active||this.state.phase==='error')return;
    if(!this.turn&&this.state.phase!=='speaking')return;
    this.pause();this.cancelTurn();this.afterSound();
  };
  retry=()=>{
    if(!this.state.active||this.state.phase!=='error')return;
    const issue=this.check(true);
    if(issue){this.publish({error:issue});return;}
    // Only an explicit retry can bind a replacement provider after validation.
    // Never replay or re-upload the previous turn on a different channel.
    this.provider=this.engine.services.provider;
    this.speech=this.engine.services.speechProvider;
    this.publish({error:'',transcript:'',reply:'',phase:this.state.muted?'muted':'opening'});
    this.listen();
  };
  hangup=()=>{
    this.connected=false;this.unsubscribe?.();this.unsubscribe=undefined;
    this.closeMic();this.cancelTurn();
    this.provider=this.speech=undefined;this.waiting=false;
    this.publish(initial());
  };
}