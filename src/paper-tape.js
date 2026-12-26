import {indicatorSample,recordIndicators,indicatorSummary} from "./indicator-health.js";
import {CHECKPOINT_MODEL,captureCheckpointForecast,scoreCheckpointContract,checkpointForecastSummary,checkpointAuditFor,sanitizeCheckpointAudit} from "./checkpoint-forecast-score.js";
import {captureCheckpointQuote,scoreCheckpointQuoteContract,checkpointQuoteSummary,checkpointQuoteAuditFor,sanitizeCheckpointQuoteAudit} from "./checkpoint-quote-attribution.js";
import {CHECKPOINT_POLICY_ID,scoreCheckpointPolicyContract,checkpointPolicySummary} from "./checkpoint-policy.js";
import {COINBASE_TRIAL_ID,captureTrialCandidate,captureTrialExit,ensureCoinbaseTrial,advanceCoinbaseTrial,claimCoinbaseTrial,attachCoinbaseResult,runCoinbaseTrial,scoreCoinbaseTrialContract,coinbaseTrialSummary,mergeTrialMonitorDays,coinbaseTrialMonitor,sanitizeCoinbaseTrialMonitor} from "./coinbase-flow-trial.js";
import {scoreIndicatorContract,indicatorOutcomeSummary,sanitizeIndicatorStates} from "./indicator-outcomes.js";
import {captureResearchFeatures,sanitizeResearchFeatures} from "./tape-features.js";
import {bookEntry} from "./market-integrity.js";
import {captureDecisionAttribution,sanitizeAttribution} from "./tape-attribution.js";
import {HORIZONS,HORIZON_RETENTION_DAYS,horizonStart,horizonDayKey,horizonRetentionKey,horizonCapture,newHorizonBucket,scoreHorizonContract,horizonSummary} from "./tape-horizons.js";

// Independent, bounded, paper-only record of the scheduled dashboard decision.
// This is NOT a position ledger; it observes the pre-D1 strategy/quote gate.
// No user data, orders, fills, balance or post-D1 learning/risk state are stored.
const MIN=60000, RETENTION=3*86400000, MAX_CONTRACTS=300, MAX_PENDING=4;
const dir=x=>["UP","DOWN"].includes(x)?x:null;
const bounded=(v,n=200)=>typeof v==="string"?v.slice(0,n):null;
const validTicker=t=>typeof t==="string"&&/^KXBTC15M-[A-Z0-9-]{8,64}$/.test(t);
const key=(close,ticker)=>"c:"+String(close).padStart(13,"0")+":"+ticker;
const pendingKey=(when,k)=>"p:"+String(when).padStart(13,"0")+":"+k;
const iso=t=>new Date(t).toISOString();
const num=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
const HEALTH_GRACE=5*MIN, HEALTH_STALE=3*MIN, SCORING_POLICY="FRESH_BOOK_V1", MAX_SCORING_AGE=10000;
const response=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});

export function tapeFailure(snapshot,now=Date.now(),scheduledAt=Math.floor(now/MIN)*MIN){
 const m=snapshot?.kalshi?.market,open=Date.parse(m?.open_time),close=Date.parse(m?.close_time);
 if(!snapshot?.kalshi?.ok||!validTicker(m?.ticker)||!Number.isFinite(open)||open%(15*MIN)!==0||close-open!==15*MIN||now<open||now>=close)return "MARKET_UNAVAILABLE";
 if(!Number.isFinite(scheduledAt)||scheduledAt>now||scheduledAt<open||scheduledAt>=close||now-scheduledAt>2*MIN)return "SCHEDULE_UNVERIFIED";
 if(snapshot.snapshot_stale===true||snapshot.ok===false||(snapshot.snapshot_status&&snapshot.snapshot_status!=="LIVE"))return "SNAPSHOT_UNAVAILABLE";
 const started=Date.parse(snapshot.snapshot_started_at),finished=Date.parse(snapshot.timestamp),decision=snapshot.signal?.paper_entry?.decision_at;
 if(!Number.isFinite(started)||!Number.isFinite(finished)||!Number.isFinite(decision)||started<open||started>finished||finished>decision||decision>now)return "TIMESTAMP_UNVERIFIED";
 if(now-started>MAX_SCORING_AGE||decision-started>MAX_SCORING_AGE)return "SNAPSHOT_STALE";
 if(!["UP","DOWN","WAIT","NEUTRAL"].includes(snapshot.signal?.forecast?.bias)||!["UP","DOWN","WAIT"].includes(snapshot.signal?.direction))return "DECISION_UNVERIFIED";
 return null;
}
export function tapeObservation(snapshot,now=Date.now(),scheduledAt=Math.floor(now/MIN)*MIN,checkpointEvaluator,coinbaseTrialEnabled=false){
 const m=snapshot?.kalshi?.market,s=snapshot?.signal||{},f=s.forecast||{},e=s.paper_entry||{};
 const open=Date.parse(m?.open_time),close=Date.parse(m?.close_time),snapshotAt=Date.parse(snapshot?.timestamp);
 // Never score an unavailable, expired or delayed snapshot as a directional call.
 if(tapeFailure(snapshot,now,scheduledAt))return null;
 const forecast=dir(f.bias),strategy=dir(s.direction),entry=dir(e.direction);
 const watch=(s.market_flip?.status==="CONFIRMED"?dir(s.market_flip.confirmed_direction):null)||dir(f.live_bias)||(s.market_flip?.status==="WATCH"?dir(s.market_flip.watch_direction):null)||dir(f.short_term_bias)||strategy||forecast;
 // Preserve the actual dashboard eligibility, and independently fail closed when
 // recorded evidence cannot support a hypothetical one-unit quote at this time.
 const buy=Boolean(snapshot.snapshot_stale!==true&&snapshot.snapshot_status!=="UNAVAILABLE"&&snapshot.ok!==false&&e.eligible===true&&entry&&entry===strategy);
 const verified=bookEntry({direction:entry,market:m,orderbook:snapshot.kalshi.orderbook,now,startedAt:Date.parse(snapshot.snapshot_started_at)});
 const bookAt=snapshot.kalshi.orderbook?.observed_at,bookFresh=Number.isFinite(bookAt)&&bookAt>=Date.parse(snapshot.snapshot_started_at)&&bookAt<=e.decision_at&&now-bookAt<=MAX_SCORING_AGE;
 const quoteValid=buy&&bookFresh&&verified.eligible===true&&[e.bid,e.ask,e.fee].every(Number.isFinite)&&e.bid===verified.bid&&e.ask===verified.ask&&e.fee===verified.fee;
 const attribution=captureDecisionAttribution(snapshot,quoteValid,now);
 const audit_codes=Object.fromEntries(["entry_gate","flip","source_validity"].map(k=>[k,attribution.codes[k]]));
 const observation={ticker:m.ticker,open,close,scoring_policy:SCORING_POLICY,snapshot_started_at:Date.parse(snapshot.snapshot_started_at),decision_at:e.decision_at,review_at:num(e.review_at),observed_at:now,snapshot_at:snapshotAt,scheduled_at:Number.isFinite(scheduledAt)?scheduledAt:null,minute:Math.floor(now/MIN)*MIN,
  forecast:forecast||"WAIT",strategy:strategy||"WAIT",decision:quoteValid?"BUY "+entry:watch?"WATCH "+watch:"WAIT",
  eligible:quoteValid,quote_eligible:quoteValid,quote:quoteValid?{bid:e.bid,ask:e.ask,estimated_fee:e.fee,depth:verified.ask_depth,max_ask:verified.max_ask,source:verified.quote_source}:null,
  reason:bounded(e.reason),forecast_reason:bounded(f.reason),setup:bounded(s.setup,80),entry_status:bounded(e.status,60),
  reasons:(Array.isArray(s.reasons)?s.reasons:[]).slice(0,6).map(r=>bounded(r,140)).filter(Boolean),
  score:num(f.score),strike:num(m.floor_strike??m.cap_strike),spot:num(s.metrics?.price),
  candle_source:bounded(snapshot.candles?.source,100),flip:bounded(s.market_flip?.status,40),
  indicators:indicatorSample(s),research_features_v1:captureResearchFeatures(snapshot,now),audit_codes,...(HORIZONS.includes(Math.floor((scheduledAt-open)/MIN))?{attribution}:{})};
 if(typeof checkpointEvaluator==="function"){
  const prediction=captureCheckpointForecast(snapshot,observation,checkpointEvaluator);
  if(prediction)observation.checkpoint_forecast_v1=prediction;
  const quote=captureCheckpointQuote(snapshot,observation);
  if(quote)observation.checkpoint_quote_v1=quote;
 }
 if(coinbaseTrialEnabled){const candidate=captureTrialCandidate(snapshot,observation),exit=captureTrialExit(snapshot,observation);if(candidate)observation.coinbase_trial_candidate=candidate;if(exit)observation.coinbase_trial_exit_candidate=exit;}
 return observation;
}

function summarize(rows){
 const score=items=>{
  const called=items.filter(r=>dir(r.direction)),correct=called.filter(r=>r.correct===true).length,wrong=called.filter(r=>r.correct===false).length;
  return {observations:items.length,directional:called.length,coverage:items.length?called.length/items.length:null,correct,wrong,accuracy:correct+wrong?correct/(correct+wrong):null,
   by_direction:Object.fromEntries(["UP","DOWN"].map(d=>{const a=called.filter(r=>r.direction===d),c=a.filter(r=>r.correct===true).length,w=a.filter(r=>r.correct===false).length;return [d,{calls:a.length,correct:c,wrong:w,accuracy:c+w?c/(c+w):null}];}))};
 };
 const result=(r,d)=>dir(d)&&["UP","DOWN"].includes(r.result)?r.result===d:null;
 const forecasts=[],firstForecasts=[],technical=[],buys=[],counts={WAIT:0,"WATCH UP":0,"WATCH DOWN":0,"BUY UP":0,"BUY DOWN":0};
 let eligible=0,priced=0,settled=0,voids=0,invalidated=0,reversed=0,blocked=0,missed=0;
 for(const r of rows){
  if(dir(r.result))settled++;if(r.result==="VOID")voids++;
  for(const o of r.observations){
   counts[o.decision]++;if(o.eligible)eligible++;if(o.quote_eligible)priced++;
   forecasts.push({direction:o.forecast,correct:result(r,o.forecast)});
  }
  const f=r.observations.find(o=>dir(o.forecast));firstForecasts.push({direction:f?.forecast||"WAIT",correct:result(r,f?.forecast)});
  const first=r.observations.find(o=>dir(o.strategy));
  technical.push({direction:first?.strategy||"WAIT",correct:result(r,first?.strategy)});
  if(first){
   const later=r.observations.filter(o=>o.observed_at>first.observed_at);
   if(later.some(o=>o.strategy!==first.strategy))invalidated++;
   if(later.some(o=>dir(o.strategy)&&o.strategy!==first.strategy))reversed++;
  }
  // The first quote-eligible BUY per contract only; no repeated simulated profits.
  const b=r.observations.find(o=>o.quote_eligible);
  if(!b&&first){blocked++;if(result(r,first.strategy)===true)missed++;}
  if(b){const direction=b.strategy,correct=result(r,direction);buys.push({direction,correct,close:r.close,book:b.quote.source==="NORMALIZED_ORDER_BOOK",ask:b.quote.ask,fee:b.quote.estimated_fee,net:correct===null?null:Number(((correct?1:0)-b.quote.ask-b.quote.estimated_fee).toFixed(4))});}
 }
 const pricedSettled=buys.filter(r=>r.net!==null);
 const net=a=>a.length?Number(a.reduce((n,r)=>n+r.net,0).toFixed(4)):null;
 const breakdown=a=>{
  let cost=0,fees=0,profit=0,peak=0,drawdown=0;
  for(const b of a.slice().sort((x,y)=>x.close-y.close)){
   cost+=b.ask+b.fee;fees+=b.fee;profit+=b.net;peak=Math.max(peak,profit);drawdown=Math.max(drawdown,peak-profit);
  }
  const round=x=>a.length?Number(x.toFixed(4)):null;
  return {settled:a.length,wins:a.filter(b=>b.correct).length,cost:round(cost),fees:round(fees),gross:round(profit+fees),net:round(profit),roi:cost?profit/cost:null,max_drawdown:round(drawdown)};
 };
 const perSide=a=>Object.fromEntries(["UP","DOWN"].map(d=>[d,breakdown(a.filter(b=>b.direction===d))]));
 const book=pricedSettled.filter(b=>b.book);
 return {first_technical_per_contract:score(technical),no_entry:rows.length-buys.length,blocked_contracts:blocked,blocked_correct:missed,technical_withdrawals:invalidated,technical_reversals:reversed,
  first_buy_economics:{...breakdown(pricedSettled),by_direction:perSide(pricedSettled),book_only:{...breakdown(book),by_direction:perSide(book)}},
  contracts:rows.length,settled_contracts:settled,void_contracts:voids,pending_contracts:rows.length-settled-voids,decisions:counts,
  strategy_eligible_minutes:eligible,quote_eligible_minutes:priced,forecast_minutes:score(forecasts),first_forecast_per_contract:score(firstForecasts),
  first_quote_eligible_buy_per_contract:{...score(buys),coverage:rows.length?buys.length/rows.length:null,settled:pricedSettled.length,hypothetical_net:net(pricedSettled),net_by_direction:Object.fromEntries(["UP","DOWN"].map(d=>[d,net(pricedSettled.filter(r=>r.direction===d))]))}};
}

// Bounded model-only audit, one latest finalized sampled window. No ticker,
// quote, provider payload, user action, raw reason, account or visitor fields.
// The same capture-time fixed reason codes are recorded at every minute going
// forward; older observations without codes stay UNKNOWN, never backfilled.
const auditDir=v=>["UP","DOWN","WAIT"].includes(v)?v:null;
const auditDecision=v=>["WAIT","WATCH UP","WATCH DOWN","BUY UP","BUY DOWN"].includes(v)?v:null;
const auditInt=v=>Number.isSafeInteger(v)&&v>=0?v:null;
function auditPoint(o){
 if(!o)return null;
 const a=sanitizeAttribution(o.audit_codes?{version:1,codes:o.audit_codes}:o.attribution);
 return {at:auditInt(o.observed_at),forecast:auditDir(o.forecast),strategy:auditDir(o.strategy),decision:auditDecision(o.decision),
  entry_gate:a?.codes.entry_gate||"UNKNOWN",flip:a?.codes.flip||"UNKNOWN",source_validity:a?.codes.source_validity||"UNKNOWN"};
}
function sanitizeAuditPoint(p,open,close){
 if(!p||!Number.isSafeInteger(p.at)||p.at<open||p.at>=close)return null;
 const a=sanitizeAttribution({version:1,codes:{entry_gate:p.entry_gate,flip:p.flip,source_validity:p.source_validity}});
 return {at:p.at,forecast:auditDir(p.forecast),strategy:auditDir(p.strategy),decision:auditDecision(p.decision),entry_gate:a.codes.entry_gate,flip:a.codes.flip,source_validity:a.codes.source_validity};
}
// Exactly one early feature point per official finalized window. The same
// existing row is already read during settlement; no later reconstruction.
// Explicit status prevents missing, late, or legacy captures entering training.
function earlyResearchPoint(input,open){
 const policy="FRESH_BOOK_V1",start=open+3*MIN,end=start+MIN;
 if(!input||input.version!==1||input.elapsed_minute!==3)return {version:1,elapsed_minute:3,status:"UNKNOWN_LEGACY"};
 if(["MISSING","LATE","UNKNOWN_LEGACY","UNVERIFIED"].includes(input.status))return {version:1,elapsed_minute:3,status:input.status};
 if(input.status!=="CAPTURED"||input.scoring_policy!==policy)return {version:1,elapsed_minute:3,status:"UNVERIFIED"};
 const times=[input.scheduled_at,input.snapshot_started_at,input.snapshot_at,input.decision_at,input.observed_at];
 if(!times.every(t=>Number.isSafeInteger(t)&&t>=start&&t<end)||input.scheduled_at>input.snapshot_started_at||input.snapshot_started_at>input.snapshot_at||input.snapshot_at>input.decision_at||input.decision_at>input.observed_at||input.observed_at-input.snapshot_started_at>MAX_SCORING_AGE)return {version:1,elapsed_minute:3,status:"UNVERIFIED"};
 const features=sanitizeResearchFeatures(input.features,{start:input.snapshot_started_at,decision:input.decision_at,observed:input.observed_at});
 if(!features)return {version:1,elapsed_minute:3,status:"UNVERIFIED"};
 return {version:1,elapsed_minute:3,status:"CAPTURED",scoring_policy:policy,scheduled_at:input.scheduled_at,snapshot_started_at:input.snapshot_started_at,snapshot_at:input.snapshot_at,decision_at:input.decision_at,observed_at:input.observed_at,baseline_forecast:auditDir(input.baseline_forecast),technical_direction:auditDir(input.technical_direction),model_decision:auditDecision(input.model_decision),indicator_states:sanitizeIndicatorStates(input.indicator_states,features),features};
}
function captureEarlyResearch(r,forwardStart){
 const start=r.open+3*MIN,end=start+MIN;
 const o=r.observations.find(o=>Number.isSafeInteger(o.scheduled_at)&&o.scheduled_at>=start&&o.scheduled_at<end);
 const observed=horizonCapture(o),tracked=Number.isFinite(forwardStart)&&r.open>=forwardStart;
 if(!o)return earlyResearchPoint({version:1,elapsed_minute:3,status:tracked?(r.horizon_observations?.[3]?.status==="LATE"?"LATE":r.horizon_observations?.[3]?.status==="CAPTURED"?"UNVERIFIED":"MISSING"):"UNKNOWN_LEGACY"},r.open);
 if(o.scoring_policy!==SCORING_POLICY||!o.research_features_v1)return earlyResearchPoint({version:1,elapsed_minute:3,status:"UNKNOWN_LEGACY"},r.open);
 if(observed?.status==="LATE")return earlyResearchPoint({version:1,elapsed_minute:3,status:"LATE"},r.open);
 if(observed?.status!=="CAPTURED"||r.horizon_observations?.[3]?.scoring_policy!==SCORING_POLICY||r.horizon_observations?.[3]?.status!=="CAPTURED")return earlyResearchPoint({version:1,elapsed_minute:3,status:"UNVERIFIED"},r.open);
 return earlyResearchPoint({version:1,elapsed_minute:3,status:"CAPTURED",scoring_policy:o.scoring_policy,scheduled_at:o.scheduled_at,snapshot_started_at:o.snapshot_started_at,snapshot_at:o.snapshot_at,decision_at:o.decision_at,observed_at:o.observed_at,baseline_forecast:o.forecast,technical_direction:o.strategy,model_decision:o.decision,indicator_states:o.indicators,features:o.research_features_v1},r.open);
}
export function sanitizeWindowAudit(p){
 const open=auditInt(p?.open_at),close=auditInt(p?.close_at),verified=auditInt(p?.verified_at);
 if(open===null||close===null||verified===null||close-open!==15*MIN||verified<close||!["UP","DOWN","VOID"].includes(p?.result)||!Number.isInteger(p.samples)||p.samples<1||p.samples>15)return null;
 const point=k=>sanitizeAuditPoint(p[k],open,close);
 const first=point("first"),last=point("last");
 if(!first||!last||first.at>last.at)return null;
 return {open_at:open,close_at:close,verified_at:verified,result:p.result,samples:p.samples,missing_minutes:15-p.samples,
  checkpoint_forecasts:dir(p.result)?sanitizeCheckpointAudit(p.checkpoint_forecasts,open,close,first.at,last.at):null,
  checkpoint_quotes:dir(p.result)?sanitizeCheckpointQuoteAudit(p.checkpoint_quotes,open,close,first.at,last.at):null,
  early_research:(()=>{const e=earlyResearchPoint(p.early_research,open);return e.status==="CAPTURED"&&(e.observed_at<first.at||e.observed_at>last.at)?{version:1,elapsed_minute:3,status:"UNVERIFIED"}:e;})(),
  first,last,first_directional_forecast:point("first_directional_forecast"),first_sampled_buy:point("first_sampled_buy"),first_forecast_opposite:point("first_forecast_opposite"),first_buy_invalidated:point("first_buy_invalidated"),
  scope:"Scheduled pre-D1 model samples only; gaps or between-minute changes unknown; no browser/user trade or fill recorded; reason codes are associations, not proven causes."};
}
export function windowAudit(r,forwardStart,checkpointStart,quoteStart){
 if(!["UP","DOWN","VOID"].includes(r?.result)||r.official_status!=="finalized")return null;
 const rows=(r.observations||[]).filter(o=>Number.isSafeInteger(o.observed_at)&&o.observed_at>=r.open&&o.observed_at<r.close).slice().sort((a,b)=>a.observed_at-b.observed_at);
 const f=rows.find(o=>dir(o.forecast)),b=rows.find(o=>o.decision==="BUY UP"||o.decision==="BUY DOWN");
 const opposite=f&&rows.find(o=>o.observed_at>f.observed_at&&dir(o.forecast)&&o.forecast!==f.forecast);
 const invalid=b&&rows.find(o=>o.observed_at>b.observed_at&&o.decision!==b.decision);
 return sanitizeWindowAudit({open_at:r.open,close_at:r.close,verified_at:r.settled_verified_at,result:r.result,samples:new Set(rows.map(o=>Math.floor((o.observed_at-r.open)/MIN))).size,
  checkpoint_forecasts:checkpointAuditFor(r,checkpointStart),checkpoint_quotes:checkpointQuoteAuditFor(r,quoteStart),early_research:captureEarlyResearch(r,forwardStart),first:auditPoint(rows[0]),last:auditPoint(rows.at(-1)),first_directional_forecast:auditPoint(f),first_sampled_buy:auditPoint(b),first_forecast_opposite:auditPoint(opposite),first_buy_invalidated:auditPoint(invalid)});
}

// Only a single compact row is read; no report scans or raw decision fields.
export function paperTapeHealth(meta,now=Date.now()){
 const first=num(meta?.first_attempt_at),attempt=num(meta?.latest_attempt_at),capture=num(meta?.latest_observation_at),gap=num(meta?.latest_gap_at);
 const status=capture===null?(first!==null&&now-first<HEALTH_GRACE?"COLLECTING":"EMPTY"):now-capture>=HEALTH_STALE?"STALE":gap!==null&&gap>capture?"GAP":"HEALTHY";
 return {ok:true,status,as_of:iso(now),first_attempt_at:first,latest_attempt_at:attempt,latest_observation_at:capture,latest_gap_at:gap,observations_recorded:Number.isSafeInteger(meta?.observations_recorded)?meta.observations_recorded:0,scope:"Since health tracking enabled",freshness_limit_ms:HEALTH_STALE,initial_grace_ms:HEALTH_GRACE,recent_finalized_model_window:(()=>{const p=sanitizeWindowAudit(meta?.recent_finalized_model_window);return p&&p.close_at>=now-RETENTION&&p.verified_at<=now?p:null;})()};
}

export class PaperDecisionTape{
 constructor(state){this.storage=state.storage;this.state=state;this.trialMemory=null;this.trialMonitorMemory={};}
 async fetch(request){
  const path=new URL(request.url).pathname,now=Date.now(),store=this.storage;
  try{
   if(path==="/health"&&request.method==="GET"){
    const meta=await store.get("health");
    const monitor=coinbaseTrialMonitor(meta?.coinbase_flow_trial,meta?.coinbase_trial_monitor_days,now);
    return response({...paperTapeHealth(meta,now),indicators:meta?.indicators_v2??meta?.indicators,...(monitor?{coinbase_trial_monitor:monitor}:{})});
   }
   // Owner scanner projection: aggregate buckets only; no contract-row scan.
   if(path==="/indicator-outcomes"&&request.method==="GET"){
    const meta=await store.get("health");
    const buckets=[...(await store.list({prefix:"h:",start:horizonRetentionKey(now),limit:HORIZON_RETENTION_DAYS})).values()];
    return response({ok:true,indicator_outcomes_v1:indicatorOutcomeSummary(buckets,meta?.indicator_outcomes_start_at,now)});
   }
   if(path==="/report"&&request.method==="GET"){
    const rows=[...(await store.list({prefix:"c:",start:"c:"+String(now-RETENTION),reverse:true,limit:MAX_CONTRACTS})).values()];
    const gaps=await store.get("gaps")||[];
    const meta=await store.get("health");
    const buckets=[...(await store.list({prefix:"h:",start:horizonRetentionKey(now),limit:HORIZON_RETENTION_DAYS})).values()];
    return response({ok:true,as_of:iso(now),mode:"PAPER_OBSERVATION_ONLY",retention_days:3,scope:"Scheduled dashboard snapshot, pre-D1 learning/risk gate. No orders or fills. Estimated one-unit entry held to official settlement. Older rows can include listing quotes. Book-only results require rechecked depth and exclude voids. Minute observations are correlated; first-forecast-per-contract is the independent window view.",
      scoring_policy:{version:SCORING_POLICY,start_at:Number.isFinite(meta?.strict_start_at)?iso(meta.strict_start_at):null,scope:"New verified snapshot START within 10 seconds, actual decision timestamp, independent book quote only. Prior history retained and mixed aggregates are not directly comparable.",scheduled_attempts:meta?.strict_attempts??null},
      fresh_book_summary:summarize(rows.filter(r=>r.open>=meta?.strict_start_at).map(r=>({...r,observations:r.observations.filter(o=>o.scoring_policy===SCORING_POLICY)})).filter(r=>r.observations.length)),
      fresh_book_horizons:{...horizonSummary(buckets.map(b=>b.strict_policy).filter(Boolean),meta?.strict_start_at,now,undefined,meta?.strict_start_at),scope:"FRESH_BOOK_V1 only: verified exact-minute timestamps, normalized book eligibility, official finalized outcome. Entirely unseen and unsettled excluded; missing/late never invented."},
      indicator_outcomes_v1:indicatorOutcomeSummary(buckets,meta?.indicator_outcomes_start_at,now),
      checkpoint_forecasts_v1:checkpointForecastSummary(buckets,meta?.checkpoint_model===CHECKPOINT_MODEL?meta?.checkpoint_model_start_at:undefined,now),
      checkpoint_quote_attribution_v1:checkpointQuoteSummary(buckets,meta?.checkpoint_quote_model===CHECKPOINT_MODEL?meta?.checkpoint_quote_start_at:undefined,now),
      checkpoint_policy_v1:checkpointPolicySummary(buckets,meta?.checkpoint_policy_id===CHECKPOINT_POLICY_ID?meta?.checkpoint_policy_start_at:undefined,now),
      coinbase_flow_trial_v1:coinbaseTrialSummary(buckets,meta?.coinbase_flow_trial?.id===COINBASE_TRIAL_ID?meta.coinbase_flow_trial:null,now),
      gap_minutes:gaps.filter(t=>t>=now-RETENTION).length,latest_observation_at:rows[0]?.observations.at(-1)?.observed_at??null,summary:summarize(rows),indicator_health:indicatorSummary(meta?.indicators_v2??meta?.indicators),legacy_indicator_health:indicatorSummary(meta?.indicators),exact_horizon_summary:horizonSummary(buckets,meta?.horizons_start_at,now,meta?.attribution_start_at,meta?.late_start_at),
      recent_contracts:rows.slice(0,16).map(({pending_key,...r})=>({...r,observations:r.observations.map(o=>({...o,forecast_correct:dir(o.forecast)&&dir(r.result)?o.forecast===r.result:null})),first_quote_eligible_buy:r.observations.find(o=>o.quote_eligible)?(()=>{const o=r.observations.find(o=>o.quote_eligible),correct=dir(r.result)?o.strategy===r.result:null;return {observed_at:o.observed_at,direction:o.strategy,correct,hypothetical_net:correct===null?null:Number(((correct?1:0)-o.quote.ask-o.quote.estimated_fee).toFixed(4))};})():null}))});
   }
   if(request.method!=="POST")return response({ok:false},404);
   const body=await request.json();
   if(path==="/collect"){
    const o=body.observation;
    if(o&&(!validTicker(o.ticker)||!Number.isFinite(o.close)||!Number.isFinite(o.observed_at)||o.close-o.open!==15*MIN||o.observed_at<o.open||o.observed_at>=o.close||Math.abs(now-o.observed_at)>2*MIN))return response({ok:false,error:"Invalid observation"},400);
    const memory=this.trialMemory,monitorMemory={...this.trialMonitorMemory},enabled=body.coinbase_trial===COINBASE_TRIAL_ID,canRun=typeof this.state?.waitUntil==="function";
    const committed=await store.transaction(async tx=>{
     // Copy on every transaction attempt; no network IO or memory mutation inside retryable storage.
     const incoming=body.observation,o=incoming?{...incoming}:null,candidate=o?.coinbase_trial_candidate,exit=o?.coinbase_trial_exit_candidate;
     if(o){delete o.coinbase_trial_candidate;delete o.coinbase_trial_exit_candidate;}
     let claim=null;
     const meta=await tx.get("health")||{first_attempt_at:now,latest_attempt_at:now,latest_observation_at:null,latest_gap_at:null,observations_recorded:0};
     const trial=ensureCoinbaseTrial(meta,now,enabled),consumed=advanceCoinbaseTrial(trial,memory,now);
     if(trial)mergeTrialMonitorDays(meta.coinbase_trial_monitor_days??={},monitorMemory,trial);
     if(body.checkpoint_model===CHECKPOINT_MODEL&&(meta.checkpoint_model!==CHECKPOINT_MODEL||!Number.isFinite(meta.checkpoint_model_start_at))){meta.checkpoint_model=CHECKPOINT_MODEL;meta.checkpoint_model_start_at=horizonStart(now);}
     if(body.checkpoint_quote_model===CHECKPOINT_MODEL&&(meta.checkpoint_quote_model!==CHECKPOINT_MODEL||!Number.isFinite(meta.checkpoint_quote_start_at))){meta.checkpoint_quote_model=CHECKPOINT_MODEL;meta.checkpoint_quote_start_at=horizonStart(now);}
     if(body.checkpoint_model===CHECKPOINT_MODEL&&body.checkpoint_quote_model===CHECKPOINT_MODEL&&(meta.checkpoint_policy_id!==CHECKPOINT_POLICY_ID||!Number.isFinite(meta.checkpoint_policy_start_at))){meta.checkpoint_policy_id=CHECKPOINT_POLICY_ID;meta.checkpoint_policy_start_at=horizonStart(now);}
     if(!Number.isFinite(meta.indicator_outcomes_start_at))meta.indicator_outcomes_start_at=horizonStart(now);
     if(!Number.isFinite(meta.research_audit_start_at))meta.research_audit_start_at=horizonStart(now);
     if(!Number.isFinite(meta.strict_start_at))meta.strict_start_at=horizonStart(now);
     if(!Number.isFinite(meta.late_start_at))meta.late_start_at=horizonStart(now);
     if(!Number.isFinite(meta.horizons_start_at))meta.horizons_start_at=horizonStart(now);
     if(!Number.isFinite(meta.attribution_start_at))meta.attribution_start_at=horizonStart(now);
     const oldBuckets=await tx.list({prefix:"h:",end:horizonRetentionKey(now),limit:4});
     for(const [k] of oldBuckets)await tx.delete(k);
     // A small expiry index prevents a ticker with revised close metadata from
     // contributing twice; markers expire alongside their aggregate day.
     const oldSeen=await tx.list({prefix:"hx:",end:"hx:"+horizonRetentionKey(now).slice(2),limit:16});
     for(const [k,marker] of oldSeen){if(await tx.get(marker)==="h:"+k.slice(3,13))await tx.delete(marker);await tx.delete(k);}
     // At most 3 days of raw rows; daily aggregates already preserve final results.
     const old=await tx.list({prefix:"c:",end:"c:"+String(now-RETENTION),limit:16});
     for(const [k,r] of old){
      if(r.open>=meta.horizons_start_at&&r.result===null&&horizonDayKey(r.close)>=horizonRetentionKey(now)){
       const day=horizonDayKey(r.close),bucket=await tx.get(day)||newHorizonBucket();bucket.expired_unsettled++;
       if(r.open>=meta.strict_start_at&&r.observations.some(o=>o.scoring_policy===SCORING_POLICY)){const strict=bucket.strict_policy??=newHorizonBucket();strict.expired_unsettled++;}
       await tx.put(day,bucket);
      }
      if(r.pending_key)await tx.delete(r.pending_key);await tx.delete(k);
     }
     meta.latest_attempt_at=now;
     // One first scheduled attempt per minute, including true unavailable inputs.
     // Ignore duplicate/out-of-order retries rather than reweight indicator counts.
     const scheduled=body.scheduled_at,minute=Number.isFinite(scheduled)?Math.floor(scheduled/MIN)*MIN:null;
     const isNew=minute!==null&&minute<=now&&now-minute<=2*MIN&&minute>(meta.strict_attempts?.last??-Infinity);
     if(isNew){
      const reason=o?null:["MARKET_UNAVAILABLE","SNAPSHOT_UNAVAILABLE","TIMESTAMP_UNVERIFIED","SNAPSHOT_STALE","SCHEDULE_UNVERIFIED","DECISION_UNVERIFIED"].includes(body.failure)?body.failure:"UNKNOWN";
      const audit={indicators:meta.indicators_v2};recordIndicators(audit,o?.indicators,minute);meta.indicators_v2=audit.indicators;
      const attempts=meta.strict_attempts??={first:minute,last:minute,accepted:0,unavailable:0,failures:{}};
      attempts.last=minute;if(o)attempts.accepted++;else{attempts.unavailable++;attempts.failures[reason]=(attempts.failures[reason]??0)+1;}
     }
     if(!o){
      if(isNew)meta.latest_gap_at=now;
      const gaps=(await tx.get("gaps")||[]).filter(t=>t>=now-RETENTION);
      if(isNew&&!gaps.includes(minute))await tx.put("gaps",[...gaps,minute].slice(-4321));
     }else if(isNew){
      const k=key(o.close,o.ticker),r=await tx.get(k)||{ticker:o.ticker,open:o.open,close:o.close,observations:[],result:null,pending_key:pendingKey(o.close,k)};
      let horizonChanged=false;
      if(r.result===null&&r.open>=meta.horizons_start_at){
       const h=horizonCapture(o);
       if(h&&(h.h<8||r.open>=meta.late_start_at)&&!r.horizon_observations?.[h.h]){r.horizon_observations??={};r.horizon_observations[h.h]=h;horizonChanged=true;}
      }
      if(r.result===null&&!r.observations.some(x=>x.minute===o.minute)&&r.observations.length<16){
       const fresh=!r.observations.length;
       if(trial){
        attachCoinbaseResult(trial,r);
        if(enabled&&!r.coinbase_trial_status){const c=claimCoinbaseTrial(trial,o,candidate,now,canRun);if(c.status)r.coinbase_trial_status=c.status;claim=c.claim;}
        if(r.coinbase_trial_status==="CLAIMED"&&exit&&!r.coinbase_trial_exit&&(!r.coinbase_trial_result||r.coinbase_trial_result.status==="QUALIFIED"))r.coinbase_trial_exit=exit;
       }
       r.observations.push(o);r.observations.sort((a,b)=>a.observed_at-b.observed_at);
       await tx.put(k,r);
       if(fresh)await tx.put(r.pending_key,k);
       meta.latest_observation_at=Math.max(meta.latest_observation_at??0,o.observed_at);
       meta.observations_recorded++;
      }else if(horizonChanged)await tx.put(k,r);
     }
     await tx.put("health",meta);
     const due=await tx.list({prefix:"p:",end:"p:"+String(now+1),limit:MAX_PENDING});
     return {data:{ok:true,due:[...due].map(([pending_key,k])=>({pending_key,key:k,ticker:k.split(":")[2]}))},claim,consumed,monitorPersisted:trial?meta.coinbase_trial_monitor_days:null};
    });
    if(committed.consumed&&this.trialMemory===memory)this.trialMemory=null;
    if(committed.monitorPersisted)for(const [k,v] of Object.entries(committed.monitorPersisted))if(this.trialMonitorMemory[k]?.finalized<=v.finalized)delete this.trialMonitorMemory[k];
    // Claim is already durable. Background only, no extra storage write/DO request.
    if(committed.claim&&canRun){try{const task=runCoinbaseTrial(committed.claim).then(result=>{this.trialMemory=result;}).catch(()=>{});this.state.waitUntil(task);}catch{/* Durable unresolved reservation stops trial on next collect. Core response unchanged. */}}
    return response(committed.data);
   }
   if(path==="/resolve"){
    if(!Array.isArray(body.results)||body.results.length>MAX_PENDING)return response({ok:false},400);
    const monitorMemory={...this.trialMonitorMemory};
    const committed=await store.transaction(async tx=>{
     const meta=await tx.get("health"),start=meta?.horizons_start_at,attributionStart=meta?.attribution_start_at;
     let auditChanged=false;const updates={},trial=meta?.coinbase_flow_trial?.id===COINBASE_TRIAL_ID?meta.coinbase_flow_trial:null;
     if(trial)mergeTrialMonitorDays(meta.coinbase_trial_monitor_days??={},monitorMemory,trial);
     for(const item of body.results){
      const k=await tx.get(item.pending_key);
      if(k!==item.key)continue;
      const r=await tx.get(k);if(!r||r.result!==null||r.pending_key!==item.pending_key||now<r.close)continue;
      await tx.delete(item.pending_key);
      if(item.status==="finalized"&&["UP","DOWN","VOID"].includes(item.result)){
       attachCoinbaseResult(meta?.coinbase_flow_trial,r,false);
       r.result=item.result;r.official_status=item.status;r.settled_verified_at=now;r.official_settlement_time=bounded(item.settlement_time,80);r.pending_key=null;
       const digest=windowAudit(r,meta?.research_audit_start_at,meta?.checkpoint_model===CHECKPOINT_MODEL?meta?.checkpoint_model_start_at:undefined,meta?.checkpoint_quote_model===CHECKPOINT_MODEL?meta?.checkpoint_quote_start_at:undefined);
       if(meta&&digest&&(!meta.recent_finalized_model_window||digest.close_at>meta.recent_finalized_model_window.close_at)){
        meta.recent_finalized_model_window=digest;auditChanged=true;
       }
       if(Number.isFinite(start)&&r.open>=start&&horizonDayKey(r.close)>=horizonRetentionKey(now)){
        const day=horizonDayKey(r.close),seen="hs:"+r.ticker;
        if(!await tx.get(seen)){
         const bucket=await tx.get(day)||newHorizonBucket();scoreHorizonContract(bucket,r,{lateStart:meta.late_start_at??Infinity,attribute:Number.isFinite(attributionStart)&&r.open>=attributionStart});
         if(r.open>=meta.strict_start_at&&r.observations.some(o=>o.scoring_policy===SCORING_POLICY)){
          const strict=bucket.strict_policy??=newHorizonBucket();scoreHorizonContract(strict,{...r,horizon_observations:Object.fromEntries(Object.entries(r.horizon_observations||{}).filter(([,o])=>o.scoring_policy===SCORING_POLICY))},{lateStart:meta.strict_start_at});
         }
         scoreIndicatorContract(bucket,r,meta.indicator_outcomes_start_at);
         if(meta.checkpoint_model===CHECKPOINT_MODEL)scoreCheckpointContract(bucket,r,meta.checkpoint_model_start_at);
         if(meta.checkpoint_quote_model===CHECKPOINT_MODEL)scoreCheckpointQuoteContract(bucket,r,meta.checkpoint_quote_start_at);
         if(meta.checkpoint_policy_id===CHECKPOINT_POLICY_ID)scoreCheckpointPolicyContract(bucket,r,meta.checkpoint_policy_start_at);
         if(trial){scoreCoinbaseTrialContract(bucket,r,trial);
          if(bucket.coinbase_flow_trial_v1&&r.open>=trial.start&&r.open<trial.end&&dir(r.result)){
           mergeTrialMonitorDays(updates,{[day]:bucket.coinbase_flow_trial_v1},trial);
           mergeTrialMonitorDays(meta.coinbase_trial_monitor_days,updates,trial);
          }
         }
         await tx.put(day,bucket);
         await tx.put(seen,day);await tx.put("hx:"+day.slice(2)+":"+r.ticker,seen);
        }
       }
      }else{
       // Retry unresolved official results later; stale/unavailable contracts
       // never block newer windows or acquire fabricated outcomes.
       r.pending_key=pendingKey(now+5*MIN,k);await tx.put(r.pending_key,k);
      }
      await tx.put(k,r);
     }
     if(auditChanged)await tx.put("health",meta);
     return {updates,trial,persisted:auditChanged?meta?.coinbase_trial_monitor_days:null};
    });
    // Never add a health write for an older finalization. Keep its authoritative
    // day snapshot until the next existing meta write; resets can lose it.
    if(committed.trial)mergeTrialMonitorDays(this.trialMonitorMemory,committed.updates,committed.trial);
    if(committed.persisted)for(const [k,v] of Object.entries(committed.persisted))if(this.trialMonitorMemory[k]?.finalized<=v.finalized)delete this.trialMonitorMemory[k];
    return response({ok:true});
   }
   return response({ok:false},404);
  }catch{return response({ok:false,error:"Independent paper tape unavailable; no observation assumed."},503);}
 }
}
async function call(env,path,body){
 const binding=env.PAPER_DECISION_TAPE;
 if(!binding)throw Error("Paper decision tape binding unavailable");
 const stub=binding.get(binding.idFromName("btc-paper-tape-v1"));
 const res=await stub.fetch("https://paper-tape.internal"+path,body===undefined?{method:"GET"}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 const data=await res.json();
 if(!res.ok||data.ok!==true)throw Error(data.error||"Paper tape unavailable");
 return data;
}
export async function collectPaperTape(env,snapshot,lookup,now=Date.now(),scheduledAt=Math.floor(now/MIN)*MIN,checkpointEvaluator,coinbaseTrialEnabled=false){
 if(!env.PAPER_DECISION_TAPE)return {ok:false,error:"Paper decision tape binding unavailable"};
 try{
  const data=await call(env,"/collect",{observation:tapeObservation(snapshot,now,scheduledAt,checkpointEvaluator,coinbaseTrialEnabled),failure:tapeFailure(snapshot,now,scheduledAt),scheduled_at:scheduledAt,...(typeof checkpointEvaluator==="function"?{checkpoint_model:CHECKPOINT_MODEL,checkpoint_quote_model:CHECKPOINT_MODEL}:{}),...(coinbaseTrialEnabled?{coinbase_trial:COINBASE_TRIAL_ID}:{})});
  if(data.due.length){
   const results=await Promise.all(data.due.map(async item=>{
    try{
     const m=(await lookup(item.ticker))?.market;
     const raw=String(m?.result||"").toLowerCase(),status=String(m?.status||"").toLowerCase();
     // REST finalized is terminal. The preceding determined, disputed and amended
     // statuses can expose a result before payout, and must remain pending.
     // https://docs.kalshi.com/getting_started/market_lifecycle
     return {...item,status,result:m?.ticker===item.ticker&&status==="finalized"?({yes:"UP",no:"DOWN",void:"VOID"}[raw]||null):null,settlement_time:m?.settlement_ts||m?.settled_time||null};
    }catch{return {...item,result:null};}
   }));
   await call(env,"/resolve",{results});
  }
  return {ok:true};
 }catch(e){return {ok:false,error:String(e.message||e)};}
}
export async function readPaperTapeIndicatorOutcomes(env){
 try{return await call(env,"/indicator-outcomes");}catch{return {ok:false,error:"Verified indicator outcomes unavailable."};}
}
export async function readPaperTape(env){
 try{return await call(env,"/report");}catch{return {ok:false,error:"Independent paper tape unavailable; no observation assumed."};}
}

// The external health API forwards only validated coarse fields. Never return
// raw DO payloads or provider error strings to the monitor.
export async function readPaperTapeHealth(env){
 try{
  const data=await call(env,"/health");
  if(!["COLLECTING","EMPTY","STALE","GAP","HEALTHY"].includes(data.status))throw Error("Tape status unavailable");
  const monitor=sanitizeCoinbaseTrialMonitor(data.coinbase_trial_monitor);
  return {...paperTapeHealth(data),indicator_health:indicatorSummary(data.indicators),...(monitor?{coinbase_trial_monitor:monitor}:{})};
 }catch{return {ok:false,status:"UNAVAILABLE",latest_observation_at:null,observations_recorded:null};}
}
