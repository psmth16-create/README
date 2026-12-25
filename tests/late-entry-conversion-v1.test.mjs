import test from "node:test";
import assert from "node:assert/strict";
import {evaluateLateEntry,scoreLateEntry,summarizeLateEntry,LATE_ENTRY_OPEN_LOCK} from "../scripts/late-entry-conversion-v1.mjs";
const market={ticker:"KXBTC15M-FIXTURE",open_ts:LATE_ENTRY_OPEN_LOCK,close_ts:LATE_ENTRY_OPEN_LOCK+900,strike:50000};
const t=(market.close_ts-300)*1000;
const candles=Array.from({length:35},(_,i)=>{const close=49900+(i%2?2:-2);return {time:t-(35-i)*60000,open:close,close,high:close+1,low:close-1};});
const quoteCandles=[{end_period_ts:t/1000,yes_bid:{close_dollars:"0.21"},yes_ask:{close_dollars:"0.22"}}];
const input={market,candles,quoteCandles,source:"Binance.US BTCUSDT"};
test("frozen high confidence candidate and cost cap are paper-only and score fees",()=>{
 const r=evaluateLateEntry(input);assert.equal(r.available,true);assert.equal(r.executable,false);assert.equal(r.forecast,"DOWN");assert.ok(r.confidence>=.8);assert.ok(r.all_high);assert.equal(r.cost_cap_80,null); // 79c ask + 2c fee
 const cheaper=evaluateLateEntry({...input,quoteCandles:[{end_period_ts:t/1000,yes_bid:{close_dollars:"0.25"},yes_ask:{close_dollars:"0.26"}}]});
 assert.ok(cheaper.cost_cap_80);const scored=scoreLateEntry(cheaper,"DOWN");assert.ok(scored.cost_cap_80.correct);assert.ok(Math.abs(scored.cost_cap_80.net-.23)<1e-9);
 const wrong=scoreLateEntry(cheaper,"UP");assert.equal(wrong.cost_cap_80.net,-wrong.cost_cap_80.estimated_cost);
 const summary=summarizeLateEntry([{...scored,ticker:market.ticker,close_ts:market.close_ts}]);assert.equal(summary.policies.cost_cap_80.all.n,1);
});
test("never uses future candles or nearest quote, rejects malformed or missing input",()=>{
 const expected=evaluateLateEntry(input);
 assert.deepEqual(evaluateLateEntry({...input,candles:[...candles,{time:t,open:50000,close:60000,high:60000,low:50000}]}),expected);
 assert.equal(evaluateLateEntry({...input,candles:candles.slice(1)}).available,false);
 assert.equal(evaluateLateEntry({...input,quoteCandles:[{...quoteCandles[0],end_period_ts:t/1000+60}]}).available,false);
 assert.equal(evaluateLateEntry({...input,source:"other"}).available,false);
 assert.equal(evaluateLateEntry({...input,market:{...market,open_ts:market.open_ts-900,close_ts:market.close_ts-900}}).available,false);
});
