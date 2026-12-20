import assert from 'node:assert/strict';
import test from 'node:test';
import {AudioDriver} from '../../public/audio.js';
import {callVolumeKey,defaultCallVolume,readCallVolume,saveCallVolume,validCallVolume} from '../src/call-volume.ts';

function withGlobal(t,name,value){
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{configurable:true,value});
  t.after(()=>{
    if(descriptor)Object.defineProperty(globalThis,name,descriptor);
    else delete globalThis[name];
  });
}

test('speaker preference is limited to 0–100, independent and safe when storage is denied',t=>{
  const values=new Map([['unrelated-setting','99']]);
  let denied=false;
  withGlobal(t,'localStorage',{
    getItem(key){if(denied)throw Error('denied');return values.get(key)??null;},
    setItem(key,value){if(denied)throw Error('denied');values.set(key,value);}
  });
  assert.equal(readCallVolume(),defaultCallVolume);
  for(const invalid of [NaN,Infinity,-1,101,0.1,null,undefined,'30'])assert.equal(validCallVolume(invalid),false);
  for(const valid of [0,55,100])assert.equal(validCallVolume(valid),true);
  for(const invalid of ['','-1','101','60%','0.5','Infinity',' 23','0x16','NaN']){
    values.set(callVolumeKey,invalid);assert.equal(readCallVolume(),100);
  }
  saveCallVolume(0);
  assert.equal(readCallVolume(),0);
  assert.equal(values.get('unrelated-setting'),'99');
  saveCallVolume(-1);
  assert.equal(readCallVolume(),0);
  denied=true;
  assert.equal(readCallVolume(),100);
  assert.doesNotThrow(()=>saveCallVolume(40));
});

test('gain changes the call speaker branch, then disconnects without changing ordinary chat or the analyser',async t=>{
  class FakeNode{
    connections=new Set();
    connect(target){this.connections.add(target);return target;}
    disconnect(){this.connections.clear();}
  }
  class FakeContext{
    currentTime=5;
    destination=new FakeNode();
    resume=async()=>{};
    createAnalyser=()=>new FakeNode();
    createMediaElementSource=element=>{this.player=element;return new FakeNode();};
    createGain=()=>{
      const node=new FakeNode();
      const actions=[];
      node.gain={
        value:1,actions,
        cancelAndHoldAtTime:at=>actions.push(['hold',at]),
        linearRampToValueAtTime:(to,at)=>actions.push(['ramp',to,at])
      };
      return node;
    };
  }
  withGlobal(t,'window',{});
  withGlobal(t,'AudioContext',FakeContext);
  const player={},audio=new AudioDriver({mouth:()=>{},status:()=>{},meter:()=>{}});
  try{
    let requested=.56;
    const opening=audio.file(player,()=>requested);
    requested=.48; // A change while the context resumes must not go stale.
    await opening;
    const {source,analyser,context,playoutGain}=audio;
    assert.equal(playoutGain.gain.value,.48);
    assert.deepEqual(new Set([playoutGain,analyser]),source.connections);
    assert.deepEqual(new Set([context.destination]),playoutGain.connections);
    audio.setOutputLevel(0);
    audio.setOutputLevel(.83);
    audio.setOutputLevel(NaN);
    assert.deepEqual(playoutGain.gain.actions,[['hold',5],['ramp',0,5.025],['hold',5],['ramp',.83,5.025]]);
    // The same media element can be reused by chat, alarms and the startup greeting.
    await audio.file(player);
    assert.equal(audio.playoutGain,null);
    assert.equal(playoutGain.connections.size,0);
    assert.deepEqual(new Set([context.destination,analyser]),source.connections);
    audio.setOutputLevel(.20);
    assert.equal(playoutGain.gain.actions.length,4);
    await audio.file(player,()=>0);
    assert.notEqual(audio.playoutGain,playoutGain);
    assert.equal(audio.playoutGain.gain.value,0);
    audio.stop();
    assert.equal(source.connections.size,0);
  }finally{audio.dispose();}
});
