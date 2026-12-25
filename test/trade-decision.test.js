import test from "node:test";
import assert from "node:assert/strict";
import { evaluatePaperEntry } from "../src/trade-decision.js";

const market = {ticker:"KXBTC15M-TEST",yes_bid:0.48,yes_ask:0.52,no_bid:0.47,no_ask:0.51};

test("allows UP paper entry only with valid two-sided quote and sufficient time",()=>{
  const r=evaluatePaperEntry({direction:"UP",market,secondsRemaining:500});
  assert.equal(r.eligible,true);
  assert.equal(r.direction,"UP");
  assert.equal(r.ask,0.52);
  assert.ok(Math.abs(r.spread-0.04)<1e-10);
});

test("uses DOWN contract quotes for DOWN forecast",()=>{
  const r=evaluatePaperEntry({direction:"DOWN",market,secondsRemaining:500});
  assert.equal(r.eligible,true);
  assert.equal(r.ask,0.51);
  assert.equal(r.bid,0.47);
});

test("blocks missing or invalid quote",()=>{
  assert.equal(evaluatePaperEntry({direction:"UP",market:{ticker:market.ticker,yes_ask:0.52},secondsRemaining:500}).eligible,false);
  assert.equal(evaluatePaperEntry({direction:"UP",market:{...market,yes_bid:0.60},secondsRemaining:500}).eligible,false);
});

test("blocks wide spreads, late entries, and no direction",()=>{
  assert.equal(evaluatePaperEntry({direction:"UP",market:{...market,yes_bid:0.30,yes_ask:0.50},secondsRemaining:500}).eligible,false);
  assert.equal(evaluatePaperEntry({direction:"UP",market,secondsRemaining:90}).eligible,false);
  assert.equal(evaluatePaperEntry({direction:"WAIT",market,secondsRemaining:500}).eligible,false);
});

test("blocks a fee-adjusted entry with no positive maximum payout",()=>{
  const r=evaluatePaperEntry({direction:"UP",market:{...market,yes_bid:0.98,yes_ask:0.995},secondsRemaining:500});
  assert.equal(r.eligible,false);
});

test("blocks a forecast when the analysis engine has raised a market-data conflict",()=>{
  const r=evaluatePaperEntry({direction:"UP",market,secondsRemaining:500,blockedReason:"Coinbase and Kraken spot feeds disagree; signals are suppressed."});
  assert.equal(r.eligible,false);
  assert.match(r.reason,/feeds disagree/);
});
