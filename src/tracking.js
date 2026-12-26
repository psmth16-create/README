import {bookQuote} from "./market-integrity.js";
const SPOT_SOURCES = ["coinbase", "binance", "kraken"];
const REQUIRED_SOURCES = ["kalshi", "orderbook", "candles", "database", "settlement", "tracking"];

export function snapshotSourceChecks(snapshot, {
  databaseOk = true,
  settlementOk = true,
  trackingOk = true,
  databaseError = null,
  settlementError = null,
  trackingError = null
} = {}) {
  const d = snapshot || {},bookOk=d.kalshi?.ok===true&&!!bookQuote(d.kalshi.orderbook,"UP");
  return [
    { source: "kalshi", ok: d.kalshi?.ok === true, error: d.kalshi?.ok ? null : (d.kalshi?.error || "Kalshi market feed unavailable") },
    { source: "orderbook", ok: bookOk, error: bookOk ? null : (d.kalshi?.error || "Kalshi order book unavailable") },
    { source: "coinbase", ok: d.coinbase?.ok === true, error: d.coinbase?.ok ? null : (d.coinbase?.error || "Coinbase feed unavailable") },
    { source: "binance", ok: d.binance?.ok === true, error: d.binance?.ok ? null : (d.binance?.error || "Binance feed unavailable") },
    { source: "kraken", ok: d.kraken?.ok === true, error: d.kraken?.ok ? null : (d.kraken?.error || "Kraken feed unavailable") },
    { source: "candles", ok: d.candles?.ok === true, error: d.candles?.ok ? null : (d.candles?.error || "Completed candle feed unavailable") },
    { source: "database", ok: databaseOk, error: databaseOk ? null : (databaseError || "D1 database unavailable") },
    { source: "settlement", ok: settlementOk, error: settlementOk ? null : (settlementError || "Settlement verification incomplete") },
    { source: "tracking", ok: trackingOk, error: trackingOk ? null : (trackingError || "One or more tracking writes failed") }
  ];
}

export function classifySourceHealth(row, now = Date.now(), maxAgeMs = 150000) {
  const lastSuccess = row?.last_success_at ? Date.parse(row.last_success_at) : NaN;
  const ageMs = Number.isFinite(lastSuccess) ? Math.max(0, now - lastSuccess) : null;
  let status = "NEVER_OK";
  if (ageMs !== null) {
    if (ageMs > maxAgeMs) status = "STALE";
    else if (Number(row?.consecutive_failures || 0) > 0 || row?.last_status === "ERROR") status = "DEGRADED";
    else status = "OK";
  }
  return {
    source: row?.source || "unknown",
    status,
    age_seconds: ageMs === null ? null : Math.floor(ageMs / 1000),
    consecutive_failures: Number(row?.consecutive_failures || 0),
    last_success_at: row?.last_success_at || null,
    last_failure_at: row?.last_failure_at || null,
    last_error: row?.last_error || null,
    last_latency_ms: row?.last_latency_ms == null ? null : Number(row.last_latency_ms)
  };
}

export function buildTrackingHealth(sourceRows = [], latestRun = null, now = Date.now()) {
  const sources = sourceRows.map(row => classifySourceHealth(row, now));
  const byName = new Map(sources.map(row => [row.source, row]));
  const missing = REQUIRED_SOURCES.filter(name => byName.get(name)?.status !== "OK");
  const healthySpotFeeds = SPOT_SOURCES.filter(name => byName.get(name)?.status === "OK").length;
  const runTime = latestRun?.completed_at ? Date.parse(latestRun.completed_at) : NaN;
  const runAgeSeconds = Number.isFinite(runTime) ? Math.max(0, Math.floor((now - runTime) / 1000)) : null;
  const runStale = runAgeSeconds === null || runAgeSeconds > 150;
  const status = runStale ? "STALE" : (missing.length === 0 && healthySpotFeeds >= 2 ? "HEALTHY" : "DEGRADED");
  return {
    status,
    sources,
    required_source_issues: missing,
    healthy_spot_feeds: healthySpotFeeds,
    last_run: latestRun || null,
    last_run_age_seconds: runAgeSeconds,
    run_stale: runStale
  };
}
