export const callVolumeKey='plana-call-output-volume-v1';
export const defaultCallVolume=100;

export function validCallVolume(value:unknown): value is number{
  return typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=100;
}

export function readCallVolume(){
  try{
    const saved=localStorage.getItem(callVolumeKey);
    return saved!==null&&/^(?:100|[1-9]?[0-9])$/.test(saved)?Number(saved):defaultCallVolume;
  }catch{return defaultCallVolume;}
}

export function saveCallVolume(value:number){
  if(!validCallVolume(value))return;
  try{localStorage.setItem(callVolumeKey,String(value));}catch{/* In-memory control still works. */}
}
