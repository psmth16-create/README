// Forecast-only prospective scorecard. One fixed checkpoint per observed
// contract and horizon. No order, paper entry, fee, or model learning here.
export const CHECKPOINT_MODEL="BTC15M_PATTERN_HGB_PARTIAL_V1";
export const CHECKPOINT_SOURCE="api.binance.us";
export const CHECKPOINT_HORIZONS=Object.freeze([3,6,9]);
// Only stable diagnostic enums, never raw provider/research reason strings.
export const CHECKPOINT_UNAVAILABLE_REASONS=Object.freeze(["CONTRACT_UNAVAILABLE","SNAPSHOT_TIMESTAMPS","CHECKPOINT_NOT_READY","CHECKPOINT_BOUNDARY","CANDLE_SOURCE_UNAVAILABLE","NON_BINANCE_SOURCE","LATEST_CLOSED_MINUTE_UNVERIFIED","CANDLE_HISTORY_UNAVAILABLE","CANDLE_FLOW_FIELDS_UNAVAILABLE","CANDLE_INPUT_INVALID","STRIKE_UNAVAILABLE","INFERENCE_UNAVAILABLE","INFERENCE_EXCEPTION","EVALUATOR_MISSING","EVALUATOR_EXCEPTION","UNKNOWN"]);
const reasonCode=x=>CHECKPOINT_UNAVAILABLE_REASONS.includes(x)?x:"UNKNOWN";
const emptyReasons=()=>Object.fromEntries(CHECKPOINT_UNAVAILABLE_REASONS.map(k=>[k,0]));
const MIN=60000,MAX_AGE=10000,POLICY="FRESH_BOOK_V1";
const directional=v=>v==="UP"||v==="DOWN";
const finite=v=>typeof v==="number"&&Number.isFinite(v);
const status=(h,s)=>({version:1,model:CHECKPOINT_MODEL,elapsed_minutes:h,status:s});
const unavailable=(h,code)=>({...status(h,"UNAVAILABLE"),unavailable_reason:reasonCode(code)});
function horizon(o,open=o?.open){
 if(!Number.isSafeInteger(open)||!Number.isSafeInteger(o?.scheduled_at))return null;
 const h=Math.floor((o.scheduled_at-open)/MIN);
 return CHECKPOINT_HORIZONS.includes(h)?h:null;
}
function pointTiming(o,h){
 const start=o.open+h*MIN,end=start+MIN;
 const times=[o.scheduled_at,o.snapshot_started_at,o.snapshot_at,o.decision_at,o.observed_at];
 if(o.scoring_policy!==POLICY||!times.every(Number.isSafeInteger)||o.scheduled_at>o.snapshot_started_at||o.snapshot_started_at>o.snapshot_at||o.snapshot_at>o.decision_at||o.decision_at>o.observed_at||o.observed_at-o.snapshot_started_at>MAX_AGE)return "UNVERIFIED";
 return times.some(t=>t<start||t>=end)?"LATE":"CAPTURED";
}
function checkedPrediction(p,o,h){
 const at=o.open+h*MIN;
 if(p?.model!==CHECKPOINT_MODEL||p.source!==CHECKPOINT_SOURCE||p.contract_ticker!==o.ticker||p.elapsed_minutes!==h||p.remaining_minutes_at_checkpoint!==15-h||
    p.decision_ts!==at/1000||p.as_of_completed_at!==at||p.captured_at!==o.observed_at||p.snapshot_started_at!==o.snapshot_started_at||p.decision_captured_at!==o.decision_at||
    p.status!=="AVAILABLE"||p.available!==true||p.executable!==false||!["UP","DOWN","NEUTRAL"].includes(p.direction)||typeof p.confidence_high!=="boolean"||
    (p.confidence_high&&!directional(p.direction))||!finite(p.up_probability_estimate)||p.up_probability_estimate<0||p.up_probability_estimate>1)return null;
 return {...status(h,"CAPTURED"),source:CHECKPOINT_SOURCE,as_of_completed_at:at,decision_ts:at/1000,captured_at:o.observed_at,snapshot_started_at:o.snapshot_started_at,decision_captured_at:o.decision_at,
  scheduled_at:o.scheduled_at,snapshot_at:o.snapshot_at,direction:p.direction,confidence_high:p.confidence_high,up_probability_estimate:p.up_probability_estimate};
}
// Injected pure evaluator (no I/O). Never evaluate a delayed or malformed
// checkpoint against later data; unavailable is not a prediction or a loss.
export function captureCheckpointForecast(snapshot,o,evaluate){
 const h=horizon(o);if(h===null)return null;
 const timing=pointTiming(o,h);if(timing!=="CAPTURED")return status(h,timing);
 if(typeof evaluate!=="function")return unavailable(h,"EVALUATOR_MISSING");
 try{
  const p=evaluate(snapshot,h,o.observed_at);
  if(p?.available===false)return unavailable(h,p.unavailable_code);
  return checkedPrediction(p,o,h)||status(h,"UNVERIFIED");
 }catch{return unavailable(h,"EVALUATOR_EXCEPTION");}
}
// Revalidate only stored fixed numeric evidence. Never call a model after close.
function readCaptured(p,o,h){
 if(!p||p.version!==1||p.model!==CHECKPOINT_MODEL||p.elapsed_minutes!==h)return status(h,"UNVERIFIED");
 if(p.status==="UNAVAILABLE")return unavailable(h,p.unavailable_reason);
 if(p.status!=="CAPTURED")return status(h,["LATE","UNVERIFIED"].includes(p.status)?p.status:"UNVERIFIED");
 if(pointTiming(o,h)!=="CAPTURED"||p.scheduled_at!==o.scheduled_at||p.snapshot_at!==o.snapshot_at)return status(h,"UNVERIFIED");
 return checkedPrediction({...p,status:"AVAILABLE",contract_ticker:o.ticker,available:true,executable:false,remaining_minutes_at_checkpoint:15-h},o,h)||status(h,"UNVERIFIED");
}
export function contractCheckpointForecast(contract,h){
 if(!CHECKPOINT_HORIZONS.includes(h))return null;
 const o=(contract.observations||[]).find(x=>horizon(x,contract.open)===h);
 if(!o)return status(h,"MISSING");
 if(o.open!==contract.open||(Number.isSafeInteger(contract.close)&&o.close!==contract.close)||(typeof contract.ticker==="string"&&o.ticker!==contract.ticker))return status(h,"UNVERIFIED");
 const timing=pointTiming(o,h);if(timing!=="CAPTURED")return status(h,timing);
 return readCaptured(o.checkpoint_forecast_v1,o,h);
}
const side=()=>({correct:0,wrong:0});
const empty=()=>({finalized:0,captured:0,missing:0,late:0,unavailable:0,unavailable_by_reason:emptyReasons(),unverified:0,neutral:0,all:{UP:side(),DOWN:side()},selected:{UP:side(),DOWN:side()}});
const newBucket=()=>({version:1,model:CHECKPOINT_MODEL,horizons:Object.fromEntries(CHECKPOINT_HORIZONS.map(h=>[h,empty()]))});
// Caller must invoke only within the existing unscored→official-finalized
// transaction/dedup. Preserves older models if a new immutable ID is introduced.
export function scoreCheckpointContract(bucket,contract,start){
 if(!Number.isFinite(start)||!Number.isSafeInteger(contract.open)||contract.open<start||contract.official_status!=="finalized"||!directional(contract.result))return;
 const models=bucket.checkpoint_forecast_models??={};
 const current=models[CHECKPOINT_MODEL]??=newBucket();
 for(const h of CHECKPOINT_HORIZONS){
  const r=current.horizons[h]??=empty(),p=contractCheckpointForecast(contract,h);
  r.finalized++;
  if(p.status!=="CAPTURED"){r[p.status.toLowerCase()]++;if(p.status==="UNAVAILABLE"){const reasons=r.unavailable_by_reason??=emptyReasons(),code=reasonCode(p.unavailable_reason);reasons[code]=(Number.isSafeInteger(reasons[code])?reasons[code]:0)+1;}continue;}
  r.captured++;
  if(!directional(p.direction)){r.neutral++;continue;}
  const k=p.direction===contract.result?"correct":"wrong";
  r.all[p.direction][k]++;
  if(p.confidence_high)r.selected[p.direction][k]++;
 }
}
function add(target,source){
 for(const k of Object.keys(target))if(typeof target[k]==="number"){
  const n=source?.[k];if(Number.isSafeInteger(n)&&n>=0)target[k]+=n;
 }else add(target[k],source?.[k]);
}
const fraction=(n,d)=>d?n/d:null;
function accuracy(r,total){
 const by_direction=Object.fromEntries(["UP","DOWN"].map(d=>[d,{...r[d],calls:r[d].correct+r[d].wrong,accuracy:fraction(r[d].correct,r[d].correct+r[d].wrong)}]));
 const correct=r.UP.correct+r.DOWN.correct,wrong=r.UP.wrong+r.DOWN.wrong,calls=correct+wrong;
 return {correct,wrong,calls,accuracy:fraction(correct,calls),coverage:fraction(calls,total),by_direction};
}
function unavailableBreakdown(r){
 const reasons=emptyReasons();let known=0;
 for(const k of CHECKPOINT_UNAVAILABLE_REASONS){if(k==="UNKNOWN")continue;const n=r.unavailable_by_reason?.[k];if(Number.isSafeInteger(n)&&n>=0){reasons[k]=n;known+=n;}}
 // Existing legacy aggregates have no reason metadata. Do not invent it.
 if(known>r.unavailable)return {...emptyReasons(),UNKNOWN:r.unavailable};
 reasons.UNKNOWN=r.unavailable-known;
 return reasons;
}
export function checkpointForecastSummary(buckets,start,now){
 const t=newBucket();
 if(Number.isFinite(start))for(const b of buckets){const c=b?.checkpoint_forecast_models?.[CHECKPOINT_MODEL];if(c?.version===1&&c.model===CHECKPOINT_MODEL)add(t.horizons,c.horizons);}
 return {version:1,model:CHECKPOINT_MODEL,status:Number.isFinite(start)?"FORWARD_ONLY":"NOT_STARTED",start_at:Number.isFinite(start)?new Date(start).toISOString():null,as_of:new Date(now).toISOString(),retention_days:30,
  scope:"Recent prospective exact checkpoint forecast only, separate from historical backtests and entries. Observed officially finalized binary contracts in current immutable model cohort; missing/late/unavailable/unverified excluded from accuracy, included in coverage. Neither VOID, entirely unseen, nor unsettled windows are scored. High-confidence selected is the frozen model's subset, not a fee, fill or profit.",
  horizons:CHECKPOINT_HORIZONS.map(h=>{const r=t.horizons[h];return {elapsed_minutes:h,remaining_minutes:15-h,finalized:r.finalized,captured:r.captured,missing:r.missing,late:r.late,unavailable:r.unavailable,unavailable_by_reason:unavailableBreakdown(r),unverified:r.unverified,neutral:r.neutral,capture_coverage:fraction(r.captured,r.finalized),all:accuracy(r.all,r.finalized),selected:accuracy(r.selected,r.finalized)};})};
}

// Optional versioned model-only digest in the existing encrypted window audit.
// No ticker, raw source rows, quote, fees, account, user position or orders.
export function checkpointAuditFor(contract,start){
 if(!Number.isFinite(start)||contract.open<start||contract.official_status!=="finalized"||!directional(contract.result))return null;
 return {version:1,model:CHECKPOINT_MODEL,horizons:CHECKPOINT_HORIZONS.map(h=>contractCheckpointForecast(contract,h))};
}
export function sanitizeCheckpointAudit(a,open,close,firstObserved,lastObserved){
 if(a?.version!==1||a.model!==CHECKPOINT_MODEL||!Array.isArray(a.horizons)||a.horizons.length!==CHECKPOINT_HORIZONS.length||
    !Number.isSafeInteger(open)||close-open!==15*MIN||!Number.isSafeInteger(firstObserved)||!Number.isSafeInteger(lastObserved)||firstObserved>lastObserved)return null;
 const rows=CHECKPOINT_HORIZONS.map(h=>{
  const matches=a.horizons.filter(x=>x?.elapsed_minutes===h&&x.model===CHECKPOINT_MODEL&&x.version===1);
  if(matches.length!==1)return status(h,"UNVERIFIED");
  const p=matches[0];
  if(p.status==="UNAVAILABLE")return unavailable(h,p.unavailable_reason);
  if(p.status!=="CAPTURED")return status(h,["MISSING","LATE","UNVERIFIED"].includes(p.status)?p.status:"UNVERIFIED");
  if(p.captured_at<firstObserved||p.captured_at>lastObserved)return status(h,"UNVERIFIED");
  // Stored capture was checked against the actual ticker before settlement.
  // The public-market ticker is deliberately omitted from the private digest;
  // revalidate fixed timestamps/source/model here without re-running inference.
  const o={open,ticker:"",scoring_policy:POLICY,scheduled_at:p.scheduled_at,snapshot_started_at:p.snapshot_started_at,snapshot_at:p.snapshot_at,decision_at:p.decision_captured_at,observed_at:p.captured_at};
  return readCaptured(p,o,h);
 });
 return {version:1,model:CHECKPOINT_MODEL,horizons:rows};
}

export {horizon as checkpointObservationHorizon,pointTiming as checkpointObservationTiming};
