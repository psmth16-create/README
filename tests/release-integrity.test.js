import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {tapeObservation} from "../src/paper-tape.js";
import {activeQuarter,bookEntry,bookQuote,finalResult} from "../src/market-integrity.js";
import {analyzeMarket,macd} from "../src/strategy.js";
import {indicatorSample,recordIndicators,indicatorSummary} from "../src/indicator-health.js";
import {classifyIndicators} from "../scripts/health-status.mjs";
import {newHorizonBucket,scoreHorizonContract,horizonSummary,horizonCapture} from "../src/tape-horizons.js";
const open=Date.parse("2026-12-25T23:45:00Z"),now=open+180000;
const m={ticker:"KXBTC15M-TEST-001",open_time:new Date(open).toISOString(),close_time:new Date(open+900000).toISOString(),floor_strike:100,yes_bid:.6,yes_ask:.68};
const book={observed_at:now-500,yes_bids_top:[[.41,7]],yes_asks_top:[[.44,2]],no_bids_top:[[.56,2]],no_asks_top:[[.59,7]]};
const args={market:m,now,startedAt:now-1000,direction:"UP",orderbook:book};
test("real complementary book sets paper ask, depth, cap and decision time independent of listing",()=>{
 const fractional={...book,yes_asks_top:[[.442,2]],no_bids_top:[[.558,2]]};
 assert.equal(bookEntry({...args,orderbook:fractional}).unit_cost,.462);
 const up=bookEntry(args),down=bookEntry({...args,direction:"DOWN"});
 assert.deepEqual([up.eligible,up.ask,up.bid,up.ask_depth,up.max_ask,up.decision_at,up.review_at],[true,.44,.41,2,.53,now,now+60000]);
 assert.deepEqual([down.eligible,down.ask,down.bid,down.ask_depth,down.max_ask],[true,.59,.56,7,.68]);
 const snapshot={snapshot_started_at:new Date(now-1000).toISOString(),timestamp:new Date(now-1000).toISOString(),kalshi:{ok:true,market:m,orderbook:book},signal:{direction:"UP",forecast:{bias:"UP"},paper_entry:up}};
 assert.equal(tapeObservation(snapshot,now+100).decision_at,now);
 assert.equal(tapeObservation({...snapshot,snapshot_stale:true},now+100),null);
 assert.equal(tapeObservation(snapshot,now+100).quote_eligible,true);
 for(const orderbook of [null,{}, {...book,no_bids_top:[]},{...book,no_bids_top:[[.55,2]]},{...book,yes_asks_top:[[.44,.99]]},{...book,yes_bids_top:[[.45,3]]},{...book,yes_asks_top:[[.44,8]]}]){
  assert.equal(bookQuote(orderbook,"UP"),null);assert.equal(bookEntry({...args,orderbook}).eligible,false);
 }
 for(const change of [{direction:"WAIT"},{now:open+840000,startedAt:open+839000},{startedAt:now-10001},{startedAt:now+1},{market:{...m,floor_strike:null}},{blockedReason:"Conflict"}])assert.equal(bookEntry({...args,...change}).eligible,false);
});
test("all four quarter-hours roll at the boundary and only exact finalized ticker settles",()=>{
 for(let i=0;i<4;i++){
  const start=open+i*900000,market={...m,open_time:new Date(start).toISOString(),close_time:new Date(start+900000).toISOString()};
  for(const dt of [-1,0,899999,900000])assert.equal(activeQuarter(market,start+dt),dt>=0&&dt<900000);
 }
 for(const status of ["active","determined","disputed","amended","settled",undefined])assert.equal(finalResult({...m,status,result:"yes"},m.ticker),null);
 for(const result of ["yes","no","void"]){
  assert.equal(finalResult({...m,status:"finalized",result},m.ticker),result);
  assert.equal(finalResult({...m,status:"finalized",result},"KXBTC15M-DIFFERENT"),null);
 }
});
test("late cohorts never treat earlier deployment rows as misses or retroactive buys",()=>{
 const old=newHorizonBucket();delete old.horizons[8];delete old.horizons[10];old.settled=1;
 const current={result:"UP",open,official_status:"finalized",horizon_observations:{}};
 const at=open+8*60000;
 current.horizon_observations[8]=horizonCapture({open,scheduled_at:at,snapshot_started_at:at,snapshot_at:at,decision_at:at+400,observed_at:at+500,forecast:"DOWN",strategy:"UP",quote_eligible:true,eligible:true,quote:{ask:.51,estimated_fee:.02,source:"NORMALIZED_ORDER_BOOK"}});
 current.horizon_observations[10]=horizonCapture({open,scheduled_at:open+600000,snapshot_started_at:open+659000,snapshot_at:open+659000,decision_at:open+660000,observed_at:open+660000});
 scoreHorizonContract(old,current,{lateStart:open});
 const [seven,five]=horizonSummary([old],open-900000,now,open,open).horizons.slice(-2);
 assert.equal(seven.finalized_binary_contracts,1);assert.equal(seven.forecast.incorrect,1);assert.equal(seven.hypothetical_entry.net_after_estimated_cost,.47);
 assert.equal(five.late,1);assert.equal(five.missing,0);assert.equal(five.forecast.accuracy,null);
});
test("scheduled counters distinguish rare, missing, conflicting and neutral inputs and flag a zero per side",()=>{
 const meta={};
 for(let i=1;i<=200;i++){
  recordIndicators(meta,{ema1:"up",retest_research:i===1?"conflict":"neutral",strict_down:i===1?"down":"neutral"},now);
  if(i===199)assert.ok(!indicatorSummary(meta.indicators).flags.includes("ema1_ZERO_DOWN"));
 }
 const a=indicatorSummary(meta.indicators);
 assert.ok(a.flags.includes("ema1_ZERO_DOWN"));assert.ok(a.flags.includes("macd_MISSING"));
 assert.ok(!a.flags.some(x=>/^(strict_down|retest_research)/.test(x)));assert.equal(a.counts.retest_research.neutral,199);
 assert.equal(classifyIndicators(a,now).status,"WARN");
 assert.equal(classifyIndicators({...a,counts:{}},now).status,"FAIL");
 assert.equal(classifyIndicators({...a,flags:[]},now+180000).status,"WARN");
 for(let i=0;i<1441;i++)recordIndicators(meta,{},now+i);
 assert.ok(indicatorSummary(meta.indicators).samples<=1440);
});
test("archived completed windows actually exercise both directions and missing input for each directional family",()=>{
 const cs=JSON.parse(readFileSync(new URL("./fixtures/btcusdt-1m-history.json",import.meta.url))).candles;
 const counts={};
 for(let i=330;i<cs.length-1;i+=15){
  const t=cs[i].time+60000,window=cs.slice(Math.max(0,i-359),i+1);
  const d=indicatorSample(analyzeMarket({candles:window,now:t,market:{...m,open_time:new Date(t-180000).toISOString(),close_time:new Date(t+720000).toISOString()}}));
  for(const [k,v] of Object.entries(d))(counts[k]??=new Set()).add(v);
 }
 for(const k of ["ema1","ema3","ema5","ema15","macd","rsi1","rsi5","roc3","roc5","fakeout","breakout","sweep","supply_demand","early","retest_research","divergence_research"]){
  assert.ok(counts[k].has("up")&&counts[k].has("down"),k);
  assert.equal(indicatorSample({})[k],null);
 }
 for(const k of ["breakout","sweep","supply_demand","early","fakeout","divergence_research","retest_research","strict_down","reclaim"])assert.ok(counts[k].has("neutral"),k);
 assert.ok(counts.strict_down.has("down")&&counts.reclaim.has("up"));
 for(const v of [-1,0,1]){
  const expected=v>0?"up":v<0?"down":"neutral",metrics={orderbook_imbalance:v*.5,spot_feed_check_enabled:true,healthy_spot_feeds:2,spot_spread_pct:.1,rsi_1m:50+v,rsi_5m:50+v,macd_1m:{histogram:v}};
  for(const t of [1,3,5,15]){metrics["ema9_"+t+"m"]=100+v;metrics["ema21_"+t+"m"]=100;}
  const d=indicatorSample({metrics,forecast:{roc_3m_pct:v,roc_5m_pct:v,live_move_pct:v}});
  for(const k of ["ema1","ema3","ema5","ema15","rsi1","rsi5","macd","roc3","roc5","book","feeds"])assert.equal(d[k],expected);
 }
});
test("one-pass MACD preserves every prefix calculation including seed and warmup",()=>{
 const xs=Array.from({length:365},(_,i)=>50000+i+Math.sin(i)*100);
 const ema=(a,n)=>{let v=a.slice(0,n).reduce((x,y)=>x+y,0)/n,k=2/(n+1);for(let i=n;i<a.length;i++)v=a[i]*k+v*(1-k);return v;};
 assert.equal(macd(xs.slice(0,34)),null);
 for(const n of [35,36,90,330,359,360,365]){
  const line=xs.slice(25,n).map((_,i)=>ema(xs.slice(0,26+i),12)-ema(xs.slice(0,26+i),26)),signal=ema(line,9);
  assert.deepEqual(macd(xs.slice(0,n)),{line:line.at(-1),signal,histogram:line.at(-1)-signal});
 }
});
