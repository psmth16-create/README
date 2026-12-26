import test from "node:test";
import assert from "node:assert/strict";
import {captureCheckpointForecast,checkpointForecastSummary,scoreCheckpointContract,CHECKPOINT_MODEL,CHECKPOINT_SOURCE} from "../src/checkpoint-forecast-score.js";
import {captureCheckpointQuote,scoreCheckpointQuoteContract,checkpointQuoteSummary,checkpointQuoteAuditFor,sanitizeCheckpointQuoteAudit,quoteFeeTicks} from "../src/checkpoint-quote-attribution.js";
const MIN=60000,OPEN=Date.parse("2026-12-25T20:00:00Z"),ticker="KXBTC15M-FIXTURE-001",iso=t=>new Date(t).toISOString();
function fixture(open,h,bid,ask,direction="UP",high=true){
 const at=open+h*MIN,now=at+1000,o={ticker,open,close:open+15*MIN,scoring_policy:"FRESH_BOOK_V1",scheduled_at:at,snapshot_started_at:at+100,snapshot_at:at+101,decision_at:now-100,observed_at:now};
 const m={ticker,open_time:iso(open),close_time:iso(open+15*MIN),yes_ask:.97,yes_bid:.96}; // listing deliberately irrelevant
 const book={observed_at:now-200,yes_bids_top:[[bid,5]],yes_asks_top:[[ask,3]],no_bids_top:[[Number((1-ask).toFixed(4)),3]],no_asks_top:[[Number((1-bid).toFixed(4)),5]]};
 const s={kalshi:{ok:true,market:m,orderbook:book}};
 o.checkpoint_forecast_v1=captureCheckpointForecast(s,o,()=>({model:CHECKPOINT_MODEL,source:CHECKPOINT_SOURCE,contract_ticker:ticker,elapsed_minutes:h,remaining_minutes_at_checkpoint:15-h,decision_ts:at/1000,as_of_completed_at:at,captured_at:now,snapshot_started_at:o.snapshot_started_at,decision_captured_at:o.decision_at,status:"AVAILABLE",available:true,executable:false,direction,confidence_high:high,up_probability_estimate:direction==="UP"?.8:.2}));
 o.checkpoint_quote_v1=captureCheckpointQuote(s,o);
 return {o,s,book};
}
const contract=(open,result,observations,official_status="finalized")=>({ticker,open,close:open+15*MIN,result,observations,official_status});
test("exact directly observed one-contract quotes, listing ignored, fee estimate distinguished, stale and subunit fail closed",()=>{
 const {o,s,book}=fixture(OPEN,3,.88,.90),p=o.checkpoint_quote_v1;
 assert.equal(p.status,"CAPTURED");assert.equal(p.sides.UP.ask_ticks,9000);assert.equal(p.sides.UP.bid_ticks,8800);assert.equal(p.sides.DOWN.ask_ticks,1200);assert.equal(p.sides.UP.estimated_fee_ticks,100);assert.equal(quoteFeeTicks(4000),200);
 assert.equal(p.book_at,book.observed_at);assert.equal(p.executable,undefined);assert.equal(p.ticker,undefined);
 const bad=structuredClone(s);bad.kalshi.orderbook.observed_at=o.snapshot_started_at-1;assert.equal(captureCheckpointQuote(bad,o).status,"UNAVAILABLE");
 bad.kalshi.orderbook.observed_at=o.decision_at+1;assert.equal(captureCheckpointQuote(bad,o).status,"UNAVAILABLE");
 delete bad.kalshi.orderbook.observed_at;assert.equal(captureCheckpointQuote(bad,o).status,"UNAVAILABLE");
 const thin=structuredClone(s);thin.kalshi.orderbook.yes_asks_top[0][1]=.9999;thin.kalshi.orderbook.no_bids_top[0][1]=.9999;assert.equal(captureCheckpointQuote(thin,o).status,"UNAVAILABLE");
 const wrong=structuredClone(s);wrong.kalshi.market.ticker="OTHER";assert.equal(captureCheckpointQuote(wrong,o).status,"UNAVAILABLE");
 const late={...o,snapshot_started_at:o.snapshot_started_at+MIN,snapshot_at:o.snapshot_at+MIN,decision_at:o.decision_at+MIN,observed_at:o.observed_at+MIN};assert.equal(captureCheckpointQuote(s,late).status,"LATE");
 const unverified={...o,observed_at:o.snapshot_started_at+10001};assert.equal(captureCheckpointQuote(s,unverified).status,"UNVERIFIED");
 assert.equal(captureCheckpointQuote(s,{...o,scheduled_at:OPEN+4*MIN}),null);
});
test("aggregate hypothetical net ROI is cost-weighted, respects separate 1.1x gross/fee thresholds and quote gaps; same-side repricing no hindsight",()=>{
 const b={},first=fixture(OPEN,3,.88,.90,"UP",true).o,later=fixture(OPEN,6,.93,.95,"DOWN",false).o,last=fixture(OPEN,9,.89,.91,"UP",false).o;
 // Later model unavailable still has an exact observed two-sided quote.
 last.checkpoint_forecast_v1={...last.checkpoint_forecast_v1,status:"UNAVAILABLE"};
 scoreCheckpointQuoteContract(b,contract(OPEN-15*MIN,"UP",[]),OPEN);
 scoreCheckpointQuoteContract(b,contract(OPEN,"VOID",[first,later]),OPEN);
 scoreCheckpointQuoteContract(b,contract(OPEN,"UP",[first,later],"determined"),OPEN);
 assert.equal(b.checkpoint_quote_models,undefined);
 scoreCheckpointQuoteContract(b,contract(OPEN,"UP",[first,later,last]),OPEN);
 const second=OPEN+15*MIN,losing=fixture(second,3,.38,.40,"UP",false).o;
 scoreCheckpointQuoteContract(b,contract(second,"DOWN",[losing]),OPEN);
 const third=OPEN+30*MIN,unquoted=fixture(third,3,.90,.91,"UP",true).o;unquoted.checkpoint_quote_v1={...unquoted.checkpoint_quote_v1,status:"UNAVAILABLE"};
 scoreCheckpointQuoteContract(b,contract(third,"UP",[unquoted]),OPEN);
 const fourth=OPEN+45*MIN,late=fixture(fourth,3,.38,.40,"UP",true).o;late.snapshot_started_at+=MIN;late.snapshot_at+=MIN;late.decision_at+=MIN;late.observed_at+=MIN;
 scoreCheckpointQuoteContract(b,contract(fourth,"UP",[late]),OPEN);
 const r=checkpointQuoteSummary([{},b],OPEN,OPEN+86400000),[h3,h6,h9]=r.horizons;
 assert.deepEqual([h3.finalized,h3.captured,h3.unavailable,h3.late],[4,2,1,1]);
 assert.deepEqual([h3.all.forecast_calls,h3.all.quoted,h3.all.unquoted,h3.all.correct,h3.all.wrong],[3,2,1,1,1]);
 assert.equal(h3.all.total_estimated_cost,1.33);assert.equal(h3.all.estimated_fees,.03);assert.equal(h3.all.hypothetical_settlement_value,1);assert.equal(h3.all.hypothetical_net,-.33);assert.ok(Math.abs(h3.all.net_roi-(-3300/13300))<1e-12);
 assert.equal(h3.all.gross_at_most_1_1,0);assert.equal(h3.all.after_fee_at_most_1_1,1);assert.equal(h3.selected.forecast_calls,2);assert.equal(h3.selected.quoted,1);assert.equal(h3.selected.after_fee_at_most_1_1,1);
 assert.equal(h6.all.by_direction.DOWN.quoted,1);assert.equal(h9.captured,1);assert.equal(h9.all.quoted,0);
 const pair=r.repricing[0].all;assert.equal(pair.forecast_calls,3);assert.equal(pair.paired,1);assert.equal(pair.earlier_cheaper,1);assert.equal(pair.mean_earlier_ask,.9);assert.equal(pair.mean_later_ask,.95);assert.equal(pair.mean_later_minus_earlier_ask,.05);assert.equal(pair.mean_elapsed_seconds,180);
 assert.equal(r.repricing[1].all.paired,1);assert.equal(r.repricing[1].all.mean_later_ask,.91);
 const forecastBucket={};scoreCheckpointContract(forecastBucket,contract(third,"UP",[unquoted]),OPEN);scoreCheckpointContract(forecastBucket,contract(fourth,"UP",[late]),OPEN);
 const f=checkpointForecastSummary([forecastBucket],OPEN,OPEN+86400000).horizons[0];assert.equal(f.all.correct,1);assert.equal(f.all.wrong,0);assert.equal(f.late,1); // no fee or quote failure counted as wrong
 const g={};scoreCheckpointQuoteContract(g,contract(third,"UP",[fixture(third,3,.9,.91).o]),OPEN);const x=checkpointQuoteSummary([g],OPEN,OPEN+86400000).horizons[0].all;assert.equal(x.gross_at_most_1_1,1);assert.equal(x.after_fee_at_most_1_1,1);
});
test("optional authenticated quote audit rejects altered fee or timestamps; no raw provider/ticker and legacy null",()=>{
 const a=fixture(OPEN,3,.4,.42).o,b=fixture(OPEN,6,.5,.55,"DOWN").o,c=contract(OPEN,"UP",[a,b]),q=checkpointQuoteAuditFor(c,OPEN);
 assert.equal(q.horizons[2].status,"MISSING");q.horizons[0].raw="NOT EXPOSED";
 const clean=sanitizeCheckpointQuoteAudit(q,OPEN,OPEN+15*MIN,a.observed_at,b.observed_at);
 assert.equal(clean.horizons[0].sides.UP.ask_ticks,4200);assert.equal(clean.horizons[0].raw,undefined);assert.equal(clean.horizons[0].ticker,undefined);
 assert.equal(sanitizeCheckpointQuoteAudit(undefined,OPEN,OPEN+15*MIN,a.observed_at,b.observed_at),null);
 const changed=structuredClone(q);changed.horizons[0].sides.UP.estimated_fee_ticks=0;
 assert.equal(sanitizeCheckpointQuoteAudit(changed,OPEN,OPEN+15*MIN,a.observed_at,b.observed_at).horizons[0].status,"UNVERIFIED");
 const future=structuredClone(q);future.horizons[0].book_at=future.horizons[0].decision_at+1;
 assert.equal(sanitizeCheckpointQuoteAudit(future,OPEN,OPEN+15*MIN,a.observed_at,b.observed_at).horizons[0].status,"UNVERIFIED");
});
