import { readFile } from "node:fs/promises";
import { analyzeMarket } from "../src/strategy.js";

const fixture = JSON.parse(await readFile(new URL("../tests/fixtures/btcusdt-1m-history.json", import.meta.url), "utf8"));
let candles = fixture.candles;
let dataSource = fixture.source + " (7-day fallback)";
let retrievalWarning = null;
const historyEnd = Date.now();
const historyStart = historyEnd - 30 * 24 * 60 * 60 * 1000;
try {
  const hosts = ["https://data-api.binance.vision", "https://api.binance.us", "https://api.binance.com"];
  let fetched = null, fetchError = null;
  for (const host of hosts) {
    try {
      const rows = [];
      let cursor = historyStart;
      while (cursor < historyEnd) {
        const url = host + "/api/v3/klines?symbol=BTCUSDT&interval=1m&startTime=" + cursor + "&endTime=" + historyEnd + "&limit=1000";
        const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error(host + " HTTP " + response.status);
        const page = await response.json();
        if (!Array.isArray(page) || !page.length) break;
        rows.push(...page.map(x => ({time:Number(x[0]),open:Number(x[1]),high:Number(x[2]),low:Number(x[3]),close:Number(x[4]),volume:Number(x[5])})));
        const next = Number(page.at(-1)[0]) + 60_000;
        if (!Number.isFinite(next) || next <= cursor) throw new Error("Historical pagination did not advance.");
        cursor = next;
        if (page.length < 1000) break;
      }
      if (rows.length >= 25_000) { fetched = rows; dataSource = "Binance public BTCUSDT 1m REST history (" + host + ")"; break; }
      throw new Error("Only " + rows.length + " historical candles returned.");
    } catch (error) { fetchError = String(error?.message || error); }
  }
  if (fetched) candles = fetched;
  else retrievalWarning = "30-day history unavailable; used the committed 10,000-candle fallback. " + fetchError;
} catch (error) {
  retrievalWarning = "30-day history fetch failed; used the committed 10,000-candle fallback. " + String(error?.message || error);
}
const WINDOW = 15 * 60_000;
const results = [];

function classify(pct, deadband) {
  if (Math.abs(pct) <= deadband) return "FLAT";
  return pct > 0 ? "UP" : "DOWN";
}
function stats(rows, key) {
  const calls = rows.filter(r => r[key] === "UP" || r[key] === "DOWN");
  const wins = calls.filter(r => r[key] === r.outcome).length;
  const ups = calls.filter(r => r[key] === "UP");
  const downs = calls.filter(r => r[key] === "DOWN");
  const directional = rows.filter(r => r.outcome !== "FLAT");
  return {
    windows: rows.length, calls: calls.length, coverage: rows.length ? calls.length / rows.length : null,
    wins, losses: calls.length - wins, accuracy: calls.length ? wins / calls.length : null,
    up_calls: ups.length, up_accuracy: ups.length ? ups.filter(r => r.outcome === "UP").length / ups.length : null,
    down_calls: downs.length, down_accuracy: downs.length ? downs.filter(r => r.outcome === "DOWN").length / downs.length : null,
    missed_directional: rows.filter(r => (r[key] === "WAIT" || r[key] === "NEUTRAL") && r.outcome !== "FLAT").length,
    directional_windows: directional.length
  };
}
function evaluateAt(index, minute) {
  const start = candles[index].time;
  const now = start + minute * 60_000;
  const prefix = candles.slice(Math.max(0, index + minute - 360), index + minute).filter(c => c.time + 60_000 <= now);
  const market = { ticker: "HISTORICAL-15M", open_time: new Date(start).toISOString(), close_time: new Date(start + WINDOW).toISOString() };
  return analyzeMarket({ candles: prefix, now, market });
}

for (let i = 0; i + 15 < candles.length; ) {
  const aligned = Math.ceil(candles[i].time / WINDOW) * WINDOW;
  if (candles[i].time !== aligned) { i++; continue; }
  const start = candles[i].time;
  const startPrice = (candles[i].high + candles[i].low + candles[i].close) / 3;
  const finalPrice = (candles[i + 14].high + candles[i + 14].low + candles[i + 14].close) / 3;
  const pct = (finalPrice / startPrice - 1) * 100;
  const atrProxy = Math.max(...candles.slice(Math.max(0, i - 14), i).map(c => c.high - c.low));
  const deadband = Math.max(0.02, startPrice > 0 ? atrProxy / startPrice * 100 * 0.15 : 0.02);
  const outcome = classify(pct, deadband);
  // The contract countdown starts at 15:00. Elapsed 2m = 13m remaining;
  // elapsed 3m = 12m remaining. Only completed candles are included.
  const at13 = evaluateAt(i, 2);
  const at12 = evaluateAt(i, 3);
  const momentum13 = (candles[i + 1].close / candles[i - 4].close - 1) * 100;
  const momentum12 = (candles[i + 2].close / candles[i - 3].close - 1) * 100;
  const momentum13Direction = Math.abs(momentum13) < 0.005 ? "WAIT" : momentum13 > 0 ? "UP" : "DOWN";
  const momentum12Direction = Math.abs(momentum12) < 0.005 ? "WAIT" : momentum12 > 0 ? "UP" : "DOWN";
  const spotOpen13 = candles[i + 1].close >= startPrice ? "UP" : "DOWN";
  const spotOpen12 = candles[i + 2].close >= startPrice ? "UP" : "DOWN";
  const majority = (items, tie) => {
    const up = items.filter(x => x === "UP").length, down = items.filter(x => x === "DOWN").length;
    return up === down ? tie : up > down ? "UP" : "DOWN";
  };
  const majority13 = majority([spotOpen13, momentum13Direction, at13.forecast?.bias, at13.forecast?.short_term_bias], spotOpen13);
  const majority12 = majority([spotOpen12, momentum12Direction, at12.forecast?.bias, at12.forecast?.short_term_bias], spotOpen12);
  const hybrid = at13.forecast?.bias === "UP" || at13.forecast?.bias === "DOWN"
    ? at13.forecast.bias
    : at13.forecast?.short_term_bias === "UP" || at13.forecast?.short_term_bias === "DOWN"
      ? at13.forecast.short_term_bias : momentum13Direction;
  const timingFields = {};
  for (const [remaining, elapsed] of [[4,11],[2,13]]) {
    const read = evaluateAt(i, elapsed);
    const lastIndex = i + elapsed - 1;
    const momentumPct = (candles[lastIndex].close / candles[lastIndex - 5].close - 1) * 100;
    const momentumDir = Math.abs(momentumPct) < 0.005 ? "WAIT" : momentumPct > 0 ? "UP" : "DOWN";
    const spotOpenDir = candles[lastIndex].close >= startPrice ? "UP" : "DOWN";
    const forecastDir = ["UP","DOWN"].includes(read.forecast?.bias) ? read.forecast.bias : "NEUTRAL";
    const hybridDir = forecastDir !== "NEUTRAL" ? forecastDir :
      ["UP","DOWN"].includes(read.forecast?.short_term_bias) ? read.forecast.short_term_bias : momentumDir;
    timingFields["strict_r"+remaining] = read.direction;
    timingFields["forecast_r"+remaining] = forecastDir;
    timingFields["hybrid_r"+remaining] = hybridDir;
    timingFields["spot_open_r"+remaining] = spotOpenDir;
    timingFields["momentum_r"+remaining] = momentumDir;
  }
  results.push({
    time: new Date(start).toISOString(), outcome, move_pct: Number(pct.toFixed(5)), ...timingFields,
    at13: at13.direction, forecast13: at13.forecast?.bias || "NEUTRAL", short13: at13.forecast?.short_term_bias || "NEUTRAL",
    hybrid13: hybrid, forced13: hybrid === "WAIT" ? (at13.forecast?.score >= 0 ? "UP" : "DOWN") : hybrid, momentum13: momentum13Direction, spotOpen13, majority13, at12: at12.direction,
    forecast12: at12.forecast?.bias || "NEUTRAL", short12: at12.forecast?.short_term_bias || "NEUTRAL",
    hybrid12: at12.forecast?.bias === "UP" || at12.forecast?.bias === "DOWN" ? at12.forecast.bias :
      at12.forecast?.short_term_bias === "UP" || at12.forecast?.short_term_bias === "DOWN" ? at12.forecast.short_term_bias :
      momentum12Direction,
    forced12: at12.forecast?.bias === "UP" || at12.forecast?.bias === "DOWN" ? at12.forecast.bias :
      at12.forecast?.short_term_bias === "UP" || at12.forecast?.short_term_bias === "DOWN" ? at12.forecast.short_term_bias :
      (at12.forecast?.score >= 0 ? "UP" : "DOWN"),
    momentum12: momentum12Direction, spotOpen12, majority12,
  });
  i += 15;
}
const split = Math.floor(results.length * 0.7);
const train = results.slice(0, split), holdout = results.slice(split);
const candidates = ["at13","forecast13","short13","hybrid13","forced13","momentum13","spotOpen13","majority13","at12","forecast12","short12","hybrid12","forced12","momentum12","spotOpen12","majority12",[...Array(5).keys()].flatMap((_,n)=>{const r=[10,8,6,4,2][n];return ["strict_r"+r,"forecast_r"+r,"hybrid_r"+r,"spot_open_r"+r,"momentum_r"+r];})].flat();
const report = {
  source: dataSource, retrieval_warning: retrievalWarning, retrieved_at: new Date().toISOString(), range_start: new Date(candles[0].time).toISOString(),
  range_end: new Date(candles.at(-1).time).toISOString(), candle_count: candles.length, total_windows: results.length,
  split: { training_windows: train.length, untouched_holdout_windows: holdout.length, method: "chronological 70/30; no random shuffle; decisions at 13m and 12m remaining, plus 4m and 2m remaining" },
  outcomes: { UP: results.filter(r=>r.outcome==="UP").length, DOWN: results.filter(r=>r.outcome==="DOWN").length, FLAT: results.filter(r=>r.outcome==="FLAT").length },
  candidates: Object.fromEntries(candidates.map(key => [key, {
    all: stats(results,key), training: stats(train,key), untouched_holdout: stats(holdout,key)
  }])),
  warning: "BTC spot proxy: first and last 1m typical prices approximate the contract opening/settlement minute averages but are not official BRTI observations. No historical Kalshi quotes, spreads, fees, slippage or fills are included."
};
console.log("EARLY_ENTRY_HISTORICAL_BACKTEST " + JSON.stringify(report));
