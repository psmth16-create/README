import test from "node:test";
import assert from "node:assert/strict";
import {captureResearchFeatures} from "../src/tape-features.js";
import {tapeObservation} from "../src/paper-tape.js";
import {ownerIndicatorView} from "../src/owner-indicator-view.js";
import {INDICATOR_KEYS,indicatorSample} from "../src/indicator-health.js";
import {sanitizeIndicatorStates} from "../src/indicator-outcomes.js";
import {sanitizeResearchFeatures} from "../src/tape-features.js";
import {bookEntry} from "../src/market-integrity.js";
const MIN=60000,open=Date.parse("2026-12-25T20:00:00Z"),now=open+2*MIN+5000,decision=now-500,start=now-3000,cutoff=open+2*MIN;
const iso=t=>new Date(t).toISOString();
function fixture(side="WAIT"){
 const market={ticker:"KXBTC15M-26DEC252015-15",open_time:iso(open),close_time:iso(open+15*MIN),floor_strike:"80000",yes_bid:.9,yes_ask:.95,no_bid:.05,no_ask:.10};
 const orderbook={observed_at:now-1000,yes_bids_top:[[.4,3],[.39,6]],no_bids_top:[[.56,2],[.55,4]],yes_asks_top:[[.44,2],[.45,4]],no_asks_top:[[.6,3],[.61,6]]};
 const series=Array.from({length:21},(_,i)=>({time:cutoff-(21-i)*MIN,open:80000+i*10,close:80000+i*10,high:80001+i*10,low:79999+i*10,volume:i===20?20:10}));
 return {snapshot_started_at:iso(start),timestamp:iso(start+1),kalshi:{ok:true,market,orderbook},coinbase:{ok:true,price:80010,observed_at:iso(start+500)},kraken:{ok:true,price:80030,observed_at:iso(start+600)},binance:{ok:false},candles:{ok:true,forecast_ready:true,latest_completed_at:iso(cutoff),series},signal:{direction:side,forecast:{bias:"UP",score:5},paper_entry:bookEntry({direction:side,market,orderbook,now:decision,startedAt:start}),metrics:{price:80200}}};
}
test("pre-cutoff features capture both normalized sides even when WAIT; listing/fee not used, no raw data",()=>{
 const s=fixture(),o=tapeObservation(s,now,open+2*MIN);
 assert.equal(o.eligible,false);assert.equal(o.quote,null);assert.equal(o.forecast,"UP");
 const f=o.research_features_v1;assert.equal(f.version,1);assert.equal(f.book.at,now-1000);
 assert.equal(f.book.up_mid,.42);assert.equal(f.book.down_mid,.58);assert.equal(f.book.up_spread,.04);assert.equal(f.book.down_spread,.04);
 assert.deepEqual([f.book.up_bid_depth,f.book.up_ask_depth,f.book.down_bid_depth,f.book.down_ask_depth],[3,2,2,3]);
 assert.equal(f.book.up_top_depth,9);assert.equal(f.book.down_top_depth,6);assert.equal(f.book.top_depth_imbalance,.2);
 assert.equal(f.spot.count,2);assert.equal(f.spot.live_strike_bps,2.5);assert.equal(f.spot.binance_at,null);
 assert.equal(f.candle.at,cutoff);assert.equal(f.candle.candle_strike_bps,25);assert.equal(f.candle.volume_ratio20,2);assert.ok(f.candle.roc3_bps>0&&f.candle.roc5_bps>0&&f.candle.atr14_sma_bps>0);
 const a=fixture("UP"),b=tapeObservation(a,now,open+2*MIN);assert.equal(b.eligible,true);
 a.signal.paper_entry.fee=99;const c=tapeObservation(a,now,open+2*MIN);
 assert.equal(c.eligible,false);assert.equal(c.forecast,b.forecast);assert.deepEqual(c.research_features_v1,b.research_features_v1);
 assert.ok(JSON.stringify(f).length<1000);assert.doesNotMatch(JSON.stringify(f),/fee|series|yes_bids|ticker|orderbook|reason|\bask":/);
});
test("missing, delayed, future, partial and fractional observations stay explicit, never create an entry",()=>{
 const s=fixture("UP");
 s.kalshi.orderbook.yes_bids_top=[[.4,.3]];s.kalshi.orderbook.no_asks_top=[[.6,.3]];
 s.kalshi.orderbook.no_bids_top=[[.56,.2]];s.kalshi.orderbook.yes_asks_top=[[.44,.2]];
 s.signal.paper_entry=bookEntry({direction:"UP",market:s.kalshi.market,orderbook:s.kalshi.orderbook,now:decision,startedAt:start});
 const o=tapeObservation(s,now,open+2*MIN);assert.equal(o.eligible,false);assert.equal(o.research_features_v1.book.up_bid_depth,.3);
 for(const at of [undefined,start-1,decision+1,now-10001]){
  s.kalshi.orderbook.observed_at=at;assert.equal(captureResearchFeatures(s,now).book,null);
 }
 const bad=fixture();bad.kalshi.orderbook.no_bids_top=[[.5,2]];assert.equal(captureResearchFeatures(bad,now).book,null);
 bad.kraken.observed_at=iso(decision+1);bad.binance={ok:true,price:80020,source:"completed candle fallback",observed_at:iso(start+500)};
 const q=captureResearchFeatures(bad,now);assert.equal(q.spot.count,1);assert.equal(q.spot.live_strike_bps,null);assert.equal(q.spot.live_spread_bps,null);assert.equal(q.spot.kraken_at,null);
 const missing=fixture();delete missing.kalshi.market.floor_strike;missing.candles.series.splice(-3,1);
 const x=captureResearchFeatures(missing,now);assert.equal(x.spot.live_strike_bps,null);assert.equal(x.candle.candle_strike_bps,null);assert.equal(x.candle.roc3_bps,null);assert.equal(x.candle.volume_ratio20,null);
 const partial=fixture();partial.candles.series.push({time:cutoff,close:1,high:1,low:1,volume:1000000});
 assert.deepEqual(captureResearchFeatures(partial,now).candle,captureResearchFeatures(fixture(),now).candle);
 partial.candles.latest_completed_at=iso(cutoff+MIN);assert.equal(captureResearchFeatures(partial,now).candle,null);
 const stale=fixture();stale.snapshot_started_at=iso(now-10001);assert.equal(captureResearchFeatures(stale,now),null);
});

test("owner live indicator view uses the exact whitelisted source-valid outcome states without storage",()=>{
 const s=fixture();s.snapshot_status="LIVE";s.signal.metrics={...s.signal.metrics,ema9_1m:10,ema21_1m:9,rsi_1m:45,rsi_5m:50,macd_1m:{histogram:2},up_break:true,down_break:true,volume_ratio:2,atr_1m:5,orderbook_imbalance:.2,spot_feed_check_enabled:true,healthy_spot_feeds:2,spot_spread_pct:.01};s.signal.forecast={...s.signal.forecast,roc_3m_pct:1,roc_5m_pct:-1,live_move_pct:-1};
 const v=ownerIndicatorView(s,now),features=sanitizeResearchFeatures(captureResearchFeatures(s,now),{start,decision,observed:now});assert.equal(v.status,"AVAILABLE");assert.deepEqual(Object.keys(v.states),INDICATOR_KEYS);assert.deepEqual(v.states,sanitizeIndicatorStates(indicatorSample(s.signal),features));assert.equal(v.states.ema1,"up");assert.equal(v.states.rsi1,"down");assert.equal(v.states.rsi5,"neutral");assert.equal(v.states.breakout,"conflict");assert.equal(v.states.volume,"neutral");assert.equal(v.states.atr,"neutral");
 const bad=structuredClone(s);bad.kalshi.orderbook.observed_at=decision+1;bad.candles.latest_completed_at=iso(cutoff+MIN);const b=ownerIndicatorView(bad,now);assert.equal(b.states.book,null);assert.equal(b.states.ema1,null);assert.equal(b.states.volume,null);
 for(const x of [{...s,snapshot_status:"STALE"},{...s,snapshot_stale:true},{...s,snapshot_started_at:iso(now-11000)}]){const v=ownerIndicatorView(x,now);assert.equal(v.status,"UNAVAILABLE");assert.ok(Object.values(v.states).every(x=>x===null));}
});
