import {beginChain,endChain,traceEvent} from './developer-trace';
import {readCallVolume,saveCallVolume,validCallVolume} from './call-volume';
import {ReminderDeliveries,deliveryHistory,retentionMs,type Delivery} from './reminder-context.ts';
import {parseReminder,wantsReminder,maySuggestReminder,type ReminderIntent} from './reminder-chat';
import {readReminders,saveReminders,asLocalInput,reminderLine,scheduledReminderAt,reminderReceipt,stillDue,ReminderRepeats,type Reminder} from './reminders';
import {classifyReminder,hasReminderClock,type ReminderWords,type ReminderPlan} from './reminder-model.ts';
import {recordDiagnostic,recordError,errorMetadata} from './diagnostics';
import {Companion,type Approval} from './companion';
import {request,emit,on,setSessionConsent,providerGenerate,type Settings,defaultSettings} from './native';
export type Message={id:number;role:'user'|'assistant';text:string;at:number;kind?:'reminder'};
type ChatTask=Extract<ReminderIntent,{item:unknown}>['item'];
export const reminderConfirmSeconds=60;
export type ReminderProposal={title:string;when:string;daily:boolean;voice:boolean;expiresAt:number;resolve:(accept:boolean)=>Promise<void>};
export type Snapshot={reminderProposal?:ReminderProposal;reminding?:boolean;updating?:boolean;updateStatus?:string;sessionAutoApprove?:boolean;ready:boolean;busy:boolean;status:string;messages:Message[];error:string;model:string;awareness?:any;live?:any;approval?:Approval;mode?:string;visionStatus?:string;release?:any};
export class ChatEngine{
  snapshot:Snapshot={ready:false,busy:false,status:'正在准备本地角色…',messages:[],error:'',model:''};
  settings:Settings=defaultSettings;
  services=new Companion(this);
  mode="chat";
  private events:any[]=[];private offs:Array<()=>void>=[];private voiceIndex=0;
  private subscribers=new Set<()=>void>();private conversation:any;private audio:any;private lifetime:any;private mouth:any;
  private activeExchange?:{submittedAt:number;reminder?:Delivery;voiceCall?:boolean};
  private state:any;private objectURL?:string;private player=new Audio();private id=0;private loading?:Promise<void>;
  private callOutputVolume=readCallVolume();
  private repeats=new ReminderRepeats();
  private scheduledReminder?:Promise<void>;
  private reminderDraft?:Extract<ReminderIntent,{draft:unknown}>['draft'];
  private draftTurns:string[]=[];
  private planController?:AbortController;
  private proposalTimer?:ReturnType<typeof setTimeout>;
  private dueWords=new Map<string,{key:string;deadline:number;lines:ReminderWords[];retryAt:number}>();
  private sending=false;
  private deliveries=new ReminderDeliveries();
  constructor(){this.snapshot.messages=this.deliveries.items.map(d=>this.reminderMessage(d));}
  getCallOutputVolume=()=>this.callOutputVolume;
  setCallOutputVolume=(value:unknown)=>{
    if(!validCallVolume(value))return false;
    if(value!==this.callOutputVolume){
      this.callOutputVolume=value;
      this.audio?.setOutputLevel(value/100);
      saveCallVolume(value);
    }
    return true;
  };
  private reminderMessage(d:Delivery):Message{
    return {id:++this.id,role:'assistant',kind:'reminder',text:d.caption,at:d.at};
  }
  private chat(body:any,signal:AbortSignal){
    // An automatically transcribed utterance is chat, not permission to use
    // desktop tools, capture a window, or create or dismiss a scheduled task.
    if(this.activeExchange?.voiceCall)return this.services.rawChat({...body,voiceCall:true},signal);
    const reminder=this.activeExchange?.reminder;
    if(!reminder||!this.sending||body.desktop||body.liveContext)return this.services.chat(body,signal);
    // Only this particular user turn may quote a recent delivery. Never modify
    // the live history, system prompt, proactive context or original user input.
    const history=[...(body.history??[]).slice(-19),deliveryHistory(reminder)];
    // A reminder (including a custom subtitle) cannot authorize desktop actions.
    return this.settings.agentEnabled?this.services.rawChat({...body,history},signal):
      this.services.chat({...body,history},signal);
  }
  private reminderAudio=new Map<string,string>();
  subscribe=(callback:()=>void)=>{this.subscribers.add(callback);return()=>{this.subscribers.delete(callback);};};
  read=()=>this.snapshot;
  update(patch:Partial<Snapshot>){if(patch.error&&patch.error!==this.snapshot.error)recordError('engine',patch.error);this.snapshot={...this.snapshot,...patch};this.subscribers.forEach(fn=>fn());}
  modules(name:string){return import(/* @vite-ignore */ `/shared/${name}.js`);}
  start(){return this.loading??=this.boot().catch(error=>{this.update({error:String(error instanceof Error?error.message:error),ready:false,status:'连接未完成'});}).finally(()=>{this.loading=undefined;});}
  async boot(){
    this.update({status:'正在准备本地角色…',error:''});
    if(!this.conversation){
      const [{Conversation,startPlayback},{AudioDriver},{ReplyLifetime},{SpeechMouth}]=await Promise.all(['conversation','audio','reply-lifetime','speech-performance'].map(name=>this.modules(name)));
      this.mouth=new SpeechMouth();
      this.lifetime=new ReplyLifetime({readState:()=>this.state,pose:(value:any,signal:AbortSignal)=>this.pose(value,signal),timing:()=>({silentMaxMs:this.settings.subtitleSilentSeconds*1000,audioTailMs:this.settings.subtitleTailSeconds*1000}),onError:(error:Error)=>this.update({error:error.message})});
      this.audio=new AudioDriver({mouth:(amount:number,features:any)=>{if(this.state?.mouthMode==='auto')void emit('character-mouth',this.mouth.sample(this.state,amount,features,performance.now())).catch(()=>{});},meter:()=>{},status:()=>{}});
      this.conversation=new Conversation({request:(route:string,body:any,signal:AbortSignal)=>route==='/api/chat'?this.chat(body,signal):route==='/api/tts'?this.services.speech(body.text,signal,body.emotion):request(route,body,signal),speechEmotion:true,prepare:()=>this.audio.ensureContext(),stop:()=>this.stop(),
        begin:(voice:boolean)=>{if(voice)this.lifetime.expectAudio();},failed:()=>this.lifetime.audioEnded(),
        status:(status:string)=>this.update({status,...(/失败|无法|超时/.test(status)?{error:status}:{})}),
        reply:(user:string,text:string)=>this.appendExchange(user,text,this.activeExchange?.submittedAt),
        pose:(value:any,signal:AbortSignal)=>this.pose(value,signal),
        play:async(value:{audio:string},signal:AbortSignal,onStarted:()=>Promise<void>,waitForEnd:boolean)=>{
          if(this.objectURL)URL.revokeObjectURL(this.objectURL);
          this.objectURL=URL.createObjectURL(new Blob([Uint8Array.from(atob(value.audio),c=>c.charCodeAt(0))],{type:'audio/wav'}));
          const output=this.activeExchange?.voiceCall?()=>this.callOutputVolume/100:undefined;
          this.player.src=this.objectURL;await this.audio.file(this.player,output);signal.throwIfAborted();
          await startPlayback(this.player,signal,async()=>{this.lifetime.audioStarted();await onStarted();},waitForEnd);
          this.audio.stop();this.lifetime.audioEnded();
        }});
      this.offs.push(await on<any>('character-state',state=>this.observe(state)),await on('character-touch',()=>void this.touchVoice()));
      this.offs.push(await on<Settings>('settings-changed',settings=>{const previous=this.settings;this.settings=settings;this.services.settingsChanged(previous);}));
    }
    await this.services.start();
    // Native local state also lets the character start while the server is unavailable.
    this.observe(await request('/api/state'));
    // Character state and actions are local; no cloud event polling.
    await this.refreshChannel();
    this.diagnostic('session_ready',{});
  }
  async refreshChannel(){
    const custom=this.services.provider?.channel==='custom';
    const config=custom?{}:await request('/api/inference/config');
    const ready=custom?this.services.provider?.ready:config.chatReady;
    this.update({ready:!!ready,status:ready?'我在这里，老师。':'请检查回复通道设置',model:custom?this.services.provider?.model||'':config.chat?.model||'服务端自动路由',error:''});
  }
  history(){return this.conversation?.histories?.plana?.slice(-20)||[];}
  diagnostic(event:string,details:any){
    traceEvent(event,details);
    const metadata:Record<string,unknown>={...(typeof details.ok==='boolean'?{status:details.ok?200:500}:{}),...(details.error!==undefined||details.message?errorMetadata(details.error??details.message):{})};
    for(const key of ['traceId','service','channel','route','status','captureMethod','responseChars','summaryChars','visualCount','visualIncluded','promptVerified','promptChars'])if(details[key]!==undefined)metadata[key]=details[key];
    recordDiagnostic('engine',event,metadata);this.events.push({time:Date.now(),event,details:metadata});this.events=this.events.slice(-120);
  }
  diagnostics(){return JSON.stringify({events:this.events});}
  sessionConsentChanged(enabled:boolean){
    const previous=!!this.snapshot.sessionAutoApprove;
    if(previous===enabled)return;
    this.update({sessionAutoApprove:enabled});
    this.services.permissionsChanged(enabled);
    if(enabled)this.snapshot.approval?.resolve(true);
  }
  async setSessionAutoApprove(enabled:boolean){this.sessionConsentChanged(await setSessionConsent(enabled));}
  approve(title:string,target:string,signal:AbortSignal):Promise<boolean>{
    if(signal.aborted)return Promise.resolve(false);
    if(this.snapshot.sessionAutoApprove)return Promise.resolve(true);
    return new Promise(resolve=>{const abort=()=>finish(false);const finish=(allowed:boolean)=>{signal.removeEventListener('abort',abort);this.update({approval:undefined});resolve(allowed);};signal.addEventListener('abort',abort,{once:true});if(signal.aborted){finish(false);return;}this.update({approval:{title,target,resolve:finish}});void emit('panel-attention',{});});
  }

  observe(state:any){if(this.state&&state.revision<this.state.revision)return;this.lifetime?.observe(this.state,state);this.state=state;}
  async pose(value:any,signal?:AbortSignal){if(value.expression&&!value.emotion)value={...value,emotion:'custom'};if(value.emotion&&value.emotion!=='custom'){const {emotionPatch}=await this.modules('emotions');value={...emotionPatch('plana',value.emotion,value.intensity??.5),...value};}this.observe(await request('/api/control',value,signal));if(value.subtitle)this.lifetime.refreshSubtitle();}
  private appendExchange(user:string,reply:string,submittedAt?:number){
    const repliedAt=Date.now();
    // A newer unsolicited line takes precedence over an earlier reminder for a bare “好的”.
    if(!this.sending)this.deliveries.respond('',repliedAt);
    const additions:Message[]=[
      {id:++this.id,role:'user',text:user,at:submittedAt??repliedAt},
      {id:++this.id,role:'assistant',text:reply,at:repliedAt}
    ];
    this.update({messages:[...this.snapshot.messages,...additions].slice(-60)});
  }
  async perform(text:string,chat=true,voice=this.settings.chatVoice,options:any={},reminder?:Delivery){
    const chain=beginChain('开始处理',{text,chat,voice});
    const exchange={submittedAt:options.submittedAt??Date.now(),reminder,voiceCall:options.voiceCall===true};
    this.activeExchange=exchange;
    try{await this.conversation.run(text,'plana',chat,voice,options);}
    finally{
      // A cancelled run may finish after its replacement has already started.
      if(this.activeExchange===exchange)this.activeExchange=undefined;
      traceEvent('处理结束');endChain(chain);
    }
  }
  get reminderActive(){return this.repeats.pending||!!this.snapshot.reminding;}
  canSend(text:string){
    if(!text.trim()||this.sending||this.snapshot.reminderProposal||this.snapshot.updating||(this.snapshot.busy&&!this.snapshot.reminding))return false;
    return this.snapshot.ready||this.reminderActive||
      this.mode==='chat'&&(wantsReminder(text)||!!this.reminderDraft);
  }
  private localReply(user:string,reply:string,submittedAt:number){
    this.appendExchange(user,reply,submittedAt);
    this.update({error:'',status:'定时任务'});
  }
  private async handleReminder(text:string,submittedAt:number){
    if(this.mode!=='chat')return false;
    const now=submittedAt,provider=this.services.provider;
    let intent=parseReminder(text,now,this.reminderDraft);
    let modelIntent=false;
    const custom=this.snapshot.ready&&this.conversation&&provider?.ready&&provider.channel==='custom';
    if(!intent&&custom&&maySuggestReminder(text)){
      const ctrl=new AbortController();this.planController=ctrl;
      this.update({busy:true,error:'',status:'普拉娜正在确认你的意思…'});
      try{
        modelIntent=await classifyReminder(text,provider,providerGenerate,ctrl.signal);
        ctrl.signal.throwIfAborted();
        // A positive verdict only admits this utterance to the local parser.
        // In particular, do not recycle an old draft's subject for a new timed request.
        if(modelIntent)intent=parseReminder(text,now,this.reminderDraft,true);
      }catch{if(ctrl.signal.aborted)return true;}
      finally{
        if(this.planController===ctrl)this.planController=undefined;
        this.update({busy:false});
      }
    }
    if(!intent){this.reminderDraft=undefined;this.draftTurns=[];return false;}
    const standalone=this.reminderDraft&&parseReminder(text,now,undefined,modelIntent);
    const utterances=[...(standalone&&'item' in standalone?[]:this.draftTurns),text].slice(-4);
    if('draft' in intent){
      this.reminderDraft=intent.cancelled?undefined:intent.draft;
      this.draftTurns=intent.cancelled?[]:utterances;
      this.localReply(text,intent.question||'老师，请说一下提醒时间和要做的事。',submittedAt);
      return true;
    }
    this.reminderDraft=undefined;this.draftTurns=[];
    if(!custom){
      this.localReply(text,'这条提醒尚未创建。请在「连接与服务」连接自定义文字模型，或到「定时任务」手动添加。',submittedAt);return true;
    }
    this.stop();
    const ctrl=new AbortController();this.planController=ctrl;
    const {signal}=ctrl;
    const item={...intent.item,voice:!!this.settings.chatVoice};
    this.update({busy:true,error:'',status:'普拉娜正在整理提醒…'});
    try{
      const plan=await this.services.planReminder({phase:'plan',utterances,localWhen:item.when,daily:item.daily,now:asLocalInput(new Date(now),true)},signal);
      signal.throwIfAborted();
      if(!this.futureTask(text,item,submittedAt))return true;
      // No timer write, history of success or TTS while the user decides.
      // This is distinct from desktop action consent, even in auto-approve mode.
      const expiresAt=Math.min(Date.now()+reminderConfirmSeconds*1000,scheduledReminderAt(item));
      const proposal:ReminderProposal={title:plan.title,when:item.when,daily:item.daily,voice:item.voice,expiresAt,
        resolve:accept=>this.finishProposal(proposal,accept,text,item,plan,submittedAt)};
      this.proposalTimer=setTimeout(()=>this.expireProposal(proposal,text,submittedAt),Math.max(0,expiresAt-Date.now()));
      this.update({reminderProposal:proposal,status:'请确认是否设置定时任务'});
      void emit('panel-attention',{}).catch(()=>{});
    }catch(e){
      if(!signal.aborted){
        this.localReply(text,'文字模型没能整理好这条提醒，尚未创建。请检查「连接与服务」后再试，或手动添加。',submittedAt);
        this.diagnostic('reminder_plan_failed',{error:e});
      }
    }finally{
      if(this.planController===ctrl)this.planController=undefined;
      this.update({busy:false});
    }
    return true;
  }
  private futureTask(text:string,item:ChatTask,submittedAt:number){
    const at=scheduledReminderAt(item);
    if(!Number.isFinite(at)||at<=Date.now()||asLocalInput(new Date(at),true)!==item.when){
      this.localReply(text,'原定时间已过或本机时间有变，任务没有创建。老师，请重新告诉我时间。',submittedAt);
      return false;
    }
    return true;
  }
  private closeProposal(patch:Partial<Snapshot>={}){
    clearTimeout(this.proposalTimer);
    this.proposalTimer=undefined;
    this.update({...patch,reminderProposal:undefined});
  }
  private expireProposal(proposal:ReminderProposal,text:string,submittedAt:number){
    if(this.snapshot.reminderProposal!==proposal)return;
    const status='确认时间已过，这条定时任务没有创建。';
    this.closeProposal({status});
    this.appendExchange(text,status,submittedAt);
  }
  private async finishProposal(proposal:ReminderProposal,accept:boolean,text:string,item:ChatTask,plan:ReminderPlan,submittedAt:number){
    const respond=(reply:string)=>this.localReply(text,reply,submittedAt);
    if(this.snapshot.reminderProposal!==proposal)return;
    // A resumed WebView may deliver a click before its throttled timer.
    if(Date.now()>=proposal.expiresAt)return this.expireProposal(proposal,text,submittedAt);
    if(accept&&(this.snapshot.busy||this.snapshot.updating))return;
    this.closeProposal();
    if(!accept){respond('好的，这条定时任务没有创建。');return;}
    if(!this.futureTask(text,item,submittedAt))return;
    // Re-read immediately before saving. Other timers may have fired during
    // the dialog, and a second click must never write a second row.
    const rows=readReminders();
    const match=rows.find(r=>r.title===plan.title&&r.daily===item.daily&&
      (r.daily?r.when.slice(11)===item.when.slice(11):scheduledReminderAt(r)===scheduledReminderAt(item)));
    if(match){respond('这个时间已有同名定时任务，没有重复添加。');return;}
    if(rows.length>=64){respond('本机最多保存 64 条提醒。老师，先到「定时任务」删一条再试吧。');return;}
    try{saveReminders([...rows,{...item,id:crypto.randomUUID(),last:0,title:plan.title,meaning:plan.meaning}]);}
    catch{respond('这条提醒没有保存成功。请检查本机存储后重试。');return;}
    respond(plan.confirmation.reply+'\n'+reminderReceipt(item.when,item.daily));
    if(this.conversation.histories?.plana){
      this.conversation.histories.plana=[...this.conversation.histories.plana,{role:'user',content:text},{role:'assistant',content:plan.confirmation.reply}].slice(-20);
    }
    const ctrl=new AbortController();this.planController=ctrl;
    this.update({busy:true});
    try{
      await this.playReminderLine(plan.confirmation.reply,item.voice?plan.confirmation.speech:undefined,ctrl.signal,()=>{},false);
    }catch(e){
      if(!ctrl.signal.aborted){this.update({status:'提醒已保存，确认语音未能播放'});this.diagnostic('reminder_confirmation_failed',{error:e});}
    }finally{
      if(this.planController===ctrl)this.planController=undefined;
      this.update({busy:false});
    }
  }
  private async wordsAtDue(row:Reminder,deadline:number,slot:number,signal:AbortSignal){
    if(!row.meaning||row.custom.trim())return reminderLine(row);
    const key=JSON.stringify([row.id,deadline,row.title,row.meaning.action]);
    let entry=this.dueWords.get(row.id);
    if(!entry||entry.key!==key||Date.now()>=entry.retryAt){
      let lines:ReminderWords[], retryAt=Infinity;
      const ctrl=new AbortController(),abort=()=>ctrl.abort();
      signal.throwIfAborted();signal.addEventListener('abort',abort,{once:true});
      const timer=setTimeout(abort,Math.max(0,Math.min(12000,deadline-Date.now())));
      try{
        lines=await this.services.dueReminder({phase:'due',title:row.title,action:row.meaning.action,localWhen:asLocalInput(new Date(row.last),true)},ctrl.signal);
        ctrl.signal.throwIfAborted();
      }catch(e){
        signal.throwIfAborted();
        // If the model is unavailable, never lose the alarm: use its previously
        // composed offline line, not the teacher's original sentence.
        const local=reminderLine(row);
        const fallback=row.meaning.fallback;
        lines=[fallback&&!hasReminderClock(fallback)?fallback:{reply:local.caption,speech:local.voice}];
        retryAt=Date.now()+60000;
        this.diagnostic('reminder_due_fallback',{error:e});
      }finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
      signal.throwIfAborted();entry={key,deadline,lines,retryAt};this.dueWords.set(row.id,entry);
    }
    const line=entry.lines[slot%entry.lines.length];
    return {caption:line.reply,voice:line.speech};
  }
  tickReminders(onShown:(caption:string)=>void,now=Date.now()){
    if(this.deliveries.expire(now)){
      this.update({messages:this.snapshot.messages.filter(m=>m.kind!=='reminder'||m.at>now-retentionMs)});
    }
    for(const [id,entry] of this.dueWords)if(entry.deadline<=now)this.dueWords.delete(id);
    const wasPending=this.repeats.pending;
    let due:ReturnType<ReminderRepeats['pulse']>;
    try{due=this.repeats.pulse(readReminders(),now,!!this.conversation&&!this.snapshot.busy&&!this.sending&&!this.snapshot.updating,saveReminders,1);}
    catch(error){this.diagnostic('reminder_state_failed',{error});return;}
    const selected=due[0];
    if(!selected){
      if(wasPending!==this.repeats.pending)this.update({});
      return;
    }
    const {row,deadline,slot}=selected;
    const current=()=>Date.now()<deadline&&readReminders().some(r=>stillDue(r,selected));
    const job=this.runReminder(async signal=>{
      this.services.wakeForReminder();
      const {caption,voice}=await this.wordsAtDue(row,deadline,slot,signal);
      signal.throwIfAborted();
      if(!current())return;
      await this.playReminderLine(caption,row.voice?voice:undefined,signal,()=>{
        const at=Date.now();
        const delivered=this.deliveries.record(row,caption,at);
        if(delivered)this.update({
          messages:[...this.snapshot.messages,this.reminderMessage(delivered.entry)].slice(-60),
          ...(!delivered.saved?{status:'提醒已显示，但本机未能保存这条提醒记录'}:{})
        });
        try{this.repeats.shown(due,readReminders(),saveReminders,at);}
        catch(error){this.diagnostic("reminder_state_failed",{error});}
        onShown(caption);
      },true,current);
    },true);
    this.scheduledReminder=job;
    const expiry=setTimeout(()=>{if(this.scheduledReminder===job)this.stop();},Math.max(0,deadline-Date.now()));
    const release=()=>{clearTimeout(expiry);if(this.scheduledReminder===job)this.scheduledReminder=undefined;};
    void job.then(release,error=>{
      release();
      if(error?.name!=='AbortError')this.diagnostic('reminder_delivery_failed',{error});
    });
  }
  async sendCall(text:string,signal:AbortSignal){
    text=text.trim();
    if(signal.aborted||this.snapshot.busy||this.snapshot.approval||this.mode!=='chat'||
       !this.snapshot.ready||!this.settings.chatVoice||!this.canSend(text))return false;
    this.sending=true;
    const stop=()=>{if(this.activeExchange?.voiceCall)this.stop();};
    signal.addEventListener('abort',stop,{once:true});
    try{
      this.services.touch();
      this.update({busy:true,error:'',status:'模型正在回复…'});
      signal.throwIfAborted();
      await this.perform(text,true,true,{voiceCall:true});
      return !signal.aborted&&!this.snapshot.error;
    }finally{
      signal.removeEventListener('abort',stop);
      this.sending=false;
      this.update({busy:false});
    }
  }
  async send(text:string){
    text=text.trim();
    if(!this.canSend(text))return;
    const submittedAt=Date.now();
    this.sending=true;
    try{
      const reminder=this.deliveries.respond(this.mode==='chat'&&!this.reminderDraft?text:'',submittedAt);
      const pending=this.scheduledReminder;
      let hadReminder=this.repeats.pending||!!pending,stopped=false;
      try{
        // A reply may arrive before the first timer tick on startup. Restore only
        // previously dispatched timers, without announcing a queued sibling.
        if(!hadReminder&&this.deliveries.items.length){
          this.repeats.pulse(readReminders(),submittedAt,false,saveReminders);
          hadReminder=this.repeats.pending;
        }
        stopped=this.repeats.dismiss(readReminders(),saveReminders);
      }
      catch(error){this.diagnostic('reminder_state_failed',{error});}
      if(pending){this.stop();await pending.catch(()=>{});}
      this.services.cancel();this.services.userMessage(text);
      if(!reminder&&await this.handleReminder(text,submittedAt))return;
      if(!this.snapshot.ready){
        if(hadReminder)this.localReply(text,stopped?'这轮提醒已停止。聊天回复通道暂未连接。':'聊天回复通道暂未连接。',submittedAt);
        return;
      }
      this.update({busy:true,error:''});
      if(this.mode==='subtitle'){
        this.stop();await this.pose({subtitle:text,mouthMode:'auto',mouth:0});this.update({status:'字幕已显示'});
      }else await this.perform(text,this.mode==='chat',this.mode==='voice'||this.settings.chatVoice,{submittedAt},reminder);
    }catch(error){this.update({error:String(error)});}
    finally{this.sending=false;this.update({busy:false});}
  }
  async remind(caption:string,voice?:string,onShown=()=>{}){
    return this.runReminder(signal=>this.playReminderLine(caption,voice,signal,onShown,false),false);
  }
  private async runReminder(run:(signal:AbortSignal)=>Promise<void>,scheduled:boolean){
    if(!this.conversation||this.snapshot.busy)throw new Error('引擎暂不可用');
    this.stop();this.update({busy:true,reminding:scheduled});
    const ctrl=new AbortController();this.conversation.controller=ctrl;
    try{await run(ctrl.signal);}
    finally{if(this.conversation.controller===ctrl)this.conversation.controller=null;this.update({busy:false,reminding:false});}
  }
  private async playReminderLine(caption:string,voice:string|undefined,signal:AbortSignal,onShown:()=>void,cacheAudio:boolean,current=()=>true){
    let shown=false,audioStarted=false;
    const show=async()=>{
      if(shown||signal.aborted||!current())return;
      shown=true;
      await this.pose({subtitle:caption,mouthMode:'auto',mouth:0},signal);
      if(!signal.aborted)onShown();
    };
    try{
      if(!voice){await show();return;}
      // Don't publish this reminder while audio is still being synthesized.
      const provider=this.services.speechProvider;
      const cacheKey=JSON.stringify([provider?.channel,provider?.speechMode,provider?.model,provider?.voice,provider?.textLanguage,provider?.speechSpeed,provider?.url,provider?.speechProxy,voice]);
      let bytes=cacheAudio?this.reminderAudio.get(cacheKey):undefined;
      if(!bytes){
        const audioSignal=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
        const data=await this.services.speech(voice,audioSignal);
        audioSignal.throwIfAborted();
        bytes=data.audio as string;
        if(cacheAudio){this.reminderAudio.set(cacheKey,bytes);if(this.reminderAudio.size>6)this.reminderAudio.delete(this.reminderAudio.keys().next().value!);}
      }
      await this.audio.ensureContext();signal.throwIfAborted();
      if(this.objectURL)URL.revokeObjectURL(this.objectURL);
      this.objectURL=URL.createObjectURL(new Blob([Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))],{type:'audio/wav'}));
      this.player.src=this.objectURL;await this.audio.file(this.player);
      const {startPlayback}=await this.modules('conversation');
      if(!current())return;
      await startPlayback(this.player,signal,async()=>{audioStarted=true;this.lifetime.audioStarted();await show();},true);
    }catch(e){if(!signal.aborted){await show();throw e;}}
    finally{this.audio.stop();if(audioStarted)this.lifetime.audioEnded();}
  }
  async touchVoice(){
    if(!this.settings.touchVoice||this.snapshot.busy||!this.conversation)return;
    const lines=[['老师可以在这里处理各种各样的工作。','03'],['老师，请选择您需要执行的工作。','03'],['这些是需要解决的工作。那就拜托您了。','03'],['混乱，该行动无法理解。请不要戳我，会出现故障。','13'],['我明白了。老师现在无事可做，很无聊。','12']];
    const index=this.voiceIndex++%lines.length;this.stop();this.update({busy:true,error:''});
    try{const controller=new AbortController();this.conversation.controller=controller;await this.audio.ensureContext();this.lifetime.expectAudio();this.player.src=`/voices/np0035_work_talk_${index+1}.ogg`;await this.audio.file(this.player);const {startPlayback}=await this.modules('conversation');await startPlayback(this.player,controller.signal,async()=>{this.lifetime.audioStarted();await this.pose({mouthMode:'auto',expression:lines[index][1],subtitle:lines[index][0]},controller.signal);},true);this.lifetime.audioEnded();this.update({status:'播放结束'});}catch(e){this.lifetime.audioEnded();if(!(e instanceof DOMException&&e.name==='AbortError'))this.update({error:String(e)});}finally{this.audio.stop();this.conversation.controller=null;this.update({busy:false});}
  }
  stop(){this.planController?.abort();this.conversation?.cancel();this.lifetime?.cancel();this.lifetime?.audioEnded();this.mouth?.reset();this.player.pause();this.audio?.stop();}
  async stopAndReset(){this.closeProposal();this.services.cancel();this.stop();try{await request('/api/action',{action:'stop'});}catch(error){this.update({error:String(error)});}}
  clear(){
    this.reminderDraft=undefined;this.draftTurns=[];this.activeExchange=undefined;
    this.services.cancel();this.stop();this.conversation?.clear();
    const cleared=this.deliveries.clear();
    this.closeProposal({messages:[],busy:false,
      status:cleared?'老师，想聊点什么？':'当前对话已清空，但本机提醒记录未能清除'});
  }
  dispose(){this.closeProposal();this.services.dispose();this.offs.forEach(fn=>fn());this.stop();this.audio?.dispose();if(this.objectURL)URL.revokeObjectURL(this.objectURL);}
}
