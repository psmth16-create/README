import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {evaluateLiveResearch,createLiveResearchReader} from "../src/live-research.js";
const parity=JSON.parse(readFileSync(new URL("./fixtures/down-research-parity.json",import.meta.url),"utf8"))[0];
const fixture=JSON.parse(readFileSync(new URL("./fixtures/btcusdt-1m-history.json",import.meta.url),"utf8")).candles;
const d=parity.market.close_ts-720;
const market={ticker:parity.market.ticker,open_time:new Date(parity.market.open_ts*1000).toISOString(),close_time:new Date(parity.market.close_ts*1000).toISOString(),floor_strike:parity.market.strike};
const candles=fixture.filter(x=>x.time>=(d-360*60)*1000&&x.time<d*1000),quoteCandles=parity.quoteCandles;
test("live research uses the same fixed DOWN candidate and explicitly does not authorize a live BUY",()=>{
 const r=evaluateLiveResearch({market,candles,quoteCandles,now:d*1000+1000});
 assert.equal(r.mode,"SHADOW_ONLY");assert.equal(r.down.eligible,true);
 assert.ok(Math.abs(r.down.probability_estimate-parity.expected.probability)<1e-9);
 assert.equal(r.historical_quote_only,true);
 assert.ok(["SHADOW_ENTRY","SHADOW_CONFLICT"].includes(r.status));
});
test("no premature or partial decision and future candles cannot change the frozen result",()=>{
 assert.equal(evaluateLiveResearch({market,candles,quoteCandles,now:d*1000-1}).status,"WAIT_FOR_WINDOW");
 assert.equal(evaluateLiveResearch({market,candles:candles.slice(1),quoteCandles,now:d*1000}).status,"COLLECTING");
 const a=evaluateLiveResearch({market,candles,quoteCandles,now:d*1000});
 assert.deepEqual(evaluateLiveResearch({market,candles:[...candles,{...candles.at(-1),time:d*1000,close:1}],quoteCandles,now:d*1000+60000}),a);
 assert.equal(evaluateLiveResearch({market,candles,quoteCandles:quoteCandles.slice(1),now:d*1000}).status,"COLLECTING");
});
test("reader fetches global-source data only once for a completed decision and never reuses prior market data",async()=>{
 let n=0,clock=d*1000-1;
 const read=createLiveResearchReader({now:()=>clock,fetchJson:async url=>{n++;return url.hostname.includes("binance")?candles.map(c=>[c.time,c.open,c.high,c.low,c.close,c.volume]):{candlesticks:quoteCandles};}});
 assert.equal((await read(market)).status,"WAIT_FOR_WINDOW");assert.equal(n,0);
 clock=d*1000+1000;const r=await read(market);assert.equal(n,2);
 clock+=60000;assert.deepEqual(await read(market),r);assert.equal(n,2);
 clock=parity.market.close_ts*1000;assert.equal((await read(market)).status,"EXPIRED");
 const next={ticker:"KXBTC15M-NEXT",open_time:market.close_time,close_time:new Date((parity.market.close_ts+900)*1000).toISOString(),floor_strike:market.floor_strike};
 assert.equal((await read(next)).status,"WAIT_FOR_WINDOW");
});

test("website integrates research separately from primary BUY decisions",()=>{
 const src=readFileSync(new URL("../src/index.js",import.meta.url),"utf8");const html=readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 assert.match(src,/out.signal.research_candidate=await/);
 assert.match(src,/const liveEntryDirection=paperDirectionFromStrategy\(out.signal\)/);
 assert.match(html,/research_candidate/);
});
