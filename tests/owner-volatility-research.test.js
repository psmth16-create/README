import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {ownerVolatilityResearch} from "../src/owner-volatility-research.js";
import {evaluateRegime,REGIME_SOURCE,REGIME_OPEN_LOCK} from "../src/volatility-regime-diagnostics-v1.js";
const op=REGIME_OPEN_LOCK*1000,cl=op+900000,t=cl-720000,now=t+3000;
function fixture(){
 let c=100;
 const raw=Array.from({length:359},(_,i)=>{const tm=t-(359-i)*60000,o=c;c*=Math.exp(i%2?.00055:-.00065);return [tm,o,Math.max(o,c)*1.0001,Math.min(o,c)*.9999,c,10,tm+59999];});
 const series=raw.map(x=>({time:x[0],open:x[1],high:x[2],low:x[3],close:x[4],volume:x[5]}));
 const market={ticker:"KXBTC15M-FIXTURE",open_time:new Date(op).toISOString(),close_time:new Date(cl).toISOString(),floor_strike:100,yes_bid:.92,yes_ask:.98,no_bid:.02,no_ask:.08};
 return {raw,core:{snapshot_status:"LIVE",snapshot_stale:false,snapshot_started_at:new Date(t+1000).toISOString(),kalshi:{ok:true,market},candles:{ok:true,source:"Binance BTCUSDT 1-minute klines via api.binance.us",series}}};
}
test("owner normalized technical result is exact forward raw parity; never uses current quote or mutates core",()=>{
 const {core,raw}=fixture(),before=structuredClone(core);
 const r=ownerVolatilityResearch(core,now),replay=evaluateRegime({market:{ticker:core.kalshi.market.ticker,open_ts:op/1000,close_ts:cl/1000,strike:100},rawKlines:raw,quoteCandles:[{end_period_ts:t/1000,yes_bid:{close_dollars:.32},yes_ask:{close_dollars:.34}}],source:REGIME_SOURCE});
 assert.equal(r.available,true);assert.equal(replay.available,true);assert.equal(r.regime,replay.regime);assert.equal(r.normal_down,replay.normal_down);assert.equal(r.technical_direction,replay.technical_direction);assert.equal(r.decision_ts,replay.decision_ts);assert.equal(r.executable,false);assert.equal(r.unit_cost,undefined);assert.equal(r.quote_eligible,undefined);assert.deepEqual(core,before);
 const changed=structuredClone(core);changed.kalshi.market.yes_ask=.35;changed.kalshi.market.yes_bid=.28;
 assert.deepEqual(ownerVolatilityResearch(changed,now),r);
});
test("source, stale, expiry, exact history, snapshot taken before decision fail closed",()=>{
 const {core}=fixture();const early={...core,snapshot_started_at:new Date(t-3000).toISOString()};
 assert.equal(ownerVolatilityResearch(early,t-1000).status,"WAIT_FOR_WINDOW");assert.equal(ownerVolatilityResearch(early,now).status,"UNAVAILABLE");
 const bads=[{...core,snapshot_status:"STALE"},{...core,snapshot_stale:true},{...core,snapshot_started_at:new Date(now-10001).toISOString()},{...core,candles:{...core.candles,source:"Kraken"}},{...core,candles:{...core.candles,series:core.candles.series.slice(1)}},{...core,candles:{...core.candles,series:[...core.candles.series,core.candles.series[0]]}},{...core,kalshi:{...core.kalshi,ok:false}}];
 for(const bad of bads){const r=ownerVolatilityResearch(bad,now);assert.equal(r.available,false);assert.equal(r.normal_down,null);assert.equal(r.technical_direction,null);}
 assert.equal(ownerVolatilityResearch(core,cl).status,"UNAVAILABLE");
});
test("moved window explicitly allows no new result; exact source and continuity required",()=>{
 const {core}=fixture(),late=t+65000;core.snapshot_started_at=new Date(late-1000).toISOString();
 const last=core.candles.series.at(-1);
 core.candles.series=[...core.candles.series.slice(1),{...last,time:t,open:last.close,high:last.close,low:last.close,close:last.close}];
 const r=ownerVolatilityResearch(core,late);assert.equal(r.status,"HISTORY_WINDOW_MOVED");assert.equal(r.available,false);assert.equal(r.normal_down,null);
 const gap=structuredClone(core);gap.candles.series[50].time+=60000;assert.equal(ownerVolatilityResearch(gap,late).status,"UNAVAILABLE");
 const other=structuredClone(core);other.candles.source="Coinbase";assert.equal(ownerVolatilityResearch(other,late).status,"UNAVAILABLE");
});
test("hook is owner-only and reversible, source helper has no network or persistence dependency",()=>{
 const src=readFileSync(new URL("../src/owner-volatility-research.js",import.meta.url),"utf8"),idx=readFileSync(new URL("../src/index.js",import.meta.url),"utf8");
 assert.doesNotMatch(src,/\bfetch\(/);assert.match(idx,/ownerExperiment=isOwner&&!monitorAuth&&request.method==="GET"&&url.pathname==="\/api\/snapshot"/);assert.match(idx,/ownerExperiment&&env\.OWNER_VOLATILITY_RESEARCH_ENABLED!=="false"\?\{experimental_volatility_research:ownerVolatilityResearch\(freshCore,Date.now\(\)\)\}/);
 assert.equal((idx.match(/ownerVolatilityResearch\(/g)||[]).length,1);
});
