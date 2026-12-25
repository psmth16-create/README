import test from "node:test";
import assert from "node:assert/strict";
import {evaluateFlow,scoreFlow,summarizeFlow,FLOW_OPEN_LOCK,FLOW_SOURCE} from "../src/aggregate-flow-diagnostics-v1.js";
const market={ticker:"FIXTURE",open_ts:FLOW_OPEN_LOCK,close_ts:FLOW_OPEN_LOCK+900,strike:99};
const t=market.close_ts-720;
function rows(){return Array.from({length:21},(_,i)=>{const tm=(t-(21-i)*60)*1000;return i===20?[tm,"100","102","100","102","1",tm+59999,"100",10,"0.8","80","0"]:[tm,"100","101","99","100","1",tm+59999,"30",10,"0.5","15","0"];});}
const quotes=[{end_period_ts:t,yes_bid:{close_dollars:"0.65"},yes_ask:{close_dollars:"0.67"}}];
const input=()=>({market,rawKlines:rows(),quoteCandles:quotes,source:FLOW_SOURCE});
test("fixed flow diagnostics and estimated outcome cost; no executable recommendation",()=>{
 const r=evaluateFlow(input());
 assert.equal(r.available,true);assert.equal(r.taker_buy_quote_fraction,.8);assert.equal(r.trade_count,10);assert.equal(r.mean_ticket_quote,10);assert.equal(r.rules.FLOW_65,"UP");assert.equal(r.rules.ACTIVE_FLOW_65,"UP");assert.equal(r.rules.FLOW_DISPLACEMENT,"UP");assert.equal(r.rules.PERSISTENT_FLOW_DISPLACEMENT,"UP");assert.equal(r.rules.LARGE_MEAN_TICKET_PROXY,"UP");assert.equal(r.rules.FLOW_MARKET_STRIKE_AGREEMENT,"UP");assert.equal(r.executable,false);assert.equal(r.quote_eligible,true);
 const s=summarizeFlow([scoreFlow(r,"UP"),scoreFlow(r,"DOWN")]).rules.FLOW_65.ALL;
 assert.equal(s.calls,2);assert.equal(s.correct,1);assert.equal(s.eligible,2);assert.equal(s.estimated_net,Number((1-2*r.unit_cost).toFixed(4)));
});
test("cutoff, exact source, incomplete/duplicate rows and future inputs",()=>{
 const i=input();assert.equal(evaluateFlow({...i,source:"Coinbase"}).available,false);
 assert.equal(evaluateFlow({...i,market:{...market,open_ts:market.open_ts-900,close_ts:market.close_ts-900}}).available,false);
 assert.equal(evaluateFlow({...i,rawKlines:i.rawKlines.slice(1)}).available,false);
 assert.equal(evaluateFlow({...i,rawKlines:[...i.rawKlines,i.rawKlines[0]]}).available,false);
 const future=[t*1000,100,200,100,200,1,t*1000+59999,100,10,1,100,0];
 assert.deepEqual(evaluateFlow({...i,rawKlines:[...i.rawKlines,future]}),evaluateFlow(i));
});
test("invalid taker data and zero-volume diagnostic availability",()=>{
 const i=input();i.rawKlines[20][10]="101";assert.equal(evaluateFlow(i).available,false);
 const j=input();j.rawKlines[20].splice(5,6,"0",j.rawKlines[20][6],"0",0,"0","0");const r=evaluateFlow(j);
 assert.equal(r.available,true);assert.equal(r.taker_buy_quote_fraction,null);assert.equal(r.mean_ticket_quote,null);assert.equal(r.rules.FLOW_65,null);assert.equal(r.quote_eligible,null);
});
test("missing or conflicting quote cannot invent eligible simulation; flow remains observable",()=>{
 const i=input(),a=evaluateFlow({...i,quoteCandles:[]});
 assert.equal(a.available,true);assert.equal(a.rules.FLOW_65,"UP");assert.equal(a.midpoint_available,false);assert.equal(a.quote_eligible,null);assert.equal(a.unit_cost,null);assert.equal(a.rules.FLOW_MARKET_STRIKE_AGREEMENT,null);
 const b=evaluateFlow({...i,quoteCandles:[...quotes,{...quotes[0],yes_ask:{close_dollars:"0.68"}}]});assert.equal(b.midpoint_available,false);
 assert.equal(summarizeFlow([scoreFlow(a,"UP")]).rules.FLOW_65.ALL.estimated_net,null);
});
