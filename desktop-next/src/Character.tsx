import {useEffect,useRef,useState} from 'react';
import {placeComposer,type Bounds} from './composer-layout';
import {StandbyTaps} from './standby';
import {TeleportEffect,nextPaint} from './teleport';
import {ArrowUp,LoaderCircle,Settings2,X,Check} from 'lucide-react';
import {initialize,on,request,emit,characterChat,showPanel,quitApp,getCurrentWindow,defaultSettings,characterBubble,characterViewport,characterStandbyLayout,characterStandbyDrag,characterShortcut,characterPointer,native,type Settings} from './native';

import shortcutCatalog from './character-shortcuts.json';

type ChatStatus={ready:boolean;busy:boolean;status:string;error:string};
export function Character(){
  const canvas=useRef<HTMLCanvasElement>(null);
  const restCanvas=useRef<HTMLCanvasElement>(null);
  const teleportCanvas=useRef<HTMLCanvasElement>(null);
  const [transitioning,setTransitioning]=useState(false);
  const [resting,setResting]=useState(false);
  const [restTaps,setRestTaps]=useState(0);
  const input=useRef<HTMLInputElement>(null);
  const composer=useRef<HTMLFormElement>(null);
  const [layout,setLayout]=useState(()=>placeComposer({x:0,y:0,width:innerWidth,height:innerHeight},null,340,52));
  const nearRef=useRef(false);
  const receiptTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const pendingId=useRef('');
  const [settings,setSettings]=useState<Settings>(defaultSettings);
  const [error,setError]=useState('正在唤醒普拉娜…');
  const [near,setNear]=useState(false);
  const [focused,setFocused]=useState(false);
  const [collapsed,setCollapsed]=useState(false);
  const [text,setText]=useState('');
  const [pending,setPending]=useState(false);
  const [message,setMessage]=useState('');
  const [chat,setChat]=useState<ChatStatus>({ready:false,busy:false,status:'正在连接…',error:''});
  const [menu,setMenu]=useState<{x:number;y:number;view:Bounds}|null>(null);
  const [shortcutBusy,setShortcutBusy]=useState(false);
  useEffect(()=>{void emit('character-input',{active:focused||Boolean(text.trim())}).catch(()=>{});return()=>{void emit('character-input',{active:false}).catch(()=>{});};},[focused,Boolean(text.trim())]);
  const menuRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(!menu)return;const close=(event:PointerEvent)=>{if(!menuRef.current?.contains(event.target as Node))setMenu(null);};const key=(event:KeyboardEvent)=>{if(event.key==='Escape')setMenu(null);};const blur=()=>setMenu(null);window.addEventListener('pointerdown',close);window.addEventListener('keydown',key);window.addEventListener('blur',blur);return()=>{window.removeEventListener('pointerdown',close);window.removeEventListener('keydown',key);window.removeEventListener('blur',blur);};},[menu]);

  useEffect(()=>{
    let disposed=false,renderer:any,restRenderer:any,state:any,catalog:any,profile:Settings,mouth:any={},idle:any={},idleAt=0,chatBusy=false,restingNow=false;
    let restVersion=0,restLoading:Promise<any>|undefined;
    let desiredRest=false,switching=false,transitionTask:Promise<void>|undefined;
    const transitionAbort=new AbortController();
    const effect=new TeleportEffect(teleportCanvas.current!);
    const hideModels=(hidden:boolean)=>{for(const node of [canvas.current,restCanvas.current])if(node)node.style.visibility=hidden?'hidden':'';};
    let placement:Promise<any>=Promise.resolve(),lastDock=0;
    let inputBusy=false,interactiveNow:boolean|undefined,gestureHeld=false;
    const hitModel=(x:number,y:number)=>restingNow?Boolean(restRenderer?.hitTest(x,y)):Boolean(renderer?.hitTest(x,y,2));
    let restLayout={size:280,left:innerWidth-12-280*984/1024,top:innerHeight-280*936/1024};
    const layoutRest=()=>{if(restCanvas.current)Object.assign(restCanvas.current.style,{width:restLayout.size+'px',height:restLayout.size+'px',left:restLayout.left+'px',top:restLayout.top+'px'});};
    const placeRest=(active:boolean)=>placement=placement.catch(()=>{}).then(()=>characterStandbyLayout(active));
    const taps=new StandbyTaps(count=>{if(!disposed)setRestTaps(count);});
    const switchRest=async(active:boolean)=>{
      taps.reset();
      if(active&&!restRenderer){
        const modulePath='/shared/standby-renderer.js';
        restLoading??=import(/* @vite-ignore */ modulePath).then(module=>module.createStandbyRenderer(restCanvas.current));
        try{restRenderer=await restLoading;}catch(e){restLoading=undefined;throw e;}
        if(disposed){restRenderer.dispose();return;}
      }
      const signal=transitionAbort.signal;
      const animated=profile?.transitionsEnabled!==false&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
      await effect.prepare();signal.throwIfAborted();
      // The old window remains in place until its silhouette has disappeared.
      await nextPaint(signal);
      await effect.play((restingNow?restCanvas:canvas).current!,false,signal,animated,()=>hideModels(true));
      const next=await placeRest(active);signal.throwIfAborted();
      if(next)restLayout=next;
      layoutRest();lastDock=Date.now();
      restingNow=active;setResting(active);
      if(renderer){
        if(!active){idle={};idleAt=0;refresh();renderer.resetForWake();}
        renderer.suspended=active;
      }
      restRenderer?.setActive(active);
      // Native resize, React state and the destination renderer must settle before capture.
      await nextPaint(signal);await nextPaint(signal);
      await effect.play((active?restCanvas:canvas).current!,true,signal,animated);
      hideModels(false);
    };
    const setRest=(active:boolean)=>{
      desiredRest=active;
      if(switching||disposed||desiredRest===restingNow)return transitionTask;
      switching=true;petting=false;restDrag=undefined;if(renderer){renderer.transitionActive=true;renderer.desktop.petHeld=false;renderer.desktop.petTarget=0;}setTransitioning(true);setMenu(null);setFocused(false);input.current?.blur();
      transitionTask=(async()=>{
        try{
          while(!disposed&&desiredRest!==restingNow){++restVersion;await switchRest(desiredRest);}
        }catch(e){
          if(!disposed){
            desiredRest=restingNow;
            setMessage('形态切换失败：'+String(e));
            // Reconcile native geometry with the last committed model on failure.
            try{const next=await placeRest(restingNow);if(next)restLayout=next;layoutRest();}catch{}
            if(!restingNow)void emit('character-wake',{});
          }
        }finally{
          effect.clear();hideModels(false);switching=false;
          if(renderer){renderer.suspended=restingNow;renderer.transitionActive=false;}
          restRenderer?.setActive(restingNow);
          if(!disposed)setTransitioning(false);
        }
      })();return transitionTask;
    };
    const modelBounds=()=>restingNow?restRenderer?.bounds():JSON.parse(canvas.current?.dataset.modelRect||'null');
    const off:Array<()=>void>=[];
    const refresh=()=>{
      if(!renderer||!state||!profile||!catalog)return;
      renderer.desktop.configure({...profile,fixedCharacter:'plana'});
      renderer.update({...state,...(profile.idleEnabled&&!chatBusy&&Date.now()-idleAt<6500&&state.speechPhase!=='speaking'&&!state.subtitle?idle:{}),...mouth,character:'plana',zoom:profile.zoom,x:profile.x,y:profile.y},catalog);
      layoutRest();

    };
    const run=async()=>{
      const script=document.createElement('script');script.src='/vendor/spine-webgl.js';
      await new Promise<void>((resolve,reject)=>{script.onload=()=>resolve();script.onerror=()=>reject(Error('角色运行库加载失败'));document.head.append(script);});
      const rendererModule='/shared/renderer.js';
      const {PresenterRenderer}=await import(/* @vite-ignore */ rendererModule);
      if(disposed)return;
      renderer=new PresenterRenderer(canvas.current,(value:string)=>{if(!disposed)setError(value);});
      profile=(await initialize()).settings;setSettings(profile);
      const listeners=await Promise.all([
        on<{active:boolean}>('character-standby',value=>{void setRest(value.active);}),
        on<{id:string;action:'enter'|'wake'|'cycle'}>('developer-animation-preview',async value=>{
          if(!profile?.developerMode)return;
          try{
            if(!['enter','wake','cycle'].includes(value.action))throw Error('未知动画');
            await transitionTask;
            const target=value.action!=='wake';
            // Replaying the current form first restores the opposite form.
            if(restingNow===target)await setRest(!target);
            await setRest(target);
            if(value.action==='cycle')await setRest(false);
            await emit('developer-animation-result',{id:value.id,active:restingNow});
          }catch(e){await emit('developer-animation-result',{id:value.id,active:restingNow,error:String(e)});}
        }),
        on<any>('character-idle',value=>{idle=value;idleAt=Date.now();refresh();}),
        on<{message:string}>('webview-recovery',value=>setMessage(value.message)),
        on<any>('character-state',value=>{if(state&&value.revision<state.revision)return;state=value;refresh();}),
        on<any>('character-mouth',value=>{mouth=value;refresh();}),
        on<any>('character-action',value=>renderer.action(value.action)),
        on<Settings>('settings-changed',value=>{interactiveNow=undefined;profile=value;setSettings(value);refresh();}),
        on<ChatStatus>('character-chat-status',value=>{chatBusy=value.busy;setChat(value);refresh();}),
        on<{id:string;accepted:boolean;error:string}>('character-chat-receipt',value=>{
          if(value.id!==pendingId.current)return;
          clearTimeout(receiptTimer.current);pendingId.current='';setPending(false);
          if(value.accepted){setText('');setCollapsed(true);setFocused(false);input.current?.blur();setMessage('');}
          else setMessage(value.error||'消息未发送，请重试');
        })
      ]);
      if(disposed){listeners.forEach(fn=>fn());return;}off.push(...listeners);
      await emit('character-status-request',{});
      catalog=await request('/api/catalog');state=await request('/api/state');refresh();
    };
    run().catch(e=>{if(!disposed)setError(String(e instanceof Error?e.message:e));});
    let petting=false;
    let restDrag:{x:number;y:number;moved:boolean}|undefined;
    const trackPointer=(x:number,y:number,target:Element|null)=>{
      if(renderer&&!restingNow&&!switching){renderer.desktop.pointer={x,y};if(petting)renderer.desktop.pet('move',x);}
      if(restingNow)restRenderer?.setPointer(x,y,profile?.mouseTracking);
      let isNear=Boolean(target?.closest('[data-character-ui]'));
      try{const r=modelBounds();if(r)isNear||=x>=r.x-12&&x<=r.x+r.width+12&&y>=r.y-12&&y<=r.y+r.height+12;}catch{}
      nearRef.current=isNear;setNear(isNear);if(!isNear)setCollapsed(false);
    };
    const pointer=(event:PointerEvent)=>{
      trackPointer(event.clientX,event.clientY,event.target instanceof Element?event.target:null);
      if(restingNow){
        if(restDrag&&!restDrag.moved&&Math.hypot(event.clientX-restDrag.x,event.clientY-restDrag.y)>6){restDrag.moved=true;taps.reset();if(!profile.windowLocked)void characterStandbyDrag().catch(e=>setMessage('小憩位置保存失败：'+String(e)));}
      }
    };
    const leave=()=>{if(!native){if(renderer)renderer.desktop.pointer=null;restRenderer?.setPointer(innerWidth/2,innerHeight/2,false);}nearRef.current=false;setNear(false);setCollapsed(false);};
    const drag=(event:PointerEvent)=>{
      if(switching||event.button!==0||!profile||profile.clickThrough||(event.target as Element).closest('[data-character-ui]'))return;
      if(restingNow){if(restRenderer?.hitTest(event.clientX,event.clientY)){restDrag={x:event.clientX,y:event.clientY,moved:false};restCanvas.current?.setPointerCapture(event.pointerId);}else{taps.reset();}return;}
      if(!hitModel(event.clientX,event.clientY))return;
      setMenu(null);
      if(profile.headpat&&canvas.current?.dataset.headRect){
        try{const r=JSON.parse(canvas.current.dataset.headRect);if(event.clientX>=r.x&&event.clientX<=r.x+r.width&&event.clientY>=r.y&&event.clientY<=r.y+r.height){petting=true;canvas.current.setPointerCapture(event.pointerId);renderer.desktop.pet('start',event.clientX);return;}}catch{}
      }
      if(!profile.windowLocked)void getCurrentWindow().startDragging().catch(()=>{});
    };
    let tapStart=0,tapX=0,tapY=0;
    const tap=(event:PointerEvent)=>{gestureHeld=true;tapStart=Date.now();tapX=event.clientX;tapY=event.clientY;};
    const end=(event?:Event)=>{
      gestureHeld=false;
      if(switching)return;
      if(restingNow){const gesture=restDrag;restDrag=undefined;if(event instanceof PointerEvent&&restCanvas.current?.hasPointerCapture(event.pointerId))restCanvas.current.releasePointerCapture(event.pointerId);
        if(gesture&&event instanceof PointerEvent&&event.type==='pointerup'&&!gesture.moved&&Date.now()-tapStart<350&&restRenderer?.hitTest(event.clientX,event.clientY)){
          restRenderer.tap();if(taps.tap()){void setRest(false);void emit('character-wake',{});}
        }else if(gesture){taps.reset();}return;
      }
      if(petting){petting=false;renderer?.desktop.pet('end');return;}if(event instanceof PointerEvent&&event.type==='pointerup'&&Date.now()-tapStart<350&&Math.hypot(event.clientX-tapX,event.clientY-tapY)<6&&!(event.target as Element).closest('[data-character-ui]')&&profile?.touchVoice&&!profile.clickThrough&&hitModel(event.clientX,event.clientY))void emit('character-touch',{});};
    // Polling continues even when the native window ignores cursor events.
    const inputTimer=native?setInterval(async()=>{
      if(inputBusy||disposed||switching||!profile)return;
      inputBusy=true;
      try{
        const cursor=await characterPointer();
        if(disposed)return;
        if(!cursor.down&&gestureHeld){gestureHeld=false;if(restDrag?.moved||petting)end();}
        const target=document.elementFromPoint(cursor.x,cursor.y);
        trackPointer(cursor.x,cursor.y,target);
        const ui=Boolean(target?.closest('[data-character-ui]:not(.character-rest-hint)'));
        const interactive=!profile.clickThrough&&(gestureHeld&&cursor.down||ui||hitModel(cursor.x,cursor.y));
        if(interactive!==interactiveNow){await characterPointer(interactive);interactiveNow=interactive;}
      }catch(e){console.warn('角色点击区域更新失败',e);}finally{inputBusy=false;}
    },30):undefined;
    let syncing=false;
    const positionComposer=(view:Bounds)=>{
      let model=null;try{model=modelBounds();}catch{}
      const next=placeComposer(view,model,profile?.dialogWidth??340,composer.current?.offsetHeight||52,profile?.dialogX??0,profile?.dialogY??12);
      if(!disposed)setLayout(previous=>JSON.stringify(previous)===JSON.stringify(next)?previous:next);
    };
    const resize=()=>positionComposer({x:0,y:0,width:innerWidth,height:innerHeight});
    window.addEventListener('resize',resize);
    const geometry=setInterval(async()=>{
      if(syncing||disposed||switching)return;
      syncing=true;if(idleAt&&Date.now()-idleAt>=6500){idleAt=0;idle={};refresh();}
      try{
        if(restingNow&&!restDrag?.moved&&Date.now()-lastDock>=1000){lastDock=Date.now();const version=restVersion;const next=await placeRest(true);if(next&&!disposed&&!switching&&restingNow&&version===restVersion){restLayout=next;layoutRest();}}
        positionComposer(await characterViewport());await characterBubble(profile?.subtitlesEnabled&&!restingNow?state?.subtitle||'':'',modelBounds(),restingNow?null:JSON.parse(canvas.current?.dataset.headRect||'null'));
      }
      catch(e){console.warn('字幕定位失败',e);}finally{syncing=false;}
    },250);
    window.addEventListener('pointermove',pointer);document.documentElement.addEventListener('pointerleave',leave);
    window.addEventListener('pointerdown',tap);window.addEventListener('pointerdown',drag);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);window.addEventListener('blur',end);window.addEventListener('blur',leave);
    return()=>{disposed=true;clearInterval(inputTimer);taps.dispose();transitionAbort.abort();effect.clear();void placeRest(false).catch(()=>{});restRenderer?.dispose();window.removeEventListener('resize',resize);clearInterval(geometry);clearTimeout(receiptTimer.current);off.forEach(fn=>fn());window.removeEventListener('pointermove',pointer);document.documentElement.removeEventListener('pointerleave',leave);window.removeEventListener('pointerdown',tap);window.removeEventListener('pointerdown',drag);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);window.removeEventListener('blur',end);window.removeEventListener('blur',leave);};
  },[]);

  const canCompose=!transitioning&&!resting&&settings.hoverDialog&&!settings.clickThrough;
  const visible=canCompose&&!collapsed&&!pending&&!chat.busy&&(near||focused||Boolean(text));
  const send=async()=>{
    if(!text.trim()||pending||chat.busy||!chat.ready)return;
    const id=crypto.randomUUID();pendingId.current=id;setPending(true);setMessage('');
    receiptTimer.current=setTimeout(()=>{if(pendingId.current===id){pendingId.current='';setPending(false);setMessage('发送未确认，请重试');}},10000);
    try{await characterChat(id,text);}catch(e){clearTimeout(receiptTimer.current);pendingId.current='';setPending(false);setMessage(String(e));}
  };
  const shortcuts=settings.characterShortcuts.map(id=>shortcutCatalog.find(item=>item.id===id)).filter(item=>item!==undefined);
  const menuWidth=menu?Math.min(240,menu.view.width-16):240;
  const menuHeight=menu?Math.min(20+(shortcuts.length+4)*38,menu.view.height-16):0;
  const menuStyle=menu?{left:Math.max(menu.view.x+8,Math.min(menu.x,menu.view.x+menu.view.width-menuWidth-8)),top:Math.max(menu.view.y+8,Math.min(menu.y,menu.view.y+menu.view.height-menuHeight-8)),width:menuWidth,maxHeight:menu.view.height-16}:{};
  const useShortcut=async(id:string)=>{setShortcutBusy(true);try{setSettings(await characterShortcut(id));}catch(e){setMessage(String(e));}finally{setShortcutBusy(false);}};
  return <div className={`character-surface ${resting?'is-resting':''} ${transitioning?'is-teleporting':''} ${settings.transitionsEnabled?'':'reduce-motion'}`} onContextMenu={event=>{event.preventDefault();const x=event.clientX,y=event.clientY;void characterViewport().catch(()=>({x:0,y:0,width:innerWidth,height:innerHeight})).then(view=>setMenu({x,y,view}));}}>
    <canvas ref={canvas} className={`character-original ${resting?'resting':''}`} aria-hidden={resting} aria-label="普拉娜桌面角色"/>
    <canvas ref={restCanvas} className={`character-rest ${resting?'active':''}`} aria-hidden={!resting} aria-label="普拉娜窗边小憩"/>
    <canvas ref={teleportCanvas} className="character-teleport" aria-hidden="true"/>
    {resting&&!transitioning&&<div className="character-rest-hint" data-character-ui title="每次有效点击后重新计时，1.5 秒内没有再次点击则清零">小憩中 · 连点 5 次唤醒{restTaps>0?`（${restTaps}/5）`:''}</div>}
    {error&&<div className="character-loading">{error}</div>}
    {visible&&<form className="character-composer" ref={composer} style={{...layout,fontSize:settings.dialogFontSize}} data-character-ui onSubmit={e=>{e.preventDefault();void send();}}>
      <input ref={input} aria-label="与普拉娜说话" value={text} maxLength={2000} placeholder="老师，我在听。" onChange={e=>setText(e.target.value)} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();setCollapsed(true);setFocused(false);input.current?.blur();}if(e.key==='Enter'&&e.nativeEvent.isComposing)e.preventDefault();}}/>
      <button type="submit" aria-label="发送消息" disabled={!text.trim()||!chat.ready}><ArrowUp size={17}/></button>
    </form>}
    {(pending||chat.busy||message||chat.error)&&<div className="character-chat-status" data-character-ui role="status">{pending||chat.busy?<LoaderCircle size={12} className="spin"/>:null}<span>{message||chat.error||(pending?'正在发送…':chat.status)}</span>{message||chat.error?<button aria-label="关闭状态提示" onClick={()=>{setMessage('');setChat({...chat,error:''});}}><X size={12}/></button>:null}</div>}
    {menu&&<div ref={menuRef} className="character-menu" data-character-ui role="menu" aria-label="角色快捷设置" style={menuStyle}>
      {shortcuts.map(item=><button key={item.id} role={item.kind==='toggle'?'menuitemcheckbox':'menuitem'} aria-checked={item.kind==='toggle'?Boolean(settings[item.id as keyof Settings]):undefined} disabled={shortcutBusy} onClick={()=>void useShortcut(item.id)}>{item.kind==='toggle'?<span className="shortcut-check">{settings[item.id as keyof Settings]?<Check size={15}/>:null}</span>:<Settings2 size={15}/>}<span>{item.label}</span></button>)}
      {shortcuts.length>0&&<hr/>}
      <button role="menuitem" onClick={()=>{setMenu(null);void showPanel().then(()=>emit('panel-navigate','character')).catch(e=>setMessage(String(e)));}}><Settings2 size={15}/>自定义快捷设置</button>
      <button role="menuitem" onClick={()=>{setMenu(null);void showPanel();}}><Settings2 size={15}/>打开面板</button>
      <button role="menuitem" onClick={()=>{setMenu(null);void getCurrentWindow().close();}}>隐藏角色</button>
      <button role="menuitem" onClick={()=>void quitApp()}>退出软件</button>
    </div>}
  </div>;
}
