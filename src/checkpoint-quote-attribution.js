import {bookQuote} from "./market-integrity.js";
import {CHECKPOINT_HORIZONS,CHECKPOINT_MODEL,checkpointObservationHorizon,checkpointObservationTiming,contractCheckpointForecast} from "./checkpoint-forecast-score.js";

// Quote attribution only. One unit valued at a directly observed ask, held to
// official settlement for comparison. NOT a trade, fill, entry policy or gate.
const SOURCE="NORMALIZED_ORDER_BOOK",MAX_AGE=10000;
const status=(h,s)=>({version:1,model:CHECKPOINT_MODEL,elapsed_minutes:h,status:s});
const sides=["UP","DOWN"],directional=v=>sides.includes(v);
const pairs=[[3,6],[3,9],[6,9]];
const priceTicks=p=>typeof p==="number"&&Number.isFinite(p)&&p>0&&p<1&&Math.abs(p-Math.round(p*10000)/10000)<1e-7?Math.round(p*10000):null;
const depth=v=>Number.isSafeInteger(v)&&v>=1&&v<=1e10;
const ticks=v=>Number.isInteger(v)&&v>0&&v<10000;
// Same mechanical one-contract taker-fee estimate as current paper quote gate;
// no fee threshold or eligibility decision is applied to this research.
export function quoteFeeTicks(askTicks){if(!ticks(askTicks))return null;const a=askTicks/10000;return Math.ceil((.07*a*(1-a)-1e-10)*100)*100;}
function sideQuote(q){
 const bid=priceTicks(q?.bid),ask=priceTicks(q?.ask);
 if(bid===null||ask===null||bid>=ask||!depth(q.bid_depth)||!depth(q.ask_depth))return null;
 return {bid_ticks:bid,ask_ticks:ask,bid_depth:q.bid_depth,ask_depth:q.ask_depth,estimated_fee_ticks:quoteFeeTicks(ask)};
}
function sanitizeSides(s){
 const read=q=>q&&ticks(q.bid_ticks)&&ticks(q.ask_ticks)&&q.bid_ticks<q.ask_ticks&&depth(q.bid_depth)&&depth(q.ask_depth)&&q.estimated_fee_ticks===quoteFeeTicks(q.ask_ticks)?
  {bid_ticks:q.bid_ticks,ask_ticks:q.ask_ticks,bid_depth:q.bid_depth,ask_depth:q.ask_depth,estimated_fee_ticks:q.estimated_fee_ticks}:null;
 const u=read(s?.UP),d=read(s?.DOWN);
 return u&&d&&u.bid_ticks+d.ask_ticks===10000&&u.ask_ticks+d.bid_ticks===10000&&u.bid_depth===d.ask_depth&&u.ask_depth===d.bid_depth?{UP:u,DOWN:d}:null;
}
const freshBook=(at,o)=>Number.isSafeInteger(at)&&at>=o.snapshot_started_at&&at<=o.decision_at&&o.observed_at-at<=MAX_AGE;
function sanitizedCapture(p,o,h){
 if(p?.version!==1||p.model!==CHECKPOINT_MODEL||p.elapsed_minutes!==h)return status(h,"UNVERIFIED");
 if(p.status!=="CAPTURED")return status(h,["UNAVAILABLE","UNVERIFIED","LATE","MISSING"].includes(p.status)?p.status:"UNVERIFIED");
 const quoted=sanitizeSides(p.sides);
 if(checkpointObservationTiming(o,h)!=="CAPTURED"||p.source!==SOURCE||p.scheduled_at!==o.scheduled_at||p.snapshot_started_at!==o.snapshot_started_at||p.snapshot_at!==o.snapshot_at||p.decision_at!==o.decision_at||p.observed_at!==o.observed_at||!freshBook(p.book_at,o)||!quoted)return status(h,"UNVERIFIED");
 return {...status(h,"CAPTURED"),source:SOURCE,scheduled_at:o.scheduled_at,snapshot_started_at:o.snapshot_started_at,snapshot_at:o.snapshot_at,decision_at:o.decision_at,observed_at:o.observed_at,book_at:p.book_at,sides:quoted};
}
export function captureCheckpointQuote(snapshot,o){
 const h=checkpointObservationHorizon(o);return h===null?null:captureExactMinuteQuote(snapshot,o,h);
}
// Research-only quote observation at a specified scheduled minute; no new fetch.
export function captureExactMinuteQuote(snapshot,o,h){
 if(!Number.isInteger(h)||h<0||h>=15||Math.floor((o?.scheduled_at-o?.open)/60000)!==h)return null;
 const timing=checkpointObservationTiming(o,h);if(timing!=="CAPTURED")return status(h,timing);
 const m=snapshot?.kalshi?.market,book=snapshot?.kalshi?.orderbook,at=book?.observed_at;
 if(snapshot?.kalshi?.ok!==true||m?.ticker!==o.ticker||Date.parse(m.open_time)!==o.open||Date.parse(m.close_time)!==o.close||!freshBook(at,o))return status(h,"UNAVAILABLE");
 const quoted=sanitizeSides({UP:sideQuote(bookQuote(book,"UP")),DOWN:sideQuote(bookQuote(book,"DOWN"))});
 if(!quoted)return status(h,"UNAVAILABLE"); // no listing or sub-contract fallback
 return sanitizedCapture({...status(h,"CAPTURED"),source:SOURCE,scheduled_at:o.scheduled_at,snapshot_started_at:o.snapshot_started_at,snapshot_at:o.snapshot_at,decision_at:o.decision_at,observed_at:o.observed_at,book_at:at,sides:quoted},o,h);
}
export function contractCheckpointQuote(contract,h){
 if(!CHECKPOINT_HORIZONS.includes(h))return null;
 const o=(contract.observations||[]).find(x=>checkpointObservationHorizon(x,contract.open)===h);
 if(!o)return status(h,"MISSING");
 if(o.open!==contract.open||(Number.isSafeInteger(contract.close)&&o.close!==contract.close)||(typeof contract.ticker==="string"&&o.ticker!==contract.ticker))return status(h,"UNVERIFIED");
 const timing=checkpointObservationTiming(o,h);if(timing!=="CAPTURED")return status(h,timing);
 return sanitizedCapture(o.checkpoint_quote_v1,o,h);
}
const economics=()=>({calls:0,quoted:0,correct:0,ask_ticks:0,fee_ticks:0,payout_ticks:0,gross_at_most_1_1:0,after_fee_at_most_1_1:0});
const bySide=()=>({UP:economics(),DOWN:economics()});
const horizon=()=>({finalized:0,captured:0,missing:0,late:0,unavailable:0,unverified:0,all:bySide(),selected:bySide()});
const reprice=()=>({calls:0,pairs:0,earlier_cheaper:0,equal:0,earlier_more_expensive:0,earlier_ask_ticks:0,later_ask_ticks:0,elapsed_ms:0});
const newBucket=()=>({version:1,model:CHECKPOINT_MODEL,horizons:Object.fromEntries(CHECKPOINT_HORIZONS.map(h=>[h,horizon()])),repricing:Object.fromEntries(pairs.map(([a,b])=>[a+"_to_"+b,{all:reprice(),selected:reprice()}]))});
function economic(r,q,correct){
 r.calls++;if(!q)return;
 r.quoted++;if(correct)r.correct++;
 r.ask_ticks+=q.ask_ticks;r.fee_ticks+=q.estimated_fee_ticks;r.payout_ticks+=correct?10000:0;
 // 1.1x total payout ceiling: distinguish quoted ask from cost incl. estimated fee.
 if(q.ask_ticks*11>=100000)r.gross_at_most_1_1++;
 if((q.ask_ticks+q.estimated_fee_ticks)*11>=100000)r.after_fee_at_most_1_1++;
}
function pair(r,a,b,side){
 r.calls++;if(a?.status!=="CAPTURED"||b?.status!=="CAPTURED"||b.book_at<=a.book_at)return;
 const first=a.sides[side].ask_ticks,last=b.sides[side].ask_ticks;
 r.pairs++;r[first<last?"earlier_cheaper":first===last?"equal":"earlier_more_expensive"]++;
 r.earlier_ask_ticks+=first;r.later_ask_ticks+=last;r.elapsed_ms+=b.book_at-a.book_at;
}
// Only in the existing official-finalized, deduplicated bucket transaction.
export function scoreCheckpointQuoteContract(bucket,contract,start){
 if(!Number.isFinite(start)||!Number.isSafeInteger(contract.open)||contract.open<start||contract.official_status!=="finalized"||!directional(contract.result))return;
 const models=bucket.checkpoint_quote_models??={},current=models[CHECKPOINT_MODEL]??=newBucket(),predictions={},quotes={};
 for(const h of CHECKPOINT_HORIZONS){
  const r=current.horizons[h]??=horizon(),p=predictions[h]=contractCheckpointForecast(contract,h),q=quotes[h]=contractCheckpointQuote(contract,h);
  r.finalized++;r[q.status.toLowerCase()]++;
  if(p.status!=="CAPTURED"||!directional(p.direction))continue;
  const side=p.direction,observed=q.status==="CAPTURED"?q.sides[side]:null,correct=side===contract.result;
  economic(r.all[side],observed,correct);if(p.confidence_high)economic(r.selected[side],observed,correct);
 }
 for(const [a,b] of pairs){
  const p=predictions[a],r=current.repricing[a+"_to_"+b];
  if(p.status!=="CAPTURED"||!directional(p.direction))continue;
  pair(r.all,quotes[a],quotes[b],p.direction);if(p.confidence_high)pair(r.selected,quotes[a],quotes[b],p.direction);
 }
}
function add(a,b){for(const k of Object.keys(a))if(typeof a[k]==="number"){if(Number.isSafeInteger(b?.[k])&&b[k]>=0)a[k]+=b[k];}else add(a[k],b?.[k]);}
const frac=(n,d)=>d?n/d:null;
const dollars=t=>t/10000;
function summaryEconomics(r,windows){
 const c=r.ask_ticks+r.fee_ticks,net=r.payout_ticks-c;
 return {forecast_calls:r.calls,quoted:r.quoted,unquoted:r.calls-r.quoted,correct:r.correct,wrong:r.quoted-r.correct,quote_coverage:frac(r.quoted,r.calls),window_coverage:frac(r.quoted,windows),
  total_quoted_ask:r.quoted?dollars(r.ask_ticks):null,estimated_fees:r.quoted?dollars(r.fee_ticks):null,total_estimated_cost:r.quoted?dollars(c):null,hypothetical_settlement_value:r.quoted?dollars(r.payout_ticks):null,hypothetical_net:r.quoted?dollars(net):null,net_roi:frac(net,c),
  mean_ask:r.quoted?dollars(r.ask_ticks/r.quoted):null,mean_estimated_unit_cost:r.quoted?dollars(c/r.quoted):null,
  gross_at_most_1_1:r.gross_at_most_1_1,after_fee_at_most_1_1:r.after_fee_at_most_1_1};
}
function bySideSummary(rows,windows){
 const combined=economics();for(const d of sides)add(combined,rows[d]);
 return {...summaryEconomics(combined,windows),by_direction:Object.fromEntries(sides.map(d=>[d,summaryEconomics(rows[d],windows)]))};
}
function summaryPair(r){return {forecast_calls:r.calls,paired:r.pairs,unpaired:r.calls-r.pairs,earlier_cheaper:r.earlier_cheaper,equal:r.equal,earlier_more_expensive:r.earlier_more_expensive,pair_coverage:frac(r.pairs,r.calls),
 mean_earlier_ask:r.pairs?dollars(r.earlier_ask_ticks/r.pairs):null,mean_later_ask:r.pairs?dollars(r.later_ask_ticks/r.pairs):null,mean_later_minus_earlier_ask:r.pairs?dollars((r.later_ask_ticks-r.earlier_ask_ticks)/r.pairs):null,mean_elapsed_seconds:r.pairs?r.elapsed_ms/r.pairs/1000:null};}
export function checkpointQuoteSummary(buckets,start,now){
 const total=newBucket();if(Number.isFinite(start))for(const b of buckets){const c=b?.checkpoint_quote_models?.[CHECKPOINT_MODEL];if(c?.version===1&&c.model===CHECKPOINT_MODEL){add(total.horizons,c.horizons);add(total.repricing,c.repricing);}}
 return {version:1,model:CHECKPOINT_MODEL,status:Number.isFinite(start)?"FORWARD_ONLY":"NOT_STARTED",start_at:Number.isFinite(start)?new Date(start).toISOString():null,as_of:new Date(now).toISOString(),retention_days:30,
 scope:"Observed same-contract, fresh normalized one-contract quote at each exact frozen forecast checkpoint. Hypothetical one unit at observed ask plus estimated taker fee, held to official binary settlement; no confirmed fill, no actual trade, no entry filter or profit guarantee. Aggregate ROI is net divided by total estimated cost within each separate horizon/subset, not per-call threshold. Never sum horizons as a strategy. Repricing pairs use the earlier forecast's same side at two exact observed book clocks, independent of later model direction or outcome; not a claim of executable timing between samples. Older/unseen/VOID/unsettled excluded.",
 horizons:CHECKPOINT_HORIZONS.map(h=>{const r=total.horizons[h];return {elapsed_minutes:h,remaining_minutes:15-h,finalized:r.finalized,captured:r.captured,missing:r.missing,late:r.late,unavailable:r.unavailable,unverified:r.unverified,quote_coverage:frac(r.captured,r.finalized),all:bySideSummary(r.all,r.finalized),selected:bySideSummary(r.selected,r.finalized)};}),
 repricing:pairs.map(([a,b])=>({earlier_elapsed_minutes:a,later_elapsed_minutes:b,all:summaryPair(total.repricing[a+"_to_"+b].all),selected:summaryPair(total.repricing[a+"_to_"+b].selected)}))};
}
// Optional private encrypted audit: exact quote records even if later model
// abstained, so repricing can be studied without reconstructing lost quotes.
export function checkpointQuoteAuditFor(contract,start){
 if(!Number.isFinite(start)||contract.open<start||contract.official_status!=="finalized"||!directional(contract.result))return null;
 return {version:1,model:CHECKPOINT_MODEL,horizons:CHECKPOINT_HORIZONS.map(h=>contractCheckpointQuote(contract,h))};
}
export function sanitizeCheckpointQuoteAudit(a,open,close,firstObserved,lastObserved){
 if(a?.version!==1||a.model!==CHECKPOINT_MODEL||!Array.isArray(a.horizons)||a.horizons.length!==CHECKPOINT_HORIZONS.length||!Number.isSafeInteger(open)||close-open!==15*60000||!Number.isSafeInteger(firstObserved)||!Number.isSafeInteger(lastObserved)||firstObserved>lastObserved)return null;
 return {version:1,model:CHECKPOINT_MODEL,horizons:CHECKPOINT_HORIZONS.map(h=>{
  const matches=a.horizons.filter(x=>x?.elapsed_minutes===h&&x.version===1&&x.model===CHECKPOINT_MODEL);if(matches.length!==1)return status(h,"UNVERIFIED");
  const p=matches[0];
  if(p.status!=="CAPTURED")return status(h,["MISSING","LATE","UNAVAILABLE","UNVERIFIED"].includes(p.status)?p.status:"UNVERIFIED");
  if(p.observed_at<firstObserved||p.observed_at>lastObserved)return status(h,"UNVERIFIED");
  return sanitizedCapture(p,{open,scoring_policy:"FRESH_BOOK_V1",scheduled_at:p.scheduled_at,snapshot_started_at:p.snapshot_started_at,snapshot_at:p.snapshot_at,decision_at:p.decision_at,observed_at:p.observed_at},h);
 })};
}

export {sanitizedCapture as sanitizeExactMinuteQuote};
