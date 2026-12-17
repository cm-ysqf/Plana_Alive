import {useEffect, useLayoutEffect, useRef} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {emitTo, listen} from '@tauri-apps/api/event';
import type {CallState} from './call-session';
import type {useVoiceCall} from './useVoiceCall';

type VoiceCall=ReturnType<typeof useVoiceCall>;
export type SurfaceState=CallState & {session:string; since:number; pending:boolean; outputVolume:number; volumeRevision:number};
export type SurfaceAction='ready'|'hangup'|'toggleMute'|'interrupt'|'retry';
export type SurfaceCommand={session:string; action:SurfaceAction} |
  {session:string; action:'setOutputVolume'; volume:number; revision:number};

const command='voice-call-action';
const status='voice-call-status';
export const sendToPanel=(message:SurfaceCommand)=>emitTo('main',command,message);
export const onSurfaceState=(accept:(state:SurfaceState)=>void)=>listen<SurfaceState>(status,event=>accept(event.payload),{target:{kind:'WebviewWindow',label:'call'}});

// Keep a single owner for recording and sending. Only a bounded caption and the
// public call state cross windows; a popup can never request a new call.
export function useVoiceCallSurface(call:VoiceCall,pending:boolean,notify:(message:string)=>void) {
  const current=useRef({call,pending,notify});
  const send=useRef<(()=>void)|undefined>(undefined);
  const closing=useRef(Promise.resolve());
  useLayoutEffect(()=>{current.current={call,pending,notify};send.current?.();});
  useEffect(()=>{
    if(!call.active)return;
    const session=crypto.randomUUID();
    let stopped=false,ready=false,since=0,lastContact=performance.now(),timer:ReturnType<typeof setInterval>|undefined;
    let checking=false,confirmedMinimized=false,volumeRevision=0;
    let probeTimeout:ReturnType<typeof setTimeout>|undefined;
    const offs:Array<()=>void>=[];
    const fail=()=>{
      if(stopped)return;
      current.current.call.hangup();
      current.current.notify('通话窗口未连接，麦克风已关闭，请重试。');
    };
    // Native Windows state is authoritative. A minimized WebView may deliver no
    // JS messages for a minute or more. A visible but dead window still ends
    // the call, and native close/renderer-exit events do so immediately.
    const watchdog=async()=>{
      if(stopped||checking||performance.now()-lastContact<=8500)return;
      const observed=lastContact;
      checking=true;
      try{
        const minimized=await Promise.race([
          invoke<boolean|null>('voice_call_minimized',{session}),
          new Promise<never>((_,reject)=>{probeTimeout=setTimeout(()=>reject(Error('timeout')),3000);}),
        ]);
        if(stopped||observed!==lastContact)return;
        if(minimized===true){
          confirmedMinimized=true;lastContact=performance.now();return;
        }
        if(minimized===false&&confirmedMinimized){
          // Give a restored renderer one full heartbeat interval to resume.
          confirmedMinimized=false;lastContact=performance.now();return;
        }
        fail();
      }catch{
        if(!stopped&&observed===lastContact)fail();
      }finally{
        clearTimeout(probeTimeout);probeTimeout=undefined;checking=false;
      }
    };
    let last='';
    const publish=(force=false)=>{
      if(!ready||stopped)return;
      const {call:c,pending}=current.current;
      if(!c.active)return;
      if(!since&&c.phase!=='opening'&&c.phase!=='error')since=Date.now();
      const state:SurfaceState={session,active:true,phase:c.phase,muted:c.muted,level:c.level,error:c.error.slice(0,140),
        transcript:c.transcript.slice(0,220),reply:c.reply.slice(0,220),since,pending,
        outputVolume:c.getOutputVolume(),volumeRevision};
      const key=JSON.stringify(state);
      if(force||key!==last){
        last=key;
        // The Windows renderer can be suspended during minimize. Let the native
        // watchdog decide liveness, and resend current state after restoration.
        void emitTo('call',status,state).catch(()=>{if(last===key)last='';});
      }
    };
    send.current=publish;
    let opening:Promise<void>|undefined;
    const init=async()=>{
      const off=await listen<SurfaceCommand>(command,({payload})=>{
        if(stopped||payload?.session!==session)return;
        const action=payload.action;
        if(action==='ready'){
          if(!ready){ready=true;current.current.call.connect();}
          lastContact=performance.now(); publish(true);return;
        }
        if(action==='setOutputVolume'){
          const {volume,revision}=payload;
          if(!ready||!Number.isSafeInteger(revision)||revision<=volumeRevision)return;
          if(current.current.call.setOutputVolume(volume)){
            volumeRevision=revision;
            publish(true);
          }
          return;
        }
        if(action==='hangup'||action==='toggleMute'||action==='interrupt'||action==='retry')current.current.call[action]();
      },{target:{kind:'WebviewWindow',label:'main'}});
      if(stopped){off();return;}
      offs.push(off);
      const offClose=await listen<string>('voice-call-close',event=>{
        if(!stopped&&event.payload===session)current.current.call.hangup();
      },{target:{kind:'WebviewWindow',label:'main'}});
      if(stopped){offClose();return;}
      offs.push(offClose);
      await closing.current;
      if(stopped)return;
      lastContact=performance.now();
      timer=setInterval(()=>void watchdog(),1000);
      opening=invoke<void>('voice_call_surface',{session,open:true});
      await opening;
    };
    void init().catch(fail);
    return ()=>{
      stopped=true; clearInterval(timer);clearTimeout(probeTimeout);send.current=undefined;
      offs.forEach(off=>off());
      if(opening)closing.current=opening.then(
        ()=>invoke<void>('voice_call_surface',{session,open:false}).catch(()=>{
          current.current.notify('通话已结束，窗口未能恢复。请重新打开面板。');
        }),()=>{}
      );
    };
  },[call.active]);
  useEffect(()=>{
    if(call.active&&pending)void invoke('show_panel').catch(()=>{});
  },[call.active,pending]);
  useEffect(()=>{
    if(!call.active&&call.error)current.current.notify(call.error);
  },[call.active,call.error]);
}
