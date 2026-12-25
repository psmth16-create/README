const MINUTE=60000,REQUESTED=30*24*60,MINIMUM=25000;
export const EARLY_HISTORY_ENDPOINT="https://api.binance.us/api/v3/klines";
function valid(c){return c.time%MINUTE===0&&["time","open","high","low","close","volume"].every(k=>typeof c[k]==="number"&&Number.isFinite(c[k]))&&c.low>0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close)&&c.volume>=0;}
/** One permitted online source OR the existing archived fixture; never combine them. */
export async function loadEarlyEntryHistory({fixture,fetchImpl=fetch,now=Date.now()}={}){
 const end=Math.floor(now/MINUTE)*MINUTE,start=end-REQUESTED*MINUTE;
 const fallback=reason=>({candles:fixture.candles,dataSource:"Archived offline fixture — "+fixture.source+" (not verified Binance.US; not current)",sourceKind:"ARCHIVED_FIXTURE",retrievalWarning:"Binance.US current 30-day history unavailable; using only the committed archived fixture. "+reason});
 try{
  const rows=new Map();let cursor=start,requests=0;
  while(cursor<end){
   if(++requests>Math.ceil(REQUESTED/1000)+2)throw Error("Historical pagination exceeded request cap.");
   const url=new URL(EARLY_HISTORY_ENDPOINT);for(const [k,v] of Object.entries({symbol:"BTCUSDT",interval:"1m",startTime:cursor,endTime:end-1,limit:1000}))url.searchParams.set(k,v);
   const response=await fetchImpl(url,{headers:{Accept:"application/json"},signal:AbortSignal.timeout(12000)});
   // Any access denial, rate limit or source error ends this fetch; no host fallback.
   if(!response.ok)throw Error("Binance.US HTTP "+response.status);
   const page=await response.json();if(!Array.isArray(page)||!page.length)break;
   for(const x of page){const c={time:Number(x[0]),open:Number(x[1]),high:Number(x[2]),low:Number(x[3]),close:Number(x[4]),volume:Number(x[5])};if(c.time>=start&&c.time<end&&valid(c))rows.set(c.time,c);}
   const next=Number(page.at(-1)[0])+MINUTE;if(!Number.isFinite(next)||next<=cursor)throw Error("Historical pagination did not advance.");
   cursor=next;if(page.length<1000)break;
  }
  const candles=[...rows.values()].sort((a,b)=>a.time-b.time);
  if(candles.length<MINIMUM)return fallback("Only "+candles.length+" valid unique completed Binance.US candles returned.");
  return {candles,dataSource:"Binance.US BTCUSDT 1m REST history (api.binance.us)",sourceKind:"BINANCE_US",retrievalWarning:candles.length<REQUESTED?"Partial source-matched history: "+candles.length+" of "+REQUESTED+" requested completed unique candles; missing windows skipped.":null};
 }catch(error){return fallback(/^Binance\.US HTTP \d{3}$/.test(String(error?.message))?String(error.message):"Source response incomplete or unavailable.");}
}
