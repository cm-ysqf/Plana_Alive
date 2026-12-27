import {DictationButton} from './PushToTalk';
import {appendDictation,chatDraftLimit} from './dictation-draft';
import {isDeepSeek} from './ptt-audio';
import {useVoiceCall} from './useVoiceCall';
import {useVoiceCallSurface} from './VoiceCallSurface';
import {PhoneCall,PhoneOff} from 'lucide-react';
import {PointerEffectsSettings} from './PointerEffectsSettings';
import {DesktopSettings,InstrumentPanel,InstrumentSwitch,InstrumentSlider} from './DesktopSettings';
import {PanelAppearance,readPanelTheme,themeColor,type PanelTheme} from './PanelAppearance';
import {GlassBackdrop} from './GlassBackdrop';
import {StartupSequence} from './StartupSequence';
import {TacticalSelect} from './TacticalSelect';
import {FeedbackTickets,useFeedbackInbox} from './FeedbackTickets';
import {DeveloperPanel} from './DeveloperPanel';
import {enableTrace,traceEvent} from './developer-trace';
import {recordEvidence} from './feedback-evidence';
import {exportDiagnostics} from './diagnostics';
import {useCallback,useEffect,useId,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {Bell,MessageCircle,SlidersHorizontal,Sparkles,Volume2,Cloud,MessageSquareHeart,PanelLeft,ArrowUp,ArrowDown,Square,RotateCcw,Minus,X,ArrowUpRight,ChevronRight,Monitor,Move,Layers,Check,Eye,EyeOff,Download,AudioLines,Sun,Info,LoaderCircle} from 'lucide-react';
import {defaultSettings,initialize,saveSettings,importSettings,showCharacter,native,getCurrentWindow,on,request,emit,quitApp,type ProviderConfig,type Settings} from './native';
import {FeatureSettings,ProviderForm} from './FeatureSettings';
import {createAutomaticUpdater,smallPatchAvailable,formatBytes} from './auto-update';
import {checkReleases,showPanel,installUpdate} from './native';
import {ChatEngine,reminderConfirmSeconds,type ReminderProposal} from './engine';
import {ReminderSettings} from './ReminderSettings';
import {reminderLine,type Reminder} from './reminders';
import './reminder-confirm.css';
import {MessageAuthor} from './MessageAuthor';
import {UpdateDialog} from './UpdateDialog';

const sections=[
  {id:'chat',label:'与普拉娜对话',icon:MessageCircle,group:'陪伴 · COMPANION'},
  {id:'reminders',label:'定时任务',icon:Bell,group:''},
  {id:'character',label:'桌面与角色',icon:Sparkles,group:''},
  {id:'appearance',label:'外观与感受',icon:SlidersHorizontal,group:'设置 · CONFIGURATION'},
  {id:'agent',label:'感知与主动陪伴',icon:Eye,group:''},
  {id:'live',label:'直播互动',icon:MessageCircle,group:''},
  {id:'system',label:'启动与更新',icon:Monitor,group:''},
  {id:'voice',label:'语音与字幕',icon:Volume2,group:''},
  {id:'connection',label:'连接与服务',icon:Cloud,group:''},
  {id:'developer',label:'开发者模式',icon:SlidersHorizontal,group:''},
  {id:'feedback',label:'反馈与建议',icon:MessageSquareHeart,group:''}
];
const titles:Record<string,[string,string]>={reminders:['把时间交给普拉娜。','到点提醒，不同的事用不同的话。'],agent:['陪伴，也有自己的思绪。','看见当下，在合适的时候自然开口。'],live:['与直播间，一起聊天。','接住每一条被选中的弹幕。'],system:['准备好，下一次相见。','启动、快捷操作、公告与版本。'],chat:['今天，想聊些什么？','把琐碎的日常，也说给我听吧。'],character:['留一点空间，给陪伴。','让普拉娜以舒服的大小，停留在你的桌面。'],appearance:['刚刚好的，轻盈。','通透的色彩、柔和的边缘，以及顺手的每一次点击。'],voice:['听见，也看见。','让每一句回应都有合适的声音与停留时间。'],connection:['让回应，始终在线。','查看真实连接状态，并管理本机设置。'],developer:['看清，每一步工作。','查看完整工作链，并调整高级生成参数。'],feedback:['一起，让她变得更好。','想要的功能、遇到的问题，都可以在这里告诉我们。']};
function Card({title,description,children,className=''}:{title:string;description?:string;children:ReactNode;className?:string}){return <section className={`card ${className}`}><div className="card-heading"><h2>{title}</h2>{description&&<details className="card-help"><summary aria-label={`${title}说明`}>说明</summary><p>{description}</p></details>}</div>{children}</section>;}
function Toggle({title,description,value,onChange,disabled=false}:{title:string;description?:string;value:boolean;onChange:(value:boolean)=>void;disabled?:boolean}){return <label className="setting-row"><span title={description}><strong>{title}</strong>{description&&<small>{description}</small>}</span><input className="switch" type="checkbox" role="switch" aria-description={description} checked={value} disabled={disabled} onChange={e=>onChange(e.target.checked)}/></label>;}
function Range({label,value,min,max,step=1,suffix='',onCommit}:{label:string;value:number;min:number;max:number;step?:number;suffix?:string;onCommit:(value:number)=>void}){
  const id=useId();
  const [draft,setDraft]=useState(value);const [numberText,setNumberText]=useState(String(value));
  useEffect(()=>{setDraft(value);setNumberText(String(Number(value.toFixed(2))));},[value]);
  const commit=(candidate:number)=>{
    const next=Number(Math.min(max,Math.max(min,min+Math.round((candidate-min)/step)*step)).toFixed(2));
    setDraft(next);setNumberText(String(next));if(next!==value)onCommit(next);
  };
  const commitNumber=()=>{const parsed=Number(numberText);if(numberText.trim()===''||!Number.isFinite(parsed)){setNumberText(String(draft));return;}commit(parsed);};
  return <div className="range-field"><div className="range-heading"><label htmlFor={id}>{label}</label><div className="range-value"><input type="number" aria-label={`${label}数值`} min={min} max={max} step={step} value={numberText} onChange={e=>setNumberText(e.target.value)} onBlur={commitNumber} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){e.preventDefault();setNumberText(String(draft));}}}/>{suffix&&<span>{suffix.trim()}</span>}</div></div><input style={{'--range-fill':`${(draft-min)/(max-min)*100}%`} as React.CSSProperties} id={id} type="range" min={min} max={max} step={step} value={draft} onChange={e=>{const next=Number(e.target.value);setDraft(next);setNumberText(String(next));}} onPointerUp={()=>commit(draft)} onKeyUp={e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))commit(draft);}} onBlur={()=>commit(draft)}/><div className="range-ends"><span>{min}{suffix}</span><span>{max}{suffix}</span></div></div>;
}
function ConfirmTask({proposal,busy}:{proposal:ReminderProposal;busy:boolean}){
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    dialog.querySelector('button')?.focus();
    return()=>dialog.close();
  },[proposal]);
  return <dialog ref={ref} className="feature-modal reminder-confirm" aria-labelledby="reminder-question" aria-describedby="reminder-details"
    onCancel={e=>{e.preventDefault();void proposal.resolve(false);}}>
    <h2 id="reminder-question"><Bell size={17}/>是否设置定时任务？</h2>
    <div id="reminder-details">
      <strong>{proposal.title}</strong>
      <p><time dateTime={proposal.when}>{proposal.when.replace('T',' ')}</time> · {proposal.daily?'每天':'仅一次'}</p>
      <small>请在 {reminderConfirmSeconds} 秒内且在任务到点前确认，否则自动取消。</small>
      <small>按电脑本地时间，到点每 30 秒提醒一次。回复消息或满 5 分钟后停止。到点时会向自定义文字模型发送任务摘要和时间。{proposal.voice?'台词会交给已配置的语音服务播报。':'本次仅显示文字。'}</small>
    </div>
    <div className="feature-actions">
      <button type="button" className="button" onClick={()=>void proposal.resolve(false)}>取消</button>
      <button type="button" className="button primary" disabled={busy} onClick={()=>void proposal.resolve(true)}>确认设置</button>
    </div>
  </dialog>;
}
export function App(){
  const [startupVisible,setStartupVisible]=useState(()=>readPanelTheme().startupAnimation);
  const [initializationError,setInitializationError]=useState('');
  const [page,setPage]=useState('character');const [accountOpen,setAccountOpen]=useState(false);const accountRef=useRef<HTMLDivElement>(null);const accountButton=useRef<HTMLButtonElement>(null);const [panelTheme,setPanelTheme]=useState(readPanelTheme);
  useEffect(()=>{document.documentElement.style.setProperty('--accent',themeColor(panelTheme));document.documentElement.dataset.theme=panelTheme.mode;},[panelTheme]);
  const changeTheme=(value:PanelTheme)=>{setPanelTheme(value);try{localStorage.setItem('plana-panel-theme',JSON.stringify(value));}catch{notify('外观已应用，但本机偏好存储不可用。');}};
  useEffect(()=>{if(!accountOpen)return;const close=(event:PointerEvent)=>{if(!(event.target as Element).closest('.tactical-options')&&!accountRef.current?.contains(event.target as Node)&&!accountButton.current?.contains(event.target as Node))setAccountOpen(false);};const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){setAccountOpen(false);accountButton.current?.focus();}};document.addEventListener('pointerdown',close);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',key);};},[accountOpen]);const [settings,setSettings]=useState<Settings>(defaultSettings);const [version,setVersion]=useState('正在读取…');
  const [engine]=useState(()=>new ChatEngine());const snapshot=useSyncExternalStore(engine.subscribe,engine.read);
  const [micActive,setMicActive]=useState(false);
  const [dictationStatus,setDictationStatus]=useState('');
  const messageDraft=useRef<HTMLTextAreaElement>(null);
  const call=useVoiceCall(engine);
  const [text,setText]=useState('');const [mode,setMode]=useState('chat');const [announcement,setAnnouncement]=useState<any>();const [shown,setShown]=useState(false);const [saving,setSaving]=useState(false);const [notice,setNotice]=useState('');
  const [exporting,setExporting]=useState(false);const [exportPath,setExportPath]=useState('');
  const [initialized,setInitialized]=useState(false);
  const [updateOpen,setUpdateOpen]=useState(false);const promptedUpdate=useRef('');
  const feedbackInbox=useFeedbackInbox(initialized&&!startupVisible);
  useEffect(()=>{enableTrace(settings.developerMode);},[settings.developerMode]);
  const conversationArea=useRef<HTMLDivElement>(null);const conversationMessages=useRef<HTMLDivElement>(null);const followLatest=useRef(true);const [showLatest,setShowLatest]=useState(false);const noticeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  useVoiceCallSurface(call,!!(snapshot.approval||snapshot.reminderProposal),notify);
  function beginCall(){
    if(!native||micActive||call.active||mode!=='chat'||snapshot.updating||snapshot.busy||snapshot.reminderProposal||snapshot.approval)return;
    if(!snapshot.ready||!isDeepSeek(engine.services.provider)){
      setPage('connection');notify('请先配置 DeepSeek 官方文本通道和 API Key。');return;
    }
    if(!settings.chatVoice){notify('请先将输入框下方的「仅文字」切换为「语音回应」。');return;}
    const speech=engine.services.speechProvider;
    if(!speech?.ready||speech.channel!=='custom'||!['gpt-sovits','fish-audio'].includes(speech.speechMode||'')){
      setPage('connection');notify('请先配置 GPT-SoVITS 或 Fish Audio 语音通道。');return;
    }
    followLatest.current=true;
    call.start();
  }
  function notify(message:string){setNotice(message);clearTimeout(noticeTimer.current);noticeTimer.current=setTimeout(()=>setNotice(''),5000);}
  useEffect(()=>{
    let alive=true;let off:(()=>void)|undefined;
    initialize().then(async value=>{if(alive){if(value.updateRestart)setStartupVisible(false);setSettings(value.settings);engine.settings=value.settings;engine.sessionConsentChanged(value.sessionAutoApprove);setVersion(value.version);if(native){await showCharacter(true);setShown(true);engine.services.characterVisible=true;await engine.start();}}}).catch(e=>{if(alive){setInitializationError(String(e));notify(String(e));}}).finally(()=>{if(alive)setInitialized(true);});
    if(native){void on<Settings>('settings-changed',value=>{if(alive){setSettings(value);const previous=engine.settings;engine.settings=value;engine.services.settingsChanged(previous);}}).then(fn=>{if(alive)off=fn;else fn();});}
    return()=>{alive=false;off?.();engine.dispose();clearTimeout(noticeTimer.current);};
  },[engine]);
  useEffect(()=>{
    if(!native)return;
    let alive=true;const subscriptions:Array<()=>void>=[];
    const register=<T,>(name:string,handler:(value:T)=>void)=>{void on<T>(name,handler).then(fn=>{if(alive)subscriptions.push(fn);else fn();});};
    const broadcast=()=>{const {ready,busy,reminding,status,error,reminderProposal}=engine.read();void emit('character-chat-status',{ready:ready||engine.reminderActive,busy:!!reminderProposal||busy&&!reminding,status,error}).catch(()=>{});};
    register<boolean>('session-consent-changed',value=>engine.sessionConsentChanged(value));
    register<string>('panel-navigate',value=>{if(value==='character')setPage('character');});
    register<{requestId:string;stage:string;data:unknown}>('feedback-wire',value=>recordEvidence(value.stage,{requestId:value.requestId,data:value.data}));
    register<{requestId:string;stage:string;data:unknown}>('developer-wire',value=>traceEvent(value.stage,{requestId:value.requestId,data:value.data}));
    register('show-update',()=>setUpdateOpen(true));
    register<{message:string}>('webview-recovery',value=>notify(value.message));
    register<boolean>('character-visibility',setShown);
    register('character-status-request',broadcast);
    register<{id:string;text:string}>('character-chat-send',message=>{
      const current=engine.read();const error=engine.canSend(message.text)?'':current.reminderProposal?'请先确认或取消定时任务':current.busy?'正在回复，请稍后再发送':'正在连接，请稍后再试';
      if(!error)void engine.send(message.text);
      void emit('character-chat-receipt',{id:message.id,accepted:!error,error}).catch(()=>{});
    });
    const off=engine.subscribe(broadcast);broadcast();
    return()=>{alive=false;off();subscriptions.forEach(fn=>fn());};
  },[engine]);
  useEffect(()=>{
    if(!native)return;let alive=true;
    const check=async()=>{try{const value=await checkReleases();if(!alive)return;engine.update({release:value});const notice=value.announcement;const newNotice=notice?.id&&notice.body&&localStorage.getItem('next-announcement')!==notice.id;const newVersion=value.available&&promptedUpdate.current!==value.version&&!(engine.settings.autoUpdatePatches&&smallPatchAvailable(value));if(newNotice||newVersion){setAnnouncement(notice);setUpdateOpen(true);promptedUpdate.current=value.version||'';void showPanel().catch(()=>{});}}catch(error){engine.diagnostic('announcement_check_failed',{});}};
    void check();const timer=setInterval(()=>void check(),1800000);return()=>{alive=false;clearInterval(timer);};
  },[engine]);
  useEffect(()=>{
    if(!native||!initialized||startupVisible)return;
    const updater=createAutomaticUpdater({
      read:()=>({enabled:engine.settings.autoUpdatePatches,release:engine.read().release,busy:engine.read().busy,typing:engine.services.typing,live:!!engine.services.liveStatus.enabled,approval:!!engine.read().approval||!!engine.read().reminderProposal}),
      install:version=>installUpdate(version,'auto'),
      started:()=>engine.update({busy:true,updating:true,updateStatus:'正在自动安装小补丁…'}),
      failed:()=>{engine.diagnostic('automatic_patch_failed',{});},
      finished:()=>engine.update({busy:false,updating:false,updateStatus:undefined})
    });
    let alive=true;let offProgress:(()=>void)|undefined;
    void on<{phase:string;received:number;total:number}>('update-progress',p=>{if(engine.read().updating)engine.update({updateStatus:p.phase==='downloading'?`正在自动下载小补丁：${formatBytes(p.received)} / ${formatBytes(p.total)}`:'正在校验并安装小补丁…'});}).then(off=>{if(alive)offProgress=off;else off();});
    const off=engine.subscribe(()=>void updater.tick());const timer=setInterval(()=>void updater.tick(),10000);void updater.tick();
    return()=>{alive=false;updater.stop();off();offProgress?.();clearInterval(timer);};
  },[engine,initialized,startupVisible]);
  async function previewReminder(r:Reminder){
    const written=!r.custom.trim()?r.meaning?.fallback:undefined;
    const {caption,voice}=written?{caption:written.reply,voice:written.speech}:reminderLine(r);
    const shown=()=>{if(!engine.services.characterVisible||!engine.settings.subtitlesEnabled)notify(caption);};
    try{await engine.remind(caption,voice,shown);}
    catch{notify('试听失败，请检查语音服务。');}
  }
  useEffect(()=>{
    if(!native||!initialized||initializationError)return;
    const run=()=>engine.tickReminders(caption=>{
      if(!engine.services.characterVisible||!engine.settings.subtitlesEnabled)notify(caption);
    });
    run();const timer=window.setInterval(run,1000);
    window.addEventListener('focus',run);
    return()=>{clearInterval(timer);window.removeEventListener('focus',run);};
  },[engine,initialized,initializationError]);
  useEffect(()=>{engine.services.typing=Boolean(call.active||micActive||text.trim()||snapshot.reminderProposal);if(text.trim())engine.services.touch();},[text,engine,snapshot.reminderProposal,micActive,call.active]);
  const updateConversationScroll=useCallback((log:HTMLDivElement)=>{
    const distance=log.scrollHeight-log.clientHeight-log.scrollTop;
    followLatest.current=distance<=32;
    setShowLatest(distance>4);
  },[]);
  function jumpToLatest(){
    const log=conversationArea.current;
    if(!log)return;
    log.scrollTop=log.scrollHeight;
    log.focus({preventScroll:true});
    updateConversationScroll(log);
  }
  useLayoutEffect(()=>{
    const log=conversationArea.current;
    // Returning to chat remounts the log even when the messages have not changed.
    if(!log){followLatest.current=true;setShowLatest(false);return;}
    if(followLatest.current||!snapshot.messages.length)log.scrollTop=log.scrollHeight;
    updateConversationScroll(log);
  },[page,snapshot.messages,updateConversationScroll]);
  const hasMessages=snapshot.messages.length>0;
  useLayoutEffect(()=>{
    const log=conversationArea.current;
    if(!log||!hasMessages)return;
    const observer=new ResizeObserver(()=>updateConversationScroll(log));
    observer.observe(log);
    if(conversationMessages.current)observer.observe(conversationMessages.current);
    return()=>observer.disconnect();
  },[page,hasMessages,updateConversationScroll]);
  async function update(patch:Partial<Settings>){
    if(!native){const next={...settings,...patch};setSettings(next);engine.settings=next;notify('这是界面预览；原生客户端会自动保存设置。');return;}
    setSaving(true);try{const next=await saveSettings(patch);setSettings(next);engine.settings=next;notify('已保存');}catch(e){if(patch.liveUserRules)throw e;notify(String(e));}finally{setSaving(false);}
  }
  async function toggleCharacter(){try{await showCharacter(!shown);setShown(!shown);}catch(e){notify(String(e));}}
  function insertDictation(line:string,provider:ProviderConfig){
    const field=messageDraft.current;
    if(!field||engine.services.provider!==provider||engine.mode!=='chat')return '当前通道已变化，未写入草稿。';
    const next=appendDictation(field.value,line);
    if(next===null)return '转写全文超出输入框上限，原草稿已保留。';
    setText(next);
    field.focus({preventScroll:true});
    return '';
  }
  function send(){if(call.active||micActive||!native||!engine.canSend(text))return;const value=text;setText('');setDictationStatus('');void engine.send(value);}
  const toggle=(key:keyof Settings,title:string,description?:string)=><Toggle title={title} description={description} value={Boolean(settings[key])} disabled={saving} onChange={value=>void update({[key]:value})}/>;
  const saveNotice=saving?'正在保存…':'设置自动保存在本机';
  return <><div inert={startupVisible} aria-hidden={startupVisible||undefined} className={`app-shell ${native?'native':'web-preview'} ${settings.transitionsEnabled?'':'reduce-motion'}`} style={{'--glass-opacity':settings.panelOpacity,'--accent':themeColor(panelTheme),'--accent-alpha':panelTheme.alpha,'--ui-scale':panelTheme.scale} as React.CSSProperties}>
    <aside className="sidebar"><GlassBackdrop enabled={panelTheme.glass&&!startupVisible}/>
      <div className="brand" data-tauri-drag-region><div className="brand-symbol"><Sparkles size={23} strokeWidth={1.3}/></div><div><strong>什亭之匣</strong><small>PLANA ALIVE</small></div></div>
      <nav aria-label="主导航">{sections.map(section=><div key={section.id}>{section.group&&<p className="nav-group">{section.group}</p>}<button className={`nav-item ${page===section.id?'active':''}`} aria-current={page===section.id?'page':undefined} onClick={()=>setPage(section.id)}><section.icon size={16} strokeWidth={1.7}/><span>{section.label}</span>{page===section.id&&<span className="nav-indicator"/>}</button></div>)}</nav>
      <div className="sidebar-bottom"><button ref={accountButton} className="account-trigger" aria-label="普拉娜工作区" aria-expanded={accountOpen} aria-controls={accountOpen?'account-panel':undefined} onClick={()=>setAccountOpen(!accountOpen)}><div className="companion-avatar"><Sparkles size={20}/></div><span><strong>普拉娜</strong><small><i className={snapshot.ready?'online-dot':'offline-dot'}/>{snapshot.ready?'已连接':native?'连接中':'界面预览'}</small></span><ChevronRight size={13}/></button></div>


    </aside>
      {accountOpen&&<div className="account-panel" id="account-panel" ref={accountRef} role="region" aria-label="普拉娜工作区设置"><div className="account-heading"><div className="companion-avatar"><Sparkles size={23}/></div><div><strong>普拉娜</strong><small>PLANA ALIVE · 本机工作区</small></div><button className="icon-button" aria-label="关闭工作区设置" onClick={()=>{setAccountOpen(false);accountButton.current?.focus();}}><X size={14}/></button></div><div className="account-version"><span>客户端版本</span><code>{version}</code></div><div className="setting-row"><span>语言</span><span className="secondary">简体中文</span></div><div className="setting-row"><span>界面缩放</span><TacticalSelect aria-label="界面缩放" value={panelTheme.scale} onChange={event=>changeTheme({...panelTheme,scale:Number(event.target.value)})}><option value={.9}>90%</option><option value={1}>100%</option><option value={1.1}>110%</option></TacticalSelect></div><div className="setting-row"><span>外观模式</span><TacticalSelect aria-label="外观模式" value={panelTheme.mode} onChange={event=>changeTheme({...panelTheme,mode:event.target.value==='light'?'light':'dark'})}><option value="dark">深色</option><option value="light">浅色</option></TacticalSelect></div><Toggle title="显示桌面角色" value={shown} onChange={()=>void toggleCharacter()} disabled={!native}/><Toggle title="界面动效" value={settings.transitionsEnabled} onChange={value=>void update({transitionsEnabled:value})}/><Toggle title="自动安装小补丁" value={settings.autoUpdatePatches} onChange={value=>void update({autoUpdatePatches:value})}/><Toggle title="开发者模式" value={settings.developerMode} onChange={value=>void update({developerMode:value})}/><button className="button account-settings" onClick={()=>{setPage('connection');setAccountOpen(false);}}>连接与本机设置<ArrowUpRight size={13}/></button></div>}
    <div className="workspace">
      <header className="titlebar"><div className="breadcrumb" data-tauri-drag-region><PanelLeft size={15}/><span>PLANA</span><ChevronRight size={12}/><span>{sections.find(s=>s.id===page)?.label}</span></div><div className="window-buttons"><span className="preview-label">DESKTOP · NEXT</span><button aria-label="最小化" onClick={()=>{if(native)void getCurrentWindow().minimize();}}><Minus size={16}/></button><button className="close" aria-label="关闭面板" title={call.active?'挂断通话并收起面板':'收起面板，角色继续运行'} onClick={()=>{if(native)void getCurrentWindow().close();}}><X size={16}/></button></div></header>
      <main className={`content page-${page} ${page==='chat'?'chat-content':''}`}>
        <div className="page-heading"><div><span className="eyebrow">{page==='chat'?'COMPANION / CHAT':'WORKSPACE / SETTINGS'}</span><h1>{sections.find(section=>section.id===page)?.label}</h1><p>{titles[page][1]}</p></div>{page==='chat'?<div className="connection-pill"><i className={snapshot.ready?'online-dot':'offline-dot'}/>{snapshot.ready?'云端已连接':native?'连接中':'浏览器预览'}</div>:<span className="save-caption"><Check size={13}/>{saveNotice}</span>}</div>
        {!native&&<div className="preview-notice"><Info size={15}/>当前是界面预览。聊天、桌面角色和设置保存由原生客户端提供。</div>}
        {page==='chat'&&<>
          <div className="conversation-wrap"><div ref={conversationArea} className="conversation-area" role="log" aria-live="polite" tabIndex={-1} onScroll={event=>updateConversationScroll(event.currentTarget)}>
            {!snapshot.messages.length?<div className="welcome-scene"><div className="halo-orbit"><div className="halo-ring"/><Sparkles size={35} strokeWidth={1}/></div><span className="tiny-label">PLANA IS HERE</span><h2>老师，我在这里。</h2><p>不必想好开场白，想到什么就说什么。</p><div className="suggestion-chips">{['陪我聊聊今天的事','有些累，想休息一下','你现在在想什么？'].map(value=><button key={value} onClick={()=>setText(value)}>{value}<ArrowUpRight size={13}/></button>)}</div></div>:<div ref={conversationMessages} className="messages">{snapshot.messages.map(message=><article key={message.id} className={`message ${message.role}`}><MessageAuthor role={message.role} at={message.at} kind={message.kind}/><p>{message.text}</p></article>)}</div>}
          </div>{showLatest&&snapshot.messages.length>0&&<button type="button" className="chat-jump-latest" title="跳到最新消息" aria-label="跳到最新消息" onClick={jumpToLatest}><ArrowDown size={17} aria-hidden="true"/></button>}</div>
          <div className="composer-wrap">
            {settings.agentEnabled&&settings.visionEnabled&&snapshot.visionStatus&&<p className="feature-status" role="status">{snapshot.visionStatus}</p>}
            {snapshot.error&&<div className="error-banner" role="alert">{snapshot.error}<button onClick={()=>void engine.start()}><RotateCcw size={13}/>重新连接</button><button onClick={()=>setPage('feedback')}><Download size={13}/>诊断日志</button></div>}
            {mode==='chat'&&<div className="voice-composer-strip">
              {call.active?<><button type="button" className="plana-call-button is-on" onClick={call.hangup}><PhoneOff size={15}/>挂断通话</button>
                <span role="status">{call.muted?'麦克风已静音':call.phase==='error'?'通话已暂停，请在悬浮窗中重试':'通话中，请使用悬浮窗控制麦克风'}</span></>:
               <><button type="button" className="plana-call-button" title="自动分句，录音交给 DeepSeek 识别并发送，按量计费" disabled={!native||micActive||!!(snapshot.updating||snapshot.busy||snapshot.reminderProposal||snapshot.approval)} onClick={beginCall}>
                  <PhoneCall size={15}/>和普拉娜通话
                </button><span>通话时，录音会分段交给 DeepSeek 转写并自动发送，按量计费。最小化后仍会聆听。</span></>}
            </div>}
            <div className="composer" inert={call.active}>
              <textarea ref={messageDraft} disabled={snapshot.updating} aria-label="给普拉娜的消息" value={text} maxLength={chatDraftLimit} placeholder="老师，想和我说些什么？" rows={2} onChange={e=>{setText(e.target.value);engine.services.touch();}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(!e.repeat)send();}}}/>
              <div className="composer-toolbar">
                <TacticalSelect aria-label="对话模式" value={mode} disabled={snapshot.busy||micActive} onChange={e=>{setMode(e.target.value);engine.mode=e.target.value;}}>
                  <option value="chat">角色对话</option><option value="voice">台词语音</option><option value="subtitle">仅显示字幕</option>
                </TacticalSelect>
                <button className={'voice-button '+(settings.chatVoice?'enabled':'')} aria-pressed={settings.chatVoice} onClick={()=>void update({chatVoice:!settings.chatVoice})}><AudioLines size={16}/>{settings.chatVoice?'语音回应':'仅文字'}</button>
                <div className="composer-actions">
                  {snapshot.messages.length>0&&<button className="icon-button" title="清空对话及提醒记录（保留定时任务）" aria-label="清空对话" disabled={snapshot.busy} onClick={()=>engine.clear()}><RotateCcw size={15}/></button>}
                  <div className="composer-send-actions">
                    {mode==='chat'&&!call.active&&<DictationButton provider={engine.services.provider}
                      disabled={!!(!initialized||snapshot.updating||snapshot.busy||snapshot.reminderProposal||snapshot.approval||updateOpen||startupVisible)}
                      active={setMicActive} report={setDictationStatus} insert={insertDictation}
                      configure={()=>{setPage('connection');notify('请在「文本回复通道」填写官方 DeepSeek API Key。');}}/>}
                    {snapshot.updating?<span role="status">安装更新中…</span>:
                      snapshot.busy&&!snapshot.reminding?<button className="send-button stop-button" aria-label="停止回复" onClick={()=>void engine.stopAndReset()}><Square size={15}/><span>停止</span></button>:
                      <button className="send-button" aria-label="发送消息" disabled={micActive||!native||!engine.canSend(text)} onClick={send}><ArrowUp size={18}/><span>发送</span></button>}
                  </div>
                </div>
              </div>
            </div>
            <div className="composer-caption">
              <span id="composer-dictation-status" role="status" className={dictationStatus?'dictation-status':undefined}>{!dictationStatus&&snapshot.busy&&<LoaderCircle size={11} className="spin"/>}{dictationStatus||(native?(snapshot.updateStatus||snapshot.status):'启动原生客户端后，即可与普拉娜交谈')}</span>
              <span>Enter 发送 · Shift + Enter 换行</span>
            </div>
          </div>
        </>}
        {['agent','live','system'].includes(page)&&<FeatureSettings page={page} settings={settings} update={update} engine={engine} notify={notify}/> }
        {page==='reminders'&&<ReminderSettings notify={notify} busy={snapshot.busy} preview={previewReminder}/>}
        {page==='character'&&<DesktopSettings settings={settings} update={update} shown={shown} toggleCharacter={toggleCharacter} notify={notify}/>}
        {page==='appearance'&&<div className="instrument-grid appearance-grid"><InstrumentPanel title="APPEARANCE" subtitle="玻璃与显示"><div className="instrument-row"><span>明暗模式</span><TacticalSelect aria-label="明暗模式" value={panelTheme.mode} onChange={event=>changeTheme({...panelTheme,mode:event.target.value==='light'?'light':'dark'})}><option value="dark">深色</option><option value="light">浅色</option></TacticalSelect></div><InstrumentSwitch label="侧栏桌面毛玻璃" help="实时模糊侧栏后方的真实桌面，仅在本机处理。独立取景避开自身，截屏和录屏仍可显示窗口。" value={panelTheme.glass} change={value=>changeTheme({...panelTheme,glass:value})}/><InstrumentSlider label="底色浓度" value={Math.round(settings.panelOpacity*100)} min={0} max={100} unit="%" commit={value=>void update({panelOpacity:value/100})}/><InstrumentSwitch label="界面过渡动效" value={settings.transitionsEnabled} change={value=>void update({transitionsEnabled:value})}/><InstrumentSwitch label="什亭之匣启动动画" help="参考阿罗娜连接界面的启动演出，可随时跳过。" value={panelTheme.startupAnimation} change={value=>changeTheme({...panelTheme,startupAnimation:value})}/><div className="instrument-row"><span>连接界面演出</span><button className="button" onClick={()=>setStartupVisible(true)}>预览启动动画</button></div><div className="instrument-row"><span>角色渲染质量</span><TacticalSelect aria-label="角色渲染质量" value={settings.renderScale} onChange={event=>void update({renderScale:Number(event.target.value)})}><option value={1}>标准</option><option value={1.5}>精细 · 推荐</option><option value={2}>高精度</option></TacticalSelect></div><div className="instrument-row"><span>界面缩放</span><TacticalSelect aria-label="面板缩放" value={panelTheme.scale} onChange={event=>changeTheme({...panelTheme,scale:Number(event.target.value)})}><option value={.9}>90%</option><option value={1}>100%</option><option value={1.1}>110%</option></TacticalSelect></div></InstrumentPanel><PanelAppearance theme={panelTheme} change={changeTheme}/><PointerEffectsSettings/></div>}
        {page==='voice'&&<div className="settings-stack"><Card title="语音回应" description="保留逐句合成和连续播放，让文字、声音与角色表情一起呈现。">{toggle('chatVoice','聊天回复时播放语音','关闭后仍可阅读完整回复')}{toggle('bubbleAlwaysOnTop','字幕始终置顶')}{toggle('subtitlesEnabled','显示角色字幕','跟随当前语音分句显示，避免长时间遮挡桌面')}</Card><Card title="字幕外观" description="气泡自动贴近头部并选择屏幕内可用的一侧。水平间距为正时远离人物、为负时靠近人物，切换左右侧后方向含义不变。"><div className="subtitle-preview"><span>老师，我会陪着您。</span><small>字幕样式预览</small></div><div className="two-columns"><Range label="字幕字号" value={settings.subtitleFontSize} min={12} max={32} suffix=" px" onCommit={v=>void update({subtitleFontSize:v})}/><Range label="字幕气泡宽度" value={settings.subtitleWidth} min={30} max={95} onCommit={v=>void update({subtitleWidth:v})}/><Range label="字幕水平间距" value={settings.subtitleX} min={-40} max={40} suffix="%" onCommit={v=>void update({subtitleX:v})}/><Range label="字幕垂直偏移" value={settings.subtitleY} min={-40} max={90} suffix="%" onCommit={v=>void update({subtitleY:v})}/><Range label="最多显示行数" value={settings.subtitleMaxLines} min={2} max={8} suffix=" 行" onCommit={v=>void update({subtitleMaxLines:v})}/></div></Card><Card title="合适的停留"><div className="two-columns"><Range label="语音结束后" value={settings.subtitleTailSeconds} min={0} max={5} step={.1} suffix=" 秒" onCommit={v=>void update({subtitleTailSeconds:v})}/><Range label="无语音最长停留" value={settings.subtitleSilentSeconds} min={2} max={15} suffix=" 秒" onCommit={v=>void update({subtitleSilentSeconds:v})}/></div></Card></div>}
        {page==='connection'&&<div className="settings-stack connection-settings"><div className="connection-column"><Card title="服务通道"><div className="service-status"><div className={`service-icon ${snapshot.ready?'connected':''}`}><Cloud size={24}/></div><div><strong>{snapshot.ready?'回复通道已就绪':'等待配置回复通道'}</strong><p>{native?(snapshot.updateStatus||snapshot.status):'浏览器预览不会请求云端服务'}</p></div><button className="button" onClick={()=>void engine.start()} disabled={!native||snapshot.busy}><RotateCcw size={14}/>重新连接</button></div><dl className="detail-list"><div><dt>回复通道</dt><dd>{engine.services.provider?.channel==='custom'?'自定义 API':'内置服务器'}</dd></div><div><dt>模型</dt><dd>{snapshot.model||'连接后读取'}</dd></div><div><dt>客户端</dt><dd>{version}</dd></div><div><dt>运行框架</dt><dd>Rust · Tauri · WebView2</dd></div></dl></Card><ProviderForm speech engine={engine} notify={notify}/></div><div className="connection-column"><ProviderForm engine={engine} notify={notify}/><Card title="本机设置" description="可读取旧客户端中兼容的窗口、构图和字幕设置。"><div className="setting-row"><span><strong>迁移旧版偏好</strong><small>保留旧客户端及其原始设置</small></span><button className="button" disabled={!native||saving} onClick={()=>{setSaving(true);importSettings().then(value=>{setSettings(value);const previous=engine.settings;engine.settings=value;engine.services.settingsChanged(previous);notify('已导入兼容设置');}).catch(e=>notify(String(e))).finally(()=>setSaving(false));}}><Download size={14}/>导入</button></div></Card></div><button className="button" disabled={!native} onClick={()=>void quitApp()}>退出软件</button><div className="migration-note"><Info size={17}/><p>当前为新架构预览版；旧版 Electron 热补丁与新版可执行文件不兼容。</p></div></div>}
        {page==='developer'&&<DeveloperPanel settings={settings} update={update} notify={notify} previewAnimation={async action=>{await showCharacter(true);setShown(true);await engine.services.previewAnimation(action);}}/>}
        {<div className="settings-stack" style={page==='feedback'?undefined:{display:'none'}}><FeedbackTickets version={version} notify={notify} state={feedbackInbox} messages={snapshot.messages}/></div>}
      </main>
      {page!=='chat'&&<footer className="app-footer"><span>PLANA ALIVE <i/>一份安静的陪伴</span><span>{version}</span></footer>}
    </div>
    {snapshot.reminderProposal&&<ConfirmTask proposal={snapshot.reminderProposal} busy={snapshot.busy||!!snapshot.updating}/>}
    {snapshot.approval&&<div className="modal-shade"><section className="feature-modal" role="dialog" aria-modal="true" aria-label="本机操作确认"><h2>执行这一次本机操作？</h2><p>{({open_app:'打开程序',open_folder:'打开文件夹',open_url:'打开网页'} as Record<string,string>)[snapshot.approval.title]||snapshot.approval.title}</p><code>{snapshot.approval.target}</code><div className="feature-actions"><button className="button" autoFocus onClick={()=>snapshot.approval?.resolve(false)}>取消</button><button className="button primary" onClick={()=>snapshot.approval?.resolve(true)}>执行一次</button></div></section></div>}
    {!snapshot.reminderProposal&&!startupVisible&&updateOpen&&snapshot.release&&<UpdateDialog release={{...snapshot.release,announcement:announcement||snapshot.release.announcement}} busy={snapshot.busy} onClose={()=>{const id=snapshot.release?.announcement?.id;if(id)localStorage.setItem('next-announcement',id);setAnnouncement(undefined);setUpdateOpen(false);}}/>}
    {!snapshot.reminderProposal&&!snapshot.approval&&!updateOpen&&feedbackInbox.popup}
    {notice&&<div className="toast" role="status"><Check size={15}/>{notice}</div>}
  </div>{startupVisible&&<StartupSequence outcome={!initialized?'pending':initializationError||snapshot.error?'error':!native?'preview':snapshot.ready?'connected':'offline'} detail={initializationError||snapshot.error||snapshot.status} motion={settings.transitionsEnabled} onDone={()=>setStartupVisible(false)}/>}</>;
}
