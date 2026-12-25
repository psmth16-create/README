// The browsing cache is deliberately separate from the scheduled collector.
// A partial/failed refresh never replaces the last coherent market snapshot.
const TTL_MS=1800,STALE_LIMIT_MS=120000,FRESH_LIMIT_MS=12000,REUSE_LIMIT_MS=7000,FAIL_RETRY_MS=3000;
const age=(data,now)=>{
 const at=Date.parse(data?.snapshot_started_at||data?.timestamp);
 return Number.isFinite(at)&&at<=now?now-at:null;
};
export function coherentSnapshot(data,now=Date.now()){
 const m=data?.kalshi?.market,book=data?.kalshi?.orderbook,elapsed=age(data,now);
 const spots=["coinbase","kraken","binance"].filter(k=>data?.[k]?.ok===true&&Number.isFinite(data[k].price)&&data[k].price>0).length;
 return elapsed!==null&&elapsed<FRESH_LIMIT_MS&&data?.kalshi?.ok===true&&typeof m?.ticker==="string"&&m.ticker.length>0&&Date.parse(m.open_time)<=now&&Date.parse(m.close_time)>now&&
  !!book&&(book.yes_bids_top?.length>0||book.no_bids_top?.length>0)&&data?.candles?.ok===true&&Array.isArray(data.candles.series)&&data.candles.series.length>=35&&spots>=2&&!!data.signal;
}
export function staleSnapshot(data,now=Date.now()){return blocked(data,now,"STALE");}
function blocked(data,now,status){
 const stale=status==="STALE",reason=stale?"Last verified snapshot — refresh pending or incomplete. Old prices are display-only.":"No coherent live market snapshot; waiting for verified data.";
 const markFeed=()=>({ok:false,price:null,stale,error:reason});
 const d=data||{};
 // Don't permit consumers to execute an old paper BUY or trust an old quote,
 // even if a client ignores the explicit freshness field.
 const m=d.kalshi?.market,c=d.candles||{};
 const market=m?{ticker:m.ticker,title:m.title,open_time:m.open_time,close_time:m.close_time,floor_strike:m.floor_strike??null,cap_strike:m.cap_strike??null}:null;
 return {ok:false,snapshot_status:status,snapshot_stale:stale,snapshot_refreshing:false,snapshot_age_ms:age(d,now),snapshot_warning:reason,
  timestamp:d.timestamp||null,snapshot_started_at:d.snapshot_started_at||null,
  kalshi:{market,ok:false,orderbook:null,error:reason,stale},
  coinbase:markFeed(),kraken:markFeed(),binance:markFeed(),
  candles:{series:Array.isArray(c.series)?c.series:[],count:Array.isArray(c.series)?c.series.length:0,source:c.source||null,ok:false,forecast_ready:false,stale,error:reason},
  signal:{direction:"WAIT",setup:"SNAPSHOT_"+status,confidence:null,reasons:[reason],executable:false,mode:"PAPER_ONLY",
   forecast:{bias:"NEUTRAL",best_estimate:"WAIT",short_term_bias:"WAIT",reason},main:{direction:"WAIT"},scalp:{direction:"WAIT",setup:"NONE"},
   paper_entry:{status:"BLOCKED",eligible:false,direction:null,reason},paper_executable:false,
   research_candidate:{status:"UNAVAILABLE",mode:"SHADOW_ONLY",direction:"WAIT",eligible:false,available:false,reason}}};
}
// A bounded wait never aborts or duplicates an in-flight request. The caller
// can keep existing work alive using ctx.waitUntil, without adding retries.
export async function within(promise,ms,fallback,ctx){
 let timeout;
 const safe=Promise.resolve(promise).catch(()=>fallback);
 const result=await Promise.race([safe,new Promise(resolve=>{timeout=setTimeout(()=>resolve(fallback),ms);})]);
 clearTimeout(timeout);
 if(result===fallback&&ctx?.waitUntil)ctx.waitUntil(safe);
 return result;
}
export function createSnapshotReader({read,clock=()=>Date.now(),ttlMs=TTL_MS,failRetryMs=FAIL_RETRY_MS,warmBudgetMs=2200,coldBudgetMs=8000}={}){
 let lastGood=null,latestPartial=null,finishedAt=-Infinity,inFlight=null,lastFailed=false;
 const live=(now,refreshing=false)=>({...lastGood,snapshot_status:"LIVE",snapshot_stale:false,snapshot_refreshing:refreshing,snapshot_age_ms:age(lastGood,now)});
 const reusable=now=>!lastFailed&&coherentSnapshot(lastGood,now)&&age(lastGood,now)<REUSE_LIMIT_MS;
 const render=now=>{
  if(lastGood&&coherentSnapshot(lastGood,now)&&!lastFailed)return live(now);
  const oldAge=age(lastGood,now);
  if(lastGood&&oldAge!==null&&oldAge<=STALE_LIMIT_MS)return blocked(lastGood,now,"STALE");
  return blocked(latestPartial,now,"UNAVAILABLE");
 };
 return async function get(ctx){
  const now=clock();
  if(!inFlight&&now-finishedAt<(lastFailed?failRetryMs:ttlMs))return render(now);
  if(!inFlight){
   const task=Promise.resolve().then(read).then(d=>{
    latestPartial=d;
    const at=clock();lastFailed=!coherentSnapshot(d,at);
    if(!lastFailed)lastGood=d;
   }).catch(()=>{lastFailed=true;latestPartial=null;}).finally(()=>{finishedAt=clock();if(inFlight===task)inFlight=null;});
   inFlight=task;
   // Keep the one existing refresh alive on its initiating request; other
   // requests do not enqueue another upstream operation or wait on a stale quote.
   if(ctx?.waitUntil)ctx.waitUntil(task);
  }
  // A refresh in flight is not evidence that the last verified snapshot is
  // invalid. Serve it immediately only with a stricter age bound than the
  // existing UI execution freshness limit (10s), and original timestamps.
  if(ctx?.waitUntil&&reusable(clock()))return live(clock(),true);
  const pending=inFlight,timeoutMarker={timeout:true};
  const result=await within(pending,lastGood?warmBudgetMs:coldBudgetMs,timeoutMarker,ctx);
  if(result===timeoutMarker){
   const at=clock(),oldAge=age(lastGood,at);
   // No eligible cached quote remains: a timeout must fail closed explicitly.
   return lastGood&&oldAge!==null&&oldAge<=STALE_LIMIT_MS?blocked(lastGood,at,"STALE"):blocked(latestPartial,at,"UNAVAILABLE");
  }
  return render(clock());
 };
}
