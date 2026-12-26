// Prospective, fixed-size numeric research record; NOT a forecast, order, quote
// approval, fill, or permission to trade. Captures existing data only. No fee,
// outcome, future candles, user records, or raw provider rows in this record.
const MIN=60000, MAX_AGE=10000, CANDLE_AGE=150000;
const finite=v=>typeof v==="number"&&Number.isFinite(v);
const bounded=(v,min,max,places=4)=>finite(v)&&v>=min&&v<=max?Number(v.toFixed(places)):null;
const price=v=>bounded(v,1,1e8);
const time=v=>typeof v==="number"?v:typeof v==="string"?Date.parse(v):NaN;
const bps=(a,b)=>price(a)!==null&&price(b)!==null?bounded((a/b-1)*10000,-100000,100000,3):null;
const validSourceAt=(at,start,decision,now)=>Number.isSafeInteger(at)&&at>=start&&at<=decision&&now-at<=MAX_AGE;

function bookFeatures(book,start,decision,now){
 const at=time(book?.observed_at);
 if(!validSourceAt(at,start,decision,now))return null;
 // Observation can retain positive fractional depth even when <1 contract;
 // this is deliberately not the executable bookEntry gate.
 const levels=(rows,ask)=>{
  if(!Array.isArray(rows)||rows.length<1||rows.length>5)return null;
  let best=null,depth=0,total=0;
  for(const row of rows){
   if(!Array.isArray(row)||!finite(row[0])||row[0]<=0||row[0]>=1||!finite(row[1])||row[1]<=0||row[1]>1e10)return null;
   const [p,q]=row;total+=q;
   if(best===null||(ask?p<best:p>best)){best=p;depth=q;}
   else if(p===best)depth+=q;
  }
  if(total>1e10||depth>1e10)return null;
  return {price:best,depth,total};
 };
 const ubid=levels(book.yes_bids_top,false),uask=levels(book.yes_asks_top,true),
  dbid=levels(book.no_bids_top,false),dask=levels(book.no_asks_top,true);
 const equal=(a,b)=>Math.abs(a-b)<=1e-7;
 if(!ubid||!uask||!dbid||!dask||ubid.price>=uask.price||dbid.price>=dask.price||
    !equal(uask.price+dbid.price,1)||!equal(ubid.price+dask.price,1)||
    !equal(uask.depth,dbid.depth)||!equal(ubid.depth,dask.depth))return null;
 const up={bid:ubid.price,ask:uask.price},down={bid:dbid.price,ask:dask.price};
 const ud=bounded(ubid.total,0,1e10,3),dd=bounded(dbid.total,0,1e10,3);
 const ub=bounded(ubid.depth,0,1e10,3),db=bounded(dbid.depth,0,1e10,3),
  ua=bounded(uask.depth,0,1e10,3),da=bounded(dask.depth,0,1e10,3);
 return {at,up_mid:bounded((up.bid+up.ask)/2,0,1,5),down_mid:bounded((down.bid+down.ask)/2,0,1,5),
  up_spread:bounded(up.ask-up.bid,0,1,5),down_spread:bounded(down.ask-down.bid,0,1,5),
  up_bid_depth:ub,up_ask_depth:ua,down_bid_depth:db,down_ask_depth:da,
  up_top_depth:ud,down_top_depth:dd,top_depth_imbalance:ud!==null&&dd!==null&&ud+dd>0?bounded((ud-dd)/(ud+dd),-1,1):null,
  best_depth_imbalance:ub!==null&&db!==null&&ub+db>0?bounded((ub-db)/(ub+db),-1,1):null};
}
function spotFeatures(snapshot,start,decision,now,strike){
 const keys=["coinbase","kraken","binance"],times={},values=[];
 for(const k of keys){
  const row=snapshot[k],at=time(row?.observed_at),p=price(row?.price);
  // Ticker fallback to a completed candle is not an independent fresh quote.
  const valid=row?.ok===true&&p!==null&&validSourceAt(at,start,decision,now)&&!/candle/i.test(row?.source||"");
  times[k+"_at"]=valid?at:null;if(valid)values.push(p);
 }
 values.sort((a,b)=>a-b);
 const median=values.length>=2?(values[(values.length-1)>>1]+values[values.length>>1])/2:null;
 return {...times,count:values.length,live_strike_bps:median!==null?bps(median,strike):null,
  live_spread_bps:median!==null?bounded((values.at(-1)-values[0])/median*10000,0,100000,3):null};
}
function candleFeatures(c,decision,strike){
 const at=time(c?.latest_completed_at);
 if(c?.ok!==true||!Number.isSafeInteger(at)||at%MIN!==0||at>decision||decision-at>CANDLE_AGE||!Array.isArray(c.series))return null;
 // Only the verified completed-minute cutoff and consecutive trailing history.
 // No interpolation and no lookup beyond the already fetched snapshot.
 const rows=c.series.slice(-22).filter(x=>Number.isSafeInteger(x?.time)&&x.time+MIN<=at);
 const last=rows.at(-1);
 if(!last||last.time+MIN!==at||price(last.close)===null)return null;
 const tail=n=>{
  if(rows.length<n)return null;
  const a=rows.slice(-n);
  return a.every((x,i)=>x.time===at-(n-i)*MIN&&price(x.close)!==null)?a:null;
 };
 const roc=n=>{const a=tail(n+1);return a?bps(last.close,a[0].close):null;};
 const tr=tail(15);let atr=null;
 if(tr&&tr.slice(1).every(x=>price(x.high)!==null&&price(x.low)!==null&&x.high>=x.low&&x.high>=x.close&&x.low<=x.close)){
  const ranges=tr.slice(1).map((x,i)=>Math.max(x.high-x.low,Math.abs(x.high-tr[i].close),Math.abs(x.low-tr[i].close)));
  atr=bounded(ranges.reduce((a,b)=>a+b,0)/14/last.close*10000,0,100000,3);
 }
 const vol=tail(21);let ratio=null;
 if(vol&&vol.every(x=>finite(x.volume)&&x.volume>=0)){
  const prior=vol.slice(0,-1).reduce((n,x)=>n+x.volume,0)/20;
  if(prior>0)ratio=bounded(last.volume/prior,0,10000,4);
 }
 return {at,candle_strike_bps:bps(last.close,strike),roc3_bps:roc(3),roc5_bps:roc(5),atr14_sma_bps:atr,volume_ratio20:ratio};
}
export function captureResearchFeatures(snapshot,now=Date.now()){
 const start=time(snapshot?.snapshot_started_at),stamp=time(snapshot?.timestamp),decision=snapshot?.signal?.paper_entry?.decision_at;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(stamp)||!Number.isSafeInteger(decision)||start>stamp||stamp>decision||decision>now||now-start>MAX_AGE)return null;
 const m=snapshot?.kalshi?.market;
 if(!snapshot?.kalshi?.ok||snapshot.snapshot_stale===true||snapshot.ok===false||(snapshot.snapshot_status&&snapshot.snapshot_status!=="LIVE"))return null;
 const open=time(m?.open_time),close=time(m?.close_time);
 if(!Number.isFinite(open)||close-open!==15*MIN||start<open||decision>=close||now>=close)return null;
 // Strike can be decimal string or numeric; no null-to-zero coercion.
 const rawStrike=m.floor_strike??m.cap_strike,strike=(typeof rawStrike==="string"&&rawStrike.trim())?price(Number(rawStrike)):price(rawStrike);
 return {version:1,book:bookFeatures(snapshot.kalshi.orderbook,start,decision,now),
  spot:spotFeatures(snapshot,start,decision,now,strike),candle:candleFeatures(snapshot.candles,decision,strike)};
}

// Sanitize the compact research record again before an authenticated health
// digest is encrypted. Only fixed numeric fields survive; invalid source times
// are unavailable, not substituted. This is not a reconstruction from outcome.
export function sanitizeResearchFeatures(f,{start,decision,observed}={}){
 if(f?.version!==1||![start,decision,observed].every(Number.isSafeInteger)||start>decision||decision>observed||observed-start>MAX_AGE)return null;
 const fresh=at=>validSourceAt(at,start,decision,observed);
 const b=f.book,bookCandidate=b&&fresh(b.at)?{
  at:b.at,up_mid:bounded(b.up_mid,0,1,5),down_mid:bounded(b.down_mid,0,1,5),
  up_spread:bounded(b.up_spread,0,1,5),down_spread:bounded(b.down_spread,0,1,5),
  up_bid_depth:bounded(b.up_bid_depth,0,1e10,3),up_ask_depth:bounded(b.up_ask_depth,0,1e10,3),
  down_bid_depth:bounded(b.down_bid_depth,0,1e10,3),down_ask_depth:bounded(b.down_ask_depth,0,1e10,3),
  up_top_depth:bounded(b.up_top_depth,0,1e10,3),down_top_depth:bounded(b.down_top_depth,0,1e10,3),
  top_depth_imbalance:bounded(b.top_depth_imbalance,-1,1),best_depth_imbalance:bounded(b.best_depth_imbalance,-1,1)
 }:null;
 const book=bookCandidate&&[bookCandidate.up_mid,bookCandidate.down_mid,bookCandidate.up_spread,bookCandidate.down_spread].every(finite)&&Math.abs(bookCandidate.up_mid+bookCandidate.down_mid-1)<.00011&&Math.abs(bookCandidate.up_spread-bookCandidate.down_spread)<.00011?bookCandidate:null;
 const source=f.spot||{},times={};
 for(const k of ["coinbase_at","kraken_at","binance_at"])times[k]=fresh(source[k])?source[k]:null;
 const count=Object.values(times).filter(v=>v!==null).length;
 const spot={...times,count,live_strike_bps:count>=2?bounded(source.live_strike_bps,-100000,100000,3):null,live_spread_bps:count>=2?bounded(source.live_spread_bps,0,100000,3):null};
 const c=f.candle,candle=c&&Number.isSafeInteger(c.at)&&c.at%MIN===0&&c.at<=decision&&decision-c.at<=CANDLE_AGE?{
  at:c.at,candle_strike_bps:bounded(c.candle_strike_bps,-100000,100000,3),roc3_bps:bounded(c.roc3_bps,-100000,100000,3),roc5_bps:bounded(c.roc5_bps,-100000,100000,3),atr14_sma_bps:bounded(c.atr14_sma_bps,0,100000,3),volume_ratio20:bounded(c.volume_ratio20,0,10000,4)
 }:null;
 return {version:1,book,spot,candle};
}
