import {checkpointObservationTiming} from "./checkpoint-forecast-score.js";
import {contractCheckpointQuote,captureExactMinuteQuote,sanitizeExactMinuteQuote,quoteFeeTicks} from "./checkpoint-quote-attribution.js";

// Owner-authorized, single 48h research trial; no executable signals, orders,
// positions, provider credentials, pagination, or retries. Fixed before data.
export const COINBASE_TRIAL_ID="CB_BTCUSD_FLOW_2M_TRIAL_V1";
export const COINBASE_TRADES_URL="https://api.exchange.coinbase.com/products/BTC-USD/trades?limit=1000";
// https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-trades
const MIN=60000,DAY=86400000,MAX_DAY=96,MAX_TOTAL=192,MAX_AGE=10000,MAX_BODY=512*1024,MAX_READY=4;
const SOURCE="Binance BTCUSDT 1-minute klines via api.binance.us";
const finite=v=>typeof v==="number"&&Number.isFinite(v);
const int=Number.isSafeInteger;
const day=t=>new Date(t).toISOString().slice(0,10);
const h=(o,n)=>Math.floor((o?.scheduled_at-o?.open)/MIN)===n;
const direction=x=>["UP","DOWN"].includes(x);
const round=x=>finite(x)?Number(x.toFixed(6)):null;
const outcome=(status,reason,extra={})=>({version:1,status,reason,...extra});
const timing=(o,n)=>h(o,n)&&checkpointObservationTiming(o,n)==="CAPTURED";
const exactQuote=(o)=>contractCheckpointQuote({ticker:o.ticker,open:o.open,close:o.close,observations:[o]},3);
const trend=(fast,slow)=>finite(fast)&&finite(slow)&&fast>0&&slow>0?fast>slow?"UP":fast<slow?"DOWN":"NEUTRAL":null;
export function captureTrialCandidate(snapshot,o){
 if(!h(o,3))return null;
 if(!timing(o,3))return {status:"UNAVAILABLE",reason:checkpointObservationTiming(o,3)==="LATE"?"LATE":"INPUT_UNVERIFIED"};
 const quote=exactQuote(o),at=o.open+3*MIN,c=snapshot.candles;
 if(quote?.status!=="CAPTURED"||c?.ok!==true||c.source!==SOURCE||Date.parse(c.latest_completed_at)!==at||!Array.isArray(c.series))return {status:"UNAVAILABLE",reason:"INPUT_UNAVAILABLE"};
 const rows=c.series.slice(-3);
 if(rows.length!==3||!rows.every((x,i)=>x.time===o.open+i*MIN&&finite(x.quoteVolume)&&x.quoteVolume>0&&x.quoteVolume<=1e12&&finite(x.takerQuoteVolume)&&x.takerQuoteVolume>=0&&x.takerQuoteVolume<=x.quoteVolume))return {status:"UNAVAILABLE",reason:"INPUT_UNAVAILABLE"};
 const total=rows.reduce((n,x)=>n+x.quoteVolume,0),take=rows.reduce((n,x)=>n+x.takerQuoteVolume,0),m=snapshot.signal?.metrics||{};
 const ema=trend(m.ema9_1m,m.ema21_1m),trend5=trend(m.ema9_5m,m.ema21_5m),rsi=m.rsi_1m;
 if(!ema||!trend5||!finite(rsi)||rsi<0||rsi>100)return {status:"UNAVAILABLE",reason:"INPUT_UNAVAILABLE"};
 return {status:"READY",cutoff:at,source:SOURCE,flow3:(2*take-total)/total,ema,trend5,rsi};
}
export function captureTrialExit(snapshot,o){
 return h(o,5)?captureExactMinuteQuote(snapshot,o,5):null;
}
function validCandidate(o,c){
 return c?.status==="READY"&&timing(o,3)&&c.source===SOURCE&&c.cutoff===o.open+3*MIN&&finite(c.flow3)&&Math.abs(c.flow3)<=1&&["UP","DOWN","NEUTRAL"].includes(c.ema)&&["UP","DOWN","NEUTRAL"].includes(c.trend5)&&finite(c.rsi)&&c.rsi>=0&&c.rsi<=100&&exactQuote(o)?.status==="CAPTURED";
}
// New trial start once in the existing health row. Never reset on redeploy.
// Persistent claim is a reservation, conservative upper bound on dispatches.
export function ensureCoinbaseTrial(meta,now,enabled){
 if(enabled&&meta.coinbase_flow_trial===undefined){
  const start=(Math.floor(now/(15*MIN))+1)*15*MIN;
  meta.coinbase_flow_trial={id:COINBASE_TRIAL_ID,start,end:start+2*DAY,claimed:0,confirmed_requests:0,day:null,day_claimed:0,last_open:null,stopped:null,pending:null,ready:[],lost:0,dropped:0};
 }
 const t=meta.coinbase_flow_trial;
 if(t?.id!==COINBASE_TRIAL_ID||!int(t.start)||t.end-t.start!==2*DAY||!int(t.claimed)||t.claimed<0||t.claimed>MAX_TOTAL||!int(t.day_claimed)||t.day_claimed<0||t.day_claimed>MAX_DAY||!Array.isArray(t.ready)||t.ready.length>MAX_READY)return null;
 if(!enabled)t.stopped??="DISABLED";return t;
}
export function advanceCoinbaseTrial(t,memory,now){
 if(!t)return false;
 let consumed=false;
 if(t.pending&&memory?.claim_id===t.pending.claim_id){
  if(memory.open!==t.pending.open||memory.ticker!==t.pending.ticker||!memory.result){t.stopped??="UNRECOVERED_CLAIM";t.lost++;}
  else{
   if(memory.requested)t.confirmed_requests++;
   if(memory.stop)t.stopped??=memory.stop;
   if(t.ready.length<MAX_READY)t.ready.push({open:memory.open,close:memory.close,ticker:memory.ticker,result:memory.result});
   else{t.dropped++;t.stopped??="RESULT_BUFFER_UNAVAILABLE";}
  }
  t.pending=null;consumed=true;
 }else if(t.pending&&now-t.pending.claimed_at>MAX_AGE){
  // A reset or lost result might hide a 429/denial. Stop permanently, never
  // retry or continue against an unknown provider response.
  t.stopped??="UNRECOVERED_CLAIM";t.pending=null;t.lost++;
 }
 const old=t.ready.length;t.ready=t.ready.filter(x=>now-x.close<2*60*MIN);t.dropped+=old-t.ready.length;
 return consumed;
}
export function claimCoinbaseTrial(t,o,c,now,canRun){
 if(!t||!h(o,3)||o.open<t.start||o.open>=t.end)return {status:null,claim:null};
 const result=status=>({status,claim:null});
 if(t.stopped)return result("STOPPED");
 if(now<t.start||now>=t.end||!int(now)||now-o.snapshot_started_at>MAX_AGE||now<o.observed_at)return result("LATE");
 if(!validCandidate(o,c))return result(c?.reason||"INPUT_UNAVAILABLE");
 if(!canRun)return result("RUNNER_UNAVAILABLE");
 if(t.pending||t.ready.length>=MAX_READY)return result("BUFFER_UNAVAILABLE");
 if(t.last_open!==null&&o.open<=t.last_open)return result("DUPLICATE");
 const utc=day(now);
 if(t.day!==null&&utc<t.day){t.stopped="CLOCK_UNVERIFIED";return result("STOPPED");}
 if(t.day!==utc){t.day=utc;t.day_claimed=0;}
 if(t.claimed>=MAX_TOTAL||t.day_claimed>=MAX_DAY)return result("BUDGET_LIMIT");
 // Must be committed before dispatch. Never start inside a retryable tx.
 const claim_id=String(o.open)+":"+o.ticker;
 t.claimed++;t.day_claimed++;t.last_open=o.open;
 t.pending={claim_id,open:o.open,ticker:o.ticker,claimed_at:now};
 return {status:"CLAIMED",claim:{claim_id,open:o.open,close:o.close,ticker:o.ticker,day:utc,trial_end:t.end,claimed_at:now,scheduled_at:o.scheduled_at,snapshot_started_at:o.snapshot_started_at,snapshot_at:o.snapshot_at,core_decision_at:o.decision_at,observed_at:o.observed_at,input:c,quote:exactQuote(o)}};
}
export function attachCoinbaseResult(t,r,remove=true){
 if(!t||!Array.isArray(t.ready)||r.coinbase_trial_status!=="CLAIMED"||r.coinbase_trial_result)return false;
 const i=t.ready.findIndex(x=>x.open===r.open&&x.ticker===r.ticker&&x.close===r.close);
 if(i<0)return false;
 r.coinbase_trial_result=t.ready[i].result;if(remove)t.ready.splice(i,1);
 return true;
}
// Coinbase Exchange trade side is the MAKER side: maker sell = taker buy.
// Fail closed on any ID/time gap, truncation, stale/future or malformed fields.
const decimal=v=>typeof v==="string"&&/^\d+(?:\.\d+)?$/.test(v)?Number(v):null;
export function parseCoinbaseFlow(rows,decision){
 if(!int(decision)||!Array.isArray(rows)||rows.length<2||rows.length>1000)return outcome("UNAVAILABLE","INVALID_TRADES");
 const parsed=[];
 for(const x of rows){
  const at=typeof x?.time==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(x.time)?Date.parse(x.time):NaN;
  const id=x?.trade_id,p=decimal(x?.price),size=decimal(x?.size);
  if(!int(id)||id<=0||!int(at)||at>decision||!finite(p)||p<=0||p>1e8||!finite(size)||size<=0||size>1e6||!["buy","sell"].includes(x?.side)||!finite(p*size)||p*size>1e12)return outcome("UNAVAILABLE","INVALID_TRADES");
  const prev=parsed.at(-1);if(prev&&(prev.id-id!==1||prev.at<at))return outcome("UNAVAILABLE","ID_OR_TIME_GAP");
  parsed.push({id,at,buy:x.side==="sell",usd:p*size});
 }
 const latest=parsed[0].at,cutoff=latest-MIN;
 if(decision-latest>2000)return outcome("UNAVAILABLE","STALE_TRADES");
 if(parsed.at(-1).at>cutoff)return outcome("UNAVAILABLE","TRUNCATED_60S");
 let buy=0,sell=0,bc=0,sc=0;
 for(const x of parsed){if(x.at<=cutoff)break;if(x.buy){buy+=x.usd;bc++;}else{sell+=x.usd;sc++;}}
 if(!finite(buy+sell)||buy+sell<=0||bc+sc<1)return outcome("UNAVAILABLE","INVALID_TRADES");
 return outcome("AVAILABLE","COMPLETE_60S",{window_end:latest,window_start:cutoff,dollar_ratio:(buy-sell)/(buy+sell),count_ratio:(bc-sc)/(bc+sc),trade_count:bc+sc});
}
async function boundedJson(res){
 const type=res.headers.get("Content-Type")||"",length=Number(res.headers.get("Content-Length"));
 if(!/application\/json/i.test(type)||length>MAX_BODY||!res.body)return null;
 const reader=res.body.getReader(),parts=[];let n=0;
 try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>MAX_BODY){await reader.cancel();return null;}parts.push(x.value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(n);let offset=0;for(const x of parts){bytes.set(x,offset);offset+=x.byteLength;}
 try{return JSON.parse(new TextDecoder().decode(bytes));}catch{return null;}
}
export function trialDirection(input,f){
 // Pre-registered symmetric rule; no Kalshi price/odds as predictor.
 const {flow3,ema,trend5,rsi}=input;
 if(flow3>=.10&&f.dollar_ratio>=.10&&f.count_ratio>=.05&&ema==="UP"&&trend5==="UP"&&rsi>=52&&rsi<=70)return "UP";
 if(flow3<=-.10&&f.dollar_ratio<=-.10&&f.count_ratio<=-.05&&ema==="DOWN"&&trend5==="DOWN"&&rsi>=30&&rsi<=48)return "DOWN";
 return null;
}
export async function runCoinbaseTrial(claim,fetcher=fetch,clock=Date.now){
 const base={claim_id:claim.claim_id,open:claim.open,close:claim.close,ticker:claim.ticker,requested:false,stop:null};
 const fail=(reason,stop=null,requested=false)=>({...base,requested,stop,result:outcome("UNAVAILABLE",reason)});
 const before=clock(),minute=claim.open+3*MIN;
 if(!int(before)||day(before)!==claim.day||before<claim.claimed_at||before>=claim.trial_end||before>=minute+MIN||before-claim.snapshot_started_at>MAX_AGE||before-claim.quote.book_at>MAX_AGE)return fail("DISPATCH_TOO_LATE");
 let res;
 try{
  // One fixed public request. No retry/pagination/following redirects.
  res=await fetcher(COINBASE_TRADES_URL,{method:"GET",headers:{Accept:"application/json"},redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(2000)});
  if(res.status!==200)return fail("PROVIDER_HTTP_"+res.status,"PROVIDER_STOP_"+res.status,true);
  const rows=await boundedJson(res),decision=clock();
  if(!Array.isArray(rows))return fail("INVALID_RESPONSE","INVALID_RESPONSE_STOPPED",true);
  if(!int(decision)||decision<before||decision>=minute+MIN||decision-claim.snapshot_started_at>MAX_AGE||decision-claim.quote.book_at>MAX_AGE)return fail("RESEARCH_DECISION_STALE",null,true);
  const flow=parseCoinbaseFlow(rows,decision);
  if(flow.status!=="AVAILABLE")return fail(flow.reason,null,true);
  const d=trialDirection(claim.input,flow),q=d?claim.quote.sides[d]:null;
  const evidence={decision_at:decision,book_at:claim.quote.book_at,coinbase_window_start:flow.window_start,coinbase_window_end:flow.window_end,coinbase_trade_count:flow.trade_count,coinbase_dollar_ratio:round(flow.dollar_ratio),coinbase_count_ratio:round(flow.count_ratio),binance_flow3_ratio:round(claim.input.flow3),ema:claim.input.ema,trend5:claim.input.trend5,rsi:round(claim.input.rsi)};
  return {...base,requested:true,result:d&&q?outcome("QUALIFIED","FIXED_AGREEMENT",{...evidence,direction:d,entry_ask_ticks:q.ask_ticks,entry_fee_ticks:q.estimated_fee_ticks}):outcome("NO_SIGNAL","RULE_NOT_MET",evidence)};
 }catch{return fail("FETCH_UNAVAILABLE","FETCH_UNAVAILABLE_STOPPED",true);}
}

const row=()=>({qualified:0,completed:0,positive_net:0,negative_net:0,flat_net:0,bid_above_entry:0,entry_ask_ticks:0,entry_fee_ticks:0,exit_bid_ticks:0,exit_fee_ticks:0,stress_completed:0,stress_impossible:0,stress_entry_ask_ticks:0,stress_entry_fee_ticks:0,stress_exit_bid_ticks:0,stress_exit_fee_ticks:0});
const blank=()=>({id:COINBASE_TRIAL_ID,finalized:0,claimed:0,flow_available:0,no_signal:0,missing_result:0,unavailable_results:0,skip_reasons:{},result_reasons:{},missing_exit:0,exit_reasons:{},by_direction:{UP:row(),DOWN:row()}});
const bump=(o,k)=>{o[k]=(o[k]??0)+1;};
const skipReason=x=>["STOPPED","LATE","INPUT_UNVERIFIED","INPUT_UNAVAILABLE","RUNNER_UNAVAILABLE","BUFFER_UNAVAILABLE","DUPLICATE","BUDGET_LIMIT"].includes(x)?x:"MISSING_CHECKPOINT";
const unavailableReason=x=>typeof x==="string"&&/^PROVIDER_HTTP_\d{3}$/.test(x)?"PROVIDER_HTTP": ["DISPATCH_TOO_LATE","INVALID_RESPONSE","RESEARCH_DECISION_STALE","INVALID_TRADES","ID_OR_TIME_GAP","STALE_TRADES","TRUNCATED_60S","FETCH_UNAVAILABLE"].includes(x)?x:"UNVERIFIED_RESULT";
function entryEvidence(r,v){
 const q=contractCheckpointQuote(r,3),side=v?.direction,d=v?.decision_at;
 if(v?.version!==1||v.status!=="QUALIFIED"||!direction(side)||q?.status!=="CAPTURED"||v.book_at!==q.book_at||!int(d)||d<q.decision_at||d>=r.open+4*MIN||d-q.snapshot_started_at>MAX_AGE||d-q.book_at>MAX_AGE||
    !int(v.coinbase_window_end)||!int(v.coinbase_window_start)||v.coinbase_window_end> d||d-v.coinbase_window_end>2000||v.coinbase_window_end-v.coinbase_window_start!==MIN||
    v.entry_ask_ticks!==q.sides[side].ask_ticks||v.entry_fee_ticks!==quoteFeeTicks(v.entry_ask_ticks))return null;
 return {side,decision:d,ask:v.entry_ask_ticks,fee:v.entry_fee_ticks};
}
function exitEvidence(r,entry){
 const q=r.coinbase_trial_exit;
 if(!q)return {reason:"MISSING"};
 const checked=sanitizeExactMinuteQuote(q,{open:r.open,scoring_policy:"FRESH_BOOK_V1",scheduled_at:q.scheduled_at,snapshot_started_at:q.snapshot_started_at,snapshot_at:q.snapshot_at,decision_at:q.decision_at,observed_at:q.observed_at},5);
 if(checked.status!=="CAPTURED")return {reason:["LATE","UNAVAILABLE","UNVERIFIED"].includes(checked.status)?checked.status:"UNVERIFIED"};
 if(checked.book_at<entry.decision)return {reason:"UNVERIFIED"};
 const bid=checked.sides[entry.side].bid_ticks;
 return {bid,fee:quoteFeeTicks(bid)};
}
// Existing exact official-finalized bucket/dedup transaction only. Exit result
// is the verified +5 bid vs +3 ask; settlement only closes observed windows.
export function scoreCoinbaseTrialContract(bucket,r,t){
 if(!t||!int(t.start)||t.end-t.start!==2*DAY||!Number.isSafeInteger(r.open)||r.open<t.start||r.open>=t.end||r.official_status!=="finalized"||!direction(r.result))return;
 const b=bucket.coinbase_flow_trial_v1??=blank();b.finalized++;
 if(r.coinbase_trial_status!=="CLAIMED"){bump(b.skip_reasons,skipReason(r.coinbase_trial_status));return;}
 b.claimed++;
 const v=r.coinbase_trial_result;
 if(!v){b.missing_result++;return;}
 if(v.status==="UNAVAILABLE"){b.unavailable_results++;bump(b.result_reasons,unavailableReason(v.reason));return;}
 if(v.status==="NO_SIGNAL"){b.flow_available++;b.no_signal++;return;}
 const e=entryEvidence(r,v);
 if(!e){b.unavailable_results++;bump(b.result_reasons,"UNVERIFIED_RESULT");return;}
 b.flow_available++;
 const s=b.by_direction[e.side];s.qualified++;
 const x=exitEvidence(r,e);
 if(x.reason){b.missing_exit++;bump(b.exit_reasons,x.reason);return;}
 const net=x.bid-x.fee-e.ask-e.fee;
 s.completed++;s[net>0?"positive_net":net<0?"negative_net":"flat_net"]++;
 if(x.bid>e.ask)s.bid_above_entry++;
 s.entry_ask_ticks+=e.ask;s.entry_fee_ticks+=e.fee;s.exit_bid_ticks+=x.bid;s.exit_fee_ticks+=x.fee;
 // Shift both observed prices by one cent and recompute the mechanical fees.
 // Impossible shifted prices do not fabricate a stress fill or a stress ROI.
 const shiftedAsk=e.ask+100,shiftedBid=x.bid-100,shiftedEntryFee=quoteFeeTicks(shiftedAsk),shiftedExitFee=quoteFeeTicks(shiftedBid);
 if(shiftedEntryFee===null||shiftedExitFee===null)s.stress_impossible++;
 else{s.stress_completed++;s.stress_entry_ask_ticks+=shiftedAsk;s.stress_entry_fee_ticks+=shiftedEntryFee;s.stress_exit_bid_ticks+=shiftedBid;s.stress_exit_fee_ticks+=shiftedExitFee;}
}
const frac=(a,b)=>b?a/b:null;
function addRow(a,b){for(const k of Object.keys(a))if(Number.isSafeInteger(b?.[k])&&b[k]>=0)a[k]+=b[k];}
function stats(r,windows){
 const cost=r.entry_ask_ticks+r.entry_fee_ticks,net=r.exit_bid_ticks-r.exit_fee_ticks-cost;
 const stressCost=r.stress_entry_ask_ticks+r.stress_entry_fee_ticks,stressNet=r.stress_exit_bid_ticks-r.stress_exit_fee_ticks-stressCost,money=x=>r.completed?x/10000:null,stressMoney=x=>r.stress_completed?x/10000:null;
 return {...r,qualified_coverage:frac(r.qualified,windows),exit_coverage:frac(r.completed,r.qualified),positive_net_fraction:frac(r.positive_net,r.completed),total_estimated_entry_cost:money(cost),estimated_both_leg_fees:money(r.entry_fee_ticks+r.exit_fee_ticks),observed_exit_bid_total:money(r.exit_bid_ticks),hypothetical_net:money(net),net_roi:frac(net,cost),
  slippage_1c_each_leg:{completed:r.stress_completed,impossible:r.stress_impossible,total_estimated_entry_cost:stressMoney(stressCost),observed_shifted_exit_bid_total:stressMoney(r.stress_exit_bid_ticks),estimated_both_leg_fees:stressMoney(r.stress_entry_fee_ticks+r.stress_exit_fee_ticks),hypothetical_net:stressMoney(stressNet),net_roi:frac(stressNet,stressCost)}};
}
export function coinbaseTrialSummary(buckets,t,now){
 if(t?.id!==COINBASE_TRIAL_ID||!int(t.start)||t.end-t.start!==2*DAY)t=null;
 const b=blank();if(t)for(const part of buckets){const x=part?.coinbase_flow_trial_v1;if(x?.id!==COINBASE_TRIAL_ID)continue;
  for(const k of ["finalized","claimed","flow_available","no_signal","missing_result","unavailable_results","missing_exit"])if(Number.isSafeInteger(x[k])&&x[k]>=0)b[k]+=x[k];
  for(const k of ["skip_reasons","result_reasons","exit_reasons"])for(const [reason,count] of Object.entries(x[k]||{}))if(Number.isSafeInteger(count)&&count>=0)b[k][reason]=(b[k][reason]??0)+count;
  for(const d of ["UP","DOWN"])addRow(b.by_direction[d],x.by_direction?.[d]);
 }
 const combined=row();addRow(combined,b.by_direction.UP);addRow(combined,b.by_direction.DOWN);
 return {id:COINBASE_TRIAL_ID,status:!t?"NOT_STARTED":t.stopped?"STOPPED":now<t.start?"WAITING":now>=t.end?"ENDED":"COLLECTING",start_at:t?new Date(t.start).toISOString():null,end_at:t?new Date(t.end).toISOString():null,stop_reason:t?.stopped??null,
  reservations:t?.claimed??0,fetch_invocations_with_flushed_result:t?.confirmed_requests??0,utc_budget_day:t?.day??null,utc_day_reservations:t?.day_claimed??0,max_per_utc_day:MAX_DAY,max_total:MAX_TOTAL,lost_pending_claims:t?.lost??0,dropped_unattached_results:t?.dropped??0,
  scope:"Fixed 48h public trade snapshot research trial; reservations are a conservative request upper bound, flushed fetch invocations are not proof of provider receipt. One reserved request maximum at exact +3 per contract, no retries/pagination, stop fail-closed. Maker-side inversion, complete contiguous trailing 60s ending at a <=2s-fresh latest trade before actual research decision. Fixed sign agreement with completed Binance.US 3m aggressive dollar flow >=10%, Coinbase >=10% dollar and >=5% count, EMA1/EMA5 trend and RSI 52–70 UP / 30–48 DOWN. Fresh exact observed entry ask <=10s at actual post-response decision and exact +5 same-side exit bid, estimated fees both legs; 1c adverse shift each leg recomputes estimated fees and excludes impossible shifted prices, no odds predictor, one hypothetical choice, no fills or recommendations. Observed official finalized binary windows; missing data/exit not imputed, ROI only completed exact quote pairs; not real trading returns. No tuning during trial.",
  finalized_observed_windows:b.finalized,claimed_finalized:b.claimed,flow_available:b.flow_available,no_signal:b.no_signal,missing_result:b.missing_result,unavailable_results:b.unavailable_results,skip_reasons:b.skip_reasons,result_reasons:b.result_reasons,missing_exit:b.missing_exit,exit_reasons:b.exit_reasons,
  ...stats(combined,b.finalized),by_direction:Object.fromEntries(["UP","DOWN"].map(d=>[d,stats(b.by_direction[d],b.finalized)]))};
}

// Private monitor only: authoritative per-close-day bucket copies made while
// that bucket is already read/written in settlement. No extra storage ops.
// Pending copies can be lost on reset before an existing meta write; report
// a LOWER_BOUND_PARTIAL aggregate always, owner daily buckets authoritative.
export function mergeTrialMonitorDays(target,updates,t){
 if(!t||!int(t.start)||t.end-t.start!==2*DAY)return target;
 const first="h:"+day(t.start),last="h:"+day(t.end);
 for(const [k,v] of Object.entries(updates||{})){
  if(!/^h:\d{4}-\d{2}-\d{2}$/.test(k)||k<first||k>last||v?.id!==COINBASE_TRIAL_ID||!int(v.finalized)||v.finalized<0||v.finalized>MAX_TOTAL)continue;
  if(!target[k]||v.finalized>target[k].finalized)target[k]=structuredClone(v);
 }
 return target;
}
const stopValid=v=>v===null||["DISABLED","UNRECOVERED_CLAIM","RESULT_BUFFER_UNAVAILABLE","CLOCK_UNVERIFIED","FETCH_UNAVAILABLE_STOPPED","INVALID_RESPONSE_STOPPED"].includes(v)||typeof v==="string"&&/^PROVIDER_STOP_[1-5]\d{2}$/.test(v);
const count=v=>int(v)&&v>=0&&v<=MAX_TOTAL;
const big=v=>int(v)&&v>=0&&v<=MAX_TOTAL*20000;
const exactFields=["finalized","claimed_finalized","flow_available","no_signal","missing_result","unavailable_results","missing_exit"];
const rawRowKeys=Object.keys(row());
export function sanitizeCoinbaseTrialMonitor(x){
 if(x?.version!==1||x.id!==COINBASE_TRIAL_ID||!int(x.start)||x.end-x.start!==2*DAY||!int(x.as_of)||!["WAITING","COLLECTING","STOPPED","ENDED"].includes(x.status)||!stopValid(x.stop_reason)||
    ![x.reservations,x.fetch_invocations,x.lost_pending,x.dropped_ready].every(count)||x.fetch_invocations>x.reservations||!int(x.utc_day_reservations)||x.utc_day_reservations<0||x.utc_day_reservations>MAX_DAY||
    !(x.utc_day===null||typeof x.utc_day==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x.utc_day))||x.utc_day_reservations>x.reservations||x.lost_pending>x.reservations||x.dropped_ready>x.reservations||x.status!==(x.stop_reason?"STOPPED":x.as_of<x.start?"WAITING":x.as_of>=x.end?"ENDED":"COLLECTING")||!exactFields.every(k=>count(x[k])))return null;
 const raw={};
 for(const k of rawRowKeys){const v=x.raw?.[k],isTicks=k.endsWith("_ticks");if(!(isTicks?big(v):count(v)))return null;raw[k]=v;}
 if(x.claimed_finalized>x.finalized||x.claimed_finalized>x.reservations||x.flow_available>x.claimed_finalized||raw.qualified>x.flow_available||raw.completed>raw.qualified||
    raw.positive_net+raw.negative_net+raw.flat_net!==raw.completed||raw.stress_completed+raw.stress_impossible!==raw.completed)return null;
 const fixed={version:1,id:COINBASE_TRIAL_ID,completeness:"LOWER_BOUND_PARTIAL_OWNER_BUCKETS_AUTHORITATIVE",start:x.start,end:x.end,as_of:x.as_of,status:x.status,stop_reason:x.stop_reason,
  reservations:x.reservations,fetch_invocations:x.fetch_invocations,lost_pending:x.lost_pending,dropped_ready:x.dropped_ready,utc_day:x.utc_day,utc_day_reservations:x.utc_day_reservations,max_per_utc_day:MAX_DAY,max_total:MAX_TOTAL};
 for(const k of exactFields)fixed[k]=x[k];
 return {...fixed,raw,estimated:stats(raw,x.finalized)};
}
export function coinbaseTrialMonitor(t,days,now){
 if(t?.id!==COINBASE_TRIAL_ID||!int(t.start)||t.end-t.start!==2*DAY)return null;
 const valid=mergeTrialMonitorDays({},days,t),summary=coinbaseTrialSummary(Object.values(valid).map(r=>({coinbase_flow_trial_v1:r})),t,now),raw=Object.fromEntries(rawRowKeys.map(k=>[k,summary[k]]));
 return sanitizeCoinbaseTrialMonitor({version:1,id:COINBASE_TRIAL_ID,start:t.start,end:t.end,as_of:now,status:summary.status,stop_reason:summary.stop_reason,reservations:t.claimed,fetch_invocations:t.confirmed_requests,lost_pending:t.lost,dropped_ready:t.dropped,utc_day:t.day,utc_day_reservations:t.day_claimed,
  finalized:summary.finalized_observed_windows,claimed_finalized:summary.claimed_finalized,flow_available:summary.flow_available,no_signal:summary.no_signal,missing_result:summary.missing_result,unavailable_results:summary.unavailable_results,missing_exit:summary.missing_exit,raw});
}
