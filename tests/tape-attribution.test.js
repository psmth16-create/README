import test from "node:test";
import assert from "node:assert/strict";
import {captureDecisionAttribution,sanitizeAttribution,scoreReasonAttribution,reasonAttributionSummary,displayedPressure} from "../src/tape-attribution.js";
import {tapeObservation} from "../src/paper-tape.js";
import {horizonCapture,newHorizonBucket,scoreHorizonContract,horizonSummary} from "../src/tape-horizons.js";
const now=Date.parse("2026-12-25T20:02:10Z"),open=Date.parse("2026-12-25T20:00:00Z");
const fixture=(side="UP")=>({snapshot_started_at:new Date(now).toISOString(),timestamp:new Date(now).toISOString(),kalshi:{ok:true,market:{ticker:"KXBTC15M-26DEC252015-15",open_time:new Date(open).toISOString(),close_time:new Date(open+900000).toISOString(),floor_strike:80000,yes_bid:.40,yes_ask:.42,no_bid:.58,no_ask:.60},orderbook:{observed_at:now,yes_bids_top:[[.40,10]],no_bids_top:[[.58,10]],yes_asks_top:[[.42,10]],no_asks_top:[[.60,10]]}},candles:{ok:true,forecast_ready:true,count:359,source:"fixture",series:Array.from({length:35},(_,i)=>({time:now-(35-i)*60000,close:80000}))},coinbase:{ok:true,price:80000},kraken:{ok:true,price:80001},binance:{ok:false,price:null},signal:{direction:side,setup:"CONFIRMED CONTINUATION",forecast:{bias:side,strength:"HIGH",up_timeframes:side==="UP"?4:0,down_timeframes:side==="DOWN"?4:0,roc_3m_pct:side==="UP"?.1:-.1,roc_5m_pct:side==="UP"?.2:-.2,reason:"Private free text must not leak into categories"},metrics:{spot_spread_pct:.001,healthy_spot_feeds:2},market_flip:{status:"NO_FLIP"},paper_entry:{decision_at:now,status:"ELIGIBLE",eligible:true,direction:side,bid:side==="UP"?.40:.58,ask:side==="UP"?.42:.60,fee:.02,reason:"Fixture eligible"},reasons:["Raw free text"]}});
test("exact decision captures versioned fixed evidence codes and actual strategy/quote status, never raw strings",()=>{
 const s=fixture(),o=tapeObservation(s,now,open+120000),h=horizonCapture(o);
 assert.equal(h.status,"CAPTURED");assert.equal(h.forecast,"UP");assert.equal(h.eligible_entry,"UP");
 assert.deepEqual(h.attribution.codes,{forecast_basis:"STRICT_HIGH",alignment:"UP_4",momentum:"UP_AGREES",flip:"NO_FLIP",pressure_basis:"DIRECTIONAL_SETUP",setup:"CONFIRMED_CONTINUATION",entry_gate:"ELIGIBLE_QUOTE",source_validity:"INPUTS_AVAILABLE"});
 assert.equal(h.strategy_direction,"UP");assert.equal(h.attribution.pressure_side,"UP");
 assert.doesNotMatch(JSON.stringify(h.attribution),/Raw free text|Private free text|80000|KXBTC/);
 assert.equal(tapeObservation(s,now,open+60000).attribution,undefined); // no duplication outside horizons
 s.signal.market_flip={status:"CONFIRMED",confirmed_direction:"DOWN",reason:"flip fixture"};s.signal.direction="WAIT";s.signal.setup="NONE";s.signal.reasons=["flip fixture"];s.signal.paper_entry={decision_at:now,status:"NO_DIRECTION",eligible:false,reason:"No live UP or DOWN entry setup is available."};
 assert.equal(captureDecisionAttribution(s,false).codes.flip,"CONFIRMED_DOWN");assert.equal(captureDecisionAttribution(s,false).codes.entry_gate,"NO_DIRECTION_FLIP");
 const malformed=sanitizeAttribution({version:1,codes:{forecast_basis:"__proto__",alignment:"not allowed",entry_gate:"BLOCKED_SPREAD"}});
 assert.equal(malformed.codes.forecast_basis,"UNKNOWN");assert.equal(malformed.codes.alignment,"UNKNOWN");assert.equal(malformed.codes.entry_gate,"BLOCKED_SPREAD");
});
test("known stale history, neutral setup and quote spread blockers remain distinct; missing market never fabricated",()=>{
 const s=fixture("DOWN");
 s.signal.paper_entry={decision_at:now,status:"BLOCKED",eligible:false,reason:"Kalshi spread is wider than the 12¢ paper-entry limit."};
 assert.equal(captureDecisionAttribution(s,false).codes.entry_gate,"BLOCKED_SPREAD");
 s.signal={direction:"WAIT",setup:"NONE",forecast:{bias:"NEUTRAL",reason:"Latest completed candle is stale; directional signals are disabled."},data_quality:{candle_age_seconds:200},reasons:["Latest completed candle is stale; directional signals are disabled."],paper_entry:{decision_at:now,status:"NO_DIRECTION",eligible:false}};
 const h=horizonCapture(tapeObservation(s,now,open+120000));
 assert.equal(h.forecast,"WAIT");assert.equal(h.eligible_entry,null);assert.equal(h.attribution.codes.entry_gate,"NO_DIRECTION_DATA");assert.equal(h.attribution.codes.source_validity,"CANDLE_STALE");assert.equal(h.attribution.codes.forecast_basis,"NEUTRAL_STALE");
 s.kalshi.ok=false;assert.equal(tapeObservation(s,now,open+120000),null);
});
test("finalized associations count directional correct/wrong, abstain, missing/late, eligible and unknown; old buckets are not retroclassified",()=>{
 const a=newHorizonBucket(),older=newHorizonBucket();
 const up=horizonCapture(tapeObservation(fixture("UP"),now,open+120000)),downS=fixture("DOWN");
 downS.signal.paper_entry={decision_at:now,status:"BLOCKED",eligible:false,reason:"Kalshi spread is wider than the 12¢ paper-entry limit."};
 const down=horizonCapture(tapeObservation(downS,now,open+120000));
 const waiter={...down,forecast:"WAIT",strategy_direction:"WAIT",attribution:{version:1,codes:{forecast_basis:"NEUTRAL_MIXED",entry_gate:"NO_DIRECTION_NO_SETUP"}}};
 const contract=(outcome,o)=>({result:outcome,official_status:"finalized",horizon_observations:{2:o,4:{h:4,status:"LATE"}}});
 scoreHorizonContract(a,contract("UP",up),{attribute:true});
 scoreHorizonContract(a,contract("UP",down),{attribute:true});
 scoreHorizonContract(a,contract("DOWN",waiter),{attribute:true});
 scoreHorizonContract(a,contract("DOWN",{h:2,status:"CAPTURED",forecast:"DOWN",eligible_entry:null}),{attribute:true}); // old/mixed-deployment capture unknown
 scoreHorizonContract(older,contract("UP",up)); // pre-feature aggregate: no inferred attribution
 scoreReasonAttribution(a,{...contract("UP",up),official_status:"determined"});assert.equal(a.reason_attribution.contracts,4);
 scoreHorizonContract(a,contract("VOID",up),{attribute:true});assert.equal(a.reason_attribution.contracts,4);
 const result=horizonSummary([a,older],open,now,open).reason_attribution;
 assert.equal(result.attributed_finalized_contracts,4);assert.equal(result.prior_unattributed_finalized_contracts,1);
 const d=result.horizons[0].dimensions;
 assert.equal(d.forecast_basis.STRICT_HIGH.forecast.by_direction.UP.correct,1);assert.equal(d.forecast_basis.STRICT_HIGH.forecast.by_direction.DOWN.incorrect,1);
 assert.equal(d.forecast_basis.NEUTRAL_MIXED.abstention_by_outcome.DOWN,1);
 assert.equal(d.entry_gate.ELIGIBLE_QUOTE.eligible_hypothetical_entry.correct,1);assert.equal(d.entry_gate.BLOCKED_SPREAD.no_entry_by_outcome.UP,1);
 assert.equal(d.forecast_basis.UNKNOWN.forecast.by_direction.DOWN.correct,1);assert.equal(d.forecast_basis.UNKNOWN.strategy_direction.UNKNOWN,1);
 assert.equal(result.horizons[0].strategy_vs_settlement.correct,1);assert.equal(result.horizons[0].strategy_vs_settlement.incorrect,1);assert.equal(result.horizons[0].strategy_vs_settlement.abstain,1);assert.equal(result.horizons[0].strategy_vs_settlement.unknown,1);assert.equal(result.horizons[0].displayed_pressure_vs_settlement.correct,1);assert.equal(result.horizons[0].displayed_pressure_vs_settlement.incorrect,1);assert.equal(result.horizons[0].displayed_pressure_vs_settlement.unknown,2);
 assert.equal(result.horizons[1].strategy_vs_settlement.missing,4);assert.equal(result.horizons[2].displayed_pressure_vs_settlement.late,4);
 assert.equal(result.horizons[1].dimensions.alignment.MISSING.missing_by_outcome.UP,2);assert.equal(result.horizons[2].dimensions.alignment.LATE.late_by_outcome.DOWN,2);
 assert.match(result.scope,/not.*causal/i);assert.equal(reasonAttributionSummary([],undefined,now,0).status,"NOT_STARTED");
});

test("NO_DIRECTION only attributes explicit known engine reasons; malformed or new reasons stay unknown",()=>{
 const s=fixture("UP");s.signal.direction="WAIT";s.signal.setup="NONE";
 s.signal.paper_entry={decision_at:now,status:"NO_DIRECTION",eligible:false,reason:"No live UP or DOWN entry setup is available."};
 for(const reasons of [undefined,[],["Unrecognized gate"],"No setup passed directional and momentum checks.",{}]){
  s.signal.reasons=reasons;
  assert.equal(captureDecisionAttribution(s,false).codes.entry_gate,"UNKNOWN");
 }
 s.signal.reasons=["No setup passed directional and momentum checks."];
 assert.equal(captureDecisionAttribution(s,false).codes.entry_gate,"NO_DIRECTION_NO_SETUP");
 s.signal.reasons=["No setup passed directional and momentum checks.","Main entry blocked: 60 seconds or less remain."];
 assert.equal(captureDecisionAttribution(s,false).codes.entry_gate,"BLOCKED_TIME");
 s.signal.reasons=["UP entry expired: the live bullish setup is no longer confirmed."];
 assert.equal(captureDecisionAttribution(s,false).codes.entry_gate,"NO_DIRECTION_SETUP_EXPIRED");
 s.signal.reasons=["No setup passed directional and momentum checks.","Independent Coinbase/Kraken/Binance spot feeds diverge by more than 0.35%; signals are suppressed."];
 assert.equal(captureDecisionAttribution(s,false).codes.entry_gate,"NO_DIRECTION_DATA");
});

test("mirrored dashboard pressure uses verified priority, scored separately from strategy/strict forecast and entry",()=>{
 const signal={direction:"UP",market_flip:{status:"CONFIRMED",confirmed_direction:"DOWN"}},forecast={bias:"UP",live_bias:"UP",short_term_bias:"UP"};
 assert.deepEqual(displayedPressure(signal,forecast),{side:"DOWN",basis:"CONFIRMED_FLIP"});
 signal.market_flip={status:"WATCH",watch_direction:"DOWN"};
 assert.deepEqual(displayedPressure(signal,forecast),{side:"UP",basis:"LIVE_SPOT_PRESSURE"});
 delete forecast.live_bias;assert.deepEqual(displayedPressure(signal,forecast),{side:"DOWN",basis:"WATCH_FLIP"});
 signal.market_flip={status:"NO_FLIP"};assert.deepEqual(displayedPressure(signal,forecast),{side:"UP",basis:"SHORT_TERM_WATCH"});
 delete forecast.short_term_bias;assert.deepEqual(displayedPressure(signal,forecast),{side:"UP",basis:"DIRECTIONAL_SETUP"});
 signal.direction="WAIT";assert.deepEqual(displayedPressure(signal,forecast),{side:"WAIT",basis:"MIXED"});
 const s=fixture("UP");s.signal.forecast.live_bias="DOWN";
 const h=horizonCapture(tapeObservation(s,now,open+120000)),b=newHorizonBucket();
 scoreHorizonContract(b,{result:"UP",official_status:"finalized",horizon_observations:{2:h}},{attribute:true});
 const row=horizonSummary([b],open,now,open).reason_attribution.horizons[0];
 assert.equal(row.strategy_vs_settlement.by_direction.UP.correct,1);
 assert.equal(row.displayed_pressure_vs_settlement.by_direction.DOWN.incorrect,1);
 assert.equal(row.dimensions.pressure_basis.LIVE_SPOT_PRESSURE.forecast.by_direction.UP.correct,1);
 assert.equal(row.dimensions.pressure_basis.LIVE_SPOT_PRESSURE.eligible_hypothetical_entry.by_direction.UP.correct,1);
});

test("displayed pressure must be server-coherent and within the existing UI age gate; explicit stale flags and late raw data remain unknown",()=>{
 const good=fixture("UP");assert.equal(captureDecisionAttribution(good,true,now).pressure_side,"UP");
 for(const change of [{snapshot_stale:true},{snapshot_status:"UNAVAILABLE"},{ok:false},{snapshot_started_at:new Date(now-11000).toISOString()},{kalshi:{...good.kalshi,orderbook:null}}]){
  const bad={...good,...change};
  const o=tapeObservation(bad,now,open+120000);
  if(!bad.kalshi.orderbook){const h=horizonCapture(o);assert.equal(h.forecast,"UP");assert.equal(h.attribution.pressure_side,null);assert.equal(h.attribution.codes.pressure_basis,"UNAVAILABLE");}
  else assert.equal(o,null); // explicit stale/unavailable is excluded from scoring
 }
});
