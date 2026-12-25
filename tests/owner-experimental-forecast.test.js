import test from "node:test";
import assert from "node:assert/strict";
import {ownerExperimentalPriceForecast} from "../src/owner-experimental-forecast.js";
import {INDEPENDENT_PRICE_OPEN_LOCK,evaluateIndependentPrice,INDEPENDENT_PRICE_SOURCE} from "../src/independent-price-v1.js";
import fixtures from "./fixtures/us-research-parity.json" with {type:"json"};
import {readFile} from "node:fs/promises";
const CORE_SOURCE="Binance BTCUSDT 1-minute klines via api.binance.us";
function fixture(index=0){
 const x=fixtures[index],delta=INDEPENDENT_PRICE_OPEN_LOCK-x.market.open_ts;
 const open=(x.market.open_ts+delta)*1000,close=open+900000,t=close-720000,now=t+3000,candles=x.candles.map(c=>({...c,time:c.time+delta*1000}));
 return {open,close,t,now,core:{snapshot_status:"LIVE",snapshot_stale:false,snapshot_started_at:new Date(t+1000).toISOString(),kalshi:{ok:true,market:{ticker:x.market.ticker,open_time:new Date(open).toISOString(),close_time:new Date(close).toISOString(),floor_strike:x.market.strike}},candles:{ok:true,source:CORE_SOURCE,series:candles},signal:{direction:"WAIT",forecast:{bias:"NEUTRAL"},paper_entry:{eligible:false}}}};
}
test("owner metadata parity for fixed independent forecast, unchanged core; neutral near-even",()=>{
 const first=fixture(),before=structuredClone(first.core),r=ownerExperimentalPriceForecast(first.core,first.now);
 assert.equal(r.status,"AVAILABLE");assert.equal(r.available,true);assert.equal(r.direction,"DOWN");assert.equal(r.decision_ts,first.t/1000);assert.equal(r.ticker,first.core.kalshi.market.ticker);assert.ok(Math.abs(r.estimated_model_confidence-.5600901602450683)<1e-10);assert.match(r.reason,/not a current directional call, entry or BUY/);assert.deepEqual(first.core,before);
 const x=fixture(1),second=ownerExperimentalPriceForecast(x.core,x.now);assert.equal(second.direction,"NEUTRAL");assert.equal(second.status,"AVAILABLE");
 const third=fixture(2),up=ownerExperimentalPriceForecast(third.core,third.now);assert.equal(up.direction,"UP");assert.ok(Math.abs(up.estimated_model_confidence-(1-.3364558407995416))<1e-10);
});
test("fixed as-of reading is invariant to all later candles, quotes, signal or pressure",()=>{
 const {core,now,t}=fixture(),r=ownerExperimentalPriceForecast(core,now),late=t+180000;
 const future={...core.candles.series.at(-1),time:t,low:10,open:10,close:1e8,high:1e8,volume:100000};
 const next={...core,snapshot_started_at:new Date(late-1000).toISOString(),candles:{...core.candles,series:[...core.candles.series,future]},kalshi:{...core.kalshi,orderbook:{yes_ask:.99}},signal:{direction:"UP",forecast:{bias:"UP"},paper_entry:{eligible:true}}};
 assert.deepEqual(ownerExperimentalPriceForecast(next,late),r);
});
test("before fixed decision is waiting; pre-cutoff, stale, fallback, wrong market, expiry and missing inputs fail closed",()=>{
 const x=fixture(),{core,t,now}=x;const early={...core,snapshot_started_at:new Date(t-3000).toISOString()};assert.equal(ownerExperimentalPriceForecast(early,t-1000).status,"WAIT_FOR_WINDOW");
 assert.equal(ownerExperimentalPriceForecast(early,now).status,"UNAVAILABLE");assert.match(ownerExperimentalPriceForecast(early,now).reason,/captured after/);
 const bads=[
 {...core,snapshot_status:"STALE"},{...core,snapshot_stale:true},
 {...core,snapshot_started_at:new Date(now-10001).toISOString()},
 {...core,snapshot_started_at:new Date(now+1000).toISOString()},
 {...core,candles:{...core.candles,source:"Kraken XBT/USD 1-minute OHLC"}},
 {...core,candles:{...core.candles,source:"Coinbase Exchange BTC-USD 1-minute candles (fallback)"}},
 {...core,candles:{...core.candles,series:core.candles.series.slice(1)}},
 {...core,candles:{...core.candles,series:[...core.candles.series,core.candles.series[0]]}},
 {...core,kalshi:{ok:false,market:core.kalshi.market}},
 {...core,kalshi:{...core.kalshi,market:{...core.kalshi.market,ticker:"NOT-BTC"}}},
 {...core,kalshi:{...core.kalshi,market:{...core.kalshi.market,floor_strike:null}}},
 ];
 for(const bad of bads){const r=ownerExperimentalPriceForecast(bad,now);assert.equal(r.status,"UNAVAILABLE");assert.equal(r.direction,null);assert.equal(r.estimated_model_confidence,null);}
 const previous={...core,kalshi:{...core.kalshi,market:{...core.kalshi.market,open_time:new Date(x.open-900000).toISOString(),close_time:new Date(x.close-900000).toISOString()}}};
 assert.equal(ownerExperimentalPriceForecast(previous,x.open-600000).status,"UNAVAILABLE");
 assert.equal(ownerExperimentalPriceForecast(core,x.close).status,"UNAVAILABLE");
});
test("display path skips strict comparator; no fetch/provider request or decision-engine integration",async()=>{
 const a=fixture(),input={market:{open_ts:a.open/1000,close_ts:a.close/1000,strike:a.core.kalshi.market.floor_strike},candles:a.core.candles.series,source:INDEPENDENT_PRICE_SOURCE};
 const direct=evaluateIndependentPrice(input),display=evaluateIndependentPrice({...input,includeStrict:false});
 assert.equal(direct.down_probability_estimate,display.down_probability_estimate);
 const src=await readFile(new URL("../src/owner-experimental-forecast.js",import.meta.url),"utf8"),idx=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
 assert.doesNotMatch(src,/\bfetch\(/);assert.match(idx,/ownerExperiment=isOwner&&!monitorAuth&&request.method==="GET"&&url.pathname==="\/api\/snapshot"/);assert.match(idx,/experimental_price_forecast:ownerExperimentalPriceForecast\(freshCore,Date.now\(\)\)/);
 assert.equal((idx.match(/ownerExperimentalPriceForecast\(/g)||[]).length,1);
});
