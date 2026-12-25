// Display-only, entitled CF Benchmarks BRTI via Kalshi's documented read API.
// Credentials are optional owner-configured secrets; never call when disabled.
const PATH="/trade-api/v2/cfbenchmarks/latest_values";
const URL="https://external-api-read.kalshi.com"+PATH+"?id=BRTI&maxResolution=PER_SECOND";
const FRESH_MS=10000,MIN_FETCH_MS=3000;
function epochFresh(at,now){return Number.isSafeInteger(at)&&at>0&&at<=now+2000&&now-at<=FRESH_MS;}
export function parseOwnerBrti(body,now=Date.now()){
 const data=body?.data,point=data?.payload?.latest_values?.BRTI;
 const price=Number(point?.value),at=point?.time;
 if(!data||data.error||!point||point.repeatOfPreviousValue===true||typeof point.value!=="string"||!Number.isFinite(price)||price<=0||!epochFresh(at,now))return null;
 return {ok:true,status:"SAMPLED",symbol:"BRTI",source:"CF Benchmarks BRTI via Kalshi",price,time_ms:at,kind:"OFFICIAL_BRTI"};
}
function concat(...arrays){const out=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0));let at=0;for(const a of arrays){out.set(a,at);at+=a.length;}return out;}
function derLength(n){if(n<128)return new Uint8Array([n]);const bytes=[];while(n){bytes.unshift(n&255);n=Math.floor(n/256);}return new Uint8Array([128|bytes.length,...bytes]);}
function der(tag,bytes){return concat(new Uint8Array([tag]),derLength(bytes.length),bytes);}
function privateKeyBytes(pem){
 const hit=String(pem||"").trim().match(/^-----BEGIN (RSA PRIVATE KEY|PRIVATE KEY)-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END \1-----$/);
 if(!hit)throw Error("INVALID_PRIVATE_KEY");
 const raw=Uint8Array.from(atob(hit[2].replace(/\s/g,"")),c=>c.charCodeAt(0));
 if(hit[1]==="PRIVATE KEY")return raw;
 // Wrap legacy PKCS#1 RSA bytes in the PKCS#8 PrivateKeyInfo required by WebCrypto.
 const version=new Uint8Array([0x02,0x01,0x00]);
 const alg=new Uint8Array([0x30,0x0d,0x06,0x09,0x2a,0x86,0x48,0x86,0xf7,0x0d,0x01,0x01,0x01,0x05,0x00]);
 return der(0x30,concat(version,alg,der(0x04,raw)));
}
export async function signBrtiRead(pem,timestamp){
 const bytes=privateKeyBytes(pem),message=new TextEncoder().encode(String(timestamp)+"GET"+PATH);
 let key,parameters;
 try{key=await crypto.subtle.importKey("pkcs8",bytes,{name:"Ed25519"},false,["sign"]);parameters={name:"Ed25519"};}
 catch{key=await crypto.subtle.importKey("pkcs8",bytes,{name:"RSA-PSS",hash:"SHA-256"},false,["sign"]);parameters={name:"RSA-PSS",saltLength:32};}
 const signature=new Uint8Array(await crypto.subtle.sign(parameters,key,message));
 return btoa(String.fromCharCode(...signature));
}
export function createOwnerBrtiReader({fetcher=(...args)=>fetch(...args),clock=()=>Date.now(),signer=signBrtiRead}={}){
 // Isolate-local, dedicated owner reader; never store in public snapshot cache, D1 or logs.
 let state=null;
 const status=code=>({ok:false,status:code});
 return async function read(env,authorizedOwner=false){
  if(!authorizedOwner)return null;
  if(env?.KALSHI_CF_BRTI_ENABLED!=="true"){state=null;return status("DISABLED");}
  const keyId=env.KALSHI_CF_READ_KEY_ID,pem=env.KALSHI_CF_READ_PRIVATE_KEY;
  if(typeof keyId!=="string"||!keyId.trim()||typeof pem!=="string"||!pem.trim()){state=null;return status("NO_READ_CREDENTIAL");}
  if(state?.keyId!==keyId)state={keyId,latest:null,attemptedAt:0,nextAt:0,inFlight:null};
  const current=state;
  const now=clock();
  if(current.inFlight)return current.inFlight;
  if(now<current.nextAt)return current.latest?.ok&&epochFresh(current.latest.time_ms,now)?current.latest:status(current.latest?.ok?"STALE":current.latest?.status||"BACKOFF");
  if(now-current.attemptedAt<MIN_FETCH_MS&&current.latest)return current.latest.ok&&epochFresh(current.latest.time_ms,now)?current.latest:status("STALE");
  current.attemptedAt=now;
  const run=(async()=>{
   try{
    const timestamp=String(clock()),signature=await signer(pem,timestamp);
    const response=await fetcher(URL,{method:"GET",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(1500),headers:{Accept:"application/json","KALSHI-ACCESS-KEY":keyId,"KALSHI-ACCESS-TIMESTAMP":timestamp,"KALSHI-ACCESS-SIGNATURE":signature}});
    if(!response.ok){
     const code=response.status===401||response.status===403?"AUTH_OR_ENTITLEMENT":response.status===429?"RATE_LIMIT":response.status===503?"ENTITLEMENT_OR_UNAVAILABLE":"UNAVAILABLE";
     current.nextAt=clock()+(["AUTH_OR_ENTITLEMENT","ENTITLEMENT_OR_UNAVAILABLE"].includes(code)?120000:code==="RATE_LIMIT"?60000:15000);
     return current.latest=status(code);
    }
    const parsed=parseOwnerBrti(await response.json(),clock());
    if(!parsed){current.nextAt=clock()+15000;return current.latest=status("STALE_OR_INVALID");}
    if(current.latest?.ok&&parsed.time_ms<current.latest.time_ms){current.nextAt=clock()+15000;return current.latest=status("OUT_OF_ORDER");}
    return current.latest=parsed;
   }catch{current.nextAt=clock()+15000;return current.latest=status("UNAVAILABLE");}
  })();
  current.inFlight=run;try{return await run;}finally{if(current.inFlight===run)current.inFlight=null;}
 };
}
