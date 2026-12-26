import test from "node:test";
import assert from "node:assert/strict";
import {captureCheckpointForecast,CHECKPOINT_MODEL,CHECKPOINT_SOURCE} from "../src/checkpoint-forecast-score.js";
import {captureCheckpointQuote,quoteFeeTicks} from "../src/checkpoint-quote-attribution.js";
import {chooseCheckpointPolicy,chooseObservedBenchmark,scoreCheckpointPolicyContract,checkpointPolicySummary,CHECKPOINT_POLICY_ID} from "../src/checkpoint-policy.js";
const MIN=60000,OPEN=Date.parse("2026-12-25T20:00:00Z"),ticker="KXBTC15M-FIXTURE-001",iso=t=>new Date(t).toISOString();
function point(open,h,bid,ask,side="UP",high=true){
 const at=open+h*MIN,now=at+1000,o={ticker,open,close:open+15*MIN,scoring_policy:"FRESH_BOOK_V1",scheduled_at:at,snapshot_started_at:at+100,snapshot_at:at+101,decision_at:now-100,observed_at:now,eligible:false,quote_eligible:false,strategy:"WAIT",decision:"WATCH "+side};
 const market={ticker,open_time:iso(open),close_time:iso(open+15*MIN)};
 const orderbook={observed_at:now-200,yes_bids_top:[[bid,5]],yes_asks_top:[[ask,3]],no_bids_top:[[Number((1-ask).toFixed(4)),3]],no_asks_top:[[Number((1-bid).toFixed(4)),5]]};
 const s={kalshi:{ok:true,market,orderbook}};
 o.checkpoint_forecast_v1=captureCheckpointForecast(s,o,()=>({model:CHECKPOINT_MODEL,source:CHECKPOINT_SOURCE,contract_ticker:ticker,elapsed_minutes:h,remaining_minutes_at_checkpoint:15-h,decision_ts:at/1000,as_of_completed_at:at,captured_at:now,snapshot_started_at:o.snapshot_started_at,decision_captured_at:o.decision_at,status:"AVAILABLE",available:true,executable:false,direction:side,confidence_high:high,up_probability_estimate:side==="UP"?.8:side==="DOWN"?.2:.5}));
 o.checkpoint_quote_v1=captureCheckpointQuote(s,o);
 o.research_features_v1={version:1,book:{at:orderbook.observed_at}};
 return o;
}
const record=(open,result,observations,official_status="finalized")=>({ticker,open,close:open+15*MIN,result,official_status,observations});
test("fixed earliest valid high forecast at +3/+6, exact boundary, no outcome-dependent reselection or later +9",()=>{
 const early=point(OPEN,3,.76,.78,"UP",true),cheapLater=point(OPEN,6,.8,.82,"DOWN",true);
 const a=record(OPEN,"DOWN",[cheapLater,early]); // raw order deliberately reversed
 const chosen=chooseCheckpointPolicy(a);
 assert.deepEqual(chosen,{considered:{3:"SELECTED",6:"NOT_CONSIDERED_AFTER_ENTRY"},selected:{elapsed_minutes:3,direction:"UP",ask_ticks:7800,fee_ticks:200,cost_ticks:8000}});
 assert.deepEqual(chooseCheckpointPolicy({...a,result:"UP"}),chosen);
 const above=point(OPEN,3,.77,.79,"UP",true),mid=point(OPEN,6,.5,.52,"DOWN",true);
 const second=chooseCheckpointPolicy(record(OPEN,"UP",[above,mid]));
 assert.equal(second.considered[3],"COST_ABOVE_80");assert.equal(second.selected.elapsed_minutes,6);assert.equal(second.selected.direction,"DOWN");
 const notHigh=point(OPEN,3,.2,.22,"UP",false),nine=point(OPEN,9,.2,.22,"UP",true);
 const no=chooseCheckpointPolicy(record(OPEN,"UP",[notHigh,nine]));
 assert.equal(no.considered[3],"NOT_HIGH");assert.equal(no.considered[6],"FORECAST_MISSING");assert.equal(no.selected,null);
});
test("stale/late/invalid/missing, unverified fee/depth and neutral do not create or reselect an entry",()=>{
 const a=point(OPEN,3,.4,.42,"UP",true),b=point(OPEN,6,.4,.42,"UP",true);
 a.checkpoint_quote_v1.sides.UP.ask_depth=0;
 b.checkpoint_quote_v1.sides.UP.estimated_fee_ticks=0;
 let r=chooseCheckpointPolicy(record(OPEN,"UP",[a,b]));
 assert.deepEqual(r.considered,{3:"QUOTE_UNVERIFIED",6:"QUOTE_UNVERIFIED"});assert.equal(r.selected,null);
 const late=point(OPEN,3,.4,.42,"UP",true);
 for(const k of ["snapshot_started_at","snapshot_at","decision_at","observed_at"])late[k]+=MIN;
 const q=point(OPEN,6,.4,.42,"UP",true);q.checkpoint_quote_v1.status="UNAVAILABLE";
 r=chooseCheckpointPolicy(record(OPEN,"UP",[late,q]));assert.equal(r.considered[3],"FORECAST_LATE");assert.equal(r.considered[6],"QUOTE_UNAVAILABLE");assert.equal(r.selected,null);
 const neutral=point(OPEN,3,.4,.42,"NEUTRAL",false);
 r=chooseCheckpointPolicy(record(OPEN,"UP",[neutral]));assert.equal(r.considered[3],"NEUTRAL");assert.equal(r.considered[6],"FORECAST_MISSING");
});
test("aggregate non-overlapping policy economics, side accuracy, 1c same-sample slippage, skip counts and cohort isolation",()=>{
 const b={},first=record(OPEN,"DOWN",[point(OPEN,3,.76,.78,"UP",true),point(OPEN,6,.8,.82,"DOWN",true)]);
 const next=OPEN+15*MIN,second=record(next,"DOWN",[point(next,3,.77,.79,"UP",true),point(next,6,.5,.52,"DOWN",true)]);
 const last=OPEN+30*MIN,none=record(last,"UP",[point(last,6,.4,.42,"UP",false)]);
 scoreCheckpointPolicyContract(b,record(OPEN-15*MIN,"UP",[]),OPEN);scoreCheckpointPolicyContract(b,record(OPEN,"VOID",[]),OPEN);scoreCheckpointPolicyContract(b,record(OPEN,"UP",[],"determined"),OPEN);
 assert.equal(b.checkpoint_policy_versions,undefined);
 for(const c of [first,second,none])scoreCheckpointPolicyContract(b,c,OPEN);
 const r=checkpointPolicySummary([{},b],OPEN,OPEN+86400000);
 assert.equal(r.policy,CHECKPOINT_POLICY_ID);assert.equal(r.finalized,3);assert.equal(r.entries,2);assert.equal(r.no_entry,1);assert.equal(r.correct,1);assert.equal(r.wrong,1);assert.equal(r.accuracy,.5);assert.equal(r.coverage,2/3);
 assert.equal(r.by_direction.UP.wrong,1);assert.equal(r.by_direction.DOWN.correct,1);assert.equal(r.total_estimated_cost,1.32);assert.equal(r.hypothetical_net,-.32);assert.ok(Math.abs(r.net_roi-(-3200/13200))<1e-12);
 assert.equal(r.slippage_1c_same_sample.additional_cost,.02);assert.equal(r.slippage_1c_same_sample.total_estimated_cost,1.34);assert.equal(r.slippage_1c_same_sample.hypothetical_net,-.34);
 const [a,d]=r.considered_by_checkpoint;assert.equal(a.considered,3);assert.equal(a.selected,1);assert.equal(a.counts.COST_ABOVE_80,1);assert.equal(a.counts.FORECAST_MISSING,1);
 assert.equal(d.considered,2);assert.equal(d.selected,1);assert.equal(d.counts.NOT_HIGH,1);assert.equal(d.counts.NOT_CONSIDERED_AFTER_ENTRY,1);
 const zero=checkpointPolicySummary([],undefined,OPEN);assert.equal(zero.status,"NOT_STARTED");assert.equal(zero.net_roi,null);assert.equal(zero.accuracy,null);assert.equal(zero.slippage_1c_same_sample.net_roi,null);
 const onlyNone={};scoreCheckpointPolicyContract(onlyNone,none,OPEN);const z=checkpointPolicySummary([onlyNone],OPEN,OPEN+86400000);assert.equal(z.coverage,0);assert.equal(z.net_roi,null);assert.equal(z.total_estimated_cost,null);
});
test("same-cohort existing observed pre-D1 comparator uses exact first marked quote, no later replacement or invented execution",()=>{
 const a=point(OPEN,3,.38,.40,"UP",true),b=point(OPEN,6,.48,.50,"UP",true);
 for(const [o,ask,bid] of [[a,.4,.38],[b,.5,.48]]){
  o.eligible=o.quote_eligible=true;o.strategy="UP";o.decision="BUY UP";
  o.quote={source:"NORMALIZED_ORDER_BOOK",ask,bid,depth:3,estimated_fee:quoteFeeTicks(Math.round(ask*10000))/10000};
 }
 const c=record(OPEN,"UP",[b,a]),x=chooseObservedBenchmark(c);assert.equal(x.status,"OBSERVED_ELIGIBLE_QUOTE");assert.equal(x.selected.cost_ticks,4200);
 const bad=structuredClone(c);bad.observations[1].quote.depth=0;
 assert.deepEqual(chooseObservedBenchmark(bad),{status:"UNVERIFIED_FIRST_SIGNAL",selected:null});
 const bkt={};scoreCheckpointPolicyContract(bkt,c,OPEN);
 const r=checkpointPolicySummary([bkt],OPEN,OPEN+86400000).observed_pre_d1_benchmark;
 assert.equal(r.entries,1);assert.equal(r.total_estimated_cost,.42);assert.equal(r.hypothetical_net,.58);assert.match(r.scope,/not actual recorded trades/);
});
