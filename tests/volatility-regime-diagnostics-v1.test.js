import test from "node:test";
import assert from "node:assert/strict";
import {analyzeMarket} from "../src/strategy.js";
import {classifyVolatility,evaluateRegime,scoreRegime,summarizeRegime,REGIME_OPEN_LOCK,REGIME_SOURCE} from "../src/volatility-regime-diagnostics-v1.js";
const market={ticker:"FIXTURE",open_ts:REGIME_OPEN_LOCK,close_ts:REGIME_OPEN_LOCK+900,strike:100};
const t=market.close_ts-720,quote=[{end_period_ts:t,yes_bid:{close_dollars:"0.52"},yes_ask:{close_dollars:"0.54"}}];
function bars(){let c=100;return Array.from({length:359},(_,i)=>{const tm=(t-(359-i)*60)*1000,o=c;c*=Math.exp((i%2?-.0009:.0004));return [tm,o,Math.max(o,c)*1.0001,Math.min(o,c)*.9999,c,10,tm+59999];});}
const input=()=>({market,rawKlines:bars(),quoteCandles:quote,source:REGIME_SOURCE});
function closes(mult){let c=100;return [c,...Array.from({length:75},(_,i)=>{c*=Math.exp((i%2?1:-1)*.001*(i<60?1:mult));return c;})];}
test("fixed volatility bands: prior 60 completed returns vs last 15",()=>{
 assert.equal(classifyVolatility(closes(.5)).regime,"QUIET");assert.equal(classifyVolatility(closes(1)).regime,"NORMAL");assert.equal(classifyVolatility(closes(2)).regime,"EXPANDING");
 assert.equal(classifyVolatility(Array(76).fill(100)),null);
});
test("technical parity with existing strategy and fixed cohort, no executable action",()=>{
 const i=input(),r=evaluateRegime(i),candles=i.rawKlines.map(x=>({time:x[0],open:x[1],high:x[2],low:x[3],close:x[4],volume:x[5]}));
 assert.equal(r.available,true);
 const expected=analyzeMarket({candles,now:t*1000,market:{ticker:market.ticker,open_time:new Date(market.open_ts*1000).toISOString(),close_time:new Date(market.close_ts*1000).toISOString(),floor_strike:market.strike,yes_bid_dollars:.52,yes_ask_dollars:.54,no_bid_dollars:1-.54,no_ask_dollars:1-.52}});
 assert.equal(r.technical_direction,expected.direction);assert.equal(r.confluence_score,expected.direction==="WAIT"?null:expected.confidence);assert.equal(r.regime,"NORMAL");assert.equal(r.normal_down,expected.direction==="DOWN");assert.equal(r.executable,false);
});
test("source, cutoff, duplicates and exact completed rows; later candles ignored",()=>{
 const i=input();
 assert.equal(evaluateRegime({...i,source:"Coinbase"}).available,false);
 assert.equal(evaluateRegime({...i,market:{...market,open_ts:market.open_ts-900,close_ts:market.close_ts-900}}).available,false);
 assert.equal(evaluateRegime({...i,rawKlines:i.rawKlines.slice(1)}).available,false);
 assert.equal(evaluateRegime({...i,rawKlines:[...i.rawKlines,i.rawKlines[0]]}).available,false);
 const bad=i.rawKlines.map(x=>[...x]);bad.at(-1)[6]=t*1000;assert.equal(evaluateRegime({...i,rawKlines:bad}).available,false);
 assert.deepEqual(evaluateRegime({...i,rawKlines:[...i.rawKlines,[t*1000,100,200,100,200,1,t*1000+59999]]}),evaluateRegime(i));
});
test("missing/conflicting quote leaves observable technical direction but no quote eligibility",()=>{
 const i=input(),r=evaluateRegime({...i,quoteCandles:[]});assert.equal(r.available,true);assert.equal(r.technical_direction,evaluateRegime(i).technical_direction);assert.equal(r.quote_eligible,null);assert.equal(r.unit_cost,null);
 const dup={...quote[0],yes_ask:{close_dollars:"0.55"}};assert.equal(evaluateRegime({...i,quoteCandles:[...quote,dup]}).midpoint_available,false);
});
test("cohort denominators, both sides, WAIT and missing distinct; net only eligible quote",()=>{
 const records=[
  scoreRegime({available:true,regime:"NORMAL",technical_direction:"DOWN",quote_eligible:true,unit_cost:.62,midpoint_available:true,midpoint_direction:"DOWN"},"DOWN"),
  scoreRegime({available:true,regime:"NORMAL",technical_direction:"DOWN",quote_eligible:true,unit_cost:.55,midpoint_available:true,midpoint_direction:"UP"},"UP"),
  scoreRegime({available:true,regime:"NORMAL",technical_direction:"UP",quote_eligible:null,unit_cost:null},"UP"),
  scoreRegime({available:true,regime:"QUIET",technical_direction:"WAIT"},"UP"),
  scoreRegime({available:false},"DOWN")
 ],s=summarizeRegime(records);
 assert.equal(s.total,5);assert.equal(s.available,4);assert.equal(s.unavailable,1);assert.equal(s.technical.wait,1);
 assert.equal(s.normal_down.calls,2);assert.equal(s.normal_down.correct,1);assert.equal(s.normal_down.coverage,.4);assert.equal(s.normal_down.within_cohort_coverage,2/3);assert.equal(s.normal_down.paired_midpoint_correct,2);assert.equal(s.normal_down.estimated_net,-.17);assert.equal(s.regimes.NORMAL.UP.eligible,0);assert.equal(s.regimes.NORMAL.UP.estimated_net,null);
});
