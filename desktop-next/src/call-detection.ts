// Runs entirely on the device. No ASR requests until an utterance has ended.
// Frame boundaries are independent of Web Audio's packet size / backend.
import {minSamples,sampleRate} from './ptt-audio.ts';

const size=sampleRate/50;            // 20 ms
const lead=12, quiet=39;             // 240 ms pre-roll, 780 ms trailing pause
const minSpeech=9, maxFrames=55*50;
export type Detection={speech:boolean;level:number;pcm?:Int16Array;overrun?:boolean};

export class CallDetector{
  private frame=new Int16Array(size);
  private n=0;
  private frames:Int16Array[]=[];
  private pre:Int16Array[]=[];
  private noise=0.002;
  private hits=0;
  private voiced=0;
  private silence=0;
  private level=0;

  reset(){
    this.n=this.hits=this.voiced=this.silence=this.level=0;
    this.frame.fill(0);this.frames=[];this.pre=[];
    this.noise=0.002;
  }
  // For mute, explicitly close a locally detected utterance without waiting
  // for the full tail. Only genuine audio already in the buffer is eligible.
  flush():Int16Array|undefined{
    const count=this.frames.length-Math.max(0,this.silence-11);
    const partial=this.silence<11?this.n:0;
    const length=count*size+partial;
    let pcm:Int16Array|undefined;
    if(this.voiced>=minSpeech&&length>=minSamples){
      pcm=new Int16Array(length);
      for(let i=0;i<count;i++)pcm.set(this.frames[i],i*size);
      if(partial)pcm.set(this.frame.subarray(0,partial),count*size);
    }
    this.reset();
    return pcm;
  }
  feed(data:Float32Array):Detection{
    for(const sample of data){
      this.frame[this.n++]=Math.max(-32768,Math.min(32767,Math.round(sample*32768)));
      if(this.n<size)continue;
      this.n=0;
      const result=this.consume();
      if(result)return result;
    }
    return {speech:!!this.frames.length,level:this.level};
  }
  private consume():Detection|undefined{
    let sum=0,square=0;
    for(const v of this.frame){sum+=v;square+=v*v;}
    // Remove DC offset so a stuck capture device cannot become "speech".
    const energy=Math.sqrt(Math.max(0,square/size-(sum/size)**2))/32768;
    this.level=Math.min(1,Math.max(energy*9,this.level*0.82));
    const gate=Math.max(0.008,Math.min(0.06,3.5*this.noise));
    if(!this.frames.length){
      this.pre.push(this.frame.slice());if(this.pre.length>lead)this.pre.shift();
      if(energy>=gate)this.hits++;
      else{
        this.hits=Math.max(0,this.hits-2);
        this.noise=0.96*this.noise+0.04*energy;
      }
      if(this.hits<4)return;
      this.frames=this.pre;this.pre=[];this.voiced=this.hits;
    }else{
      this.frames.push(this.frame.slice());
      if(energy>gate*0.65){this.voiced++;this.silence=0;}
      else this.silence++;
    }
    if(this.frames.length>=maxFrames){
      // No automatic upload of arbitrarily long background sounds.
      this.reset();return {speech:false,level:0,overrun:true};
    }
    if(this.silence<quiet)return;
    // Keep at most 220 ms after speech, including soft final syllables.
    const pcm=this.flush();
    if(pcm)return {speech:false,level:0,pcm};
  }
}
