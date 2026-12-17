import {useLayoutEffect,useMemo,useSyncExternalStore} from 'react';
import type {ChatEngine} from './engine';
import {deepSeekAsr} from './native';
import {CallSession} from './call-session';
import {openCallMic} from './call-microphone';

export function useVoiceCall(engine:ChatEngine){
  const session=useMemo(()=>new CallSession(engine,openCallMic,deepSeekAsr),[engine]);
  const state=useSyncExternalStore(session.subscribe,session.read);
  // The main webview may be out of focus behind the floating window. Only
  // actual teardown / pagehide ends the session, not a switch between windows.
  useLayoutEffect(()=>{
    window.addEventListener('pagehide',session.hangup);
    return ()=>{window.removeEventListener('pagehide',session.hangup);session.hangup();};
  },[session]);
  const {connect,hangup,toggleMute,interrupt,retry}=session;
  return {...state,start:()=>session.start(true),connect,hangup,toggleMute,interrupt,retry,
    getOutputVolume:engine.getCallOutputVolume,setOutputVolume:engine.setCallOutputVolume};
}
