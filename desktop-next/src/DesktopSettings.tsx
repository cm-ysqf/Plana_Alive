import {useId,useState,type ReactNode} from 'react';
import {ArrowUpRight,Eye,EyeOff,RotateCcw} from 'lucide-react';
import {TacticalSelect} from './TacticalSelect';
import {CharacterShortcuts} from './CharacterShortcuts';
import type {Settings} from './native';

function Panel({title,subtitle,children}:{title:string;subtitle:string;children:ReactNode}){
  return <section className="instrument-card"><header><h2>{subtitle}</h2><span>{title}</span></header><div className="instrument-rows">{children}</div></section>;
}
function SwitchRow({label,help,value,change}:{label:string;help?:string;value:boolean;change:(value:boolean)=>void}){
  return <label className="instrument-row" title={help}><span className="instrument-label"><strong>{label}</strong>{help&&<small>{help}</small>}</span><input type="checkbox" role="switch" className="switch" aria-label={label} aria-description={help} checked={value} onChange={event=>change(event.target.checked)}/></label>;
}
function SliderRow({label,value,min,max,inputMax=max,step=1,unit='',commit}:{label:string;value:number;min:number;max:number;inputMax?:number;step?:number;unit?:string;commit:(value:number)=>void}){
  const id=useId();const [draft,setDraft]=useState<number|null>(null);const displayed=draft??value;
  const save=(next:number)=>{if(!Number.isFinite(next)){setDraft(null);return;}const clamped=Number(Math.max(min,Math.min(inputMax,min+Math.round((next-min)/step)*step)).toFixed(2));commit(clamped);setDraft(null);};
  return <div className="instrument-row instrument-slider"><label htmlFor={id} title={`${label} · ${min}–${inputMax}${unit}`}>{label}</label><input id={id} aria-label={label} type="range" min={min} max={max} step={step} value={Math.min(max,displayed)} style={{'--range-fill':`${Math.max(0,Math.min(100,(displayed-min)/(max-min)*100))}%`} as React.CSSProperties} onChange={event=>setDraft(Number(event.target.value))} onPointerUp={event=>save(Number(event.currentTarget.value))} onKeyUp={event=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(event.key))save(Number(event.currentTarget.value));}} onBlur={event=>{if(draft!==null)save(Number(event.currentTarget.value));}}/><input aria-label={`${label}数值${unit?`（${unit}）`:''}`} title={`${min}–${inputMax}${unit}`} className="instrument-value" type="number" min={min} max={inputMax} step={step} value={displayed} onChange={event=>setDraft(event.target.value===''?null:Number(event.target.value))} onBlur={event=>{if(event.target.value===''){setDraft(null);return;}save(Number(event.target.value));}} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/></div>;
}
export {Panel as InstrumentPanel,SwitchRow as InstrumentSwitch,SliderRow as InstrumentSlider};

export function DesktopSettings({settings,update,shown,toggleCharacter,notify}:{settings:Settings;update:(patch:Partial<Settings>)=>Promise<void>;shown:boolean;toggleCharacter:()=>Promise<void>;notify:(message:string)=>void}){
  const [shortcuts,setShortcuts]=useState(false);
  const toggle=(key:keyof Settings,label:string,help?:string)=><SwitchRow label={label} help={help} value={Boolean(settings[key])} change={value=>void update({[key]:value})}/>;
  const sizes:Record<string,[number,number]>={small:[300,460],standard:[420,640],large:[560,840],extra:[840,1280],portrait:[1200,1800],uhd:[2160,3840]};
  const sizePreset=Object.keys(sizes).find(key=>settings.width===sizes[key][0]&&settings.height===sizes[key][1])||'custom';
  return <><div className="instrument-grid">
    <Panel title="MAIN" subtitle="窗口行为">
      {toggle('alwaysOnTop','角色始终置顶','将角色显示在其他窗口上方。')}
      {toggle('clickThrough','鼠标点击穿透','打开后鼠标可操作角色背后的内容，可在此恢复。')}
      {toggle('windowLocked','锁定窗口位置','关闭后可拖动透明区域移动角色。')}
      {toggle('autoStart','开机自动启动')}
      {toggle('hoverDialog','靠近时显示输入框','点击穿透时不显示输入框。')}
    </Panel>
    <Panel title="INTERACTION" subtitle="角色交互">
      {toggle('mouseTracking','目光跟随鼠标')}
      {toggle('headpat','摸头互动')}
      {toggle('touchVoice','触摸时播放原声')}
      <div className="instrument-row"><span>桌面角色</span><span className="instrument-status"><i className={shown?'online-dot':'offline-dot'}/>{shown?'显示中':'已隐藏'}</span></div>
      <div className="instrument-row"><span>角色窗口</span><button className="panel-action" onClick={()=>void toggleCharacter()}>{shown?<EyeOff size={13}/>:<Eye size={13}/>} {shown?'隐藏角色':'显示角色'}</button></div>
    </Panel>
    <Panel title="COMPOSITION" subtitle="大小与构图">
      <SliderRow label="角色缩放" value={Math.round(settings.zoom*100)} min={10} max={400} inputMax={1000} unit="%" commit={value=>void update({zoom:value/100})}/>
      <SliderRow label="窗口宽度" value={settings.width} min={240} max={3840} inputMax={16384} unit="px" commit={value=>void update({width:value})}/>
      <SliderRow label="窗口高度" value={settings.height} min={320} max={3840} inputMax={16384} unit="px" commit={value=>void update({height:value})}/>
      <p className="feature-status">右侧可直接输入自定义数值：窗口最大 16384×16384，角色缩放 10%–1000%。增大窗口可显示更大的完整角色；仅增加缩放会放大并可能裁切角色。</p>
      <SliderRow label="水平构图" value={settings.x} min={-1} max={1} step={.01} commit={value=>void update({x:value})}/>
      <SliderRow label="垂直构图" value={settings.y} min={-1} max={1} step={.01} commit={value=>void update({y:value})}/>
    </Panel>
    <Panel title="STANDBY" subtitle="Q 版大小与位置">
      <SliderRow label="Q 版大小" value={settings.standbySize} min={100} max={800} inputMax={1200} unit="px" commit={value=>void update({standbySize:value})}/>
      <SliderRow label="Q 版水平位置" value={settings.standbyX} min={0} max={100} step={.1} unit="%" commit={value=>void update({standbyX:value})}/>
      <SliderRow label="Q 版垂直位置" value={settings.standbyY} min={0} max={100} step={.1} unit="%" commit={value=>void update({standbyY:value})}/>
      <p className="feature-status">水平 0% 为左侧、100% 为右侧；垂直 0% 为顶部、100% 贴合任务栏边界。可直接拖动 Q 版记住位置，修改后在小憩时立即生效，不影响正常形态。</p>
      <div className="instrument-row"><span>恢复 Q 版默认</span><button className="panel-action" onClick={()=>void update({standbySize:280,standbyX:100,standbyY:100})}><RotateCcw size={12}/> 右下角</button></div>
    </Panel>
    <Panel title="CONTROLS" subtitle="输入与快捷操作">
      <SliderRow label="输入框宽" value={settings.dialogWidth} min={240} max={650} unit="px" commit={value=>void update({dialogWidth:value})}/>
      <SliderRow label="输入字号" value={settings.dialogFontSize} min={11} max={24} unit="px" commit={value=>void update({dialogFontSize:value})}/>
      <div className="instrument-row"><span>窗口预设</span><TacticalSelect aria-label="窗口预设" value={sizePreset} onChange={event=>{const size=sizes[event.target.value];if(size)void update({width:size[0],height:size[1]});}}><option value="small">小巧 · 300×460</option><option value="standard">标准 · 420×640</option><option value="large">宽裕 · 560×840</option><option value="extra">超大 · 840×1280</option><option value="portrait">全身 · 1200×1800</option><option value="uhd">4K 竖向 · 2160×3840</option><option value="custom" disabled>自定义</option></TacticalSelect></div>
      <div className="instrument-row"><span>恢复默认构图</span><button className="panel-action" onClick={()=>void update({zoom:1,x:0,y:0})}><RotateCcw size={12}/> 居中</button></div>
      <div className="instrument-row"><span>右键快捷菜单</span><button className="panel-action" aria-expanded={shortcuts} onClick={()=>setShortcuts(!shortcuts)}>{shortcuts?'收起':'自定义'}<ArrowUpRight size={12}/></button></div>
    </Panel>
  </div>{shortcuts&&<div className="instrument-expansion"><CharacterShortcuts settings={settings} update={update} notify={notify}/></div>}</>;
}
