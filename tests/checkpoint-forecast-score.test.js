import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {evaluateSnapshotPatternCheckpoint} from "../src/owner-pattern-scanner.js";
import {tapeObservation} from "../src/paper-tape.js";
import {captureCheckpointForecast,scoreCheckpointContract,checkpointForecastSummary,checkpointAuditFor,sanitizeCheckpointAudit,CHECKPOINT_MODEL,CHECKPOINT_SOURCE} from "../src/checkpoint-forecast-score.js";
const MIN=60000,OPEN=Date.parse("2026-12-25T20:00:00Z"),POLICY="FRESH_BOOK_V1",ticker="KXBTC15M-FIXTURE-001";
function observation(open,h){
 const at=open+h*MIN,decision=at+1000;
 return {ticker,open,close:open+15*MIN,scoring_policy:POLICY,scheduled_at:at,snapshot_started_at:at+500,snapshot_at:at+501,decision_at:decision,observed_at:decision+100};
}
function output(o,h,d="UP",selected=true,p=.71){
 const at=o.open+h*MIN;
 return {model:CHECKPOINT_MODEL,source:CHECKPOINT_SOURCE,contract_ticker:o.ticker,elapsed_minutes:h,remaining_minutes_at_checkpoint:15-h,decision_ts:at/1000,as_of_completed_at:at,captured_at:o.observed_at,snapshot_started_at:o.snapshot_started_at,decision_captured_at:o.decision_at,status:"AVAILABLE",available:true,executable:false,direction:d,confidence_high:selected,up_probability_estimate:p,raw:"NOT STORED"};
}
function captured(open,h,d,selected,p){
 const o=observation(open,h);o.checkpoint_forecast_v1=captureCheckpointForecast({},o,()=>output(o,h,d,selected,p));return o;
}
test("checkpoint capture exact source clocks, no post-checkpoint evaluation, no entry or raw fields",()=>{
 const o=observation(OPEN,3);
 const x=captureCheckpointForecast({},o,(s,h,now)=>{assert.equal(h,3);assert.equal(now,o.observed_at);return output(o,h);});
 assert.equal(x.status,"CAPTURED");assert.equal(x.direction,"UP");assert.equal(x.confidence_high,true);assert.equal(x.up_probability_estimate,.71);
 assert.equal(x.as_of_completed_at,OPEN+3*MIN);assert.equal(x.raw,undefined);assert.equal(x.contract_ticker,undefined);assert.equal(x.executable,undefined);
 assert.equal(captureCheckpointForecast({},observation(OPEN,4),()=>{throw Error("wrong minute")}),null);
 const late={...o,snapshot_started_at:o.snapshot_started_at+MIN,snapshot_at:o.snapshot_at+MIN,decision_at:o.decision_at+MIN,observed_at:o.observed_at+MIN};let calls=0;
 assert.equal(captureCheckpointForecast({},late,()=>{calls++;return output(o,3)}).status,"LATE");assert.equal(calls,0);
 assert.equal(captureCheckpointForecast({},o,()=>({available:false})).status,"UNAVAILABLE");
 for(const patch of [{source:"wrong"},{model:"wrong"},{contract_ticker:"wrong"},{as_of_completed_at:o.scheduled_at+MIN},{captured_at:o.observed_at+1},{decision_captured_at:o.decision_at+1},{direction:"NEUTRAL",confidence_high:true},{up_probability_estimate:1.01},{executable:true}]){
  assert.equal(captureCheckpointForecast({},o,()=>({...output(o,3),...patch})).status,"UNVERIFIED");
 }
 const stale={...o,snapshot_started_at:o.observed_at-10001};assert.equal(captureCheckpointForecast({},stale,()=>output(o,3)).status,"UNVERIFIED");
});
test("official finalized recent cohort all/selected accuracy and side coverage; no prior, void, provisional or missing fabrication",()=>{
 const b={},start=OPEN;
 const c=(open,result,observations,official_status="finalized")=>({open,result,observations,official_status});
 scoreCheckpointContract(b,c(OPEN-15*MIN,"UP",[captured(OPEN-15*MIN,3,"UP",true,.8)]),start);
 scoreCheckpointContract(b,c(OPEN,"VOID",[]),start);scoreCheckpointContract(b,c(OPEN,"UP",[],"determined"),start);
 assert.equal(b.checkpoint_forecast_models,undefined);
 scoreCheckpointContract(b,c(OPEN,"UP",[captured(OPEN,3,"UP",true,.8),captured(OPEN,6,"DOWN",false,.46),captured(OPEN,9,"NEUTRAL",false,.49)]),start);
 const second=OPEN+15*MIN;
 scoreCheckpointContract(b,c(second,"DOWN",[captured(second,3,"UP",false,.51),captured(second,6,"DOWN",true,.2)]),start);
 const third=OPEN+30*MIN,late=observation(third,3);late.snapshot_started_at+=MIN;late.snapshot_at+=MIN;late.decision_at+=MIN;late.observed_at+=MIN;
 const unavailable=observation(third,6);unavailable.checkpoint_forecast_v1=captureCheckpointForecast({},unavailable,()=>({available:false}));
 const invalid=observation(third,9);invalid.checkpoint_forecast_v1={...output(invalid,9),status:"CAPTURED"};
 scoreCheckpointContract(b,c(third,"DOWN",[late,unavailable,invalid]),start);
 const r=checkpointForecastSummary([{},b],start,OPEN+86400000);
 assert.equal(r.model,CHECKPOINT_MODEL);const [a,d,n]=r.horizons;
 assert.deepEqual([a.finalized,a.captured,a.late,a.missing],[3,2,1,0]);
 assert.deepEqual([a.all.correct,a.all.wrong,a.all.accuracy,a.all.coverage],[1,1,.5,2/3]);
 assert.deepEqual([a.selected.correct,a.selected.wrong,a.selected.accuracy,a.selected.coverage],[1,0,1,1/3]);
 assert.equal(a.all.by_direction.UP.correct,1);assert.equal(a.all.by_direction.UP.wrong,1);
 assert.equal(d.unavailable,1);assert.equal(d.all.by_direction.DOWN.correct,1);assert.equal(d.selected.by_direction.DOWN.correct,1);
 assert.equal(n.neutral,1);assert.equal(n.missing,1);assert.equal(n.unverified,1);assert.equal(n.all.accuracy,null);
 assert.equal(checkpointForecastSummary([{}],undefined,OPEN).status,"NOT_STARTED");
});
test("bounded private audit uses actual recorded checkpoint only, legacy optional, clocks revalidated",()=>{
 const a=captured(OPEN,3,"UP",true,.8),b=captured(OPEN,6,"DOWN",false,.49);
 const c={open:OPEN,result:"UP",official_status:"finalized",observations:[a,b]};
 const audit=checkpointAuditFor(c,OPEN);
 assert.equal(audit.horizons[2].status,"MISSING");
 assert.equal(checkpointAuditFor(c,OPEN+15*MIN),null);
 assert.equal(checkpointAuditFor({...c,result:"VOID"},OPEN),null);
 audit.horizons[0].raw="DO NOT EXPOSE";audit.horizons[0].ticker="DO NOT EXPOSE";
 const clean=sanitizeCheckpointAudit(audit,OPEN,OPEN+15*MIN,a.observed_at,b.observed_at);
 assert.equal(clean.horizons[0].status,"CAPTURED");assert.equal(clean.horizons[0].raw,undefined);assert.equal(clean.horizons[0].ticker,undefined);
 assert.doesNotMatch(JSON.stringify(clean),/DO NOT EXPOSE|quote|fee|trade|account/);
 assert.equal(sanitizeCheckpointAudit(undefined,OPEN,OPEN+15*MIN,a.observed_at,b.observed_at),null);
 const forged=structuredClone(audit);forged.horizons[0].as_of_completed_at+=MIN;
 assert.equal(sanitizeCheckpointAudit(forged,OPEN,OPEN+15*MIN,a.observed_at,b.observed_at).horizons[0].status,"UNVERIFIED");
});

test("nine frozen Python parity vectors become actual tape forecasts only at their exact checkpoint; strict forecast/entry unchanged",()=>{
 const vectors=JSON.parse(fs.readFileSync(new URL("./fixtures/pattern/pattern-portable-v1.json",import.meta.url)));
 for(const v of vectors.vectors){
  const at=v.market.open_ts*1000+v.elapsed*MIN,now=at+1000,iso=t=>new Date(t).toISOString();
  const s={snapshot_started_at:iso(now-500),timestamp:iso(now-499),kalshi:{ok:true,market:{ticker:v.market.ticker,open_time:iso(v.market.open_ts*1000),close_time:iso(v.market.close_ts*1000),floor_strike:v.market.strike}},candles:{ok:true,source:"Binance BTCUSDT 1-minute klines via api.binance.us",latest_completed_at:iso(at),series:structuredClone(v.candles)},signal:{direction:"WAIT",forecast:{bias:"NEUTRAL"},paper_entry:{eligible:false,direction:null,decision_at:now-100}}};
  const o=tapeObservation(s,now,at,evaluateSnapshotPatternCheckpoint),p=o?.checkpoint_forecast_v1;
  assert.equal(p?.status,"CAPTURED");assert.equal(p.direction,v.classifier_direction);assert.equal(p.confidence_high,v.expected_high_confidence);assert.ok(Math.abs(p.up_probability_estimate-v.expected_up_probability)<1e-12);
  assert.equal(o.forecast,"WAIT");assert.equal(o.eligible,false);assert.equal(o.quote,null);
  const later=at+MIN+1000,l=structuredClone(s);l.snapshot_started_at=iso(later-500);l.timestamp=iso(later-499);l.signal.paper_entry.decision_at=later-100;
  assert.equal(tapeObservation(l,later,at,evaluateSnapshotPatternCheckpoint)?.checkpoint_forecast_v1?.status,"LATE");
 }
});

test("allowlisted unavailable reasons persist, legacy unknown preserved, timing remains separate",()=>{
 const b={},start=OPEN;
 const unavailable=(open,h,code)=>{const o=observation(open,h);o.checkpoint_forecast_v1=captureCheckpointForecast({},o,()=>({available:false,unavailable_code:code,reason:"PRIVATE PROVIDER STRING"}));return o;};
 const contract=(open,o)=>({open,close:open+15*MIN,ticker,result:"UP",official_status:"finalized",observations:[o]});
 const old=unavailable(OPEN,3,undefined);delete old.checkpoint_forecast_v1.unavailable_reason;
 scoreCheckpointContract(b,contract(OPEN,old),start);
 // Simulate pre-reason aggregate schema without changing its unavailable count.
 delete b.checkpoint_forecast_models[CHECKPOINT_MODEL].horizons[3].unavailable_by_reason;
 const second=OPEN+15*MIN,fallback=unavailable(second,3,"NON_BINANCE_SOURCE");
 scoreCheckpointContract(b,contract(second,fallback),start);
 const third=OPEN+30*MIN,invalid=unavailable(third,3,"https://PRIVATE-PROVIDER");
 scoreCheckpointContract(b,contract(third,invalid),start);
 assert.equal(fallback.checkpoint_forecast_v1.unavailable_reason,"NON_BINANCE_SOURCE");
 assert.equal(invalid.checkpoint_forecast_v1.unavailable_reason,"UNKNOWN");
 assert.doesNotMatch(JSON.stringify(invalid.checkpoint_forecast_v1),/PRIVATE|http/);
 const r=checkpointForecastSummary([b],start,OPEN+86400000).horizons[0];
 assert.equal(r.unavailable,3);assert.equal(r.unavailable_by_reason.NON_BINANCE_SOURCE,1);assert.equal(r.unavailable_by_reason.UNKNOWN,2);
 assert.equal(Object.values(r.unavailable_by_reason).reduce((a,v)=>a+v,0),r.unavailable);assert.equal(r.all.calls,0);assert.equal(r.all.accuracy,null);
 const audit=checkpointAuditFor(contract(second,fallback),start),p=audit.horizons[0];
 assert.equal(p.unavailable_reason,"NON_BINANCE_SOURCE");
 p.reason="PRIVATE PROVIDER STRING";
 const clean=sanitizeCheckpointAudit(audit,second,second+15*MIN,fallback.observed_at,fallback.observed_at);
 assert.equal(clean.horizons[0].unavailable_reason,"NON_BINANCE_SOURCE");assert.equal(clean.horizons[0].reason,undefined);
 p.unavailable_reason="PRIVATE PROVIDER STRING";
 assert.equal(sanitizeCheckpointAudit(audit,second,second+15*MIN,fallback.observed_at,fallback.observed_at).horizons[0].unavailable_reason,"UNKNOWN");
 const o=observation(OPEN,6),exception=captureCheckpointForecast({},o,()=>{throw Error("PRIVATE PROVIDER STRING");});
 assert.equal(exception.unavailable_reason,"EVALUATOR_EXCEPTION");assert.doesNotMatch(JSON.stringify(exception),/PRIVATE/);
 const late={...o,snapshot_started_at:o.snapshot_started_at+MIN,snapshot_at:o.snapshot_at+MIN,decision_at:o.decision_at+MIN,observed_at:o.observed_at+MIN};
 assert.equal(captureCheckpointForecast({},late,()=>{throw Error("should not evaluate")}).unavailable_reason,undefined);
});
test("all three exact checkpoint families distinguish source fallback, latest boundary and exact optional fields without changing validity",()=>{
 const vectors=JSON.parse(fs.readFileSync(new URL("./fixtures/pattern/pattern-portable-v1.json",import.meta.url)));
 for(const v of vectors.vectors){
  const at=v.market.open_ts*1000+v.elapsed*MIN,now=at+1000,iso=t=>new Date(t).toISOString();
  const s={snapshot_started_at:iso(now-500),timestamp:iso(now-499),kalshi:{ok:true,market:{ticker:v.market.ticker,open_time:iso(v.market.open_ts*1000),close_time:iso(v.market.close_ts*1000),floor_strike:v.market.strike}},candles:{ok:true,source:"Binance BTCUSDT 1-minute klines via api.binance.us",latest_completed_at:iso(at),series:structuredClone(v.candles)},signal:{direction:"WAIT",forecast:{bias:"NEUTRAL"},paper_entry:{eligible:false,direction:null,decision_at:now-100}}};
  const o=tapeObservation(s,now,at,evaluateSnapshotPatternCheckpoint);assert.equal(o.checkpoint_forecast_v1.status,"CAPTURED");assert.equal(o.checkpoint_forecast_v1.unavailable_reason,undefined);
  const fallback={...s,candles:{...s.candles,source:"Kraken XBT/USD 1-minute OHLC"}},missingBoundary={...s,candles:{...s.candles,latest_completed_at:iso(at-MIN)}},missingHistory={...s,candles:{...s.candles,series:s.candles.series.slice(1)}};
  const missingFlow=structuredClone(s);delete missingFlow.candles.series[10].takerQuoteVolume;
  const missingSource={...s,candles:{...s.candles,ok:false}};
  for(const [bad,code] of [[fallback,"NON_BINANCE_SOURCE"],[missingBoundary,"LATEST_CLOSED_MINUTE_UNVERIFIED"],[missingHistory,"CANDLE_HISTORY_UNAVAILABLE"],[missingFlow,"CANDLE_FLOW_FIELDS_UNAVAILABLE"],[missingSource,"CANDLE_SOURCE_UNAVAILABLE"]]){
   const p=captureCheckpointForecast(bad,o,evaluateSnapshotPatternCheckpoint);assert.equal(p.status,"UNAVAILABLE");assert.equal(p.unavailable_reason,code);assert.equal(p.direction,undefined);assert.equal(p.reason,undefined);
  }
  const stale={...o,observed_at:o.snapshot_started_at+10001};
  const p=captureCheckpointForecast(s,stale,evaluateSnapshotPatternCheckpoint);assert.equal(p.status,"UNVERIFIED");assert.equal(p.unavailable_reason,undefined);
 }
});
