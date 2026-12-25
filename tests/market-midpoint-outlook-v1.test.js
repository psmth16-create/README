import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {evaluateMarketMidpoint,scoreMarketMidpoint,summarizeMarketMidpoint,MIDPOINT_ID,MIDPOINT_DECISION_CUTOFF} from "../src/market-midpoint-outlook-v1.js";
const t=MIDPOINT_DECISION_CUTOFF,market={open_ts:t-180,close_ts:t+720};
const q=(t,b,a)=>({end_period_ts:t,yes_bid:{close_dollars:b},yes_ask:{close_dollars:a}});
test("independent quote-only benchmark has frozen cutoff and exact completed minute",()=>{
 const input={market,quoteCandles:[q(t-60,.2,.3),q(t,.57,.63),q(t+60,.1,.2)]},r=evaluateMarketMidpoint(input);
 assert.equal(r.available,true);assert.equal(r.model,MIDPOINT_ID);assert.equal(r.q_up,.6);assert.equal(r.direction,"UP");assert.equal(r.watch,"UP");assert.equal(r.strong,"UP");assert.equal(r.executable,false);
 assert.equal(evaluateMarketMidpoint({...input,market:{open_ts:market.open_ts-60,close_ts:market.close_ts-60}}).available,false);
 assert.equal(evaluateMarketMidpoint({...input,quoteCandles:[q(t-60,.2,.3),q(t+60,.1,.2)]}).available,false);
 assert.equal(evaluateMarketMidpoint({...input,quoteCandles:[q(t,.57,.63),q(t,.58,.64)]}).available,false);
 assert.equal(evaluateMarketMidpoint({...input,quoteCandles:[q(t,.57,.63),q(t,.57,.63)]}).available,true);
 assert.equal(evaluateMarketMidpoint({...input,quoteCandles:[q(t,.6,.6)]}).available,false);
});
test("market tie abstains while thresholded watch and strong remain independent",()=>{
 const tie=evaluateMarketMidpoint({market,quoteCandles:[q(t,.4,.6)]});assert.equal(tie.available,true);assert.equal(tie.direction,null);assert.equal(tie.watch,null);
 const watch=evaluateMarketMidpoint({market,quoteCandles:[q(t,.43,.49)]});assert.equal(watch.direction,"DOWN");assert.equal(watch.watch,"DOWN");assert.equal(watch.strong,null);
});
test("calibration, missing and paired strict neutral vs unavailable remain separate",()=>{
 const input={market,quoteCandles:[q(t,.57,.63)]};
 const a=scoreMarketMidpoint(evaluateMarketMidpoint({...input,strictReading:{available:true,decision_ts:t,strict:"DOWN"}}),"DOWN");
 const b=scoreMarketMidpoint(evaluateMarketMidpoint({...input,strictReading:{available:true,decision_ts:t,strict:null}}),"UP");
 const c=scoreMarketMidpoint(evaluateMarketMidpoint({...input,strictReading:{available:false}}),"UP");
 const d=scoreMarketMidpoint(evaluateMarketMidpoint({market,quoteCandles:[]}),"UP");
 const s=summarizeMarketMidpoint([a,b,c,d]);assert.equal(s.total,4);assert.equal(s.available,3);assert.equal(s.missing,1);assert.equal(s.full.correct,2);assert.equal(s.full.coverage,.75);
 assert.equal(s.paired.n,2);assert.equal(s.paired.strict_unavailable,1);assert.equal(s.paired.strict_abstained,1);assert.equal(s.paired.same_strict_called_windows.n,1);
 assert.equal(s.paired.same_strict_called_windows.strict.correct,1);assert.equal(s.paired.same_strict_called_windows.market_midpoint.correct,0);
 assert.ok(Math.abs(s.calibration.brier-(.36+.16+.16)/3)<1e-12);assert.equal(s.calibration.n,3);assert.equal(s.net,null);
 assert.throws(()=>scoreMarketMidpoint(a,"VOID"));
});
test("forward replay shares existing source requests and distinct unchanged output labels",()=>{
 const src=readFileSync(new URL("../scripts/us-research-forward.mjs",import.meta.url),"utf8");
 assert.equal((src.match(/get\(binance,/g)||[]).length,1);assert.equal((src.match(/get\(kalshi\+"\/markets\/candlesticks",/g)||[]).length,1);
 assert.match(src,/market\.close_ts-720>=MIDPOINT_DECISION_CUTOFF/);assert.match(src,/MARKET_MIDPOINT_OUTLOOK_FORWARD_ONLY/);assert.match(src,/WATCH_AGREEMENT_FORWARD_ONLY/);assert.match(src,/BINANCE_US_FORWARD_SHADOW/);
});
