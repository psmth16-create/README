// Explicit daily D1 quota exhaustion will not recover in a 150ms retry.
// Do not classify generic 429, provider errors, transient D1 contention or other failures.
export function isDailyD1QuotaError(error){
 const message=String(error?.message||error||"");
 return (/\bD1(?:_ERROR|\b)|\bSQLite\b/i.test(message)||/\bdaily (?:row )?(?:read|write) quota\b/i.test(message))&&/\bdaily\b|\bper[- ]day\b/i.test(message)&&/\b(?:quota|limit)\b/i.test(message)&&/\b(?:read|write|row)s?\b/i.test(message)&&/\b(?:exhaust\w*|exceed\w*|reach\w*|used)\b/i.test(message);
}
export async function retryTracking(task,attempts=3,{wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 let lastError=null,attempt=0;
 for(attempt=1;attempt<=attempts;attempt++){
  try{return {ok:true,attempts:attempt,value:await task()};}
  catch(error){lastError=error;
   if(isDailyD1QuotaError(error)||attempt===attempts)break;
   await wait(150*attempt);
  }
 }
 return {ok:false,attempts:Math.min(attempt,attempts),error:String(lastError?.message||lastError||"Unknown tracking error")};
}
