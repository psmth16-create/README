import {INDICATOR_KEYS} from "./indicator-health.js";
import {horizonCapture} from "./tape-horizons.js";
import {sanitizeResearchFeatures} from "./tape-features.js";

// Independent prospective association, not an entry rule or a model promotion.
// One sample per official finalized observed contract at exact +3m.
const MIN=60000, POLICY="FRESH_BOOK_V1", states=["up","down","neutral","conflict"];
const validResult=v=>v==="UP"||v==="DOWN";
const inputOnly=new Set(["volume","atr"]);
export function sanitizeIndicatorStates(raw,features){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 return Object.fromEntries(INDICATOR_KEYS.map(k=>{
  const candleField={roc3:"roc3_bps",roc5:"roc5_bps",atr:"atr14_sma_bps",volume:"volume_ratio20"}[k];
  const source=k==="book"?features?.book:k==="feeds"?features?.spot?.count>=2:candleField?Number.isFinite(features?.candle?.[candleField]):features?.candle;
  const value=raw[k];return [k,source&&states.includes(value)&&(!inputOnly.has(k)||value==="neutral")?value:null];
 }));
}
function selectIndicatorPoint(contract){
 const start=contract.open+3*MIN,end=start+MIN;
 const o=(contract.observations||[]).find(x=>Number.isSafeInteger(x.scheduled_at)&&x.scheduled_at>=start&&x.scheduled_at<end);
 const stored=contract.horizon_observations?.[3];
 if(!o)return {status:stored?.status==="LATE"?"LATE":stored?.status==="CAPTURED"?"UNVERIFIED":"MISSING"};
 if(o.scoring_policy!==POLICY)return {status:"UNVERIFIED"};
 const h=horizonCapture(o);
 if(h?.status==="LATE")return {status:"LATE"};
 if(h?.status!=="CAPTURED"||stored?.status!=="CAPTURED"||stored.scoring_policy!==POLICY||o.scheduled_at>o.snapshot_started_at)return {status:"UNVERIFIED"};
 const features=sanitizeResearchFeatures(o.research_features_v1,{start:o.snapshot_started_at,decision:o.decision_at,observed:o.observed_at});
 return {status:"CAPTURED",indicators:sanitizeIndicatorStates(o.indicators,features),midpoint:features?.book?.up_mid??null};
}
// Compact fixed vectors: UP right/wrong; DOWN right/wrong; neutral, conflict,
// unavailable; paired directional samples, indicator right, midpoint right.
const blankRow=()=>Array(10).fill(0);
const blank=()=>({version:1,windows:0,captured:0,missing:0,late:0,unverified:0,midpoint:[0,0,0,0],rows:Object.fromEntries(INDICATOR_KEYS.map(k=>[k,blankRow()]))});
export function scoreIndicatorContract(bucket,contract,start){
 if(!Number.isFinite(start)||!Number.isFinite(contract.open)||contract.open<start||contract.official_status!=="finalized"||!validResult(contract.result))return;
 const b=bucket.indicator_outcomes_v1??=blank();b.windows++;
 const p=selectIndicatorPoint(contract),side=contract.result;
 if(p.status!=="CAPTURED"){b[p.status.toLowerCase()]++;return;}
 b.captured++;
 const mid=typeof p.midpoint==="number"?p.midpoint:null,baseline=mid===null?null:mid>.5?"UP":mid<.5?"DOWN":"WAIT";
 b.midpoint[baseline===null?3:baseline==="WAIT"?2:baseline===side?0:1]++;
 for(const k of INDICATOR_KEYS){
  const row=b.rows[k]??=blankRow(),v=p.indicators?.[k];
  if(v==="up"||v==="down"){
   const call=v.toUpperCase(),correct=call===side;
   row[(v==="up"?0:2)+(correct?0:1)]++;
   if(validResult(baseline)){row[7]++;if(correct)row[8]++;if(baseline===side)row[9]++;}
  }else row[v==="neutral"?4:v==="conflict"?5:6]++;
 }
}
const frac=(n,d)=>d?n/d:null;
const good=n=>Number.isSafeInteger(n)&&n>=0?n:0;
export function indicatorOutcomeSummary(buckets,start,now){
 const total=blank();
 for(const bucket of buckets){
  const b=bucket?.indicator_outcomes_v1;if(b?.version!==1)continue;
  for(const k of ["windows","captured","missing","late","unverified"])total[k]+=good(b[k]);
  for(let i=0;i<4;i++)total.midpoint[i]+=good(b.midpoint?.[i]);
  for(const k of INDICATOR_KEYS)for(let i=0;i<10;i++)total.rows[k][i]+=good(b.rows?.[k]?.[i]);
 }
 const [mc,mw,mn,mu]=total.midpoint;
 return {version:1,status:Number.isFinite(start)?"FORWARD_ONLY":"NOT_STARTED",start_at:Number.isFinite(start)?new Date(start).toISOString():null,as_of:new Date(now).toISOString(),
  scope:"One exact +3 minute (12m nominal remaining) verified FRESH_BOOK_V1 sample per officially finalized observed binary contract, rolling close-date buckets. Prior cohorts, VOID and unseen/unresolved contracts excluded. Missing/late/unverified have no inferred call. Individual states are associations, not independent models or evidence of profitability. No fees; input-only volume/ATR have no directional accuracy.",
  finalized:total.windows,captured:total.captured,missing:total.missing,late:total.late,unverified:total.unverified,capture_coverage:frac(total.captured,total.windows),
  midpoint_baseline:{correct:mc,wrong:mw,neutral:mn,unavailable:mu,calls:mc+mw,accuracy:frac(mc,mc+mw),coverage:frac(mc+mw,total.windows)},
  indicators:Object.fromEntries(INDICATOR_KEYS.map(k=>{
   const [uc,uw,dc,dw,neutral,conflict,unavailable,pairs,ic,bc]=total.rows[k],correct=uc+dc,wrong=uw+dw,calls=correct+wrong;
   const side=(c,w)=>({correct:c,wrong:w,calls:c+w,accuracy:frac(c,c+w)});
   return [k,{input_only:inputOnly.has(k),correct,wrong,calls,accuracy:frac(correct,calls),coverage:frac(calls,total.windows),by_direction:{UP:side(uc,uw),DOWN:side(dc,dw)},neutral,conflict,unavailable,missing:total.missing,late:total.late,unverified:total.unverified,
    paired_midpoint:{calls:pairs,indicator_correct:ic,midpoint_correct:bc,indicator_accuracy:frac(ic,pairs),midpoint_accuracy:frac(bc,pairs),accuracy_delta:pairs?(ic-bc)/pairs:null}}];
  }))};
}
