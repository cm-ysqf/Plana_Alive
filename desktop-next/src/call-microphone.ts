import {sampleRate} from './ptt-audio.ts';

export type CallMic={listen:(enabled:boolean)=>void};
export type MicFactory=(signal:AbortSignal,consume:(data:Float32Array)=>void,lost:()=>void)=>Promise<CallMic>;

// Acquire once for the call, not once per reply. Muting/half-duplex turns off
// the physical track as well as the frame callback, even in the fallback path.
export const openCallMic:MicFactory=async(signal,consume,lost)=>{
  if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext)throw Error('当前窗口不支持录音，请更新 WebView2。');
  signal.throwIfAborted();
  const stream=await navigator.mediaDevices.getUserMedia({
    audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},
    video:false
  });
  const stop=()=>stream.getTracks().forEach(t=>t.stop());
  if(signal.aborted){stop();signal.throwIfAborted();}
  const track=stream.getAudioTracks()[0];
  if(!track){stop();throw Error('未找到可用的麦克风。');}
  let source:MediaStreamAudioSourceNode|undefined;
  let context:AudioContext|undefined;
  let processor:AudioWorkletNode|ScriptProcessorNode|undefined;
  let open=true,enabled=false;
  track.enabled=false;
  const onLoss=()=>{if(open)lost();};
  const close=()=>{
    if(!open)return;
    open=enabled=false;
    signal.removeEventListener('abort',close);
    track.removeEventListener('ended',onLoss);
    stop();
    if(processor&&'port' in processor){
      processor.port.onmessage=null;
      processor.onprocessorerror=null;
      processor.port.close();
    }else if(processor)processor.onaudioprocess=null;
    processor?.disconnect();source?.disconnect();
    if(context)void context.close().catch(()=>{});
  };
  signal.addEventListener('abort',close,{once:true});
  track.addEventListener('ended',onLoss);
  const deliver=(samples:Float32Array)=>{if(open&&enabled&&track.enabled&&!signal.aborted)consume(samples);};
  try{
    context=new AudioContext({sampleRate});
    if(context.sampleRate!==sampleRate)throw Error('当前麦克风不支持 16 kHz 录音。');
    await context.resume();
    signal.throwIfAborted();
    source=context.createMediaStreamSource(stream);
    try{
      await context.audioWorklet.addModule('/shared/plana-ptt.js');
      signal.throwIfAborted();
      const worklet=new AudioWorkletNode(context,'plana-ptt',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
      worklet.port.onmessage=e=>deliver(e.data);worklet.onprocessorerror=onLoss;
      processor=worklet;
    }catch{
      signal.throwIfAborted();
      const fallback=context.createScriptProcessor(1024,1,1);
      fallback.onaudioprocess=e=>deliver(e.inputBuffer.getChannelData(0));
      processor=fallback;
    }
    source.connect(processor);processor.connect(context.destination);
    if(track.readyState!=='live')throw Error('麦克风已断开。');
    return {listen(value){if(open&&enabled!==value){enabled=value;track.enabled=value;}}};
  }catch(error){close();throw error;}
};
