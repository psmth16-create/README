import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {evaluateUsResearch,scoreUsResearch,evaluateUsLiveShadow,createUsLiveShadowReader,US_RESEARCH_CUTOFF,US_RESEARCH_ID,US_RESEARCH_SOURCE} from "../src/us-research.js";
import parameters from "../src/us-research-parameters.json" with {type:"json"};
const fixtures=JSON.parse(readFileSync(new URL("./fixtures/us-research-parity.json",import.meta.url),"utf8"));
test("frozen source-specific parity on historical fixtures",()=>{
 for(const f of fixtures){
  const r=evaluateUsResearch(f);
  assert.equal(r.available,true);assert.equal(r.model,US_RESEARCH_ID);assert.equal(r.mode,"SHADOW_ONLY");assert.equal(r.exploratory,true);
  assert.ok(Math.abs(r.down_probability-f.expected.down_probability)<1e-12);
  for(const side of ["up","down"]){assert.equal(r[side].eligible,f.expected[side].eligible);assert.ok(Math.abs(r[side].unit_cost-f.expected[side].cost)<1e-12);assert.ok(Math.abs(r[side].edge_estimate-f.expected[side].edge)<1e-12);}
  assert.ok(f.market.close_ts<=US_RESEARCH_CUTOFF,"Parity fixtures are historical, not fresh forward evidence");
 }
});
test("rejects any other source, incomplete exact candle or quote, and ignores future candle",()=>{
 const f=fixtures[0];assert.equal(evaluateUsResearch({...f,source:"Binance global BTCUSDT"}).available,false);
 assert.equal(evaluateUsResearch({...f,candles:f.candles.slice(1)}).available,false);assert.equal(evaluateUsResearch({...f,quoteCandles:f.quoteCandles.slice(1)}).available,false);
 assert.deepEqual(evaluateUsResearch({...f,candles:[...f.candles,{...f.candles.at(-1),time:f.market.close_ts*1000,close:1}]}),evaluateUsResearch(f));
 const d=f.market.close_ts-720;
 assert.equal(evaluateUsLiveShadow({...f,now:d*1000-1}).status,"WAIT_FOR_WINDOW");assert.equal(evaluateUsLiveShadow({...f,now:d*1000}).status,"COLLECTING");assert.equal(evaluateUsLiveShadow({...f,now:f.market.close_ts*1000}).status,"EXPIRED");
 const prefix=Array.from({length:325},(_,i)=>({...f.candles[0],time:f.candles[0].time-(325-i)*60000}));
 assert.deepEqual(evaluateUsLiveShadow({...f,candles:[...prefix,...f.candles],now:d*1000}),evaluateUsResearch(f));
});
test("paper net is realized outcome minus quote-plus-fee; accuracy separate from eligibility",()=>{
 const valid={available:true,forecast:"UP",direction:"UP",eligible:true,up:{unit_cost:.63}},loss=scoreUsResearch(valid,"DOWN"),win=scoreUsResearch(valid,"UP"),blocked=scoreUsResearch({...valid,direction:"WAIT",eligible:false},"UP");
 assert.equal(loss.net,-.63);assert.equal(win.net,.37);assert.equal(blocked.net,null);assert.equal(blocked.correct,true);
 assert.equal(scoreUsResearch({available:false,eligible:false,forecast:"WAIT",direction:"WAIT"},"DOWN").correct,null);assert.throws(()=>scoreUsResearch(valid,"UNSETTLED"));
 const h=parameters.metrics.holdout;assert.equal(h.UP.n+h.DOWN.n,h.combined.n);assert.equal(h.UP.wins+h.DOWN.wins,h.combined.wins);assert.equal(+(h.UP.net+h.DOWN.net).toFixed(3),h.combined.net);
 assert.equal(US_RESEARCH_SOURCE,"Binance.US BTCUSDT");
});
test("forward replay permits only post-cutoff Binance.US research and no live orders",()=>{
 const source=readFileSync(new URL("../scripts/us-research-forward.mjs",import.meta.url),"utf8");
 assert.match(source,/https:\/\/api\.binance\.us\/api\/v3\/klines/);assert.match(source,/close_ts>US_RESEARCH_CUTOFF/);
 assert.doesNotMatch(source,/https:\/\/data-api\.binance\.vision|method:\s*["']POST/);
});

test("isolated live reader only uses exact Binance.US public history and current Kalshi quote; no stale prior ticker",async()=>{
 const f=fixtures[0],d=f.market.close_ts-720,prefix=Array.from({length:325},(_,i)=>({...f.candles[0],time:f.candles[0].time-(325-i)*60000}));
 const history=[...prefix,...f.candles],urls=[];let clock=d*1000-1;
 const read=createUsLiveShadowReader({now:()=>clock,fetchJson:async u=>{urls.push(u);return u.hostname==="api.binance.us"?history.map(c=>[c.time,c.open,c.high,c.low,c.close,c.volume]):{candlesticks:f.quoteCandles}}});
 assert.equal((await read(f.market)).status,"WAIT_FOR_WINDOW");assert.equal(urls.length,0);
 clock=d*1000+1000;const r=await read(f.market);assert.equal(r.available,true);assert.equal(urls.length,2);
 assert.deepEqual(urls.map(u=>u.hostname).sort(),["api.binance.us","external-api.kalshi.com"]);
 const us=urls.find(u=>u.hostname==="api.binance.us");assert.equal(us.searchParams.get("limit"),"360");assert.equal(us.searchParams.get("endTime"),String(d*1000-1));
 assert.deepEqual(await read(f.market),r);assert.equal(urls.length,2);
 clock=f.market.close_ts*1000;assert.equal((await read(f.market)).status,"EXPIRED");
 const next={...f.market,ticker:"KXBTC15M-NEXT",open_ts:f.market.close_ts,close_ts:f.market.close_ts+900};
 assert.equal((await read(next)).status,"WAIT_FOR_WINDOW");
 const failed=createUsLiveShadowReader({now:()=>d*1000+1,fetchJson:async()=>{throw Error("source denied")}});
 assert.equal((await failed(f.market)).status,"COLLECTING");
});
