import test from "node:test";
import assert from "node:assert/strict";
import {PaperDecisionTape,tapeObservation,tapeFailure,collectPaperTape,readPaperTape,readPaperTapeHealth,windowAudit,sanitizeWindowAudit} from "../src/paper-tape.js";
import {bookEntry} from "../src/market-integrity.js";
import {horizonCapture} from "../src/tape-horizons.js";
import worker from "../src/index.js";
const MIN=60000,ticker="KXBTC15M-26DEC251345-45";
const makeSnapshot=(time,open,direction="UP",forecast="DOWN")=>{
 const market={ticker,open_time:new Date(open).toISOString(),close_time:new Date(open+15*MIN).toISOString(),yes_bid:"0.41",yes_ask:"0.42",no_bid:"0.58",no_ask:"0.59",floor_strike:87500};
 const orderbook={observed_at:time,yes_bids_top:[[.41,4]],no_bids_top:[[.58,4]],yes_asks_top:[[.42,4]],no_asks_top:[[.59,4]]};
 return {snapshot_started_at:new Date(time).toISOString(),timestamp:new Date(time).toISOString(),kalshi:{ok:true,market,orderbook},candles:{source:"Binance BTCUSDT 1-minute klines"},signal:{direction,forecast:{bias:forecast,score:5,short_term_bias:"UP",reason:"15m evidence"},paper_entry:bookEntry({direction,market,orderbook,now:time,startedAt:time}),reasons:["Completed candles"],metrics:{price:87600}}};
};
function envFor(){
 const map=new Map(),storage={async get(k){return structuredClone(map.get(k))},async put(k,v){map.set(k,structuredClone(v))},async delete(k){map.delete(k)},async transaction(fn){return fn(storage)},async list({prefix="",start="",end="\uffff",reverse=false,limit=1000}={}){
  const keys=[...map.keys()].filter(k=>k.startsWith(prefix)&&k>=start&&k<end).sort();if(reverse)keys.reverse();return new Map(keys.slice(0,limit).map(k=>[k,structuredClone(map.get(k))]));
 }};
 const tape=new PaperDecisionTape({storage});
 return {map,env:{PAPER_DECISION_TAPE:{idFromName:n=>n,get:()=>({fetch:(url,init)=>tape.fetch(new Request(url,init))})}}};
}
test("real snapshot shape: forecast separate from eligible BUY, actual dashboard watch priority, expired/absent quotes fail closed",()=>{
 const open=Math.floor(Date.now()/(15*MIN))*(15*MIN),now=open+3*MIN,s=makeSnapshot(now,open);
 const o=tapeObservation(s,now);assert.equal(o.forecast,"DOWN");assert.equal(o.decision,"BUY UP");assert.equal(o.quote_eligible,true);assert.equal(o.quote.ask,.42);assert.equal(o.quote.estimated_fee,.02);assert.equal(o.close,open+15*MIN);
 let w=makeSnapshot(now,open,"WAIT");w.signal.forecast.short_term_bias=null;assert.equal(tapeObservation(w,now).decision,"WATCH DOWN");
 w.signal.market_flip={status:"WATCH",watch_direction:"UP"};assert.equal(tapeObservation(w,now).decision,"WATCH UP");
 s.signal.paper_entry.ask=null;assert.equal(tapeObservation(s,now).quote_eligible,false);
 assert.equal(tapeObservation(s,open+15*MIN),null);assert.equal(tapeObservation({},now),null);
 const stale=makeSnapshot(now,open);assert.equal(tapeObservation(stale,now+MIN+1),null);assert.equal(tapeObservation(stale,now-1),null);
 const mismatch=makeSnapshot(now,open);mismatch.signal.paper_entry.ask=.43;assert.equal(tapeObservation(mismatch,now).quote_eligible,false);
});
test("independent DO records minute once, settles by exact official ticker, counts first eligible quote once and preserves forecast accuracy",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Math.floor(realNow()/(15*MIN))*15*MIN;
 const open=now;Date.now=()=>now;
 try{
  const lookup=async()=>{throw Error("no lookup before close")};
  let s=makeSnapshot(now,open);
  assert.equal((await collectPaperTape(env,s,lookup)).ok,true);
  assert.equal((await collectPaperTape(env,makeSnapshot(now,open,"DOWN"),lookup)).ok,true);
  now+=MIN;assert.equal((await collectPaperTape(env,makeSnapshot(now,open,"DOWN","UP"),lookup)).ok,true);
  now+=14*MIN;
  await collectPaperTape(env,null,async()=>({market:{ticker:"WRONG",status:"finalized",result:"yes"}}));
  let r=await readPaperTape(env);assert.equal(r.summary.pending_contracts,1);assert.equal(r.summary.first_quote_eligible_buy_per_contract.hypothetical_net,null);
  for(const status of ["determined","disputed","amended"]){
   now+=5*MIN;
   await collectPaperTape(env,null,async()=>({market:{ticker,status,result:"yes"}}));
   const interim=await readPaperTape(env);assert.equal(interim.summary.pending_contracts,1);assert.equal(interim.summary.first_quote_eligible_buy_per_contract.hypothetical_net,null);
  }
  now+=5*MIN;
  await collectPaperTape(env,null,async()=>({market:{ticker,status:"finalized",result:"no"}}));
  r=await readPaperTape(env);
  assert.equal(r.summary.settled_contracts,1);assert.equal(r.summary.forecast_minutes.correct,1);assert.equal(r.summary.forecast_minutes.wrong,1);
  assert.equal(r.summary.first_forecast_per_contract.correct,1);assert.equal(r.summary.first_quote_eligible_buy_per_contract.wrong,1);
  assert.equal(r.summary.first_quote_eligible_buy_per_contract.hypothetical_net,-.44);assert.equal(r.summary.quote_eligible_minutes,2);
  assert.equal(r.recent_contracts[0].observations.length,2);assert.equal(r.recent_contracts[0].first_quote_eligible_buy.correct,false);
  assert.equal(r.gap_minutes,5);assert.equal(r.recent_contracts[0].official_status,"finalized");assert.equal([...map.keys()].filter(k=>k.startsWith("p:")).length,0);
 }finally{Date.now=realNow;}
});
test("retention prunes contracts and pending keys; unavailable storage cannot invent outcomes",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Math.floor(realNow()/(15*MIN))*15*MIN,open=now;Date.now=()=>now;
 try{
  await collectPaperTape(env,makeSnapshot(now,open),async()=>({}));
  assert.equal(map.size,3);now+=4*86400000;await collectPaperTape(env,null,async()=>({}));
  assert.equal((await readPaperTape(env)).summary.contracts,0);assert.equal([...map.keys()].filter(k=>k.startsWith("p:")).length,0);
  assert.equal((await collectPaperTape({},null,async()=>({}))).ok,false);
  assert.equal((await readPaperTape({})).ok,false);
 }finally{Date.now=realNow;}
});
test("owner-only read route: no public/monitor access, owner can read with no D1 and no new secrets",async()=>{
 const {env}=envFor();
 Object.assign(env,{AUTH_SECRET:"unit-test-long-secret",ADMIN_PASSWORD:"test-admin-password",MONITOR_TOKEN:"test-monitor-secret"});
 const origin="https://dashboard.example",fetch=(p,init)=>worker.fetch(new Request(origin+p,init),env,{});
 assert.equal((await fetch("/api/paper-tape")).status,401);
 assert.equal((await fetch("/api/paper-tape",{headers:{Authorization:"Bearer "+env.MONITOR_TOKEN}})).status,401);
 const login=await fetch("/auth/admin",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({password:env.ADMIN_PASSWORD})});
 assert.equal(login.status,303);const headers={Cookie:login.headers.get("Set-Cookie").split(";")[0]};
 const r=await fetch("/api/paper-tape",{headers});assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"private, no-store");assert.equal((await r.json()).mode,"PAPER_OBSERVATION_ONLY");
 assert.equal((await fetch("/api/paper-tape",{headers,method:"POST"})).status,405);
 delete env.PAPER_DECISION_TAPE;assert.equal((await fetch("/api/paper-tape",{headers})).status,503);
});

// Privacy is a schema invariant, not a substring match against time digits.
function assertCoarseTapeHealth(h){
 assert.deepEqual(Object.keys(h).sort(),["ok","status","as_of","first_attempt_at","latest_attempt_at","latest_observation_at","latest_gap_at","observations_recorded","scope","freshness_limit_ms","initial_grace_ms","recent_finalized_model_window","indicator_health"].sort());
 assert.equal(h.ok,true);assert.ok(["COLLECTING","EMPTY","GAP","STALE","HEALTHY"].includes(h.status));
 assert.equal(h.scope,"Since health tracking enabled");
 assert.equal(new Date(h.as_of).toISOString(),h.as_of);
 for(const k of ["first_attempt_at","latest_attempt_at","latest_observation_at","latest_gap_at"])assert.ok(h[k]===null||Number.isSafeInteger(h[k]));
 assert.ok(Number.isSafeInteger(h.observations_recorded)&&h.observations_recorded>=0);
 assert.equal(h.recent_finalized_model_window,null);assert.equal(h.freshness_limit_ms,180000);assert.equal(h.initial_grace_ms,300000);
}

test("tape health is one-row metadata only; empty/grace/gap/stale/failure and duplicate captures",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Date.parse("2026-12-25T20:36:00Z"),open=Date.parse("2026-12-25T20:30:00Z");Date.now=()=>now;
 try{
  const empty=await readPaperTapeHealth(env);assert.equal(empty.status,"EMPTY");assert.equal(map.size,0);
  await collectPaperTape(env,null,async()=>({}));assert.equal((await readPaperTapeHealth(env)).status,"COLLECTING");
  now+=6*MIN;assert.equal((await readPaperTapeHealth(env)).status,"EMPTY");
  // First gap for this minute remains unavailable; do not rewrite a scored observation on retry.
  await collectPaperTape(env,null,async()=>({}));
  await collectPaperTape(env,makeSnapshot(now,open),async()=>({}));assert.equal((await readPaperTapeHealth(env)).status,"EMPTY");
  now+=MIN;await collectPaperTape(env,makeSnapshot(now,open),async()=>({}));
  const h=await readPaperTapeHealth(env);assert.equal(h.status,"HEALTHY");assert.equal(h.observations_recorded,1);assert.equal(h.latest_observation_at,now);
  assertCoarseTapeHealth(h);assert.equal(h.indicator_health.samples,3);
  await collectPaperTape(env,makeSnapshot(now,open,"DOWN"),async()=>({}));assert.equal((await readPaperTapeHealth(env)).observations_recorded,1);
  now+=MIN;await collectPaperTape(env,null,async()=>({}));assert.equal((await readPaperTapeHealth(env)).status,"GAP");
  now+=3*MIN;assert.equal((await readPaperTapeHealth(env)).status,"STALE");
  assert.equal((await readPaperTapeHealth({})).status,"UNAVAILABLE");
  // A direct health probe cannot scan the tape or change state.
  let reads=0;const direct=new PaperDecisionTape({storage:{get:async k=>{assert.equal(k,"health");reads++;return map.get(k);},list(){throw Error("forbidden scan")},put(){throw Error("forbidden write")}}});
  assert.equal((await direct.fetch(new Request("https://paper-tape.internal/health"))).status,200);assert.equal(reads,1);
 }finally{Date.now=realNow;}
});
test("authenticated monitor health contains coarse paper tape only and owner console has read-only summary",async()=>{
 const {env}=envFor();
 Object.assign(env,{AUTH_SECRET:"unit-test-long-secret-health",ADMIN_PASSWORD:"test-admin-password",MONITOR_TOKEN:"test-monitor-secret"});
 const now=Date.now(),open=Math.floor(now/(15*MIN))*15*MIN;
 await collectPaperTape(env,makeSnapshot(now,open),async()=>({}));
 const origin="https://dashboard.example",fetch=(p,init)=>worker.fetch(new Request(origin+p,init),env,{});
 assert.equal((await fetch("/api/health")).status,401);
 const h=await (await fetch("/api/health",{headers:{Authorization:"Bearer "+env.MONITOR_TOKEN}})).json();
 assert.equal(h.paper_tape.status,"HEALTHY");assert.equal(h.paper_tape.observations_recorded,1);assertCoarseTapeHealth(h.paper_tape);
 assert.equal((await fetch("/api/paper-tape",{headers:{Authorization:"Bearer "+env.MONITOR_TOKEN}})).status,401);
 const login=await fetch("/auth/admin",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({password:env.ADMIN_PASSWORD})});
 const headers={Cookie:login.headers.get("Set-Cookie").split(";")[0]};
 const admin=await (await fetch("/admin",{headers})).text();assert.match(admin,/Independent paper decisions/);assert.match(admin,/Decision reason associations/);assert.match(admin,/Pre-D1 learning\/risk gate; no actual trades/);assert.match(admin,/refreshTape/);
 assert.doesNotMatch(await (await fetch("/admin")).text(),/Independent paper decisions/);
});

test("forward exact horizons score captured, abstention, late and missing separately with terminal-only results and durable daily retention",async()=>{
 const {env,map}=envFor(),realNow=Date.now;
 let now=Date.parse("2026-12-25T12:00:00Z"),open=now+15*MIN;Date.now=()=>now;
 const call=(s,lookup=async()=>({}),scheduled=now)=>collectPaperTape(env,s,lookup,now,scheduled);
 try{
  // An already-active contract at feature enable never enters the new cohort.
  await call(makeSnapshot(now,now));
  let report=await readPaperTape(env);assert.equal(report.exact_horizon_summary.start_at,new Date(open).toISOString());assert.equal(report.exact_horizon_summary.finalized_binary_contracts,0);
  now=open+2*MIN+1000;
  const s=makeSnapshot(now,open,"DOWN","UP");await call(s,async()=>({}),open+2*MIN);
  await call(makeSnapshot(now,open,"UP","DOWN"),async()=>({}),open+2*MIN); // duplicate cannot win hindsight
  // +3 is missing. +4 scheduled decision completes in minute 5: late.
  now=open+5*MIN+1000;const late=makeSnapshot(now,open,"UP","UP");late.timestamp=new Date(open+4*MIN+59000).toISOString();late.snapshot_started_at=late.timestamp;await call(late,async()=>({}),open+4*MIN);
  now=open+15*MIN;await call(null,async()=>({market:{ticker,status:"determined",result:"yes"}}));
  report=await readPaperTape(env);assert.equal(report.exact_horizon_summary.finalized_binary_contracts,0);
  now+=5*MIN;await call(null,async()=>({market:{ticker,status:"finalized",result:"no"}}));
  report=await readPaperTape(env);let x=report.exact_horizon_summary;
  assert.equal(x.finalized_binary_contracts,1);assert.equal(x.reason_attribution.attributed_finalized_contracts,1);assert.equal(x.reason_attribution.horizons[0].dimensions.forecast_basis.STRICT_UNSPECIFIED.forecast.by_direction.UP.incorrect,1);assert.equal(x.horizons[0].forecast.by_direction.UP.incorrect,1);assert.equal(x.horizons[0].hypothetical_entry.by_direction.DOWN.correct,1);
  assert.equal(x.horizons[0].hypothetical_entry.net_after_estimated_cost,.39);assert.equal(x.horizons[0].forecast.coverage,1);
  assert.equal(x.horizons[1].missing,1);assert.equal(x.horizons[1].forecast.coverage,0);assert.equal(x.horizons[2].late,1);assert.equal(x.horizons[2].hypothetical_entry.calls,0);
  // A second contract with an abstention at the exact third minute.
  open+=30*MIN;now=open+3*MIN+1000;const w=makeSnapshot(now,open,"WAIT","WAIT");w.kalshi.market.ticker="KXBTC15M-26DEC251400-00";
  await call(w,async()=>({}),open+3*MIN);
  now=open+15*MIN;await call(null,async(t)=>({market:{ticker:t,status:"finalized",result:"yes"}}));
  x=(await readPaperTape(env)).exact_horizon_summary;assert.equal(x.finalized_binary_contracts,2);assert.equal(x.horizons[1].abstain,1);assert.equal(x.horizons[1].missing,1);assert.equal(x.horizons[1].forecast.coverage,0);
  // Repeated resolve attempts cannot increment daily bucket and raw prune doesn't erase it.
  now+=MIN;await call(null,async(t)=>({market:{ticker:t,status:"finalized",result:"yes"}}));
  now+=4*86400000;await call(null);report=await readPaperTape(env);assert.equal(report.summary.contracts,0);assert.equal(report.exact_horizon_summary.finalized_binary_contracts,2);assert.equal(report.exact_horizon_summary.reason_attribution.attributed_finalized_contracts,2);assert.equal([...map.keys()].filter(k=>k.startsWith("h:")).length,1);
  now+=30*86400000;await call(null);report=await readPaperTape(env);assert.equal(report.exact_horizon_summary.finalized_binary_contracts,0);assert.equal([...map.keys()].filter(k=>k.startsWith("h:")).length,0);
 }finally{Date.now=realNow;}
});

test("exact horizons retain one finalized score per ticker even if close metadata differs; void stays unscored",async()=>{
 const {env,map}=envFor(),realNow=Date.now;
 let now=Math.floor(realNow()/(15*MIN))*15*MIN,open=now+15*MIN;Date.now=()=>now;
 const call=(s,lookup=async()=>({}),scheduled=now)=>collectPaperTape(env,s,lookup,now,scheduled);
 try{
  await call(null);
  now=open+2*MIN;await call(makeSnapshot(now,open,"UP","UP"));
  now=open+15*MIN;await call(null,async(t)=>({market:{ticker:t,status:"finalized",result:"no"}}));
  let x=(await readPaperTape(env)).exact_horizon_summary;assert.equal(x.finalized_binary_contracts,1);assert.equal(x.horizons[0].hypothetical_entry.net_after_estimated_cost,-.44);
  // Same identifier, revised window metadata, must never count a second official result.
  open+=15*MIN;now=open+2*MIN;await call(makeSnapshot(now,open,"DOWN","DOWN"));
  now=open+15*MIN;await call(null,async(t)=>({market:{ticker:t,status:"finalized",result:"no"}}));
  x=(await readPaperTape(env)).exact_horizon_summary;assert.equal(x.finalized_binary_contracts,1);assert.equal(x.horizons[0].hypothetical_entry.net_after_estimated_cost,-.44);
  open+=15*MIN;now=open+2*MIN;const v=makeSnapshot(now,open,"UP","UP");v.kalshi.market.ticker="KXBTC15M-26DEC251455-55";await call(v);
  now=open+15*MIN;await call(null,async(t)=>({market:{ticker:t,status:"finalized",result:"void"}}));
  x=(await readPaperTape(env)).exact_horizon_summary;assert.equal(x.finalized_binary_contracts,1);assert.equal(x.void_contracts,1);assert.equal(x.horizons[0].hypothetical_entry.calls,1);
  assert.equal([...map.keys()].filter(k=>k.startsWith("hs:")).length,2);
  now+=31*86400000;await call(null);assert.equal([...map.keys()].filter(k=>k.startsWith("hs:")||k.startsWith("hx:")).length,0);
 }finally{Date.now=realNow;}
});

test("latest finalized model audit records sampled reversal and first BUY invalidation without raw or user data",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Math.floor(realNow()/(15*MIN))*15*MIN,open=now;Date.now=()=>now;
 try{
  await collectPaperTape(env,makeSnapshot(now,open,"UP","UP"),async()=>({}));
  now+=MIN;
  const w=makeSnapshot(now,open,"WAIT","DOWN");
  w.signal.market_flip={status:"CONFIRMED",confirmed_direction:"DOWN",reason:"Confirmed downside reversal"};
  w.signal.reasons=[w.signal.market_flip.reason];
  await collectPaperTape(env,w,async()=>({}));
  now+=MIN;
  await collectPaperTape(env,makeSnapshot(now,open,"DOWN","DOWN"),async()=>({}));
  now=open+15*MIN;
  await collectPaperTape(env,null,async()=>({market:{ticker,status:"determined",result:"no"}}));
  assert.equal((await readPaperTapeHealth(env)).recent_finalized_model_window,null);
  now+=5*MIN;
  await collectPaperTape(env,null,async()=>({market:{ticker,status:"finalized",result:"no"}}));
  const a=(await readPaperTapeHealth(env)).recent_finalized_model_window;
  assert.ok(a);assert.equal(a.result,"DOWN");assert.equal(a.samples,3);assert.equal(a.missing_minutes,12);
  assert.equal(a.first.decision,"BUY UP");assert.equal(a.last.decision,"BUY DOWN");
  assert.equal(a.first_directional_forecast.forecast,"UP");assert.equal(a.first_forecast_opposite.forecast,"DOWN");
  assert.equal(a.first_buy_invalidated.decision,"WATCH DOWN");assert.equal(a.first_buy_invalidated.flip,"CONFIRMED_DOWN");assert.equal(a.first_buy_invalidated.entry_gate,"NO_DIRECTION_FLIP");
  assert.equal(a.first_buy_invalidated.at,open+MIN);
  assert.deepEqual(Object.keys(a.first).sort(),["at","forecast","strategy","decision","entry_gate","flip","source_validity"].sort());
  const injected={...a,ticker,quote:"raw",visitor:"secret",first:{...a.first,entry_gate:"secret",reason:"secret",price:12345}};
  const clean=sanitizeWindowAudit(injected);assert.equal(clean.first.entry_gate,"UNKNOWN");assert.equal(clean.first.reason,undefined);assert.equal(clean.ticker,undefined);assert.equal(clean.quote,undefined);assert.equal(clean.visitor,undefined);
  const row=[...map.entries()].find(([k])=>k.startsWith("c:"))[1];for(const o of row.observations){delete o.attribution;delete o.audit_codes;}
  const legacy=windowAudit(row);assert.equal(legacy.first_buy_invalidated.entry_gate,"UNKNOWN");assert.equal(legacy.first_buy_invalidated.flip,"UNKNOWN");assert.equal(legacy.first_buy_invalidated.at,open+MIN);
  now+=4*86400000;assert.equal((await readPaperTapeHealth(env)).recent_finalized_model_window,null);
 }finally{Date.now=realNow;}
});

test("verified scoring requires actual decision time and snapshot-start freshness, including boundary and rollover",()=>{
 const open=Date.parse("2026-12-25T20:00:00Z"),now=open+2*MIN+15000,scheduled=open+2*MIN;
 const good=makeSnapshot(now,open,"UP","UP");
 good.snapshot_started_at=new Date(now-10000).toISOString();
 assert.equal(tapeObservation(good,now,scheduled).forecast,"UP");
 assert.equal(horizonCapture(tapeObservation(good,now,scheduled)).status,"CAPTURED");
 good.snapshot_started_at=new Date(now-10001).toISOString();
 assert.equal(tapeFailure(good,now,scheduled),"SNAPSHOT_STALE");assert.equal(tapeObservation(good,now,scheduled),null);
 const missing=makeSnapshot(now,open);delete missing.signal.paper_entry.decision_at;
 assert.equal(tapeFailure(missing,now,scheduled),"TIMESTAMP_UNVERIFIED");assert.equal(tapeObservation(missing,now,scheduled),null);
 const future=makeSnapshot(now,open);future.signal.paper_entry.decision_at=now+1;
 assert.equal(tapeObservation(future,now,scheduled),null);
 const valid=makeSnapshot(now,open);valid.snapshot_status="STALE";assert.equal(tapeObservation(valid,now,scheduled),null);
 const rollover=makeSnapshot(open+15*MIN+1000,open+15*MIN);
 assert.equal(tapeFailure(rollover,open+15*MIN+1000,open+14*MIN),"SCHEDULE_UNVERIFIED");
 const late=makeSnapshot(open+3*MIN+1000,open);late.snapshot_started_at=new Date(open+2*MIN+59000).toISOString();
 assert.equal(horizonCapture(tapeObservation(late,open+3*MIN+1000,scheduled)).status,"LATE");
 const o=tapeObservation(makeSnapshot(now,open),now,scheduled);delete o.decision_at;assert.equal(horizonCapture(o),null);
 const delayedBook=makeSnapshot(now,open,"UP","UP");delayedBook.kalshi.orderbook.observed_at=now-10001;
 const b=tapeObservation(delayedBook,now,scheduled);assert.equal(b.forecast,"UP");assert.equal(b.quote_eligible,false);
 delete delayedBook.kalshi.orderbook.observed_at;assert.equal(tapeObservation(delayedBook,now,scheduled).quote_eligible,false);
});
test("scheduled denominator counts gaps once, stale unknown, strict policy starts next full window, legacy rows untouched",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Date.parse("2026-12-25T20:00:00Z");Date.now=()=>now;
 const collect=(s,scheduled=now,lookup=async()=>({}))=>collectPaperTape(env,s,lookup,now,scheduled);
 try{
  await collect(makeSnapshot(now,now)); // existing mixed-policy contract
  const old=[...map.entries()].find(([k])=>k.startsWith("c:"));delete old[1].observations[0].scoring_policy;delete old[1].observations[0].quote.source;map.set(old[0],old[1]);
  // Preserve the original indicator history independently from the new denominator.
  const health=map.get("health");health.indicators=structuredClone(health.indicators_v2);map.set("health",health);
  now+=15*MIN;const open=now;await collect(null);await collect(null); // same unavailable minute
  now=open+2*MIN;const stale=makeSnapshot(now,open,"UP","UP");stale.snapshot_started_at=new Date(now-11000).toISOString();await collect(stale);
  now+=MIN;const good=makeSnapshot(now,open,"DOWN","DOWN");good.kalshi.market.ticker="KXBTC15M-26DEC252030-30";await collect(good);
  await collect(good); // duplicate cannot reweight stats
  now=open+15*MIN;await collect(null,now,async(t)=>({market:{ticker:t,status:"finalized",result:"no"}}));
  const report=await readPaperTape(env),a=report.scoring_policy.scheduled_attempts;
  assert.equal(a.accepted,2);assert.equal(a.unavailable,3);assert.equal(a.failures.SNAPSHOT_STALE,1);assert.equal(a.failures.MARKET_UNAVAILABLE,2);
  assert.equal(report.indicator_health.samples,5);assert.equal(report.legacy_indicator_health.samples,1);assert.equal(report.gap_minutes,3);
  assert.equal(report.fresh_book_summary.settled_contracts,1);
  assert.equal(report.fresh_book_summary.first_quote_eligible_buy_per_contract.correct,1);
  assert.equal(report.fresh_book_horizons.finalized_binary_contracts,1);
  assert.equal(report.fresh_book_horizons.horizons[0].missing,1);
  assert.equal(report.fresh_book_horizons.horizons[1].forecast.correct,1);
  assert.equal(report.summary.settled_contracts,2);assert.equal(report.summary.first_buy_economics.book_only.settled,1);
  assert.equal([...map.keys()].filter(k=>k.startsWith("c:")).length,2);
 }finally{Date.now=realNow;}
});

test("research features stay on the existing owner-only observation; no health exposure or retroactive writes",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Date.parse("2026-12-25T20:00:00Z"),open=now;Date.now=()=>now;
 try{
  const s=makeSnapshot(now,open,"WAIT","UP");
  await collectPaperTape(env,s,async()=>({}));
  const stored=[...map.entries()].find(([k])=>k.startsWith("c:"));assert.ok(stored[1].observations[0].research_features_v1.book);
  let r=await readPaperTape(env);assert.equal(r.recent_contracts[0].observations[0].research_features_v1.version,1);assert.equal(r.recent_contracts[0].observations[0].quote_eligible,false);
  assert.doesNotMatch(JSON.stringify(await readPaperTapeHealth(env)),/research_features_v1|up_mid|top_depth_imbalance/);
  // Existing historical rows without feature versions are kept unchanged;
  // duplicate observations never retroactively rewrite them.
  delete stored[1].observations[0].research_features_v1;map.set(stored[0],stored[1]);
  await collectPaperTape(env,s,async()=>({}));
  r=await readPaperTape(env);assert.equal(r.recent_contracts[0].observations.length,1);assert.equal(r.recent_contracts[0].observations[0].research_features_v1,undefined);
 }finally{Date.now=realNow;}
});

test("official finalized audit carries one exact +3 research point without fee or raw data; missing/late/legacy explicit",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Date.parse("2026-12-25T20:00:00Z"),open=now+15*MIN;Date.now=()=>now;
 try{
  await collectPaperTape(env,null,async()=>({}));
  now=open+2*MIN+1000;await collectPaperTape(env,makeSnapshot(now,open,"UP","DOWN"),async()=>({}));
  now=open+3*MIN+1000;
  const s=makeSnapshot(now,open,"WAIT","UP");await collectPaperTape(env,s,async()=>({}),now,open+3*MIN);
  now=open+4*MIN+1000;await collectPaperTape(env,makeSnapshot(now,open,"DOWN","DOWN"),async()=>({}));
  now=open+15*MIN;
  await collectPaperTape(env,null,async()=>({market:{ticker,status:"determined",result:"no"}}));
  assert.equal((await readPaperTapeHealth(env)).recent_finalized_model_window,null);
  now+=5*MIN;await collectPaperTape(env,null,async()=>({market:{ticker,status:"finalized",result:"no"}}));
  const a=(await readPaperTapeHealth(env)).recent_finalized_model_window;
  const e=a.early_research;assert.equal(a.result,"DOWN");assert.equal(e.status,"CAPTURED");
  assert.equal(e.elapsed_minute,3);assert.equal(e.decision_at,open+3*MIN+1000);assert.equal(e.baseline_forecast,"UP");assert.equal(e.technical_direction,"WAIT");
  assert.equal(e.features.book.up_mid,.415);assert.equal(e.features.spot.live_strike_bps,null);
  assert.doesNotMatch(JSON.stringify(e),/estimated_fee|yes_bids|ticker|raw|visitor|account/i);
  const r=[...map.entries()].find(([k])=>k.startsWith("c:"))[1],old=structuredClone(r);
  const point=old.observations.find(o=>o.scheduled_at===open+3*MIN);delete point.research_features_v1;
  assert.equal(windowAudit(old,open).early_research.status,"UNKNOWN_LEGACY");
  const missing=structuredClone(r);missing.observations=missing.observations.filter(o=>o.scheduled_at!==open+3*MIN);delete missing.horizon_observations[3];
  assert.equal(windowAudit(missing,open).early_research.status,"MISSING");assert.equal(windowAudit(missing,open+15*MIN).early_research.status,"UNKNOWN_LEGACY");
  const late=structuredClone(r),lp=late.observations.find(o=>o.scheduled_at===open+3*MIN);
  lp.snapshot_started_at=lp.snapshot_at=lp.decision_at=lp.observed_at=open+4*MIN+500;
  late.horizon_observations[3]={status:"LATE",scoring_policy:"FRESH_BOOK_V1"};
  assert.equal(windowAudit(late,open).early_research.status,"LATE");
  const forged=structuredClone(a);forged.early_research.features.raw="DO NOT EXPOSE";forged.early_research.features.book.up_mid="DO NOT EXPOSE";
  const clean=sanitizeWindowAudit(forged);assert.equal(clean.early_research.features.raw,undefined);assert.equal(clean.early_research.features.book,null);
  forged.early_research.decision_at=open+4*MIN;assert.equal(sanitizeWindowAudit(forged).early_research.status,"UNVERIFIED");
  const legacy=structuredClone(a);delete legacy.early_research;assert.equal(sanitizeWindowAudit(legacy).early_research.status,"UNKNOWN_LEGACY");
 }finally{Date.now=realNow;}
});

test("indicator outcome cohort uses exact official settlement once and survives raw expiry in existing daily bucket",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Date.parse("2026-12-25T20:00:00Z"),open=now+15*MIN;Date.now=()=>now;
 try{
  await collectPaperTape(env,null,async()=>({}));
  now=open+3*MIN+1000;const s=makeSnapshot(now,open,"WAIT","UP"),cutoff=open+3*MIN;
  s.candles={ok:true,latest_completed_at:new Date(cutoff).toISOString(),series:Array.from({length:21},(_,i)=>({time:cutoff-(21-i)*MIN,close:80000+i,high:80001+i,low:79999+i,volume:10}))};
  s.signal.forecast.roc_3m_pct=.1;s.signal.metrics.rsi_1m=60;
  await collectPaperTape(env,s,async()=>({}),now,open+3*MIN);
  const duplicate=structuredClone(s);duplicate.signal.forecast.roc_3m_pct=-.1;await collectPaperTape(env,duplicate,async()=>({}),now,open+3*MIN);
  now=open+15*MIN;await collectPaperTape(env,null,async()=>({market:{ticker,status:"determined",result:"yes"}}));
  assert.equal((await readPaperTape(env)).indicator_outcomes_v1.finalized,0);
  now+=5*MIN;await collectPaperTape(env,null,async()=>({market:{ticker,status:"finalized",result:"yes"}}));
  let r=await readPaperTape(env),a=r.indicator_outcomes_v1;
  assert.equal(a.finalized,1);assert.equal(a.captured,1);assert.equal(a.indicators.roc3.by_direction.UP.correct,1);assert.equal(a.indicators.roc3.paired_midpoint.calls,1);
  assert.equal(a.indicators.roc3.paired_midpoint.midpoint_correct,0);assert.equal(a.indicators.rsi1.correct,1);
  assert.equal((await readPaperTapeHealth(env)).recent_finalized_model_window.early_research.indicator_states.roc3,"up");
  assert.doesNotMatch(JSON.stringify(await readPaperTapeHealth(env)),/indicator_outcomes_v1/);
  now+=5*MIN;await collectPaperTape(env,null,async()=>({market:{ticker,status:"finalized",result:"yes"}}));
  assert.equal((await readPaperTape(env)).indicator_outcomes_v1.finalized,1);
  now+=4*86400000;await collectPaperTape(env,null,async()=>({}));r=await readPaperTape(env);assert.equal(r.summary.contracts,0);
  assert.equal(r.indicator_outcomes_v1.indicators.roc3.correct,1);assert.equal([...map.keys()].filter(k=>k.startsWith("h:")).length,1);
 }finally{Date.now=realNow;}
});

test("prospective checkpoint forecast scoring is separate, deduped and official-only; no post-checkpoint inference",async()=>{
 const {env,map}=envFor(),realNow=Date.now;let now=Date.parse("2026-12-25T20:00:00Z"),open=now+15*MIN;Date.now=()=>now;
 let evaluations=0;
 const evaluate=(snapshot,h,captured)=>{
  evaluations++;
  const m=snapshot.kalshi.market,start=Date.parse(m.open_time),at=start+h*MIN;
  return {model:"BTC15M_PATTERN_HGB_PARTIAL_V1",source:"api.binance.us",contract_ticker:m.ticker,elapsed_minutes:h,remaining_minutes_at_checkpoint:15-h,decision_ts:at/1000,as_of_completed_at:at,captured_at:captured,snapshot_started_at:Date.parse(snapshot.snapshot_started_at),decision_captured_at:snapshot.signal.paper_entry.decision_at,status:"AVAILABLE",available:true,executable:false,direction:h===3?"UP":"DOWN",confidence_high:h===3,up_probability_estimate:h===3?.8:.4};
 };
 const collect=(s,scheduled=now,lookup=async()=>({}))=>collectPaperTape(env,s,lookup,now,scheduled,evaluate);
 try{
  await collect(null); // model enable; next complete quarter starts cohort
  now=open-15*MIN+3*MIN+1000;await collect(makeSnapshot(now,open-15*MIN,"WAIT","DOWN"),open-15*MIN+3*MIN);
  now=open;await collect(null,now,async(t)=>({market:{ticker:t,status:"finalized",result:"no"}}));
  let r=await readPaperTape(env);assert.equal(r.summary.settled_contracts,1);assert.equal(r.checkpoint_forecasts_v1.horizons[0].finalized,0);
  now=open+3*MIN+1000;const s=makeSnapshot(now,open,"WAIT","DOWN");s.kalshi.market.ticker="KXBTC15M-26DEC252030-30";
  await collect(s,open+3*MIN);await collect(s,open+3*MIN); // duplicate cannot reweight
  now=open+6*MIN+1000;const second=makeSnapshot(now,open,"WAIT","UP");second.kalshi.market.ticker=s.kalshi.market.ticker;await collect(second,open+6*MIN);
  const before=evaluations;
  now=open+10*MIN+1000;const late=makeSnapshot(now,open,"WAIT","UP");late.kalshi.market.ticker=s.kalshi.market.ticker;await collect(late,open+9*MIN);assert.equal(evaluations,before);
  now=open+15*MIN;await collect(null,now,async(t)=>({market:{ticker:t,status:"determined",result:"yes"}}));
  assert.equal((await readPaperTape(env)).checkpoint_forecasts_v1.horizons[0].finalized,0);
  now+=5*MIN;await collect(null,now,async(t)=>({market:{ticker:t,status:"finalized",result:"yes"}}));
  r=await readPaperTape(env);const [a,b,c]=r.checkpoint_forecasts_v1.horizons;
  assert.equal(a.finalized,1);assert.equal(a.all.correct,1);assert.equal(a.selected.correct,1);assert.equal(a.all.by_direction.UP.correct,1);
  assert.equal(b.all.by_direction.DOWN.wrong,1);assert.equal(b.selected.calls,0);assert.equal(c.late,1);assert.equal(c.all.calls,0);
  assert.equal(r.summary.settled_contracts,2);assert.equal(r.fresh_book_summary.first_quote_eligible_buy_per_contract.correct,0);
  const economic=r.checkpoint_quote_attribution_v1;assert.equal(economic.horizons[0].finalized,1);assert.equal(economic.horizons[0].all.quoted,1);assert.equal(economic.horizons[0].all.correct,1);assert.equal(economic.horizons[0].all.total_estimated_cost,.44);assert.equal(economic.horizons[0].all.hypothetical_net,.56);assert.equal(economic.horizons[1].all.wrong,1);assert.equal(economic.horizons[2].late,1);assert.equal(economic.repricing[0].all.paired,1);assert.equal(economic.repricing[0].all.equal,1);
  const policy=r.checkpoint_policy_v1;assert.equal(policy.finalized,1);assert.equal(policy.entries,1);assert.equal(policy.correct,1);assert.equal(policy.total_estimated_cost,.44);assert.equal(policy.hypothetical_net,.56);assert.ok(Math.abs(policy.net_roi-.56/.44)<1e-12);assert.equal(policy.considered_by_checkpoint[0].selected,1);assert.equal(policy.considered_by_checkpoint[1].considered,0);assert.equal(policy.observed_pre_d1_benchmark.entries,0);
  const audit=(await readPaperTapeHealth(env)).recent_finalized_model_window.checkpoint_forecasts;
  assert.equal(audit.horizons[0].up_probability_estimate,.8);assert.equal(audit.horizons[1].direction,"DOWN");assert.equal(audit.horizons[2].status,"LATE");
  assert.doesNotMatch(JSON.stringify(audit),/quote|fee|ticker|order|account/);
  const quoteAudit=(await readPaperTapeHealth(env)).recent_finalized_model_window.checkpoint_quotes;
  assert.equal(quoteAudit.horizons[0].sides.UP.ask_ticks,4200);assert.equal(quoteAudit.horizons[2].status,"LATE");
  assert.doesNotMatch(JSON.stringify(await readPaperTapeHealth(env)),/checkpoint_forecasts_v1|checkpoint_quote_attribution_v1|checkpoint_policy_v1/);
  now+=5*MIN;await collect(null,now,async(t)=>({market:{ticker:t,status:"finalized",result:"yes"}}));assert.equal((await readPaperTape(env)).checkpoint_forecasts_v1.horizons[0].all.correct,1);
  now+=4*86400000;await collect(null);r=await readPaperTape(env);assert.equal(r.summary.contracts,0);assert.equal(r.checkpoint_forecasts_v1.horizons[0].all.correct,1);assert.equal(r.checkpoint_quote_attribution_v1.horizons[0].all.quoted,1);assert.equal(r.checkpoint_policy_v1.entries,1);
  assert.equal([...map.keys()].filter(k=>k.startsWith("h:")).length,1);
 }finally{Date.now=realNow;}
});
