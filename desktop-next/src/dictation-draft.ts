export const chatDraftLimit=2000;

/** Add a new paragraph without trimming, replacing, or dropping any of the typed draft. */
export function appendDictation(draft:string,transcript:string):string|null{
  const line=transcript.trim();
  if(!line)return null;
  const separator=draft&&!/\s$/.test(draft)?'\n':'';
  const result=draft+separator+line;
  return result.length<=chatDraftLimit?result:null;
}
