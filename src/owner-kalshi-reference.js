// Documented public KXBTCPERP reference only, not traded/mark prices and not the raw CF feed.
const URL="https://external-api.kalshi.com/trade-api/v2/margin/markets/KXBTCPERP";
const FRESH_MS=10000,MIN_READ_MS=3000;
const fresh=(at,now)=>Number.isSafeInteger(at)&&at>0&&at<=now+2000&&now-at<=FRESH_MS;
const positiveDecimal=x=>typeof x==="string"&&/^\d+(?:\.\d{1,12})?$/.test(x)&&Number.isFinite(Number(x))&&Number(x)>0?Number(x):null;
export function parseKalshiReference(body,now=Date.now()){
 const m=body?.market,r=m?.reference_price;
 if(m?.ticker!=="KXBTCPERP")return null;
 // Official product documentation specifies 0.0001 BTC exposure per API contract.
 // Fail closed on a changed contract unit rather than quietly producing a wrong order of magnitude.
 const size=positiveDecimal(m.contract_size),mult=positiveDecimal(m.underlying_multiplier),ref=positiveDecimal(r?.price);
 if(size!==0.0001||mult!==1||ref===null||!fresh(r?.ts_ms,now))return null;
 const precision=(r.price.split(".")[1]||"").length,resolution=10**(-precision)/(size*mult),price=ref/(size*mult);
 if(!Number.isFinite(price)||price<=0||!Number.isFinite(resolution)||resolution<=0)return null;
 return {ok:true,status:"SAMPLED",symbol:"BRTI",kind:"KALSHI_PERPS_REFERENCE",source:"Kalshi BTC perp BRTI-derived reference",price:Number(price.toFixed(8)),time_ms:r.ts_ms,resolution_usd:resolution};
}
export function createOwnerKalshiReferenceReader({fetcher=(...args)=>fetch(...args),clock=()=>Date.now()}={}){
 let state=null;
 const unavailable=status=>({ok:false,status});
 return async function read(env,owner=false){
  if(!owner)return null;
  if(env?.KALSHI_PUBLIC_REFERENCE_ENABLED!=="true"||env?.KALSHI_CF_BRTI_ENABLED==="true"){state=null;return unavailable("DISABLED");}
  if(!state)state={latest:null,inFlight:null,nextAt:0,lastRead:0};
  const current=state,now=clock();
  if(current.inFlight)return current.inFlight;
  if(now<current.nextAt)return current.latest?.ok&&fresh(current.latest.time_ms,now)?current.latest:unavailable(current.latest?.ok?"STALE":current.latest?.status||"BACKOFF");
  if(current.latest&&now-current.lastRead<MIN_READ_MS)return current.latest.ok&&fresh(current.latest.time_ms,now)?current.latest:unavailable("STALE");
  current.lastRead=now;
  const run=(async()=>{
   const reject=(status,delay)=>{current.nextAt=clock()+delay;return current.latest=unavailable(status);};
   try{
    const r=await fetcher(URL,{method:"GET",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(1500),headers:{Accept:"application/json"}});
    if(!r.ok)return reject(r.status===429?"RATE_LIMIT":r.status===401||r.status===403?"ACCESS_DENIED":"UNAVAILABLE",r.status===429?60000:r.status===401||r.status===403||r.status===404?120000:30000);
    const parsed=parseKalshiReference(await r.json(),clock());
    if(!parsed)return reject("STALE_OR_INVALID",15000);
    if(current.latest?.ok&&parsed.time_ms<current.latest.time_ms)return reject("OUT_OF_ORDER",15000);
    return current.latest=parsed;
   }catch{return reject("UNAVAILABLE",30000);}
  })();
  current.inFlight=run;try{return await run;}finally{if(current.inFlight===run)current.inFlight=null;}
 };
}
