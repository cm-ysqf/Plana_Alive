import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {listen} from '@tauri-apps/api/event';
import {LoaderCircle} from 'lucide-react';

const fallbackAvatar=new URL('./assets/startup-plana-complete-hd.png',import.meta.url).href;
type Pose=Record<string,unknown>;
type Mouth={mouth:number;closedMouth:string;openMouth:string};
type PortraitPhase='loading'|'live'|'fallback';
type Renderer={update:(state:Pose,catalog:Pose)=>void;dispose:()=>void};
const base={
  character:'plana',expression:'00',emotion:'neutral',intensity:.45,halo:'normal',
  headTilt:0,bodyLean:0,haloLift:0,haloRotation:0,blush:-1,sweat:-1,tears:-1,
  gazeX:0,gazeY:0,zoom:1,x:0,y:0,flip:false,background:'transparent',
  followMouse:false,subtitle:'',mouthMode:'auto',mouth:0,closedMouth:'Mouth_01',openMouth:'Mouth_04'
};
const bound=(value:unknown,min:number,max:number,otherwise=0)=>
  typeof value==='number'&&Number.isFinite(value)?Math.max(min,Math.min(max,value)):otherwise;
const mouthShape=(value:unknown,fallback:string)=>
  typeof value==='string'&&/^Mouth_(0[1-9]|1[0-2])$/.test(value)?value:fallback;

function loadRigScript(signal:AbortSignal) {
  if((window as Window & {spine?:unknown}).spine)return Promise.resolve();
  return new Promise<void>((resolve,reject)=>{
    const script=document.createElement('script');script.src='/vendor/spine-webgl.js';
    const close=()=>{signal.removeEventListener('abort',abort);script.onload=script.onerror=null;script.remove();};
    const abort=()=>{close();reject(signal.reason);};
    script.onload=()=>{close();resolve();};
    script.onerror=()=>{close();reject(Error('本地模型运行库未载入'));};
    if(signal.aborted){abort();return;}
    signal.addEventListener('abort',abort,{once:true});
    document.head.append(script);
  });
}

// One independent view of the bundled desktop rig. The only live inputs are
// rendering controls and mouth samples already computed from playback in main.
export function CallModelPortrait({playing}:{playing:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const stillSpeaking=useRef(playing);
  const setPlayback=useRef<((active:boolean)=>void)|null>(null);
  const [phase,setPhase]=useState<PortraitPhase>('loading');
  useLayoutEffect(()=>{stillSpeaking.current=playing;setPlayback.current?.(playing);},[playing]);
  useEffect(()=>{
    const view=canvas.current!;
    const abort=new AbortController();
    const offs:Array<()=>void>=[];
    let renderer:Renderer|undefined,catalog:Pose|undefined,state:Pose={},revision=-1;
    let mouth:Mouth|undefined,lastSample:ReturnType<typeof setTimeout>|undefined;
    let speaking=stillSpeaking.current,disposed=false,failed=false;
    const cancel=()=>{
      if(disposed)return;disposed=true;abort.abort();clearTimeout(lastSample);clearTimeout(deadline);
      setPlayback.current=null;window.removeEventListener('pagehide',cancel);
      offs.forEach(off=>off());
      renderer?.dispose();renderer=undefined;
    };
    const fail=()=>{
      if(disposed||failed)return;
      failed=true;cancel();setPhase('fallback');
    };
    const deadline=setTimeout(fail,10000);
    const update=()=>{
      if(disposed||!renderer||!catalog)return;
      renderer.update({...base,...state,...(speaking?mouth:undefined)},catalog);
    };
    setPlayback.current=active=>{
      if(active===speaking)return;
      speaking=active;
      if(!active){mouth=undefined;clearTimeout(lastSample);}
      update();
    };
    const receive=<T,>(name:string,cb:(value:T)=>void)=>{
      void listen<T>(name,event=>{if(!disposed)cb(event.payload);}).then(off=>{
        const cleanup=()=>{void Promise.resolve(off()).catch(()=>{});};
        if(disposed)cleanup();else offs.push(cleanup);
      }).catch(()=>{/* Leave idle animation available even when pose events are unavailable. */});
    };
    receive<Pose>('character-state',pose=>{
      if(!pose||pose.character!=='plana'||typeof pose.revision!=='number'||pose.revision<revision)return;
      revision=pose.revision;
      // No desktop pointer/zoom, conversation text, or permission data enters this renderer.
      state={
        expression:typeof pose.expression==='string'&&/^(0[0-9]|1[0-9]|20|99)$/.test(pose.expression)?pose.expression:'00',
        emotion:['neutral','happy','excited','affection','surprised','angry','sad','embarrassed','dizzy','custom'].includes(String(pose.emotion))?pose.emotion:'neutral',
        halo:['auto','normal','happy','love','surprised','depressed','angry'].includes(String(pose.halo))?pose.halo:'normal',
        headTilt:bound(pose.headTilt,-4,4),bodyLean:bound(pose.bodyLean,-1,1),
        intensity:bound(pose.intensity,0,1,.45),blush:bound(pose.blush,-1,1,-1),sweat:bound(pose.sweat,-1,1,-1)
      };
      update();
    });
    receive<Mouth>('character-mouth',value=>{
      if(!speaking||!value)return;
      mouth={mouth:bound(value.mouth,0,1),closedMouth:mouthShape(value.closedMouth,base.closedMouth),openMouth:mouthShape(value.openMouth,base.openMouth)};
      clearTimeout(lastSample);
      lastSample=setTimeout(()=>{mouth=undefined;update();},300);
      update();
    });
    const rendererPath='/shared/renderer.js';
    void Promise.all([
      loadRigScript(abort.signal),
      import(/* @vite-ignore */ rendererPath),
      fetch('/shared/catalog.json',{signal:abort.signal}).then(res=>{if(!res.ok)throw Error('本地角色资料未载入');return res.json();})
    ]).then(([,module,model])=>{
      if(disposed)return;
      if(model.plana?.file!=='NP0035_spr')throw Error('本地普拉娜角色资料不完整');
      catalog=model;
      renderer=new module.PresenterRenderer(view,(_message:string,fatal?:boolean)=>{if(fatal)fail();},{
        portrait:true,onFirstFrame:()=>{if(!disposed){clearTimeout(deadline);setPhase('live');}}
      });
      update();
    }).catch(fail);
    window.addEventListener('pagehide',cancel);
    return cancel;
  },[]);
  return <div className="call-portrait" data-model={phase} role="img" aria-label={phase==='live'?'普拉娜动态头像':'普拉娜头像'}>
    <canvas ref={canvas} aria-hidden="true"/>
    {phase==='loading'&&<LoaderCircle className="call-portrait-loading spin" size={22} aria-hidden="true"/>}
    {phase==='fallback'&&<img src={fallbackAvatar} alt="" aria-hidden="true" draggable={false}/>}
  </div>;
}
