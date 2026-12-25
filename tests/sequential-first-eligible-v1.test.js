import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import fixtures from "./fixtures/us-research-parity.json" with {type:"json"};
import price from "../src/independent-price-v1-parameters.json" with {type:"json"};
import parameters from "../src/sequential-first-eligible-v1-parameters.json" with {type:"json"};
import {evaluateSequential,scoreSequential,summarizeSequential,chooseFirstEligible,SEQUENTIAL_ID,SEQUENTIAL_OPEN_LOCK,SEQUENTIAL_SOURCE} from "../src/sequential-first-eligible-v1.js";
const expected=[.5600901602450683,.4924863442643006,.3364558407995416];
const quote=(t,b=.18,a=.20)=>({end_period_ts:t,yes_bid:{close_dollars:String(b)},yes_ask:{close_dollars:String(a)}});
function currentFixture(i=0){
 const x=fixtures[i],delta=SEQUENTIAL_OPEN_LOCK-x.market.open_ts,m={...x.market,open_ts:x.market.open_ts+delta,close_ts:x.market.close_ts+delta},w=x.candles.map(c=>({...c,time:c.time+delta*1000}));
 // The existing 12m real parity fixture has exact 35 bars. Synthetic
 // neighboring bars provide the separate 13m/11m coverage regression only.
 const older={...w[0],time:w[0].time-60000},later={...w.at(-1),time:w.at(-1).time+60000};
 return {market:m,candles:[older,...w,later],quoteCandles:[13,12,11].map(h=>quote(m.close_ts-h*60)),source:SEQUENTIAL_SOURCE};
}
test("frozen horizon-12 coefficients match existing independent model, three real price-only fixture parity",()=>{
 assert.deepEqual(parameters.models["12"],price.model);
 fixtures.forEach((_,i)=>{
  const x=currentFixture(i),r=evaluateSequential(x);assert.equal(r.model,SEQUENTIAL_ID);assert.equal(r.complete,true);assert.equal(r.executable,false);
  assert.ok(Math.abs(r.horizons[12].estimate_down-expected[i])<1e-10);
  assert.equal(r.horizons[13].decision_ts,x.market.close_ts-780);assert.equal(r.horizons[11].decision_ts,x.market.close_ts-660);
 });
 const p=currentFixture(2),r=evaluateSequential(p);assert.equal(r.fixed12.side,"UP");assert.equal(r.fixed12.ask,.20);assert.equal(r.fixed12.estimated_fee,.02);assert.ok(Math.abs(r.fixed12.estimated_cost-.22)<1e-12);
});
test("prospective lock, exact source and complete valid three-horizon fail closed",()=>{
 const x=currentFixture(),before=fixtures[0];
 const pre=evaluateSequential({market:before.market,candles:before.candles,quoteCandles:before.quoteCandles,source:SEQUENTIAL_SOURCE});assert.equal(pre.reason,"BEFORE_PROSPECTIVE_LOCK");
 assert.equal(evaluateSequential({...x,source:"Kraken"}).reason,"EXACT_SOURCE_REQUIRED");
 assert.equal(evaluateSequential({...x,market:{...x.market,close_ts:x.market.close_ts+15}}).reason,"VERIFIED_CONTRACT_AND_STRIKE_REQUIRED");
 for(const changed of [
  {...x,quoteCandles:x.quoteCandles.slice(1)},
  {...x,quoteCandles:[...x.quoteCandles,x.quoteCandles[0]]},
  {...x,quoteCandles:x.quoteCandles.map((q,i)=>i===0?quote(q.end_period_ts,.4,.4):q)},
  {...x,candles:x.candles.slice(1)},
  {...x,candles:[...x.candles,x.candles[0]]}
 ]){
  const r=evaluateSequential(changed);assert.equal(r.complete,false);assert.equal(r.sequential,null);assert.equal(r.fixed12,null);
 }
});
test("first eligible wins without hindsight; later missing is incomplete paired comparison",()=>{
 const mk=h=>({h,side:"UP",ask:.2,estimated_fee:.02,estimated_cost:.22});
 const h={13:{available:true,candidate:mk(13)},12:{available:true,candidate:mk(12)},11:{available:true,candidate:{...mk(11),side:"DOWN"}}};
 assert.equal(chooseFirstEligible(h).h,13);assert.deepEqual(chooseFirstEligible({...h,11:{available:true,candidate:null}}),h[13].candidate);
 assert.equal(chooseFirstEligible({...h,13:{available:true,candidate:null}}).h,12);
 assert.equal(chooseFirstEligible({...h,13:{available:false,candidate:null}}),null);
 assert.equal(chooseFirstEligible({...h,11:{available:false,candidate:null}}),null);
});
test("no quote feature or future-outcome leakage; future after last decision ignored",()=>{
 const x=currentFixture(2),r=evaluateSequential(x),latest=x.market.close_ts*1000-660000,future={...x.candles.at(-1),time:latest,open:1,low:1,close:1e8,high:1e8};
 assert.deepEqual(evaluateSequential({...x,candles:[...x.candles,future]}),r);
 assert.deepEqual(evaluateSequential({...x,market:{...x.market,result:x.market.result==="UP"?"DOWN":"UP"}}),r);
 const changed=evaluateSequential({...x,quoteCandles:x.quoteCandles.map(q=>quote(q.end_period_ts,.75,.77))});
 for(const h of [13,12,11])assert.equal(changed.horizons[h].estimate_down,r.horizons[h].estimate_down);
});
test("official settlement scoring and one paired contract denominator, duplicates and interim sample guard",()=>{
 const entry=(h,side,ask)=>({h,side,ask,estimated_fee:.02,estimated_cost:ask+.02});
 const base={model:SEQUENTIAL_ID,available:true,complete:true,horizons:{13:{available:true},12:{available:true},11:{available:true}}};
 const a={ticker:"A",close_ts:1,...scoreSequential({...base,sequential:entry(13,"UP",.4),fixed12:entry(12,"UP",.5)},"UP")};
 const b={ticker:"B",close_ts:2,...scoreSequential({...base,sequential:entry(11,"DOWN",.5),fixed12:null},"UP")};
 const c={ticker:"C",close_ts:3,...scoreSequential({...base,complete:false,available:false,horizons:{13:{available:false},12:{available:true},11:{available:true}},sequential:null,fixed12:null},"DOWN")};
 assert.throws(()=>scoreSequential(base,"WAIT"),/Official/);
 const s=summarizeSequential([a,b,c,a]);
 assert.equal(s.observed_unique_contracts,3);assert.equal(s.duplicate_records,1);assert.equal(s.complete_paired,2);assert.equal(s.incomplete,1);assert.equal(s.missing_by_horizon[13],1);
 assert.equal(s.sequential.entries,2);assert.equal(s.fixed12.entries,1);assert.equal(s.sequential.wins,1);assert.equal(s.sequential.coverage_observed,2/3);assert.equal(s.sequential.paired_complete_coverage,1);assert.equal(s.interim_comparison_ready,false);
 assert.ok(Math.abs(s.sequential.hypothetical_net-(.58-.52))<1e-10);assert.equal(s.paired.incremental_entries,1);assert.equal(s.paired.incremental_net,-.52);assert.ok(Math.abs(s.paired.shared_fixed12_net-.48)<1e-10);
});
test("research scorecard adds no requests, no production/dashboard imports",async()=>{
 const script=await readFile(new URL("../scripts/us-research-forward.mjs",import.meta.url),"utf8"),mod=await readFile(new URL("../src/sequential-first-eligible-v1.js",import.meta.url),"utf8"),live=await readFile(new URL("../src/index.js",import.meta.url),"utf8"),ui=await readFile(new URL("../public/index.html",import.meta.url),"utf8");
 assert.equal((script.match(/\bget\(kalshi\+/g)||[]).length,2);assert.equal((script.match(/\bget\(binance,/g)||[]).length,1);assert.match(script,/evaluateSequential\(input\)/);assert.match(script,/SEQUENTIAL_FIRST_ELIGIBLE_FORWARD_ONLY/);assert.doesNotMatch(mod,/\bfetch\(/);assert.doesNotMatch(live,/sequential-first-eligible-v1/);assert.doesNotMatch(ui,/SEQUENTIAL_FIRST_ELIGIBLE_FORWARD_ONLY/);
});
