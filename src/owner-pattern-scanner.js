// Frozen independent scanner research only. No provider/storage calls or trade eligibility.
import artifact from './pattern-model-v1.json' with {type:'json'};
import {evaluatePattern,PATTERN_SOURCE} from './pattern-inference.mjs';
import extendedArtifact from './pattern-model-continuous-v1.json' with {type:'json'};
import {evaluatePattern as evaluateContinuousPattern} from './continuous-pattern-inference.mjs';
export const PATTERN_MODEL_ID=artifact.id;
export const PATTERN_CHECKPOINTS=Object.freeze([3,6,9]);
export const CONTINUOUS_PATTERN_ID='BTC15M_PATTERN_HGB_CONTINUOUS_V1';
const continuousArtifact={...artifact,id:CONTINUOUS_PATTERN_ID,models:{...artifact.models,...extendedArtifact.models}};
const MIN=60000,MAX_AGE=10000,CORE_SOURCE='Binance BTCUSDT 1-minute klines via api.binance.us';
const time=x=>typeof x==='string'?Date.parse(x):Number.isSafeInteger(x)?x:NaN;
const finiteNum=x=>x!==null&&x!==undefined&&x!==''&&typeof x!=='boolean'&&Number.isFinite(Number(x));
const keyFields=['time','open','high','low','close','volume','quoteVolume','takerQuoteVolume'];
function prepare(snapshot,elapsed,now,current=false){
 const m=snapshot?.kalshi?.market,open=time(m?.open_time),close=time(m?.close_time),start=time(snapshot?.snapshot_started_at),stamp=time(snapshot?.timestamp),captured=snapshot?.signal?.paper_entry?.decision_at;
 const ticker=/^KXBTC15M-[A-Z0-9-]+$/.test(m?.ticker||'')?m.ticker:null,validWindow=ticker&&Number.isSafeInteger(open)&&open%(15*MIN)===0&&close-open===15*MIN&&open<=now&&now<close;
 const validElapsed=current?Number.isInteger(elapsed)&&elapsed>=1&&elapsed<=14:PATTERN_CHECKPOINTS.includes(elapsed);
 const decision=validWindow&&validElapsed?open+elapsed*MIN:null;
 const base={model:current?CONTINUOUS_PATTERN_ID:PATTERN_MODEL_ID,mode:'FORECAST_RESEARCH_ONLY',source:PATTERN_SOURCE,contract_ticker:ticker,elapsed_minutes:elapsed,remaining_minutes_at_checkpoint:validElapsed?15-elapsed:null,decision_ts:decision===null?null:decision/1000,as_of_completed_at:decision,available:false,executable:false,direction:'UNAVAILABLE',confidence_high:false,estimate:null,up_probability_estimate:null,captured_at:Number.isSafeInteger(now)?now:null,snapshot_started_at:Number.isSafeInteger(start)?start:null,decision_captured_at:Number.isSafeInteger(captured)?captured:null,latest_checkpoint:false};
 const unavailable=(reason,unavailable_code)=>({...base,status:'UNAVAILABLE',reason,unavailable_code});
 if(!validWindow||decision===null||snapshot?.kalshi?.ok!==true)return {result:unavailable('No verified active quarter-hour contract.','CONTRACT_UNAVAILABLE')};
 if(!Number.isSafeInteger(now)||snapshot?.ok===false||snapshot.snapshot_stale===true||(snapshot.snapshot_status&&snapshot.snapshot_status!=='LIVE')||![start,stamp,captured].every(Number.isSafeInteger)||start<open||start>stamp||stamp>captured||captured>now||now-start>MAX_AGE)return {result:unavailable('Fresh verified snapshot timestamps required.','SNAPSHOT_TIMESTAMPS')};
 if(now<decision)return {result:{...base,status:'WAIT_FOR_WINDOW',reason:'Waiting for the fixed completed checkpoint.',unavailable_code:'CHECKPOINT_NOT_READY'}};
 // Current snapshot must start after checkpoint, cannot certify a candle that closed during the request.
 if(start<decision)return {result:unavailable('Awaiting a fresh snapshot after the fixed completed checkpoint.','CHECKPOINT_BOUNDARY')};
 const candles=snapshot.candles,latest=time(candles?.latest_completed_at),strike=m.floor_strike??m.cap_strike;
 if(candles?.ok!==true)return {result:unavailable('Exact fresh completed Binance.US candle source required.','CANDLE_SOURCE_UNAVAILABLE')};
 if(candles.source!==CORE_SOURCE)return {result:unavailable('Exact fresh completed Binance.US candle source required.','NON_BINANCE_SOURCE')};
 if(!Array.isArray(candles.series))return {result:unavailable('Exact fresh completed Binance.US candle source required.','CANDLE_HISTORY_UNAVAILABLE')};
 if(!Number.isSafeInteger(latest)||latest%MIN!==0||latest<decision||current&&latest!==decision||latest>captured||captured-latest>MIN+MAX_AGE)return {result:unavailable('Exact fresh completed Binance.US candle source required.','LATEST_CLOSED_MINUTE_UNVERIFIED')};
 if(!finiteNum(strike)||Number(strike)<=0)return {result:unavailable('Verified positive Kalshi strike required.','STRIKE_UNAVAILABLE')};
 const w=candles.series.filter(c=>Number.isSafeInteger(c?.time)&&c.time>=decision-(61+elapsed)*MIN&&c.time<decision).sort((a,b)=>a.time-b.time);
 return {base,decision,market:{ticker,open_ts:open/1000,close_ts:close/1000,strike:Number(strike)},candles:w};
}
// Bounded owner cache only for immutable exact seven-field windows; scheduled scorer
// uses the deterministic pure export below. Changed or absent input cannot reuse a result.
let ownerMemoTicker=null;const ownerMemo=new Map();
function evaluatePrepared(prepared,now,memo=false,current=false){
 if(prepared.result)return prepared.result;
 const {base,market,candles,decision}=prepared;
 let output=null,key=null;
 if(memo){if(ownerMemoTicker!==market.ticker){ownerMemoTicker=market.ticker;ownerMemo.clear();}key=JSON.stringify([base.model,base.elapsed_minutes,market.strike,candles.map(c=>keyFields.map(k=>c[k]))]);output=ownerMemo.get(key)||null;}
 if(!output){try{output=(current?evaluateContinuousPattern:evaluatePattern)({artifact:current?continuousArtifact:artifact,elapsed:base.elapsed_minutes,market,candles,source:PATTERN_SOURCE,asOfMs:now});}catch{return {...base,status:'UNAVAILABLE',reason:'Frozen pattern inference unavailable.',unavailable_code:'INFERENCE_EXCEPTION'};}
  if(memo&&output?.available===true){if(ownerMemo.size>=6)ownerMemo.delete(ownerMemo.keys().next().value);ownerMemo.set(key,output);}}
 if(output?.available!==true){
  // Diagnostic only after inference has already declined; never substitute a
  // missing field, repair an unavailable result or re-run the model.
  let code='INFERENCE_UNAVAILABLE';
  if(output?.reason==='Exact completed Binance.US OHLCV, quote-volume and taker-buy-quote fields missing or invalid.'){
   const expected=61+base.elapsed_minutes,start=decision-expected*MIN;
   if(candles.length!==expected||candles.some((c,i)=>c.time!==start+i*MIN))code='CANDLE_HISTORY_UNAVAILABLE';
   else if(candles.some(c=>!['quoteVolume','takerQuoteVolume'].every(k=>typeof c[k]==='number'&&Number.isFinite(c[k]))||c.quoteVolume<0||c.takerQuoteVolume<0||c.takerQuoteVolume>c.quoteVolume+1e-5))code='CANDLE_FLOW_FIELDS_UNAVAILABLE';
   else code='CANDLE_INPUT_INVALID';
  }
  return {...base,status:'UNAVAILABLE',reason:output?.reason||'Fixed completed inputs unavailable.',unavailable_code:code};
 }
 return {...output,...{status:'AVAILABLE',captured_at:base.captured_at,snapshot_started_at:base.snapshot_started_at,decision_captured_at:base.decision_captured_at,latest_checkpoint:now<decision+MIN}};
}
export function evaluateSnapshotPatternCheckpoint(snapshot,elapsed,now=Date.now()){
 return evaluatePrepared(prepare(snapshot,elapsed,now),now,false);
}
function historical(elapsed,modelArtifact=artifact){
 const m=modelArtifact.models[String(elapsed)],side=x=>({correct:x.wins,total:x.n,accuracy:x.accuracy,coverage:x.coverage}),s=m.historical.test_selected,a=m.historical.test_all;
 return {selected:side(s.all),all:side(a.all),selected_by_direction:{UP:side(s.UP),DOWN:side(s.DOWN)},up_threshold:m.up_high_threshold,down_threshold:m.down_high_threshold,selected_quote_net:s.hypothetical_quote_entry.all.net,selected_quoted_total:s.hypothetical_quote_entry.all.n};
}
// Only the most recently completed minute is eligible for this separate display.
 // No fixed-checkpoint backfill, historical score or scheduled write is changed.
export function currentMinutePattern(snapshot,now=Date.now()){
 const m=snapshot?.kalshi?.market,open=time(m?.open_time),close=time(m?.close_time);
 const valid=Number.isSafeInteger(now)&&Number.isSafeInteger(open)&&open%(15*MIN)===0&&close-open===15*MIN&&open<=now&&now<close&&/^KXBTC15M-[A-Z0-9-]+$/.test(m?.ticker||'');
 const elapsed=valid?Math.floor((now-open)/MIN):null;
 const result=evaluatePrepared(prepare(snapshot,elapsed===0?1:elapsed,now,true),now,true,true);
 if(!valid||elapsed===null||elapsed===0)return {...result,elapsed_minutes:null,remaining_minutes_at_checkpoint:null,decision_ts:null,as_of_completed_at:null,next_check_at:valid?open+MIN:null};
 return {...result,historical:historical(elapsed,continuousArtifact),next_check_at:open+(elapsed+1)*MIN};
}
export function ownerPatternScanner(snapshot,now=Date.now()){
 // Owner response uses accepted LIVE core only; scheduled scorer independently
 // validates an internal raw capture that has not acquired a browser cache status.
 const core=snapshot?.snapshot_status==='LIVE'?snapshot:{...snapshot,snapshot_status:'UNAVAILABLE'};
 const checkpoints=PATTERN_CHECKPOINTS.map(elapsed=>({...evaluatePrepared(prepare(core,elapsed,now),now,true),historical:historical(elapsed)}));
 const current=checkpoints.filter(x=>Number.isSafeInteger(x.as_of_completed_at)&&x.as_of_completed_at<=now).at(-1)||null;
 return {model:PATTERN_MODEL_ID,mode:'FORECAST_RESEARCH_ONLY',source:PATTERN_SOURCE,executable:false,contract_ticker:checkpoints[0].contract_ticker,available:current?.available===true,status:current?.status||checkpoints[0].status,checkpoint_elapsed:current?.elapsed_minutes||null,current_minute:currentMinutePattern(core,now),checkpoints,history_scope:'Frozen chronological held-out official settlement sample. Selected high-confidence coverage is not all calls. No proven economic edge, no live accuracy yet.',test_start_at:artifact.validation_cutoff_exclusive,raw_verified_candles:artifact.raw_verified,missing_candles:artifact.missing_unique};
}
// Public/API response preserves prior OHLCV shape; raw optional research inputs
// remain in internal accepted snapshots only, including scheduled score collection.
export function publicPatternCandles(candles){
 if(!Array.isArray(candles?.series)||!candles.series.some(c=>c?.quoteVolume!==undefined||c?.takerQuoteVolume!==undefined))return candles;
 return {...candles,series:candles.series.map(({quoteVolume,takerQuoteVolume,...c})=>c)};
}
