import {sanitizeAttribution,scoreReasonAttribution,reasonAttributionSummary} from "./tape-attribution.js";
// Forward-only exact scheduled minute cohorts. No interpolation, hindsight,
// model changes, or inferred fills. One hypothetical contract per qualifying
// horizon is a separate policy experiment, never added across horizons as P&L.
const MIN=60000, DAY=86400000;
export const HORIZONS=[2,3,4,8,10], HORIZON_RETENTION_DAYS=30;
const direction=v=>["UP","DOWN"].includes(v)?v:null;
const dayStart=t=>Math.floor(t/DAY)*DAY;
export const horizonStart=now=>(Math.floor(now/(15*MIN))+1)*15*MIN;
export const horizonDayKey=close=>"h:"+new Date(dayStart(close)).toISOString().slice(0,10);
export const horizonRetentionKey=now=>horizonDayKey(dayStart(now)-(HORIZON_RETENTION_DAYS-1)*DAY);

export function horizonCapture(o){
 const h=Math.floor((o?.scheduled_at-o?.open)/MIN);
 if(!HORIZONS.includes(h)||![o.scheduled_at,o.observed_at,o.snapshot_at,o.snapshot_started_at,o.decision_at].every(Number.isFinite))return null;
 if(o.snapshot_started_at>o.snapshot_at||o.snapshot_at>o.decision_at||o.decision_at>o.observed_at||o.observed_at-o.snapshot_started_at>10000)return null;
 const start=o.open+h*MIN,end=start+MIN;
 if([o.snapshot_started_at,o.snapshot_at,o.decision_at,o.observed_at].some(t=>t<start||t>=end))
  return {h,status:"LATE",scoring_policy:o.scoring_policy};
 const forecast=direction(o.forecast),entry=direction(o.strategy);
 const q=o.quote,valid=q?.source==="NORMALIZED_ORDER_BOOK"&&o.quote_eligible===true&&o.eligible===true&&entry&&q&&Number.isFinite(q.ask)&&q.ask>0&&q.ask<1&&Number.isFinite(q.estimated_fee)&&q.estimated_fee>=0&&q.ask+q.estimated_fee<1;
 return {h,status:"CAPTURED",scoring_policy:o.scoring_policy,forecast:forecast||"WAIT",eligible_entry:valid?entry:null,cost_ticks:valid?Math.round((q.ask+q.estimated_fee)*10000):null,strategy_direction:entry||((o.strategy==="WAIT")?"WAIT":null),attribution:sanitizeAttribution(o.attribution)};
}

const side=()=>({correct:0,incorrect:0});
const entrySide=()=>({correct:0,incorrect:0,net_ticks:0});
const outcome=()=>({UP:0,DOWN:0});
function emptyHorizon(){
 return {captured:0,missing:0,late:0,abstain:0,outcomes:outcome(),missing_by_outcome:outcome(),late_by_outcome:outcome(),abstain_by_outcome:outcome(),forecast:{UP:side(),DOWN:side()},entry:{UP:entrySide(),DOWN:entrySide()}};
}
export function newHorizonBucket(){return {settled:0,void:0,expired_unsettled:0,horizons:Object.fromEntries(HORIZONS.map(h=>[h,emptyHorizon()]))};}
// Called only in the transaction that changes an unscored contract to final.
export function scoreHorizonContract(bucket,contract,{attribute=false,lateStart=0}={}){
 if(contract.result==="VOID"){bucket.void++;return;}
 if(!direction(contract.result))return;
 bucket.settled++;
 if(attribute)scoreReasonAttribution(bucket,contract);
 for(const h of HORIZONS){
  // Old daily rows have no late cohorts. Do not infer a missed observation
  // for any contract which started before late monitoring was enabled.
  if(h>=8&&contract.open<lateStart)continue;
  const row=bucket.horizons[h]??=emptyHorizon();
  const o=contract.horizon_observations?.[h],result=contract.result;
  row.outcomes[result]++;
  if(!o){row.missing++;row.missing_by_outcome[result]++;continue;}
  if(o.status!=="CAPTURED"){row.late++;row.late_by_outcome[result]++;continue;}
  row.captured++;
  const f=direction(o.forecast);
  if(f)row.forecast[f][f===result?"correct":"incorrect"]++;
  else{row.abstain++;row.abstain_by_outcome[result]++;}
  const e=direction(o.eligible_entry);
  if(e&&Number.isInteger(o.cost_ticks)&&o.cost_ticks>0&&o.cost_ticks<10000){
   const entry=row.entry[e],correct=e===result;
   entry[correct?"correct":"incorrect"]++;
   entry.net_ticks+=(correct?10000:0)-o.cost_ticks;
  }
 }
}
function mergeCounters(target,source){
 for(const k of Object.keys(target)){
  if(typeof target[k]==="number"){if(Number.isSafeInteger(source?.[k]))target[k]+=source[k];}
  else mergeCounters(target[k],source?.[k]);
 }
}
const fraction=(a,b)=>b?a/b:null;
const resultCount=s=>s.correct+s.incorrect;
const summarizeSide=s=>({correct:s.correct,incorrect:s.incorrect,calls:resultCount(s),accuracy:fraction(s.correct,resultCount(s))});
export function horizonSummary(buckets,start,now,attributionStart,lateStart){
 const totals=newHorizonBucket();for(const b of buckets)mergeCounters(totals,b);
 return {status:Number.isFinite(start)?"FORWARD_ONLY":"NOT_STARTED",start_at:Number.isFinite(start)?new Date(start).toISOString():null,retention_days:HORIZON_RETENTION_DAYS,as_of:new Date(now).toISOString(),
  scope:"Finalized contracts with at least one verified scheduled observation, opened at or after forward start, within rolling 30 UTC close dates. Missing/late minutes are not interpolated. Entirely unseen contracts and unresolved contracts are not in the scored denominator. Historical cohorts may mix listing and book quotes or older freshness policy. Quote-only hypothetical one-unit entries after estimated fee; each horizon is a separate experiment, no real fills.",
  finalized_binary_contracts:totals.settled,void_contracts:totals.void,expired_unsettled_contracts:totals.expired_unsettled,reason_attribution:reasonAttributionSummary(buckets,attributionStart,now,totals.settled),
  horizons:HORIZONS.map(h=>{
   const r=totals.horizons[h],forecast={UP:summarizeSide(r.forecast.UP),DOWN:summarizeSide(r.forecast.DOWN)},entries={UP:summarizeSide(r.entry.UP),DOWN:summarizeSide(r.entry.DOWN)};
   const correct=forecast.UP.correct+forecast.DOWN.correct,incorrect=forecast.UP.incorrect+forecast.DOWN.incorrect,n=correct+incorrect,entryCount=entries.UP.calls+entries.DOWN.calls;
   const eligible=r.outcomes.UP+r.outcomes.DOWN;
   const cohortStart=h>=8?lateStart:start;
   return {elapsed_minute:h,start_at:Number.isFinite(cohortStart)?new Date(cohortStart).toISOString():null,nominal_minutes_remaining:15-h,finalized_binary_contracts:eligible,captured:r.captured,missing:r.missing,late:r.late,abstain:r.abstain,outcomes:r.outcomes,missing_by_outcome:r.missing_by_outcome,late_by_outcome:r.late_by_outcome,abstain_by_outcome:r.abstain_by_outcome,
    capture_coverage:fraction(r.captured,eligible),forecast:{correct,incorrect,calls:n,accuracy:fraction(correct,n),coverage:fraction(n,eligible),by_direction:forecast},
    hypothetical_entry:{calls:entryCount,correct:entries.UP.correct+entries.DOWN.correct,incorrect:entries.UP.incorrect+entries.DOWN.incorrect,accuracy:fraction(entries.UP.correct+entries.DOWN.correct,entryCount),coverage:fraction(entryCount,eligible),net_after_estimated_cost:entryCount?(r.entry.UP.net_ticks+r.entry.DOWN.net_ticks)/10000:null,by_direction:Object.fromEntries(["UP","DOWN"].map(d=>[d,{...entries[d],net_after_estimated_cost:entries[d].calls?r.entry[d].net_ticks/10000:null}]))}};
  })};
}
