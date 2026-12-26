import test from "node:test";
import assert from "node:assert/strict";
import { snapshotSourceChecks, classifySourceHealth, buildTrackingHealth } from "../src/tracking.js";

test("snapshot checks distinguish independent feeds and required tracking services", () => {
  const checks = snapshotSourceChecks({
    kalshi: { ok: true, orderbook: { yes_bids: [] } },
    coinbase: { ok: true }, binance: { ok: false, error: "rate limited" },
    kraken: { ok: true }, candles: { ok: true }
  }, { databaseOk: true, settlementOk: true, trackingOk: false, trackingError: "D1 write failed" });
  assert.equal(checks.find(x => x.source === "orderbook").ok, false);
  assert.equal(checks.find(x => x.source === "binance").ok, false);
  assert.equal(checks.find(x => x.source === "tracking").error, "D1 write failed");
});

test("source freshness flags never-successful, degraded, and stale sources", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  assert.equal(classifySourceHealth({ source: "coinbase" }, now).status, "NEVER_OK");
  assert.equal(classifySourceHealth({ source: "coinbase", last_success_at: "2026-12-25T11:59:30Z", consecutive_failures: 2 }, now).status, "DEGRADED");
  assert.equal(classifySourceHealth({ source: "coinbase", last_success_at: "2026-12-25T11:55:00Z", consecutive_failures: 0 }, now).status, "STALE");
  assert.equal(classifySourceHealth({ source: "coinbase", last_success_at: "2026-12-25T11:59:30Z", consecutive_failures: 0 }, now).status, "OK");
});

test("overall health requires critical sources and at least two independent spot feeds", () => {
  const names = ["kalshi","orderbook","candles","database","settlement","tracking","coinbase","binance","kraken"];
  const rows = names.map(source => ({ source, last_success_at: "2026-12-25T11:59:30Z", last_status: "OK", consecutive_failures: 0 }));
  const run = { completed_at: "2026-12-25T11:59:30Z", status: "HEALTHY" };
  assert.equal(buildTrackingHealth(rows, run, Date.parse("2026-12-25T12:00:00Z")).status, "HEALTHY");
  const broken = rows.map(x => x.source === "settlement" ? { ...x, consecutive_failures: 1, last_status: "ERROR" } : x);
  assert.equal(buildTrackingHealth(broken, run, Date.parse("2026-12-25T12:00:00Z")).status, "DEGRADED");
  const oneSpot = rows.filter(x => x.source !== "binance" && x.source !== "kraken");
  assert.equal(buildTrackingHealth(oneSpot, run, Date.parse("2026-12-25T12:00:00Z")).status, "DEGRADED");
});

test("overall health becomes stale when the scheduled collector stops running", () => {
  const rows = ["kalshi","orderbook","candles","database","settlement","tracking","coinbase","binance"].map(source => ({ source, last_success_at: "2026-12-25T11:59:30Z", last_status: "OK" }));
  const result = buildTrackingHealth(rows, { completed_at: "2026-12-25T11:55:00Z" }, Date.parse("2026-12-25T12:00:00Z"));
  assert.equal(result.status, "STALE");
  assert.equal(result.run_stale, true);
});
