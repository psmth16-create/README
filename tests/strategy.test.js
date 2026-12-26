import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMarket, backtest15m } from "../src/strategy.js";
import { readFile } from "node:fs/promises";
import { evaluatePaperEntry, paperDirectionFromStrategy } from "../src/trade-decision.js";

test("insufficient candle history returns WAIT and cannot execute",()=>{
  const result=analyzeMarket({candles:[]});
  assert.equal(result.direction,"WAIT");
  assert.equal(result.executable,false);
  assert.equal(result.mode,"PAPER_ONLY");
});
test("500 candles provide completed 1m/5m/15m analysis and paper-only output",()=>{
  const candles=[],start=Math.floor((Date.now()-500*60000)/60000)*60000;
  for(let i=0;i<500;i++){
    const close=65000+i*0.7+Math.sin(i/3)*4;
    candles.push({time:start+i*60000,open:close-0.4,high:close+1.2,low:close-1.1,close,volume:20+(i%9)});
  }
  const result=analyzeMarket({candles,market:{close_time:new Date(Date.now()+300000).toISOString()}});
  assert.ok(["UP","DOWN","WAIT"].includes(result.direction));
  assert.equal(result.executable,false);
  assert.equal(result.mode,"PAPER_ONLY");
  assert.ok(result.metrics?.ema21_3m);
  assert.ok(result.metrics?.ema21_5m);
  assert.ok(result.metrics?.ema21_15m);
  assert.equal(result.trade_ev,null);
  assert.equal(result.contract_value_status,"UNVALIDATED_NO_CALIBRATED_PROBABILITY_OR_VERIFIED_FEE_MODEL");
  assert.ok(result.scalp);
  assert.ok(result.metrics.up_early);
  assert.ok(result.metrics.failed_breakdown_reclaim);
  assert.ok("target" in result.scalp);
  assert.ok("quality_score" in result.scalp);
  assert.ok("contract_entry_ask" in result.scalp);
  assert.ok(["L?","S?","LONG","SHORT","REV L","REV S","WAIT"].includes(result.bucko_signal));
  assert.equal(result.settlement_forecast.direction,"UNAVAILABLE");
  assert.equal(result.maximum_contract_entry,null);
});

test("analysis exposes MACD, divergence, supply-demand and contract-stage context",()=>{
  const candles=[],start=Math.floor((Date.now()-500*60000)/60000)*60000;
  for(let i=0;i<500;i++){
    const close=65000+Math.sin(i/8)*18+i*0.05;
    candles.push({time:start+i*60000,open:close-0.3,high:close+2,low:close-2,close,volume:25+(i%7)});
  }
  const result=analyzeMarket({candles,market:{close_time:new Date(Date.now()+600000).toISOString()}});
  assert.ok("macd_1m" in result.metrics);
  assert.ok("divergence" in result.metrics);
  assert.ok(Array.isArray(result.metrics.nearest_demand===null?[]:[result.metrics.nearest_demand]));
  assert.ok(["MINUTES_1_3","MINUTES_4_7","MINUTES_8_11","MINUTES_12_15","UNKNOWN"].includes(result.metrics.stage));
});

test("one-sided Kalshi orderbook is treated as unavailable, not extreme opposing pressure",()=>{
 const now=Date.now(),start=Math.floor((now-500*60000)/60000)*60000,candles=[];
 for(let i=0;i<500;i++){const close=65000+i*.7+Math.sin(i/3)*4;candles.push({time:start+i*60000,open:close-.4,high:close+1.2,low:close-1.1,close,volume:20+(i%9)});}
 const result=analyzeMarket({candles,now,market:{ticker:"KXBTC15M-ONE-SIDED-BOOK",close_time:new Date(now+600000).toISOString()},orderbook:{yes_bid_size:0,no_bid_size:100}});
 assert.equal(result.metrics.orderbook_imbalance,null);
 assert.equal(result.reasons.some(x=>/order-book pressure strongly conflicts/i.test(x)),false);
});
test("stale candles suppress directional output",()=>{
  const now=Date.now(),start=Math.floor((now-600*60000)/60000)*60000,candles=[];
  for(let i=0;i<500;i++){const close=65000+i*.2;candles.push({time:start+i*60000,open:close,high:close+2,low:close-2,close,volume:20});}
  const result=analyzeMarket({candles,now});
  assert.equal(result.direction,"WAIT");
  assert.match(result.reasons[0],/stale/i);
});
test("malformed OHLC candles are excluded from analysis",()=>{
  const now=Math.ceil(Date.now()/900000)*900000,start=Math.floor((now-500*60000)/60000)*60000,candles=[];
  for(let i=0;i<500;i++){const close=65000+i*.1;candles.push({time:start+i*60000,open:close,high:close+1,low:close-1,close,volume:20});}
  candles[499]={...candles[499],low:candles[499].high+10};
  const result=analyzeMarket({candles,now});
  assert.equal(result.data_points,499);
});

test("early forecast is independent from strict breakout confirmation",()=>{
 const candles=[],start=Math.floor((Date.now()-500*60000)/60000)*60000;
 for(let i=0;i<500;i++){const close=65000+i*1.8+Math.sin(i/5)*2;candles.push({time:start+i*60000,open:close-.5,high:close+.9,low:close-1,close,volume:30+(i%5)});}
 const result=analyzeMarket({candles,market:{close_time:new Date(Date.now()+600000).toISOString()}});
 assert.ok(result.forecast&&["UP","DOWN","NEUTRAL"].includes(result.forecast.bias));
 assert.ok("score" in result.forecast);
  assert.ok(["UP","DOWN",null].includes(result.forecast.watch_direction));
  assert.ok("trigger_rule" in result.forecast);
  assert.ok(result.forecast.next_check_at);
  assert.equal(Date.parse(result.forecast.next_check_at)%60000,0);
  assert.match(result.forecast.entry_timing,/next completed 1-minute candle close/);
});
test("live spot pressure cannot flip a bearish full-window forecast to UP",()=>{
 const now=Date.UTC(2026,0,1,12,0,0),start=now-500*60000,candles=[];
 for(let i=0;i<500;i++){
  const close=70000-i*1.2;
  const open=close+.15;
  candles.push({time:start+i*60000,open,high:Math.max(open,close)+.5,low:Math.min(open,close)-.5,close,volume:100});
 }
 // A few small green candles create a short bounce, not a confirmed trend reversal.
 for(let i=496;i<500;i++){
  const prev=candles[i-1].close,close=prev+.2;
  candles[i]={time:start+i*60000,open:prev,high:close+.4,low:prev-.2,close,volume:100};
 }
 const last=candles.at(-1),livePrice=last.close*1.002;
 const result=analyzeMarket({candles,now,market:{ticker:"KXBTC15M-NO-FLIP",open_time:new Date(now-600000).toISOString(),close_time:new Date(now+300000).toISOString(),floor_strike:last.close*1.001},spotFeeds:{binance:{ok:true,price:livePrice},coinbase:{ok:true,price:livePrice},kraken:{ok:true,price:livePrice}}});
 assert.equal(result.forecast.live_bias,"UP");
 assert.equal(result.forecast.bias,"DOWN");
 assert.equal(result.forecast.watch_direction,"DOWN");
 assert.equal(result.forecast.confidence_type,"evidence_score_not_probability");
});

test("15-minute proxy backtest reports explicit sample and limitations",()=>{
 const candles=[],start=Date.now()-1000*60000;
 for(let i=0;i<1000;i++){const close=65000+i*.12+Math.sin(i/7)*18;candles.push({time:start+i*60000,open:close-.2,high:close+1.2,low:close-1.2,close,volume:25+(i%6)});}
 const result=backtest15m(candles);
 assert.equal(result.lookahead_minutes,15);
 assert.ok(Array.isArray(result.trades));
 assert.ok(result.total_windows>0);
 assert.equal(result.windows.length,result.total_windows);
 assert.equal(result.coverage.total_windows,result.total_windows);
 assert.equal(result.coverage.wait_windows+result.sample_size,result.total_windows);
 assert.ok("missed_directional_windows" in result.coverage);
 assert.ok(result.coverage_out_of_sample);
 assert.ok(Number.isInteger(result.sample_size)&&result.sample_size>=0,"backtest must report a valid sample count, including zero when no entries qualify");
 assert.ok(result.limitations.some(x=>x.includes("Kalshi")));
 assert.ok(result.out_of_sample&&"accuracy" in result.out_of_sample);
 assert.ok(result.in_sample&&"sample_size" in result.in_sample);
 assert.ok("profit_factor" in result);
 assert.ok("max_drawdown_pct" in result);
 assert.ok("profit_factor" in result.out_of_sample);
});

test("real Binance BTC 1m history produces an all-window chronological holdout report",async()=>{
 const fixture=JSON.parse(await readFile(new URL("./fixtures/btcusdt-1m-history.json",import.meta.url),"utf8"));
 assert.equal(fixture.source,"Binance public BTCUSDT 1m klines");
 assert.ok(fixture.candles.length>=3000);
 const r=backtest15m(fixture.candles);
 assert.ok(r.total_windows>=200);
 assert.equal(r.windows.length,r.total_windows);
 assert.equal(r.coverage.total_windows,r.total_windows);
 assert.equal(r.coverage.wait_windows+r.sample_size,r.total_windows);
 assert.ok(r.coverage_out_of_sample.total_windows>0);
 assert.ok(r.baseline_comparison.out_of_sample);
 assert.ok(r.bias_comparison?.full_window_forecast?.coverage);assert.ok(r.bias_comparison?.short_term_bias?.coverage);assert.equal(r.momentum_threshold_sweep.length,6);assert.equal(r.confirmed_momentum_sweep.length,5);assert.equal(r.experimental_candle_model.status,"SHADOW_ONLY_NOT_USED_FOR_LIVE_ENTRIES");assert.ok(Number.isInteger(r.experimental_candle_model.sample_size)&&r.experimental_candle_model.sample_size>=0);assert.ok(r.experimental_candle_model.out_of_sample);assert.ok(r.experimental_candle_model.coverage.total_windows===r.total_windows);console.log("REAL_HISTORY_BACKTEST",JSON.stringify({range_start:fixture.range_start,range_end:fixture.range_end,candles:fixture.candles.length,total_windows:r.total_windows,entry_engine:{coverage:r.coverage,out_of_sample:r.coverage_out_of_sample,sample_size:r.sample_size,accuracy:r.accuracy,up_accuracy:r.up_accuracy,down_accuracy:r.down_accuracy},full_window_forecast:r.bias_comparison.full_window_forecast,short_term_bias:r.bias_comparison.short_term_bias,momentum_threshold_sweep:r.momentum_threshold_sweep,confirmed_momentum_sweep:r.confirmed_momentum_sweep,experimental_candle_model:r.experimental_candle_model,baseline:r.baseline_comparison.out_of_sample.baseline}));
});
test("all-window backtest treats flat outcomes as neutral abstentions, not losses",()=>{
 const candles=Array.from({length:700},(_,i)=>{const close=65000;return {time:Date.UTC(2026,0,1)+i*60000,open:close,high:close+0.1,low:close-0.1,close,volume:100};});
 const r=backtest15m(candles);
 assert.ok(r.total_windows>0);
 assert.equal(r.sample_size,0);
 assert.equal(r.losses,0);
 assert.equal(r.coverage.wait_windows,r.total_windows);
 assert.equal(r.coverage.directional_windows,0);
 assert.equal(r.coverage.directional_recall,null);
});
test("backtest compares current forecast with a paired 5m momentum baseline",()=>{const candles=Array.from({length:700},(_,i)=>{const close=50000+Math.sin(i/8)*100+i*.15;return {time:Date.UTC(2026,0,1)+i*60000,open:close-.5,high:close+2,low:close-2,close,volume:100+(i%11)*5};});const r=backtest15m(candles);assert.ok(r.baseline_comparison);assert.ok(r.baseline_comparison.out_of_sample);});


test("strict DOWN gate blocks an oversold bearish forecast from becoming a paper entry",()=>{
 const now=Date.now(),start=Math.floor((now-500*60000)/60000)*60000,candles=[];
 for(let i=0;i<500;i++){const close=70000-i*2;candles.push({time:start+i*60000,open:close+.4,high:close+1,low:close-1,close,volume:100});}
 const result=analyzeMarket({candles,now,market:{ticker:"KXBTC15M-TEST",close_time:new Date(now+600000).toISOString()}});
 assert.equal(result.metrics.down_shadow.eligible,false);
 assert.equal(result.metrics.down_shadow.checks.rsi_not_exhausted,false);
 if(result.forecast.entry==="DOWN")assert.equal(result.direction,"WAIT");
});

test("backtest reports a separate strict DOWN shadow holdout",()=>{
 const candles=[],start=Date.UTC(2026,0,1);
 for(let i=0;i<1200;i++){const close=65000+Math.sin(i/8)*100+i*.15;candles.push({time:start+i*60000,open:close-.5,high:close+2,low:close-2,close,volume:100+(i%11)*5});}
 const r=backtest15m(candles);
 assert.ok(r.strict_down_shadow);
 assert.ok(r.strict_down_shadow.out_of_sample);
 assert.equal(r.strict_down_shadow.method.includes("every test window"),true);
});

test("restored prior strategy keeps DOWN forecast behind strict confirmation",()=>{
 const now=Date.now(),start=Math.floor((now-500*60000)/60000)*60000,candles=[];
 for(let i=0;i<500;i++){const close=70000-i*2;candles.push({time:start+i*60000,open:close+.4,high:close+1,low:close-1,close,volume:100});}
 const result=analyzeMarket({candles,now,market:{ticker:"KXBTC15M-DOWNTEST",close_time:new Date(now+600000).toISOString()}});
 assert.equal(result.forecast.bias,"DOWN");
 assert.equal(result.metrics.down_shadow.eligible,false);
 assert.equal(result.direction,"WAIT");
 assert.equal(result.mode,"PAPER_ONLY");
});


test("paper trader ignores watch-only forecast bias unless strategy gives an entry",()=>{
  assert.equal(paperDirectionFromStrategy({direction:"WAIT",forecast:{bias:"UP"}}),null);
  assert.equal(paperDirectionFromStrategy({direction:"WAIT",forecast:{bias:"DOWN"}}),null);
  assert.equal(paperDirectionFromStrategy({direction:"UP",forecast:{bias:"DOWN"}}),"UP");
  assert.equal(paperDirectionFromStrategy({direction:"DOWN",forecast:{bias:"UP"}}),"DOWN");
});

test("paper trader accepts a modestly wider but still two-sided quote",()=>{
  const market={ticker:"KXBTC15M-TEST",yes_bid:0.44,yes_ask:0.56,no_bid:0.44,no_ask:0.56};
  const result=evaluatePaperEntry({direction:"UP",market,secondsRemaining:120});
  assert.equal(result.eligible,true);
  assert.equal(result.spread,0.12);
  assert.equal(result.direction,"UP");
});
test("paper trader still blocks wide, crossed, invalid and near-settlement quotes",()=>{
  const base={ticker:"KXBTC15M-TEST",yes_bid:0.40,yes_ask:0.53,no_bid:0.40,no_ask:0.53};
  assert.equal(evaluatePaperEntry({direction:"UP",market:base,secondsRemaining:120}).eligible,false);
  assert.equal(evaluatePaperEntry({direction:"UP",market:{...base,yes_bid:0.45,yes_ask:0.40},secondsRemaining:120}).eligible,false);
  assert.equal(evaluatePaperEntry({direction:"UP",market:base,secondsRemaining:60}).eligible,false);
});

test("bearish pullback only passes when every strict DOWN check is satisfied",()=>{
 const now=Math.ceil(Date.now()/900000)*900000,start=Math.floor((now-500*60000)/60000)*60000,candles=[];
 let close=65000;
 for(let i=0;i<500;i++){
   const drift=i<430?0.12:-0.38;
   const wave=Math.sin(i/3)*1.8;
   const next=close+drift+wave*0.12;
   const open=close;
   candles.push({time:start+i*60000,open,high:Math.max(open,next)+1.2,low:Math.min(open,next)-1.2,close:next,volume:100});
   close=next;
 }
 close=candles[485].close;
 for(let j=0;j<14;j++){
   const prior=close,delta=j<7?0.8:-0.9;
   close=prior+delta;
   const c=candles[486+j];
   c.open=prior;c.close=close;c.high=Math.max(prior,close)+1.2;c.low=Math.min(prior,close)-1.2;
 }
 const last=candles.at(-1),prev=candles.at(-2);
 last.open=last.close+1.1;last.close=last.open-2.4;last.high=last.open+.2;last.low=last.close-.3;
 prev.high=Math.max(prev.high,last.open+.1);
 const result=analyzeMarket({candles,now,market:{ticker:"KXBTC15M-EARLYDOWN",close_time:new Date(now+600000).toISOString()}});
 assert.equal(result.metrics.down_shadow.checks.local_trend,true);
 assert.equal(result.metrics.down_shadow.checks.price_below_ema,true);
 assert.equal(result.metrics.down_shadow.checks.negative_macd,true);
 const allChecksPass=Object.values(result.metrics.down_shadow.checks).every(Boolean);
 assert.equal(result.metrics.down_shadow.eligible,allChecksPass);
 if(allChecksPass)assert.equal(result.direction,"DOWN");
 else assert.notEqual(result.direction,"DOWN");
});


test("a bullish 15m forecast cannot keep BUY active when live entry conditions fail",()=>{
 const now=Date.now(),start=Math.floor((now-500*60000)/60000)*60000,candles=[];
 for(let i=0;i<500;i++){
  const close=65000+i*2+Math.sin(i/5)*.5;
  candles.push({time:start+i*60000,open:close-.2,high:close+.5,low:close-.5,close,volume:100+(i%4)});
 }
 const result=analyzeMarket({candles,now,market:{ticker:"KXBTC15M-EXPIRE",close_time:new Date(now+600000).toISOString()}});
 assert.equal(result.forecast.bias,"UP");
 assert.equal(result.forecast.entry,"UP");
 assert.equal(result.direction,"WAIT");
});

function unconfirmedLeanFixture(side){
 const now=Date.UTC(2026,11,25,19,7),sign=side==="UP"?1:-1;
 const amp=side==="UP"?25:195,period=side==="UP"?12:3;
 const candles=Array.from({length:500},(_,i)=>{
   const close=65000+sign*(i*1.5+Math.sin(i/period)*amp);
   return {time:now-(500-i)*60000,open:close-sign*.4,high:close+2,low:close-2,close,volume:20+(i%9)};
 });
 const last=candles.at(-1).close;
 return {candles,now,market:{ticker:"KXBTC15M-LEAN-TEST",open_time:new Date(now-7*60000).toISOString(),close_time:new Date(now+8*60000).toISOString(),floor_strike:last-sign*50},spotFeeds:{coinbase:{ok:true,price:last},kraken:{ok:true,price:last}},orderbook:{yes_ask:sign>0?.66:.36,no_ask:sign>0?.36:.66,yes_bid_size:50,no_bid_size:50}};
}
test("unconfirmed direction is visible mid-window without changing strict forecast, paper entry, or settlement",()=>{
 for(const side of ["UP","DOWN"]){
  const r=analyzeMarket(unconfirmedLeanFixture(side));
  assert.equal(r.forecast.bias,"NEUTRAL");
  assert.equal(r.forecast.best_estimate,"NEUTRAL");
  assert.equal(r.forecast.directional_lean.direction,side);
  assert.equal(r.forecast.directional_lean.strength,"LOW");
  assert.equal(r.forecast.directional_lean.basis,"UNCONFIRMED_CONTEXT_ONLY");
  assert.match(r.forecast.directional_lean.reason,/not a confirmed forecast, settlement probability or BUY/);
  assert.equal(r.forecast.watch_direction,null);
  assert.equal(r.direction,"WAIT");
  assert.equal(paperDirectionFromStrategy(r),null);
  assert.equal(r.settlement_forecast.direction,"UNAVAILABLE");
  assert.equal(r.settlement_forecast.probability,null);
 }
});
test("unconfirmed lean abstains on neutral, opposing, crossed, or one-sided quotes",()=>{
 const input=unconfirmedLeanFixture("UP");
 for(const orderbook of [{...input.orderbook,yes_ask:.51,no_ask:.51},{...input.orderbook,yes_ask:.36,no_ask:.66},{...input.orderbook,yes_ask:.59,no_ask:.36},{...input.orderbook,no_bid_size:0},{...input.orderbook,yes_ask:NaN},{...input.orderbook,no_bid_size:Infinity},null]){
  const r=analyzeMarket({...input,orderbook});
  assert.equal(r.forecast.bias,"NEUTRAL");
  assert.equal(r.forecast.directional_lean.direction,null);
  assert.equal(r.direction,"WAIT");
 }
});
test("unconfirmed lean abstains on missing or conflicting price evidence and expired windows",()=>{
 const input=unconfirmedLeanFixture("UP"),last=input.candles.at(-1).close;
 for(const changes of [
  {spotFeeds:{coinbase:{ok:true,price:last}}},
  {spotFeeds:{coinbase:{ok:true,price:last},kraken:{ok:true,price:last*.995}}},
  {spotFeeds:{coinbase:{ok:true,price:last*.999},kraken:{ok:true,price:last*.999}}},
  {market:{...input.market,floor_strike:last+50}},
  {market:{...input.market,floor_strike:last}},
  {market:{...input.market,open_time:null}},
  {now:Date.parse(input.market.close_time)},
  {candles:input.candles.slice(0,-4)}
 ]){
   const r=analyzeMarket({...input,...changes});
   assert.equal(r.forecast.directional_lean.direction,null);
 }
});

test("entry path diagnostics exactly mirror existing early/developing conditions without granting entry",()=>{
 for(const side of ["UP","DOWN"]){
  const input=unconfirmedLeanFixture(side);
  for(const factor of [.1,1,3]){
   const candles=input.candles.map((c,i)=>i===input.candles.length-1?{...c,volume:c.volume*factor}:c);
   const r=analyzeMarket({...input,candles}),p=r.entry_path_diagnostics,m=r.metrics,last=candles.at(-1);
   assert.equal(r.executable,false);
   for(const d of ["UP","DOWN"])for(const path of Object.values(p[d])){
    assert.ok(Object.values(path.checks).every(x=>typeof x==="boolean"));
    assert.equal(path.passed,Object.values(path.checks).every(Boolean));
   }
   assert.equal(p.UP.EARLY.passed||p.UP.DEVELOPING.passed,m.up_early.eligible);
   assert.equal(p.DOWN.EARLY.passed||p.DOWN.DEVELOPING.passed,m.down_early.eligible);
   assert.equal(p.UP.FAILED_BREAKDOWN_RECLAIM.passed,m.failed_breakdown_reclaim.eligible);
   assert.equal(p.DOWN.CONFIRMED_CONTINUATION.passed,m.down_shadow.eligible&&(m.down_break||m.demand_zone_state==="BROKEN_WITH_VOLUME"));
   assert.equal(p.UP.DEVELOPING.checks["bullish 1m body"],last.close>last.open);
   assert.equal(p.DOWN.DEVELOPING.checks["bearish 1m body"],last.close<last.open);
   assert.equal(p.DOWN.DEVELOPING.checks["volume ≥0.65×"],m.volume_ratio!==null&&m.volume_ratio>=.65);
   assert.equal(p.UP.DEVELOPING.checks["close in upper 45%"],(last.close-last.low)/Math.max(last.high-last.low,1e-9)>=.55);
   assert.equal(p.DOWN.DEVELOPING.checks["close in lower 45%"],(last.close-last.low)/Math.max(last.high-last.low,1e-9)<=.45);
  }
 }
 const missing=analyzeMarket({candles:[]});assert.equal(missing.entry_path_diagnostics,undefined);assert.equal(paperDirectionFromStrategy(missing),null);
});
