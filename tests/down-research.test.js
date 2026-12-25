import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {evaluateDownResearch,evaluateDirectionResearch,scoreDirectionResearch,summarizeDirectionResearch} from "../src/down-research.js";
const fixtures=JSON.parse(readFileSync(new URL("./fixtures/down-research-parity.json",import.meta.url),"utf8"));
test("frozen DOWN research matches independent Python model on historical inputs",()=>{
 for(const f of fixtures){
  const r=evaluateDownResearch(f);
  assert.equal(r.available,true);assert.equal(r.mode,"SHADOW_ONLY");
  assert.ok(Math.abs(r.probability_estimate-f.expected.probability)<1e-9);
  assert.equal(r.eligible,f.expected.eligible);
  assert.equal(r.unit_cost,f.expected.unit_cost);
 }
});
test("missing or future candles cannot trigger the DOWN shadow",()=>{
 const f=fixtures[0];const incomplete=evaluateDownResearch({...f,candles:f.candles.slice(1)});
 assert.equal(incomplete.available,false);assert.equal(incomplete.eligible,false);
 const extra={...f.candles.at(-1),time:f.market.close_ts*1000,close:1};
 assert.deepEqual(evaluateDownResearch({...f,candles:[...f.candles,extra]}),evaluateDownResearch(f));
});
test("missing completed quote and invalid strike cannot trigger",()=>{
 const f=fixtures[0];assert.equal(evaluateDownResearch({...f,quoteCandles:f.quoteCandles.slice(1)}).eligible,false);
 assert.equal(evaluateDownResearch({...f,market:{...f.market,strike:null}}).available,false);
});

test("two-sided twelve-minute replay preserves frozen DOWN probability and eligibility",()=>{
 for(const f of fixtures){
  const original=evaluateDownResearch(f),r=evaluateDirectionResearch(f,12);
  assert.equal(r.available,true);assert.equal(r.down_probability,original.probability_estimate);
  assert.equal(r.forecast,original.probability_estimate>=.5?"DOWN":"UP");
  assert.equal(r.probability_estimate,Math.max(original.probability_estimate,1-original.probability_estimate));
  if(r.forecast==="DOWN"){
   assert.equal(r.eligible,original.eligible);assert.equal(r.unit_cost,original.unit_cost);
   assert.equal(r.evaluation,"FROZEN_DOWN_12M");
  }else{
   assert.equal(r.evaluation,"EXPLORATORY");
   const q=f.quoteCandles.find(q=>q.end_period_ts===r.decision_ts);
   assert.equal(r.ask,Number(q.yes_ask.close_dollars));
  }
 }
});
test("13m and 11m read exact completed inputs, preserve original forecast, and are exploratory",()=>{
 const f=fixtures[0],t=f.market.close_ts-720;
 const before={...f.candles[0],time:f.candles[0].time-60000};
 const after={...f.candles.at(-1),time:t*1000};
 const q=f.quoteCandles.find(q=>q.end_period_ts===t);
 const full={...f,candles:[before,...f.candles,after],quoteCandles:[{...q,end_period_ts:t-120},...f.quoteCandles,{...q,end_period_ts:t+60}]};
 for(const minutes of [13,11]){
  const r=evaluateDirectionResearch(full,minutes);
  assert.equal(r.available,true);assert.equal(r.evaluation,"EXPLORATORY");assert.equal(r.decision_ts,f.market.close_ts-minutes*60);
  const future={...after,time:f.market.close_ts*1000,close:1};
  assert.deepEqual(evaluateDirectionResearch({...full,candles:[...full.candles,future]},minutes),r);
  assert.equal(evaluateDirectionResearch({...full,quoteCandles:full.quoteCandles.filter(q=>q.end_period_ts!==r.decision_ts)},minutes).available,false);
 }
 assert.throws(()=>evaluateDirectionResearch(full,10),RangeError);
 assert.deepEqual(evaluateDownResearch(full),evaluateDownResearch(f));
});
test("forecast correctness is scored separately from eligibility, unknown inputs and paper net",()=>{
 const missed=scoreDirectionResearch({minutes_remaining:12,available:true,forecast:"UP",eligible:false,unit_cost:.60},"UP");
 const wrong=scoreDirectionResearch({minutes_remaining:12,available:true,forecast:"DOWN",eligible:true,unit_cost:.62},"UP");
 const win=scoreDirectionResearch({minutes_remaining:12,available:true,forecast:"UP",eligible:true,unit_cost:.55},"UP");
 const unavailable=scoreDirectionResearch({minutes_remaining:12,available:false,forecast:"WAIT",eligible:false},"DOWN");
 assert.equal(missed.correct,true);assert.equal(missed.net,null);assert.equal(wrong.correct,false);assert.equal(wrong.net,-.62);
 assert.equal(win.net,.45);assert.equal(unavailable.correct,null);assert.equal(unavailable.net,null);
 const totals=summarizeDirectionResearch([missed,wrong,win,unavailable].map(r=>({direction_research:[r]})))[12];
 assert.equal(totals.total_contracts,4);assert.equal(totals.unavailable,1);assert.equal(totals.actual_up,3);assert.equal(totals.actual_down,1);
 assert.equal(totals.all.forecasts,3);assert.equal(totals.all.eligible_entries,2);assert.equal(totals.all.net,-.17);
 assert.equal(totals.up.forecasts,2);assert.equal(totals.up.accuracy,1);assert.equal(totals.down.forecasts,1);assert.equal(totals.down.accuracy,0);
 assert.throws(()=>scoreDirectionResearch(missed,"UNSETTLED"));
});
