import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {classifyWatch,evaluateWatch,scoreWatch,summarizeWatch,boundedForwardLookback,LOCKED_START,SOURCE,ID} from "../src/watch-agreement-v1.js";
import {evaluateUsResearch} from "../src/us-research.js";
const historical=JSON.parse(readFileSync(new URL("./fixtures/us-research-parity.json",import.meta.url),"utf8"))[0];
function extendedFixture(f){const prefix=Array.from({length:324},(_,i)=>({...f.candles[0],time:f.candles[0].time-(324-i)*60000}));return {...f,candles:[...prefix,...f.candles],source:SOURCE}}
test("frozen watch is direction only, eligible solely when strict neutral and all three agree",()=>{
 const a={strict:"NEUTRAL",score:.2,midpointUp:.66,spot:101,strike:100};
 assert.equal(classifyWatch(a).watch,"UP");assert.equal(classifyWatch(a).executable,false);assert.equal(classifyWatch({...a,strict:"UP"}).watch,null);assert.equal(classifyWatch({...a,midpointUp:.649}).watch,null);
 assert.equal(classifyWatch({...a,score:0}).watch,null);assert.equal(classifyWatch({...a,spot:100}).watch,null);assert.equal(classifyWatch({...a,score:-1}).watch,null);assert.equal(classifyWatch({...a,midpointUp:.33,score:-1,spot:99}).watch,"DOWN");
 assert.equal(classifyWatch({...a,strict:"DOWN"}).strict_conflicts_quote,true);
});
test("prospective lock rejects old markets; no future candle/quote leakage and missing input fails closed",()=>{
 const f=extendedFixture(historical);
 assert.equal(evaluateWatch(f).available,false);assert.equal(evaluateWatch({...f,developmentOnly:true}).available,true);
 const shift=LOCKED_START-f.market.open_ts,market={...f.market,open_ts:f.market.open_ts+shift,close_ts:f.market.close_ts+shift};
 const post={...f,market,candles:f.candles.map(c=>({...c,time:c.time+shift*1000})),quoteCandles:f.quoteCandles.map(q=>({...q,end_period_ts:q.end_period_ts+shift}))};
 const r=evaluateWatch(post);assert.equal(r.available,true);assert.equal(r.model,ID);assert.equal(r.history_kind,"FROZEN_FORWARD_REPLAY");assert.equal(r.executable,false);
 const future={...post.candles.at(-1),time:(market.close_ts-720)*1000,close:1};
 assert.deepEqual(evaluateWatch({...post,candles:[...post.candles,future]}),r);
 assert.deepEqual(evaluateWatch({...post,quoteCandles:[...post.quoteCandles,{...post.quoteCandles.at(-1),end_period_ts:market.close_ts}]}),r);
 assert.equal(evaluateWatch({...post,source:"Global Binance"}).available,false);
 assert.equal(evaluateWatch({...post,candles:post.candles.slice(1)}).available,false);
 assert.equal(evaluateWatch({...post,quoteCandles:post.quoteCandles.filter(q=>q.end_period_ts!==market.close_ts-720)}).available,false);
});
test("larger single candle request preserves old model parity and documented bounds",()=>{
 const f=historical,x=extendedFixture(f);assert.deepEqual(evaluateUsResearch(f),evaluateUsResearch(x));
 assert.equal(boundedForwardLookback(300),359);assert.equal(300+boundedForwardLookback(300),659);assert.equal(boundedForwardLookback(800),200);assert.equal(boundedForwardLookback(965),35);
 assert.throws(()=>boundedForwardLookback(966));
 const src=readFileSync(new URL("../scripts/us-research-forward.mjs",import.meta.url),"utf8");
 assert.match(src,/const span=\(end-start\)\/60,lookback=boundedForwardLookback\(span\)/);assert.match(src,/startTime:\(start-lookback\*60\)\*1000/);
 assert.match(src,/market\.open_ts>=LOCKED_START/);assert.match(src,/BINANCE_US_FORWARD_SHADOW/);assert.match(src,/WATCH_AGREEMENT_FORWARD_ONLY/);
 assert.doesNotMatch(src,/method:\s*["']POST|api\d?\.binance\.com|data-api\.binance\.vision/);
 assert.equal((src.match(/get\(binance,/g)||[]).length,1);assert.equal((src.match(/get\(kalshi\+"\/markets\/candlesticks",/g)||[]).length,1);
});
test("WATCH and baseline forecast outcomes are separate; unavailable windows count toward coverage and net is always null",()=>{
 const base={available:true,...classifyWatch({strict:"NEUTRAL",score:.2,midpointUp:.66,spot:101,strike:100})};
 const one=scoreWatch(base,"UP"),two=scoreWatch(base,"DOWN"),missing=scoreWatch({available:false,watch:null},"UP");
 const summary=summarizeWatch([one,two,missing]);assert.equal(summary.total,3);assert.equal(summary.unavailable,1);assert.equal(summary.watch.correct,1);assert.equal(summary.watch.wrong,1);assert.equal(summary.watch.coverage,2/3);
 assert.equal(summary.market_midpoint.correct,1);assert.equal(summary.strict.calls,0);assert.equal(summary.watch.by_direction.UP.correct,1);
 assert.equal(summary.net,null);assert.equal(one.net,null);assert.throws(()=>scoreWatch(base,"VOID"));
});
