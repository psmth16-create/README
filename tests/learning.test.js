import test from "node:test";
import assert from "node:assert/strict";
import { buildLearningReport, learningEntryGate } from "../src/learning.js";

function trade(direction, won, rsi, pnl, status="RESOLVED") {
  return { direction, won: won ? 1 : 0, status, net_pnl_per_contract: pnl,
    diagnostic_json: JSON.stringify({ metrics: { rsi_1m: rsi, volume_ratio: 1.2 }, forecast: { score: 2.4 }, paper_entry: { spread: .02 } }) };
}

test("learning report separates directional outcomes and losing cohorts", () => {
  const rows = [
    ...Array.from({length: 10}, (_, i) => trade("UP", i < 3, 65, i < 3 ? .2 : -.8)),
    ...Array.from({length: 10}, (_, i) => trade("DOWN", i < 7, 50, i < 7 ? .2 : -.8))
  ];
  const report = buildLearningReport(rows);
  assert.equal(report.settled_sample, 20);
  assert.equal(report.directions.UP.trades, 10);
  assert.equal(report.directions.DOWN.wins, 7);
  assert.equal(report.adaptive_policy.automatic_strategy_changes, false);
  assert.equal(report.adaptive_policy.live_orders, false);
});

test("learning gate does not overreact to a small sample", () => {
  const rows = Array.from({length: 9}, () => trade("DOWN", false, 50, -.6));
  const gate = learningEntryGate(rows, { direction: "DOWN", metrics: { rsi_1m: 50 } });
  assert.equal(gate.blocked, false);
  assert.equal(gate.sample, 9);
  assert.equal(gate.minimum_for_review, 25);
});

test("learning gate never alters entries even when a mature cohort is losing", () => {
  const rows = Array.from({length: 25}, () => trade("DOWN", false, 50, -.6));
  const gate = learningEntryGate(rows, { direction: "DOWN", metrics: { rsi_1m: 52 } });
  assert.equal(gate.blocked, false);
  assert.equal(gate.mode, "ADVISORY_ONLY");
  assert.equal(gate.sample, 25);
});

test("learning gate keeps a profitable mature cohort enabled", () => {
  const rows = Array.from({length: 25}, (_, i) => trade("UP", i < 20, 55, i < 20 ? .2 : -.1));
  const gate = learningEntryGate(rows, { direction: "UP", metrics: { rsi_1m: 55 } });
  assert.equal(gate.blocked, false);
  assert.equal(gate.mode, "ADVISORY_ONLY");
});
