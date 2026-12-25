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


test("learning report separates UP and DOWN cohorts and evaluates a chronological holdout", () => {
  const rows = Array.from({length: 50}, (_, i) => ({
    ...trade(i % 2 ? "DOWN" : "UP", i < 35, i % 2 ? 50 : 65, i < 35 ? .2 : -.3),
    ticker: "KXBTC15M-" + i,
    created_at: new Date(Date.UTC(2026, 0, 1) + i * 900000).toISOString(),
    settled_at: new Date(Date.UTC(2026, 0, 1) + i * 900000 + 600000).toISOString(),
    miss_reason: i >= 35 ? "weak volume; bearish momentum absent" : ""
  }));
  const report = buildLearningReport(rows);
  assert.equal(report.model, "SETTLEMENT_FEEDBACK_V2");
  assert.equal(report.chronological_split.training_sample, 35);
  assert.equal(report.chronological_split.holdout_sample, 15);
  assert.equal(report.overall.untouched_holdout.trades, 15);
  assert.equal(report.directions.DOWN.trades, 25);
  assert.equal(report.directions.UP.trades, 25);
  assert.ok(report.recurring_loss_reasons.some(x => x.reason === "weak volume"));
  assert.equal(report.recent_feedback.length, 10);
  assert.equal(report.adaptive_policy.automatic_strategy_changes, false);
});

test("learning report does not claim candidate promotion before evidence thresholds", () => {
  const rows = Array.from({length: 20}, (_, i) => ({
    ...trade("DOWN", false, 50, -.6),
    settled_at: new Date(Date.UTC(2026, 0, 1) + i * 900000).toISOString()
  }));
  const report = buildLearningReport(rows);
  assert.equal(report.learning_status, "COLLECTING_EVIDENCE");
  assert.equal(report.recommendations.length, 0);
});


test("repeated entries in one contract window count as one independent learning sample", () => {
  const rows = [
    { ...trade("DOWN", false, 31, -.28), ticker: "KXBTC15M-DUP", created_at: "2026-01-01T00:00:00Z", settled_at: "2026-01-01T00:15:00Z" },
    { ...trade("DOWN", false, 45, -.33), ticker: "KXBTC15M-DUP", created_at: "2026-01-01T00:05:00Z", settled_at: "2026-01-01T00:15:00Z" },
    { ...trade("UP", true, 55, .2), ticker: "KXBTC15M-NEXT", created_at: "2026-01-01T00:15:00Z", settled_at: "2026-01-01T00:30:00Z" }
  ];
  const report = buildLearningReport(rows);
  assert.equal(report.settled_trade_entries, 3);
  assert.equal(report.independent_market_windows, 2);
  assert.equal(report.settled_sample, 2);
  assert.equal(report.directions.DOWN.trades, 1);
  assert.equal(report.recent_feedback.find(x => x.ticker === "KXBTC15M-DUP").entry_count, 2);
});
