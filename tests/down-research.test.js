import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {evaluateDownResearch} from "../src/down-research.js";
const fixtures=JSON.parse(readFileSync(new URL("./fixtures/down-research-parity.json",import.meta.url),"utf8"));
test("frozen DOWN research matches independent Python model on historical inputs",()=>{
 for(const f of fixtures){
  const r=evaluateDownResearch(f);
  assert.equal(r.available,true);assert.equal(r.mode,"SHADOW_ONLY");
  assert.ok(Math.abs(r.probability_estimate-f.expected.probability)<1e-9);
  assert.equal(r.eligible,f.expected.eligible);
  assert.equal(r.unit_cost,f.expected.unit_cost);
 }
});
test("missing or future candles cannot trigger the DOWN shadow",()=>{
 const f=fixtures[0];const incomplete=evaluateDownResearch({...f,candles:f.candles.slice(1)});
 assert.equal(incomplete.available,false);assert.equal(incomplete.eligible,false);
 const extra={...f.candles.at(-1),time:f.market.close_ts*1000,close:1};
 assert.deepEqual(evaluateDownResearch({...f,candles:[...f.candles,extra]}),evaluateDownResearch(f));
});
test("missing completed quote and invalid strike cannot trigger",()=>{
 const f=fixtures[0];assert.equal(evaluateDownResearch({...f,quoteCandles:f.quoteCandles.slice(1)}).eligible,false);
 assert.equal(evaluateDownResearch({...f,market:{...f.market,strike:null}}).available,false);
});
