import test from "node:test";
import assert from "node:assert/strict";
import {scoreIndicatorContract,indicatorOutcomeSummary,sanitizeIndicatorStates} from "../src/indicator-outcomes.js";
import {PaperDecisionTape} from "../src/paper-tape.js";
import {horizonCapture} from "../src/tape-horizons.js";
const MIN=60000,open=Date.parse("2026-12-25T20:00:00Z"),policy="FRESH_BOOK_V1";
function contract(t=0,result="UP",roc="up",mid=.6){
 const start=open+t*15*MIN,scheduled=start+3*MIN,at=scheduled+1000;
 const o={open:start,scoring_policy:policy,scheduled_at:scheduled,snapshot_started_at:at-500,snapshot_at:at-499,decision_at:at,observed_at:at+100,forecast:"UP",strategy:"WAIT",
  indicators:{roc3:roc,retest_research:"down",breakout:"conflict",ema1:"neutral",volume:"neutral",atr:"up",book:"up",feeds:"down",unknown:"up"},
  research_features_v1:{version:1,book:{at:at-200,up_mid:mid,down_mid:1-mid,up_spread:.02,down_spread:.02},
   spot:{coinbase_at:at-200,kraken_at:at-300},candle:{at:scheduled,roc3_bps:2,atr14_sma_bps:1,volume_ratio20:1}}};
 return {open:start,result,official_status:"finalized",observations:[o],horizon_observations:{3:horizonCapture(o)}};
}
test("exact finalized indicator outcomes, separated states, matched midpoint pair and forward cohort",()=>{
 const b={},now=open+2*86400000;
 scoreIndicatorContract(b,contract(-1),open);scoreIndicatorContract(b,contract(0,"VOID"),open);
 const provisional=contract(0);provisional.official_status="determined";scoreIndicatorContract(b,provisional,open);
 assert.equal(b.indicator_outcomes_v1,undefined);
 scoreIndicatorContract(b,contract(0,"UP","up",.6),open);
 scoreIndicatorContract(b,contract(1,"DOWN","down",.6),open);
 const missing=contract(2);missing.observations=[];missing.horizon_observations={};scoreIndicatorContract(b,missing,open);
 const late=contract(3);late.observations[0].observed_at+=MIN;late.observations[0].snapshot_started_at+=MIN;late.observations[0].snapshot_at+=MIN;late.observations[0].decision_at+=MIN;
 late.horizon_observations[3]=horizonCapture(late.observations[0]);scoreIndicatorContract(b,late,open);
 const invalid=contract(4);delete invalid.observations[0].decision_at;scoreIndicatorContract(b,invalid,open);
 const r=indicatorOutcomeSummary([{},b],open,now);
 assert.deepEqual([r.finalized,r.captured,r.missing,r.late,r.unverified],[5,2,1,1,1]);
 const a=r.indicators.roc3;assert.equal(a.correct,2);assert.equal(a.wrong,0);assert.equal(a.accuracy,1);assert.equal(a.coverage,.4);
 assert.equal(a.by_direction.UP.correct,1);assert.equal(a.by_direction.DOWN.correct,1);
 assert.deepEqual(a.paired_midpoint,{calls:2,indicator_correct:2,midpoint_correct:1,indicator_accuracy:1,midpoint_accuracy:.5,accuracy_delta:.5});
 assert.equal(r.indicators.retest_research.by_direction.DOWN.wrong,1);assert.equal(r.indicators.retest_research.by_direction.DOWN.correct,1);
 assert.equal(r.indicators.breakout.conflict,2);assert.equal(r.indicators.ema1.neutral,2);assert.equal(r.indicators.ema5.unavailable,2);
 assert.equal(r.indicators.volume.input_only,true);assert.equal(r.indicators.volume.accuracy,null);assert.equal(r.indicators.atr.unavailable,2);
 assert.equal(r.indicators.unknown,undefined);assert.equal(r.midpoint_baseline.correct,1);assert.equal(r.midpoint_baseline.wrong,1);
 assert.equal(indicatorOutcomeSummary([{}],undefined,now).status,"NOT_STARTED");
});
test("source-invalid indicator states and missing or tied midpoint remain unavailable/unpaired",()=>{
 const b={},c=contract(0,"UP","up",.5);
 c.observations[0].research_features_v1.book.at=c.observations[0].decision_at+1;
 c.observations[0].research_features_v1.spot.kraken_at=null;
 c.observations[0].research_features_v1.candle.at=c.observations[0].decision_at+1;
 scoreIndicatorContract(b,c,open);
 const tie=contract(1,"UP","up",.5);scoreIndicatorContract(b,tie,open);
 const r=indicatorOutcomeSummary([b],open,open+86400000);
 assert.equal(r.indicators.roc3.correct,1);assert.equal(r.indicators.roc3.unavailable,1);assert.equal(r.indicators.book.unavailable,1);assert.equal(r.indicators.feeds.unavailable,1);
 assert.equal(r.midpoint_baseline.unavailable,1);assert.equal(r.midpoint_baseline.neutral,1);assert.equal(r.indicators.roc3.paired_midpoint.calls,0);
 assert.equal(sanitizeIndicatorStates("raw",{book:{}}),null);
 const sparse=sanitizeIndicatorStates({roc3:"up",roc5:"down",atr:"neutral",volume:"neutral"},{candle:{at:open}});assert.equal(sparse.roc3,null);assert.equal(sparse.roc5,null);assert.equal(sparse.atr,null);assert.equal(sparse.volume,null);
 const safe=sanitizeIndicatorStates({book:"private raw",roc3:"up",unknown:"secret"},{});assert.equal(safe.book,null);assert.equal(safe.roc3,null);assert.equal(safe.unknown,undefined);
});

test("scanner indicator outcome projection reads aggregate buckets only, never raw contract rows",async()=>{
 const bucket={};scoreIndicatorContract(bucket,contract(0,"UP","up",.6),open);const reads=[];
 const tape=new PaperDecisionTape({storage:{get:async key=>{reads.push(key);assert.equal(key,"health");return {indicator_outcomes_start_at:open};},list:async options=>{reads.push(options.prefix);assert.equal(options.prefix,"h:");assert.equal(options.limit,30);return new Map([["h:fixture",bucket]]);}}});
 const response=await tape.fetch(new Request("https://paper-tape.internal/indicator-outcomes")),data=await response.json();assert.equal(response.status,200);assert.equal(data.ok,true);assert.equal(data.indicator_outcomes_v1.indicators.roc3.by_direction.UP.correct,1);assert.deepEqual(reads,["health","h:"]);assert.equal(data.recent_contracts,undefined);
});
