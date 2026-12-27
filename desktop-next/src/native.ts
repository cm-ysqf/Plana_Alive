export type LiveUserRule={id:string;enabled:boolean;matchType:"uid"|"name";target:string;identity:string;address:string};
import {traceCall} from './developer-trace';
import {evidenceCall} from './feedback-evidence';
import {invoke as rawInvoke, isTauri} from '@tauri-apps/api/core';
import {emit, listen} from '@tauri-apps/api/event';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {recordError,nativeError} from './diagnostics';
async function invoke<T=unknown>(command:string,args?:Record<string,unknown>):Promise<T>{
  const started=performance.now();
  try{const traced=['cloud_request','provider_generate','speech_generate','desktop_context','desktop_presence','desktop_tool','capture_window','live_command'].includes(command)&&!String(args?.route||'').startsWith('/api/feedback');const run=()=>rawInvoke<T>(command,args);const recorded=()=>command==='provider_generate'||command==='cloud_request'&&args?.route==='/api/chat'?evidenceCall(command,args,run):run();return traced?await traceCall(command,args,recorded):await recorded();}catch(error){const failure=nativeError(error);recordError(command,failure,performance.now()-started,command==='provider_generate'?(args?.vision?'vision':'text'):command==='speech_generate'?'speech':undefined,command==='cloud_request'?args?.route:undefined);throw failure;}
}
export const setFeedbackCapture=(enabled:boolean)=>invoke('set_feedback_capture',{enabled});
export type Settings={developerMode:boolean;developerOverrides:boolean;developerTemperature:number;developerMaxTokens:number;developerPrompt:string;autoUpdatePatches:boolean;characterShortcuts:string[];width:number;height:number;zoom:number;x:number;y:number;renderScale:number;panelOpacity:number;glassBlur:boolean;subtitleFontSize:number;subtitleMaxLines:number;subtitleSilentSeconds:number;subtitleTailSeconds:number;alwaysOnTop:boolean;clickThrough:boolean;windowLocked:boolean;chatVoice:boolean;mouseTracking:boolean;headpat:boolean;hoverDialog:boolean;subtitlesEnabled:boolean;transitionsEnabled:boolean;timeAwareness:boolean;autoStart:boolean;touchVoice:boolean;bubbleAlwaysOnTop:boolean;agentEnabled:boolean;awarenessEnabled:boolean;rememberChatAwarenessConsent:boolean;rememberChatVisionEndpoint:string;backgroundAwareness:boolean;windowTextEnabled:boolean;proactiveEnabled:boolean;proactiveVoice:boolean;proactiveQuietFullscreen:boolean;proactiveInterval:number;awarenessPollSeconds:number;proactiveCooldown:number;liveProbability:number;liveInterval:number;liveVision:boolean;liveEnabled:boolean;liveRoom:string;liveUserRules:LiveUserRule[];dialogWidth:number;dialogFontSize:number;dialogX:number;dialogY:number;subtitleWidth:number;subtitleX:number;subtitleY:number;visionEnabled:boolean;visionInterval:number;idleEnabled:boolean;idleVoice:boolean;idleInterval:number;windowX:number|null;windowY:number|null};
export const defaultSettings:Settings={developerMode:false,developerOverrides:false,developerTemperature:.8,developerMaxTokens:4096,developerPrompt:"",autoUpdatePatches:true,characterShortcuts:["alwaysOnTop","windowLocked","chatVoice","subtitlesEnabled","headpat"],width:420,height:640,zoom:1,x:0,y:0,renderScale:1.5,panelOpacity:.22,glassBlur:false,subtitleFontSize:16,subtitleMaxLines:3,subtitleSilentSeconds:6,subtitleTailSeconds:.8,alwaysOnTop:true,clickThrough:false,windowLocked:false,chatVoice:true,mouseTracking:true,headpat:true,hoverDialog:true,subtitlesEnabled:true,transitionsEnabled:true,timeAwareness:true,autoStart:false,touchVoice:true,bubbleAlwaysOnTop:true,agentEnabled:false,awarenessEnabled:false,rememberChatAwarenessConsent:false,rememberChatVisionEndpoint:"",backgroundAwareness:false,windowTextEnabled:false,proactiveEnabled:false,proactiveVoice:false,proactiveQuietFullscreen:true,proactiveInterval:45,awarenessPollSeconds:1,proactiveCooldown:180,liveProbability:25,liveInterval:30,liveVision:false,liveEnabled:false,liveRoom:"",liveUserRules:[],dialogWidth:340,dialogFontSize:13,dialogX:0,dialogY:12,subtitleWidth:55,subtitleX:0,subtitleY:0,visionEnabled:false,visionInterval:30,idleEnabled:true,idleVoice:false,idleInterval:240,windowX:null,windowY:null};
export const native=isTauri();
let sequence=0;
export async function request(route:string,body?:unknown,signal?:AbortSignal):Promise<any>{
  if(!native)throw Error('浏览器仅供界面预览，请在原生客户端中连接服务。');
  const id=`next-${crypto.randomUUID()}-${++sequence}`;
  const cancel=()=>{void invoke('cancel_request',{id}).catch(()=>{});};
  signal?.throwIfAborted();signal?.addEventListener('abort',cancel,{once:true});
  try{const answer=await invoke('cloud_request',{route,body:body??null,id});signal?.throwIfAborted();return answer;}
  catch(error){if(signal?.aborted)throw new DOMException('已取消','AbortError');throw error instanceof Error?error:new Error(String(error));}
  finally{signal?.removeEventListener('abort',cancel);}
}
export const initialize=()=>native?invoke<{settings:Settings;version:string;cloud:string;sessionAutoApprove:boolean;updateRestart:boolean}>('initialize'):Promise.resolve({settings:defaultSettings,version:'0.4.0-alpha.13',cloud:'',sessionAutoApprove:false,updateRestart:false});
export const saveSettings=(patch:Partial<Settings>)=>invoke<Settings>('save_settings',{patch});
export const importSettings=()=>invoke<Settings>('import_settings');
export const showCharacter=(visible:boolean)=>invoke('character_window',{visible});
export const connectEvents=()=>invoke('connect_events');
export const on=<T>(name:string,callback:(value:T)=>void)=>listen<T>(name,event=>callback(event.payload));
export {emit,getCurrentWindow};

export const showPanel=()=>invoke('show_panel');
export const quitApp=()=>invoke('quit_app');
export const characterChat=(id:string,text:string)=>invoke('character_chat',{id,text});

export const characterBubble=(text:string,model:unknown,head:unknown)=>invoke('character_bubble',{text,model,head});
export const characterPointer=(interactive?:boolean)=>invoke<{x:number;y:number;down:boolean}>('character_pointer',{interactive:interactive??null});

export type ProviderConfig={channel:string;url:string;model:string;promptMode:string;voice?:string;speechMode?:string;referenceAudio?:string;referenceText?:string;textLanguage?:string;referenceLanguage?:string;speechSpeed?:string;speechProxy?:string;hasApiKey:boolean;ready:boolean};
export const providerConfig=()=>invoke<ProviderConfig>('provider_config');
export const saveProvider=(patch:Record<string,string>)=>invoke<ProviderConfig>('save_provider',{patch});
export async function providerGenerate(parameters:unknown,signal:AbortSignal,vision=false,visionDestinationExpected?:string,rememberedVisionConsent=false):Promise<string>{
  const id=`provider-${crypto.randomUUID()}`;const cancel=()=>{void invoke('cancel_request',{id}).catch(()=>{});};
  signal.throwIfAborted();signal.addEventListener('abort',cancel,{once:true});
  try{const value=await invoke<string>('provider_generate',{parameters,id,vision,visionDestinationExpected,rememberedVisionConsent});signal.throwIfAborted();return value;}finally{signal.removeEventListener('abort',cancel);}
}
export const desktopContext=(readText=false,background=false,automaticChat=false)=>invoke<any>('desktop_context',{readText,background,automaticChat});
export const desktopTool=(name:string,args:unknown)=>invoke<any>('desktop_tool',{name,args});
export const liveCommand=(action:string,room?:string,vision=false)=>invoke<any>('live_command',{action,room:room??'',vision});
export const checkReleases=()=>invoke<any>('check_releases');
export const installUpdate=(version:string,mode:'patch'|'full'|'auto')=>invoke<void>('install_update',{version,mode});
export const cancelUpdate=()=>invoke<void>('cancel_update');

export const visionConfig=()=>invoke<ProviderConfig>('vision_config');
export const saveVision=(patch:Record<string,string>)=>invoke<ProviderConfig>('save_vision',{patch});
export const captureWindow=(background=false,automaticChat=false)=>invoke<any>('capture_window',{background,automaticChat});

export const desktopPresence=()=>invoke<any>('desktop_presence');

export const characterViewport=()=>invoke<{x:number;y:number;width:number;height:number}>('character_viewport');
export const characterStandbyLayout=(active:boolean)=>invoke<{size:number;left:number;top:number;width:number;height:number}|null>('character_standby_layout',{active});

export const speechConfig=()=>invoke<ProviderConfig>('speech_config');
export const saveSpeech=(patch:Record<string,string>)=>invoke<ProviderConfig>('save_speech',{patch});
export const openFishVoiceLibrary=()=>invoke('open_fish_voice_library');
export async function speechGenerate(text:string,signal:AbortSignal,emotion?:string){
 const id=`speech-${crypto.randomUUID()}`;const cancel=()=>{void invoke('cancel_request',{id}).catch(()=>{});};signal.throwIfAborted();signal.addEventListener('abort',cancel,{once:true});
 try{const value=await invoke<any>('speech_generate',{text,id,...(emotion?{emotion}:{})});signal.throwIfAborted();return value;}finally{signal.removeEventListener('abort',cancel);}
}

export const setSessionConsent=(enabled:boolean)=>invoke<boolean>('set_session_consent',{enabled});

export const characterShortcut=(id:string)=>invoke<Settings>('character_shortcut',{id});

export const exportWorkflow=(entries:unknown)=>invoke<string>('export_workflow',{entries});

// Keep the microphone payload out of generic IPC tracing, diagnostics and feedback.
export async function deepSeekAsr(audio:string, signal:AbortSignal){
  const id='asr-'+crypto.randomUUID();
  const cancel=()=>{void rawInvoke('cancel_request',{id}).catch(()=>{});};
  signal.throwIfAborted();
  signal.addEventListener('abort',cancel,{once:true});
  try{
    const result=await rawInvoke<string>('deepseek_asr',{audio,id});
    signal.throwIfAborted();
    return result;
  }finally{signal.removeEventListener('abort',cancel);}
}
