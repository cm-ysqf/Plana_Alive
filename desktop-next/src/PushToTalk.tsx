import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {Mic,LoaderCircle,Square} from 'lucide-react';
import {isDeepSeek,maxSeconds,openMicrophone} from './ptt-audio';
import {deepSeekAsr,native,type ProviderConfig} from './native';
import './push-to-talk.css';

type Phase='idle'|'opening'|'recording'|'recognizing';
type Session={
  controller:AbortController;
  provider:ProviderConfig;
  started?:number;
  take?:()=>string;
  timer?:number;
  submitted:boolean;
};
type Props={
  provider?:ProviderConfig;
  disabled:boolean;
  active:(value:boolean)=>void;
  report:(value:string)=>void;
  insert:(text:string,provider:ProviderConfig)=>string;
  configure:()=>void;
};

function inputError(error:unknown){
  if(error instanceof DOMException){
    if(error.name==='NotAllowedError'||error.name==='SecurityError')return '未获麦克风权限，请在 Windows 和应用中允许麦克风。';
    if(error.name==='NotFoundError')return '没有找到麦克风，请连接后重试。';
    if(error.name==='NotReadableError')return '麦克风被占用，请关闭其他录音后重试。';
  }
  // The native bridge returns a short, sanitized error instead of provider response bodies.
  if(typeof error==='string'&&error.length<100&&/[\u4e00-\u9fff]/.test(error))return error;
  if(error instanceof Error&&/[\u4e00-\u9fff]/.test(error.message))return error.message;
  return '语音转写失败，请重试或改用文字输入。';
}

export function DictationButton({provider,disabled,active,report,insert,configure}:Props){
  const [phase,setPhase]=useState<Phase>('idle');
  const current=useRef<Session|null>(null);
  const feedbackTimer=useRef<number|undefined>(undefined);
  const ready=native&&isDeepSeek(provider);

  function status(message:string,temporary=false){
    clearTimeout(feedbackTimer.current);
    report(message);
    if(temporary)feedbackTimer.current=window.setTimeout(()=>report(''),7000);
  }
  function finish(s:Session,message:string){
    if(current.current!==s)return;
    current.current=null;
    clearInterval(s.timer);
    s.controller.abort();
    setPhase('idle');
    active(false);
    status(message,true);
  }
  function cancel(){
    const s=current.current;
    if(s)finish(s,s.submitted?'已取消转写，草稿未改动。':'已取消录音，音频未上传。');
  }
  useLayoutEffect(()=>{
    const s=current.current;
    if(s&&(disabled||!ready||s.provider!==provider))cancel();
  },[disabled,ready,provider]);
  useLayoutEffect(()=>()=>{
    clearTimeout(feedbackTimer.current);
    const s=current.current;
    if(s){current.current=null;clearInterval(s.timer);s.controller.abort();active(false);}
    report('');
  },[active,report]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&current.current){e.preventDefault();e.stopPropagation();cancel();}
    };
    const hide=()=>{if(document.hidden)cancel();};
    window.addEventListener('blur',cancel);
    window.addEventListener('pagehide',cancel);
    window.addEventListener('keydown',key,true);
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      window.removeEventListener('blur',cancel);
      window.removeEventListener('pagehide',cancel);
      window.removeEventListener('keydown',key,true);
      document.removeEventListener('visibilitychange',hide);
    };
  },[]);

  async function begin(){
    if(disabled||current.current||!native)return;
    if(!ready||!provider){configure();return;}
    const s:Session={controller:new AbortController(),provider,submitted:false};
    current.current=s;
    active(true);
    setPhase('opening');
    status('正在开启麦克风 · 再点或按 Esc 可取消');
    s.timer=window.setTimeout(()=>finish(s,'麦克风开启超时，请检查权限后重试。'),18000);
    try{
      const take=await openMicrophone(s.controller.signal,message=>finish(s,message));
      if(current.current!==s)return;
      clearTimeout(s.timer);
      s.take=take;
      s.started=performance.now();
      setPhase('recording');
      status('录音中 · 最长 60 秒 · 再点交给 DeepSeek 转写 · Esc 取消');
      s.timer=window.setTimeout(()=>finish(s,'已到录音时限，音频未上传。请分段录制。'),maxSeconds*1000);
    }catch(error){finish(s,inputError(error));}
  }
  async function transcribe(s:Session){
    if(current.current!==s||!s.take||s.started===undefined||s.submitted)return;
    if(performance.now()-s.started>=maxSeconds*1000){
      finish(s,'已到录音时限，音频未上传。请分段录制。');return;
    }
    clearInterval(s.timer);
    try{
      // Close the mic before transmitting; only an explicit stop click reaches this path.
      const audio=s.take();
      s.take=undefined;
      s.submitted=true;
      setPhase('recognizing');
      status('DeepSeek 转写中 · 再点或按 Esc 可取消');
      const text=(await deepSeekAsr(audio,s.controller.signal)).trim();
      if(current.current!==s)return;
      if(!text){finish(s,'未识别到文字，请再说一遍。');return;}
      const reason=insert(text,s.provider);
      finish(s,reason||'已写入输入框，确认后发送。');
    }catch(error){finish(s,inputError(error));}
  }
  function click(){
    const s=current.current;
    if(!s){void begin();return;}
    if(s.take&&!s.submitted)void transcribe(s);
    else cancel();
  }
  const label=
    phase==='recording'?'停止录音并转写':
    phase==='opening'?'取消开启麦克风':
    phase==='recognizing'?'取消语音转写':
    native&&!ready?'设置语音输入':'语音输入';
  const hint=
    !native?'语音输入仅在 Windows 客户端可用':
    disabled?'当前暂不能使用语音输入':
    phase==='recording'?'点击结束录音。音频将发送给 DeepSeek 转写，不会自动发送消息。':
    phase==='opening'||phase==='recognizing'?'再点击一次或按 Esc 取消':
    !ready?'需要 DeepSeek 官方文本通道和 API Key，点击配置':
    '点击开始录音，再点结束（最长 60 秒）。由 DeepSeek 转写到草稿，按量计费。';
  return <button type="button" className="dictation-button" data-phase={phase} disabled={!native||disabled}
    aria-label={label} aria-description={hint} aria-describedby="composer-dictation-status" title={hint} onClick={click}
    onKeyDown={e=>{if(e.repeat&&(e.code==='Space'||e.key==='Enter'))e.preventDefault();}}>
    {phase==='recording'?<Square size={11} fill="currentColor" aria-hidden="true"/>:
      phase==='idle'?<Mic size={16} strokeWidth={1.7} aria-hidden="true"/>:
      <LoaderCircle size={15} aria-hidden="true" className="spin"/>}
  </button>;
}
