import test from "node:test";
import assert from "node:assert/strict";
import {evaluateExitAdvisor,estimateTakerFee,buildExitAdvisor} from "../src/exit-advisor.js";
const position={status:"PENDING",ticker:"KXBTC15M-TEST",direction:"UP",entry_ask:.40,fee_per_contract:.02,diagnostic_json:JSON.stringify({contracts:3})};
const market={ticker:"KXBTC15M-TEST",yes_bid:.62,no_bid:.35};
test("estimates Kalshi taker fee and net exit P/L after both-side fees",()=>{
 assert.equal(estimateTakerFee(.5),.02);
 const x=evaluateExitAdvisor({position,market,signal:{metrics:{up_timeframes:4,down_timeframes:0,macd_1m:.2,rsi_1m:60}}});
 assert.equal(x.status,"PROFIT_OPEN");
 assert.ok(x.net_per_contract>0);
 assert.equal(x.contracts,3);
 assert.equal(x.automatic_exit,false);
});
test("take-profit requires net profit and at least two opposing warnings",()=>{
 const x=evaluateExitAdvisor({position,market:{...market,yes_bid:.70},signal:{metrics:{up_timeframes:0,down_timeframes:4,macd_1m:-.4,rsi_1m:35,up_fakeout:true}}});
 assert.equal(x.status,"TAKE_PROFIT");
 assert.ok(x.estimated_net_total>0);
});
test("exit warning is advisory when loss and reversal evidence coexist",()=>{
 const x=evaluateExitAdvisor({position,market:{...market,yes_bid:.20},signal:{metrics:{up_timeframes:0,down_timeframes:4,macd_1m:-.4,rsi_1m:35}}});
 assert.equal(x.status,"EXIT_WARNING");
 assert.equal(x.automatic_exit,false);
});
test("does not use a quote from another contract window",()=>{
 const x=evaluateExitAdvisor({position,market:{...market,ticker:"KXBTC15M-OTHER"},signal:{metrics:{}}});
 assert.equal(x.status,"WAITING_FOR_QUOTE");
 assert.equal(x.can_estimate,false);
});
test("empty and non-pending positions do not create exit calls",()=>{
 assert.equal(evaluateExitAdvisor({position:null}).status,"NO_OPEN_POSITION");
 assert.equal(buildExitAdvisor({positions:[{...position,status:"RESOLVED"}]}).positions.length,0);
});
