import test from "node:test";
import assert from "node:assert/strict";
import { analyzeMarket } from "../src/strategy.js";

test("insufficient candle history always returns WAIT and never executes",()=>{
  const result=analyzeMarket({candles:[]});
  assert.equal(result.direction,"WAIT");
  assert.equal(result.executable,false);
  assert.equal(result.mode,undefined);
});
test("signal engine labels its outputs paper-only and non-executable when data is present",()=>{
  const candles=[];
  const start=Date.now()-300*60000;
  for(let i=0;i<300;i++){
    const close=65000+Math.sin(i/4)*18+i*0.15;
    candles.push({time:start+i*60000,open:close-1,high:close+2,low:close-2,close,volume:10+(i%7)});
  }
  const result=analyzeMarket({candles,market:{close_time:new Date(Date.now()+300000).toISOString()}});
  assert.equal(result.executable,false);
  assert.ok(["UP","DOWN","WAIT"].includes(result.direction));
  assert.equal(result.confidence_type,"heuristic_score_not_probability");
});
