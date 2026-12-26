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
});
