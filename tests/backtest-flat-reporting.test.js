import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {backtest15m} from "../src/strategy.js";
test("flat calls never count as directional losses and strict DOWN uses the all-window chronological split",async()=>{
 const fixture=JSON.parse(await readFile(new URL("./fixtures/btcusdt-1m-history.json",import.meta.url),"utf8"));
 const r=backtest15m(fixture.candles),split=Math.floor(r.windows.length*.7);
 function check(summary,rows){
  const calls=rows.filter(t=>["UP","DOWN"].includes(t.direction)),scored=calls.filter(t=>t.outcome!=="FLAT"),wins=scored.filter(t=>t.direction===t.outcome).length;
  assert.equal(summary.sample_size,calls.length);assert.equal(summary.scored_calls,scored.length);assert.equal(summary.flat_calls,calls.length-scored.length);assert.equal(summary.wins,wins);assert.equal(summary.losses,scored.length-wins);assert.equal(summary.accuracy,scored.length?wins/scored.length:null);
  for(const side of ["UP","DOWN"]){
   const key=side.toLowerCase(),c=calls.filter(t=>t.direction===side),v=scored.filter(t=>t.direction===side),w=v.filter(t=>t.outcome===side).length;
   assert.equal(summary[key+"_calls"],c.length);assert.equal(summary[key+"_scored_calls"],v.length);assert.equal(summary[key+"_flat_calls"],c.length-v.length);assert.equal(summary[key+"_accuracy"],v.length?w/v.length:null);
  }
 }
 check(r,r.windows);check(r.in_sample,r.windows.slice(0,split));check(r.out_of_sample,r.windows.slice(split));
 const d=rows=>rows.filter(t=>t.direction==="DOWN");check(r.strict_down_shadow,d(r.windows));check(r.strict_down_shadow.in_sample,d(r.windows.slice(0,split)));check(r.strict_down_shadow.out_of_sample,d(r.windows.slice(split)));
 const forecast=r.windows.map(t=>({...t,direction:t.forecast_bias})),mom=r.windows.map(t=>({...t,direction:t.baseline_direction}));
 check(r.bias_comparison.full_window_forecast,forecast);check(r.baseline_comparison.baseline,mom);
 assert.ok([...forecast,...mom,...r.windows].some(t=>["UP","DOWN"].includes(t.direction)&&t.outcome==="FLAT"),"fixture must exercise directional calls on FLAT outcomes");
 assert.equal(r.strict_down_shadow.flat_calls,r.strict_down_shadow.coverage.flat_calls);
 assert.match(r.outcome_deadband,/excluded from overall and per-side directional accuracy/);
 const a=r.indicator_activation;assert.equal(a.minimum_valid_windows,200);assert.match(a.method,/not by itself proof/);
 for(const [k,v] of Object.entries(a.directional)){
  assert.equal(v.observed_windows,r.total_windows);assert.equal(v.valid_windows+v.missing_windows,r.total_windows);assert.equal(v.up_activations+v.down_activations-v.conflicting_activations+v.neutral_windows,v.valid_windows);
  const active=v.up_activations+v.down_activations-v.conflicting_activations;
  assert.equal(v.status,v.valid_windows<200?"INSUFFICIENT_SAMPLE":active===0?"ZERO_ACTIVATION_REVIEW":"OBSERVED_ACTIVATION");
 }
 assert.ok(Object.values(a.directional).some(v=>v.up_activations>0&&v.down_activations>0));assert.ok(r.windows.every(w=>!("indicator_states" in w)),"report keeps only compact counts, not per-window indicator payload");assert.ok(Object.values(a.directional).some(v=>v.status==="ZERO_ACTIVATION_REVIEW"));
 for(const key of ["corrected_divergence_research","corrected_retest_research"]){const v=a.directional[key];assert.ok(v.valid_windows>=200);assert.ok(v.up_activations+v.down_activations>0);assert.equal(v.status,"OBSERVED_ACTIVATION");}assert.match(a.legacy_structure_status,/do not affect trading decisions/);
 console.log("INDICATOR_ACTIVATION_AUDIT "+JSON.stringify({source:"archived fixture, not live",windows:r.total_windows,indicator_activation:a}));
 const small=backtest15m(fixture.candles.slice(0,480));assert.ok(Object.values(small.indicator_activation.directional).every(v=>v.status==="INSUFFICIENT_SAMPLE"));

});
