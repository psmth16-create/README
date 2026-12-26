import test from "node:test";
import assert from "node:assert/strict";
import {captureCheckpointQuote} from "../src/checkpoint-quote-attribution.js";
import {PaperDecisionTape,collectPaperTape,readPaperTape,readPaperTapeHealth} from "../src/paper-tape.js";
import {COINBASE_TRIAL_ID,COINBASE_TRADES_URL,captureTrialCandidate,captureTrialExit,ensureCoinbaseTrial,advanceCoinbaseTrial,claimCoinbaseTrial,attachCoinbaseResult,runCoinbaseTrial,parseCoinbaseFlow,trialDirection,scoreCoinbaseTrialContract,coinbaseTrialSummary,mergeTrialMonitorDays,coinbaseTrialMonitor,sanitizeCoinbaseTrialMonitor} from "../src/coinbase-flow-trial.js";
const MIN=60000,DAY=86400000,OPEN=Date.parse("2026-12-25T00:00:00Z"),ticker="KXBTC15M-26DEC251345-45",iso=t=>new Date(t).toISOString();
const SOURCE="Binance BTCUSDT 1-minute klines via api.binance.us";
function rows(decision,side="sell",count=62){
 return Array.from({length:count},(_,i)=>({trade_id:10000-i,time:iso(decision-500-i*1000),price:"80000.01000000",size:"0.01234567",side}));
}
test("documented maker inversion, numeric precision, strict complete contiguous trailing 60s and no future data",()=>{
 const now=OPEN+3*MIN+1000,up=parseCoinbaseFlow(rows(now),now),dn=parseCoinbaseFlow(rows(now,"buy"),now);
 assert.equal(up.status,"AVAILABLE");assert.equal(up.dollar_ratio,1);assert.equal(up.count_ratio,1);assert.equal(up.trade_count,60);
 assert.equal(dn.dollar_ratio,-1);assert.equal(dn.count_ratio,-1);
 assert.equal(parseCoinbaseFlow(rows(now,"sell",60),now).reason,"TRUNCATED_60S");
 assert.equal(parseCoinbaseFlow(rows(now-3000),now).reason,"STALE_TRADES");
 const a=rows(now);a[5].trade_id--;assert.equal(parseCoinbaseFlow(a,now).reason,"ID_OR_TIME_GAP");
 const b=rows(now);b[5].time=b[3].time;assert.equal(parseCoinbaseFlow(b,now).reason,"ID_OR_TIME_GAP");
 const c=rows(now);c[0].time=iso(now+1);assert.equal(parseCoinbaseFlow(c,now).reason,"INVALID_TRADES");
 const d=rows(now);d[3].size="1e100";assert.equal(parseCoinbaseFlow(d,now).reason,"INVALID_TRADES");
 assert.equal(trialDirection({flow3:.1,ema:"UP",trend5:"UP",rsi:52},{dollar_ratio:.1,count_ratio:.05}),"UP");
 assert.equal(trialDirection({flow3:-.1,ema:"DOWN",trend5:"DOWN",rsi:48},{dollar_ratio:-.1,count_ratio:-.05}),"DOWN");
 assert.equal(trialDirection({flow3:.1,ema:"UP",trend5:"UP",rsi:52},{dollar_ratio:.1,count_ratio:.049999}),null);
});
function fixture(open,h,bid=.40,ask=.42){
 const at=open+h*MIN,now=at+1000,market={ticker,open_time:iso(open),close_time:iso(open+15*MIN),floor_strike:80000};
 const orderbook={observed_at:now-400,yes_bids_top:[[bid,5]],yes_asks_top:[[ask,3]],no_bids_top:[[Number((1-ask).toFixed(4)),3]],no_asks_top:[[Number((1-bid).toFixed(4)),5]]};
 const snapshot={snapshot_started_at:iso(now-800),timestamp:iso(now-799),kalshi:{ok:true,market,orderbook},candles:{ok:true,source:SOURCE,latest_completed_at:iso(at),series:Array.from({length:3},(_,i)=>({time:at-(3-i)*MIN,close:80000+i,high:80001+i,low:79999+i,volume:10,quoteVolume:1000,takerQuoteVolume:650}))},signal:{direction:"WAIT",forecast:{bias:"NEUTRAL"},paper_entry:{eligible:false,direction:null,decision_at:now-200},metrics:{ema9_1m:80001,ema21_1m:80000,ema9_5m:80001,ema21_5m:80000,rsi_1m:60}}};
 const o={ticker,open,close:open+15*MIN,scoring_policy:"FRESH_BOOK_V1",scheduled_at:at,snapshot_started_at:now-800,snapshot_at:now-799,decision_at:now-200,observed_at:now};
 o.checkpoint_quote_v1=captureCheckpointQuote(snapshot,o);
 return {snapshot,o,now,c:captureTrialCandidate(snapshot,o)};
}
test("persistent one-shot reservation cap 96 UTC/day and 192 total, 48h expiry, no duplicate/retry or lost-denial recovery",()=>{
 const meta={},t=ensureCoinbaseTrial(meta,OPEN-1000,true);assert.equal(t.start,OPEN);assert.equal(t.end,OPEN+2*DAY);
 assert.equal(ensureCoinbaseTrial(meta,OPEN+2*DAY,true),t);
 for(let i=0;i<192;i++){
  const {o,c,now}=fixture(OPEN+i*15*MIN,3),x=claimCoinbaseTrial(t,o,c,now,true);
  assert.equal(x.status,"CLAIMED");assert.ok(t.day_claimed<=96);assert.ok(t.claimed<=192);
  assert.equal(claimCoinbaseTrial(t,o,c,now,true).claim,null);
  assert.equal(advanceCoinbaseTrial(t,{...x.claim,requested:true,stop:null,result:{version:1,status:"NO_SIGNAL",reason:"RULE_NOT_MET"}},now+1000),true);
  const r={ticker,open:o.open,close:o.close,coinbase_trial_status:"CLAIMED"};assert.equal(attachCoinbaseResult(t,r),true);
  assert.equal(claimCoinbaseTrial(t,o,c,now,true).claim,null);
 }
 assert.equal(t.claimed,192);assert.equal(t.confirmed_requests,192);assert.equal(t.day_claimed,96);
 const end=fixture(OPEN+2*DAY,3);assert.equal(claimCoinbaseTrial(t,end.o,end.c,end.now,true).claim,null);
 const reset=ensureCoinbaseTrial({},OPEN-1000,true),a=fixture(OPEN,3),claim=claimCoinbaseTrial(reset,a.o,a.c,a.now,true).claim;
 assert.ok(claim);advanceCoinbaseTrial(reset,null,a.now+MIN);assert.equal(reset.stopped,"UNRECOVERED_CLAIM");
 const next=fixture(OPEN+15*MIN,3);assert.equal(claimCoinbaseTrial(reset,next.o,next.c,next.now,true).status,"STOPPED");
 const deny=ensureCoinbaseTrial({},OPEN-1000,true),x=claimCoinbaseTrial(deny,a.o,a.c,a.now,true).claim;advanceCoinbaseTrial(deny,{...x,requested:true,stop:"PROVIDER_STOP_429",result:{version:1,status:"UNAVAILABLE",reason:"PROVIDER_HTTP_429"}},a.now+1000);
 assert.equal(deny.stopped,"PROVIDER_STOP_429");assert.equal(claimCoinbaseTrial(deny,next.o,next.c,next.now,true).claim,null);
 const disabled=ensureCoinbaseTrial({},OPEN-1000,true);assert.equal(claimCoinbaseTrial(disabled,a.o,a.c,a.now,false).status,"RUNNER_UNAVAILABLE");
});
test("one fixed GET only, denial/no redirects/no retry, fresh actual decision after response and bounded invalid/truncated coverage",async()=>{
 const {o,c,now}=fixture(OPEN,3),t=ensureCoinbaseTrial({},OPEN-1000,true),claim=claimCoinbaseTrial(t,o,c,now,true).claim;
 let clock=now+100,calls=0;
 const result=await runCoinbaseTrial(claim,async(url,init)=>{calls++;assert.equal(url,COINBASE_TRADES_URL);assert.equal(init.method,"GET");assert.equal(init.redirect,"manual");assert.equal(init.headers.Authorization,undefined);clock=now+500;return Response.json(rows(clock));},()=>clock);
 assert.equal(calls,1);assert.equal(result.result.status,"QUALIFIED");assert.equal(result.result.direction,"UP");assert.equal(result.result.entry_ask_ticks,4200);assert.equal(result.result.entry_fee_ticks,200);assert.equal(result.result.decision_at,now+500);
 assert.equal(result.result.coinbase_trade_count,60);assert.doesNotMatch(JSON.stringify(result.result),/trade_id|80000.01000000|0.01234567/);
 for(const code of [302,401,403,418,429,451]){
  calls=0;const denied=await runCoinbaseTrial(claim,async()=>{calls++;return new Response("",{status:code});},()=>now+100);
  assert.equal(calls,1);assert.equal(denied.stop,"PROVIDER_STOP_"+code);assert.equal(denied.requested,true);
 }
 calls=0;const late=await runCoinbaseTrial(claim,async()=>{calls++;return Response.json(rows(now));},()=>now+11000);assert.equal(calls,0);assert.equal(late.result.reason,"DISPATCH_TOO_LATE");
 clock=now+100;const stale=await runCoinbaseTrial(claim,async()=>{clock=now+11000;return Response.json(rows(clock));},()=>clock);assert.equal(stale.result.reason,"RESEARCH_DECISION_STALE");
 const truncated=await runCoinbaseTrial(claim,async()=>Response.json(rows(now,"sell",20)),()=>now+100);assert.equal(truncated.result.reason,"TRUNCATED_60S");
});
test("exact observed +5 exit only, aggregate two fee legs and 1c each sensitivity, no fabricated missing exits",async()=>{
 const {o,c,now}=fixture(OPEN,3),t=ensureCoinbaseTrial({},OPEN-1000,true),claim=claimCoinbaseTrial(t,o,c,now,true).claim;
 const x=await runCoinbaseTrial(claim,async()=>Response.json(rows(now)),()=>now+100);
 const e=fixture(OPEN,5,.55,.57),exit=captureTrialExit(e.snapshot,e.o);
 const r={ticker,open:OPEN,close:OPEN+15*MIN,official_status:"finalized",result:"DOWN",observations:[o],coinbase_trial_status:"CLAIMED",coinbase_trial_result:x.result,coinbase_trial_exit:exit};
 const b={};scoreCoinbaseTrialContract(b,r,t);let report=coinbaseTrialSummary([b],t,OPEN+DAY);
 assert.equal(report.finalized_observed_windows,1);assert.equal(report.qualified,1);assert.equal(report.completed,1);assert.equal(report.positive_net,1);
 assert.equal(report.total_estimated_entry_cost,.44);assert.equal(report.estimated_both_leg_fees,.04);assert.equal(report.hypothetical_net,.09);assert.ok(Math.abs(report.net_roi-.09/.44)<1e-12);
 assert.equal(report.slippage_1c_each_leg.hypothetical_net,.07);
 const missing={...r,coinbase_trial_exit:undefined},second={};scoreCoinbaseTrialContract(second,missing,t);report=coinbaseTrialSummary([second],t,OPEN+DAY);
 assert.equal(report.qualified,1);assert.equal(report.missing_exit,1);assert.equal(report.completed,0);assert.equal(report.net_roi,null);
 const invalid={...r,coinbase_trial_exit:{...exit,book_at:exit.decision_at+1}},bad={};scoreCoinbaseTrialContract(bad,invalid,t);assert.equal(coinbaseTrialSummary([bad],t,OPEN+DAY).exit_reasons.UNVERIFIED,1);
});
function storageEnv(){
 const map=new Map(),tasks=[],puts=[],ops=[];let queue=Promise.resolve();
 const storage={async get(k){ops.push("get:"+k);return structuredClone(map.get(k))},async put(k,v){puts.push(k);ops.push("put:"+k);map.set(k,structuredClone(v))},async delete(k){ops.push("delete:"+k);map.delete(k)},async list({prefix="",start="",end="\uffff",reverse=false,limit=1000}={}){ops.push("list:"+prefix);
  const keys=[...map.keys()].filter(k=>k.startsWith(prefix)&&k>=start&&k<end).sort();if(reverse)keys.reverse();return new Map(keys.slice(0,limit).map(k=>[k,structuredClone(map.get(k))]));
 },transaction(fn){const work=queue.then(()=>fn(storage));queue=work.catch(()=>{});return work;}};
 let tape=new PaperDecisionTape({storage,waitUntil:p=>tasks.push(p)});
 return {map,tasks,puts,ops,restart(){tape=new PaperDecisionTape({storage,waitUntil:p=>tasks.push(p)});},env:{PAPER_DECISION_TAPE:{idFromName:()=>0,get:()=>({fetch:(url,init)=>tape.fetch(new Request(url,init))})}}};
}
test("actual DO claim commits before background fetch; duplicate concurrent calls and next existing writes only, no network on baseline",async()=>{
 const actual=storageEnv(),baseline=storageEnv(),realNow=Date.now,realFetch=globalThis.fetch;let now=OPEN-1000,calls=0,release;
 Date.now=()=>now;
 globalThis.fetch=async(url)=>{assert.equal(url,COINBASE_TRADES_URL);calls++;assert.equal(actual.map.get("health").coinbase_flow_trial.claimed,1);return await new Promise(resolve=>{release=resolve;});};
 const evaluate=()=>({available:false}),collect=(e,s,scheduled,enabled,lookup=async()=>({}))=>collectPaperTape(e.env,s,lookup,now,scheduled,evaluate,enabled);
 const both=async(s,scheduled,lookup)=>{actual.puts.length=0;baseline.puts.length=0;actual.ops.length=0;baseline.ops.length=0;await collect(actual,s,scheduled,true,lookup);await collect(baseline,s,scheduled,false,lookup);assert.deepEqual(actual.puts,baseline.puts,"same existing storage puts");assert.deepEqual(actual.ops,baseline.ops,"same existing storage gets/lists/puts/deletes");};
 try{
  await both(null,Math.floor(now/MIN)*MIN);
  const a=fixture(OPEN,3);now=a.now;await both(a.snapshot,a.o.scheduled_at);
  assert.equal(calls,1);assert.equal(actual.tasks.length,1);assert.ok(release); // collect completed BEFORE response body released
  await Promise.all([collect(actual,a.snapshot,a.o.scheduled_at,true),collect(actual,a.snapshot,a.o.scheduled_at,true)]);assert.equal(calls,1);
  now+=300;release(Response.json(rows(now)));await Promise.all(actual.tasks);
  const four=fixture(OPEN,4);now=four.now;await both(four.snapshot,four.o.scheduled_at);
  const five=fixture(OPEN,5,.55,.57);now=five.now;await both(five.snapshot,five.o.scheduled_at);
  now=OPEN+15*MIN;await both(null,now,async()=>({market:{ticker,status:"finalized",result:"no"}}));
  const report=await readPaperTape(actual.env),trial=report.coinbase_flow_trial_v1;
  assert.equal(trial.reservations,1);assert.equal(trial.fetch_invocations_with_flushed_result,1);assert.equal(trial.completed,1);assert.equal(trial.hypothetical_net,.09);
  const health=await readPaperTapeHealth(actual.env),monitor=health.coinbase_trial_monitor;
  assert.equal(monitor.completeness,"LOWER_BOUND_PARTIAL_OWNER_BUCKETS_AUTHORITATIVE");assert.equal(monitor.reservations,1);assert.equal(monitor.estimated.completed,1);assert.equal(monitor.estimated.hypothetical_net,.09);
  assert.doesNotMatch(JSON.stringify(health),/coinbase_flow_trial_v1|coinbase_dollar_ratio/);
  const legacy=await readPaperTape(baseline.env);assert.equal(legacy.coinbase_flow_trial_v1.status,"NOT_STARTED");
 }finally{Date.now=realNow;globalThis.fetch=realFetch;}
});

test("DO restart after a reserved request loses memory and stops permanently instead of retrying a possible denial",async()=>{
 const e=storageEnv(),realNow=Date.now,realFetch=globalThis.fetch;let now=OPEN-1000,calls=0;Date.now=()=>now;
 globalThis.fetch=async()=>{calls++;return new Response("",{status:429});};
 const evaluate=()=>({available:false}),collect=(s,scheduled)=>collectPaperTape(e.env,s,async()=>({}),now,scheduled,evaluate,true);
 try{
  await collect(null,Math.floor(now/MIN)*MIN);
  const a=fixture(OPEN,3);now=a.now;await collect(a.snapshot,a.o.scheduled_at);await Promise.all(e.tasks);assert.equal(calls,1);
  e.restart();const four=fixture(OPEN,4);now=four.now;await collect(four.snapshot,four.o.scheduled_at);
  assert.equal((await readPaperTape(e.env)).coinbase_flow_trial_v1.stop_reason,"UNRECOVERED_CLAIM");
  const next=fixture(OPEN+15*MIN,3);now=next.now;await collect(next.snapshot,next.o.scheduled_at);assert.equal(calls,1);
 }finally{Date.now=realNow;globalThis.fetch=realFetch;}
});

test("shifted one-cent prices recompute each fee and exclude impossible stressed pairs only",async()=>{
 const {o,c,now}=fixture(OPEN,3,.15,.17),t=ensureCoinbaseTrial({},OPEN-1000,true),claim=claimCoinbaseTrial(t,o,c,now,true).claim;
 const x=await runCoinbaseTrial(claim,async()=>Response.json(rows(now)),()=>now+100);
 const e=fixture(OPEN,5,.50,.52),r={ticker,open:OPEN,close:OPEN+15*MIN,official_status:"finalized",result:"UP",observations:[o],coinbase_trial_status:"CLAIMED",coinbase_trial_result:x.result,coinbase_trial_exit:captureTrialExit(e.snapshot,e.o)};
 const b={};scoreCoinbaseTrialContract(b,r,t);const s=coinbaseTrialSummary([b],t,OPEN+DAY);
 assert.equal(s.hypothetical_net,.3);assert.equal(s.slippage_1c_each_leg.completed,1);assert.equal(s.slippage_1c_each_leg.estimated_both_leg_fees,.04);assert.equal(s.slippage_1c_each_leg.hypothetical_net,.27);
 const impossible=fixture(OPEN,5,.01,.03),bad={};scoreCoinbaseTrialContract(bad,{...r,coinbase_trial_exit:captureTrialExit(impossible.snapshot,impossible.o)},t);
 const z=coinbaseTrialSummary([bad],t,OPEN+DAY);assert.equal(z.completed,1);assert.equal(z.slippage_1c_each_leg.completed,0);assert.equal(z.slippage_1c_each_leg.impossible,1);assert.equal(z.slippage_1c_each_leg.net_roi,null);
});
test("out-of-order older finalization copies authoritative day totals only on next existing health write",async()=>{
 const e=storageEnv(),realNow=Date.now,realFetch=globalThis.fetch;let now=OPEN-1000;Date.now=()=>now;
 globalThis.fetch=async()=>{throw Error("No request permitted in this fixture");};
 const evaluate=()=>({available:false}),collect=(s,scheduled,lookup=async()=>({}))=>collectPaperTape(e.env,s,lookup,now,scheduled,evaluate,true);
 try{
  await collect(null,Math.floor(now/MIN)*MIN);
  const a=fixture(OPEN,1);now=a.now;await collect(a.snapshot,a.o.scheduled_at);
  const b=fixture(OPEN+15*MIN,1);b.snapshot.kalshi.market.ticker="KXBTC15M-26DEC251400-00";now=b.now;
  await collect(b.snapshot,b.o.scheduled_at,async(t)=>({market:{ticker:t,status:"determined",result:"yes"}}));
  now=OPEN+30*MIN;
  await collect(null,now,async(t)=>({market:{ticker:t,status:t===ticker?"determined":"finalized",result:"yes"}}));
  let health=await readPaperTapeHealth(e.env);assert.equal(health.coinbase_trial_monitor.finalized,1);
  now+=5*MIN;e.puts.length=0;await collect(null,now,async(t)=>({market:{ticker:t,status:"finalized",result:"no"}}));
  assert.equal(e.puts.filter(k=>k==="health").length,1); // collect only; older resolve did not add a health write
  assert.equal((await readPaperTape(e.env)).coinbase_flow_trial_v1.finalized_observed_windows,2);
  assert.equal((await readPaperTapeHealth(e.env)).coinbase_trial_monitor.finalized,1);
  now+=MIN;e.puts.length=0;await collect(null,now);assert.equal(e.puts.filter(k=>k==="health").length,1);
  health=await readPaperTapeHealth(e.env);assert.equal(health.coinbase_trial_monitor.finalized,2);assert.equal(health.coinbase_trial_monitor.completeness,"LOWER_BOUND_PARTIAL_OWNER_BUCKETS_AUTHORITATIVE");
  const trial=e.map.get("health").coinbase_flow_trial,days=e.map.get("health").coinbase_trial_monitor_days,key=Object.keys(days)[0],old=structuredClone(days[key]);old.finalized=1;
  mergeTrialMonitorDays(days,{[key]:old},trial);assert.equal(days[key].finalized,2); // no downgrade or double count
  const checked=coinbaseTrialMonitor(trial,days,now);assert.equal(checked.finalized,2);assert.equal(sanitizeCoinbaseTrialMonitor({...checked,reservations:193}),null);assert.equal(sanitizeCoinbaseTrialMonitor({...checked,raw_private:"DO NOT EXPOSE"})?.raw_private,undefined);
 }finally{Date.now=realNow;globalThis.fetch=realFetch;}
});
