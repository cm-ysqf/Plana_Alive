// Voice input is deliberately short-lived: nothing is persisted on disk.
export const sampleRate=16000;
export const maxSeconds=60;
export const minSamples=5600;
export function isDeepSeek(p?:{url:string;channel:string;hasApiKey:boolean;ready:boolean}){
  if(!p?.ready||!p.hasApiKey||p.channel!=='custom')return false;
  try{
    const url=new URL(p.url);
    return url.origin==='https://api.deepseek.com'&&!url.username&&!url.password&&!url.search&&!url.hash
      &&['','/v1','/v1/chat/completions','/chat/completions'].includes(url.pathname.replace(/\/+$/,''));
  }catch{return false;}
}

export function encodeVoice(pcm:Int16Array){
  if(pcm.length<minSamples)throw Error('录音太短，请再说一遍。');
  if(pcm.length>maxSeconds*sampleRate)throw Error('录音已超过 60 秒，请分段录制。');
  let heard=0;
  for(const n of pcm)if(Math.abs(n)>64&&++heard>=16)break;
  if(heard<16)throw Error('未检测到声音，请检查麦克风后重试。');
  const bytes=new Uint8Array(44+pcm.length*2), view=new DataView(bytes.buffer);
  const label=(off:number,text:string)=>bytes.set(new TextEncoder().encode(text),off);
  const u16=(at:number,v:number)=>view.setUint16(at,v,true);
  const u32=(at:number,v:number)=>view.setUint32(at,v,true);
  label(0,'RIFF');u32(4,bytes.length-8);label(8,'WAVEfmt ');u32(16,16);u16(20,1);u16(22,1);
  u32(24,sampleRate);u32(28,sampleRate*2);u16(32,2);u16(34,16);label(36,'data');u32(40,pcm.length*2);
  for(let i=0;i<pcm.length;i++)view.setInt16(44+i*2,pcm[i],true);
  const chunks:string[]=[];
  for(let i=0;i<bytes.length;i+=16384)chunks.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
  return btoa(chunks.join(''));
}

export async function openMicrophone(signal:AbortSignal,fail:(message:string)=>void){
  if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext)throw Error('此窗口不支持录音，请检查 WebView2 和系统麦克风权限。');
  const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
  const stop=()=>stream.getTracks().forEach(t=>t.stop());
  if(signal.aborted){stop();signal.throwIfAborted();}
  let context:AudioContext|undefined,source:MediaStreamAudioSourceNode|undefined,processor:AudioWorkletNode|ScriptProcessorNode|undefined;
  let closed=false,used=0;
  const pcm=new Int16Array(sampleRate*maxSeconds);
  const lost=()=>{if(!closed)fail('麦克风已断开，录音未上传。');};
  const close=()=>{
    if(closed)return;
    closed=true;
    signal.removeEventListener('abort',close);
    stream.getTracks().forEach(t=>t.removeEventListener('ended',lost));
    stop();
    if(processor&&'port' in processor){processor.port.onmessage=null;processor.port.close();}
    else if(processor)processor.onaudioprocess=null;
    processor?.disconnect();source?.disconnect();
    if(context)void context.close().catch(()=>{});
  };
  signal.addEventListener('abort',close,{once:true});
  stream.getTracks().forEach(t=>t.addEventListener('ended',lost));
  const accept=(data:Float32Array)=>{
    if(closed)return;
    if(used+data.length>pcm.length){fail('已到 60 秒，录音未上传。请分段说。');return;}
    for(const sample of data)pcm[used++]=Math.max(-32768,Math.min(32767,Math.round(sample*32768)));
  };
  try{
    context=new AudioContext({sampleRate});
    if(context.sampleRate!==sampleRate)throw Error('不支持 16 kHz 录音，请改用文字输入。');
    await context.resume();signal.throwIfAborted();
    source=context.createMediaStreamSource(stream);
    // Older WebView2 releases or restricted worklet policies may need the fallback.
    try{
      await context.audioWorklet.addModule('/shared/plana-ptt.js');signal.throwIfAborted();
      const worklet=new AudioWorkletNode(context,'plana-ptt',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
      worklet.port.onmessage=e=>accept(e.data);worklet.onprocessorerror=lost;
      processor=worklet;
    }catch{
      signal.throwIfAborted();
      const fallback=context.createScriptProcessor(1024,1,1);
      fallback.onaudioprocess=e=>accept(e.inputBuffer.getChannelData(0));
      processor=fallback;
    }
    source.connect(processor);processor.connect(context.destination);
    if(stream.getAudioTracks()[0]?.readyState!=='live')throw Error('麦克风未就绪。');
    return ()=>{close();return encodeVoice(pcm.subarray(0,used));};
  }catch(e){close();throw e;}
}
