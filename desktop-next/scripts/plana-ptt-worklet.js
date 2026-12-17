// The output is deliberately silent: never loop the microphone back to speakers.
class PlanaMic extends AudioWorkletProcessor {
  process(input) {
    const samples=input[0]?.[0];
    if(samples)this.port.postMessage(samples);
    return true;
  }
}
registerProcessor('plana-ptt',PlanaMic);
