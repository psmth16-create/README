import test from "node:test";
import assert from "node:assert/strict";
import fixtures from "./fixtures/us-research-parity.json" with {type:"json"};
import params from "../src/independent-price-v1-parameters.json" with {type:"json"};
import {evaluateIndependentPrice,scoreIndependentPrice,summarizeIndependentPrice,INDEPENDENT_PRICE_ID,INDEPENDENT_PRICE_SOURCE,INDEPENDENT_PRICE_OPEN_LOCK} from "../src/independent-price-v1.js";
import {readFile} from "node:fs/promises";
// Independent offline extractor + prior frozen fit produced these expected values.
const expected=[.5600901602450683,.4924863442643006,.3364558407995416];
const context=x=>({market:x.market,candles:x.candles,source:INDEPENDENT_PRICE_SOURCE,developmentOnly:true});
function prospect(x){
 const delta=INDEPENDENT_PRICE_OPEN_LOCK-x.market.open_ts;
 return {market:{...x.market,open_ts:x.market.open_ts+delta,close_ts:x.market.close_ts+delta},candles:x.candles.map(c=>({...c,time:c.time+delta*1000})),source:INDEPENDENT_PRICE_SOURCE};
}
test("frozen coefficient parity against three existing archived real fixtures without reading quote features",()=>{
 assert.equal(params.model.kind,"price");assert.equal(params.model.w.length,16);
 fixtures.forEach((x,i)=>{const r=evaluateIndependentPrice(context(x));assert.equal(r.available,true);assert.equal(r.model,INDEPENDENT_PRICE_ID);assert.ok(Math.abs(r.down_probability_estimate-expected[i])<1e-10);assert.equal(r.executable,false);assert.equal(r.strict_available,false);assert.ok(!("entry" in r)&&!("net" in r));const high=evaluateIndependentPrice({...context(x),quoteCandles:[{yes_bid:{close_dollars:.98}}],orderbook:{yes_ask:.99}});assert.deepEqual(high,r);});
 assert.equal(evaluateIndependentPrice(context(fixtures[0])).watch,"DOWN");
 assert.equal(evaluateIndependentPrice(context(fixtures[1])).watch,null);
 assert.equal(evaluateIndependentPrice(context(fixtures[2])).watch,"UP");
});
test("prospective cutoff, source, exact 35 completed input and future leakage guard",()=>{
 const x=fixtures[0],before=evaluateIndependentPrice({...context(x),developmentOnly:false});assert.equal(before.available,false);assert.match(before.reason,/before prospective lock/);
 const p=prospect(x),r=evaluateIndependentPrice(p);assert.equal(r.available,true);assert.equal(r.decision_ts,p.market.close_ts-720);
 assert.ok(Math.abs(r.down_probability_estimate-expected[0])<1e-10);
 const future={...p.candles.at(-1),time:r.decision_ts*1000,close:1e8,high:1e8};
 assert.deepEqual(evaluateIndependentPrice({...p,candles:[...p.candles,future]}),r);
 for(const change of [{candles:p.candles.slice(1)},{candles:[...p.candles,p.candles[0]]},{source:"Coinbase"},{market:{...p.market,close_ts:p.market.close_ts+60}},{market:{...p.market,strike:null}}])assert.equal(evaluateIndependentPrice({...p,...change}).available,false);
 assert.equal(evaluateIndependentPrice({...p,candles:p.candles.map((c,i)=>i===4?{...c,low:c.high+1}:c)}).available,false);
});
test("strict paired comparator missing is not neutral; complete 360 past candles supports strict status",()=>{
 const p=prospect(fixtures[0]),t=(p.market.close_ts-720)*1000,prior=Array.from({length:325},(_,i)=>{const close=49000+i*.5;return {time:t-(360-i)*60000,open:close-.1,high:close+1,low:close-1,close,volume:10};});
 const short=evaluateIndependentPrice(p),full=evaluateIndependentPrice({...p,candles:[...prior,...p.candles]});
 assert.equal(short.strict_available,false);assert.equal(full.strict_available,true);assert.equal(short.down_probability_estimate,full.down_probability_estimate);
});
test("official settlement scoring, paired reversal and watch coverage/calibration, no net or entry",()=>{
 const real=evaluateIndependentPrice(prospect(fixtures[0]));
 assert.equal(real.naive,"UP");assert.equal(real.reversal_hypothesis,true);
 const a=scoreIndependentPrice({...real,strict_available:true,strict:"UP"},"DOWN"),b=scoreIndependentPrice(evaluateIndependentPrice(prospect(fixtures[1])),"UP"),c=scoreIndependentPrice(evaluateIndependentPrice({}),"UP");
 assert.throws(()=>scoreIndependentPrice(real,"WAIT"),/Official/);
 const r=summarizeIndependentPrice([a,b,c]);
 assert.equal(r.total,3);assert.equal(r.available,2);assert.equal(r.unavailable,1);assert.equal(r.watch_52.calls,1);assert.equal(r.watch_52.correct,1);assert.equal(r.watch_52.coverage,1/3);
 assert.equal(r.strict_unavailable,2);assert.equal(r.strict_abstain,0);assert.equal(r.paired_watch_strict.same_windows,1);assert.equal(r.paired_watch_strict.watch.correct,1);assert.equal(r.paired_watch_strict.strict.correct,0);assert.equal(r.reversal_vs_naive.count,1);assert.equal(r.calibration.n,2);assert.ok(Number.isFinite(r.calibration.brier)&&Number.isFinite(r.calibration.log_loss));assert.ok(!("net" in r)&&!("entry" in r));
});
test("forward script reuses existing input request count; independent research absent from production engine",async()=>{
 const script=await readFile(new URL("../scripts/us-research-forward.mjs",import.meta.url),"utf8"),index=await readFile(new URL("../src/index.js",import.meta.url),"utf8"),mod=await readFile(new URL("../src/independent-price-v1.js",import.meta.url),"utf8");
 assert.equal((script.match(/\bget\(kalshi\+/g)||[]).length,2);assert.equal((script.match(/\bget\(binance,/g)||[]).length,1);
 assert.match(script,/evaluateIndependentPrice\(\{market,candles,source:US_RESEARCH_SOURCE\}\)/);
 assert.match(script,/INDEPENDENT_PRICE_FORECAST_FORWARD_ONLY/);assert.doesNotMatch(mod,/\bfetch\(/);assert.doesNotMatch(index,/independent-price-v1/);
});
