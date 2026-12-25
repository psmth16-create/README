import { readFile } from "node:fs/promises";
import { analyzeMarket } from "../src/strategy.js";

const fixture = JSON.parse(await readFile(new URL("../tests/fixtures/btcusdt-1m-history.json", import.meta.url), "utf8"));
const candles = fixture.candles;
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
  const startPrice = candles[i].open;
  const finalPrice = candles[i + 14].close;
  const pct = (finalPrice / startPrice - 1) * 100;
  const atrProxy = Math.max(...candles.slice(Math.max(0, i - 14), i).map(c => c.high - c.low));
  const deadband = Math.max(0.02, startPrice > 0 ? atrProxy / startPrice * 100 * 0.15 : 0.02);
  const outcome = classify(pct, deadband);
  const at13 = evaluateAt(i, 13);
  const at12 = evaluateAt(i, 12);
  const momentum = (candles[i + 12].close / candles[i + 7].close - 1) * 100;
  const momentumDirection = Math.abs(momentum) < 0.005 ? "WAIT" : momentum > 0 ? "UP" : "DOWN";
  const hybrid = at13.forecast?.bias === "UP" || at13.forecast?.bias === "DOWN"
    ? at13.forecast.bias
    : at13.forecast?.short_term_bias === "UP" || at13.forecast?.short_term_bias === "DOWN"
      ? at13.forecast.short_term_bias : momentumDirection;
  results.push({
    time: new Date(start).toISOString(), outcome, move_pct: Number(pct.toFixed(5)),
    at13: at13.direction, forecast13: at13.forecast?.bias || "NEUTRAL", short13: at13.forecast?.short_term_bias || "NEUTRAL",
    hybrid13: hybrid, forced13: hybrid === "WAIT" ? (at13.forecast?.score >= 0 ? "UP" : "DOWN") : hybrid, momentum13: momentumDirection, at12: at12.direction,
    forecast12: at12.forecast?.bias || "NEUTRAL", short12: at12.forecast?.short_term_bias || "NEUTRAL",
    hybrid12: at12.forecast?.bias === "UP" || at12.forecast?.bias === "DOWN" ? at12.forecast.bias :
      at12.forecast?.short_term_bias === "UP" || at12.forecast?.short_term_bias === "DOWN" ? at12.forecast.short_term_bias :
      ((candles[i + 11].close / candles[i + 6].close - 1) * 100 >= 0 ? "UP" : "DOWN"),
  });
  i += 15;
}
const split = Math.floor(results.length * 0.7);
const train = results.slice(0, split), holdout = results.slice(split);
const candidates = ["at13","forecast13","short13","hybrid13","forced13","momentum13","at12","forecast12","short12","hybrid12"];
const report = {
  source: fixture.source, retrieved_at: fixture.retrieved_at, range_start: fixture.range_start,
  range_end: fixture.range_end, candle_count: candles.length, total_windows: results.length,
  split: { training_windows: train.length, untouched_holdout_windows: holdout.length, method: "chronological 70/30; no random shuffle" },
  outcomes: { UP: results.filter(r=>r.outcome==="UP").length, DOWN: results.filter(r=>r.outcome==="DOWN").length, FLAT: results.filter(r=>r.outcome==="FLAT").length },
  candidates: Object.fromEntries(candidates.map(key => [key, {
    all: stats(results,key), training: stats(train,key), untouched_holdout: stats(holdout,key)
  }])),
  warning: "BTC spot direction proxy, not official Kalshi BRTI settlement or profitable trade proof. Entry quotes, spreads, fees and slippage are not included. Historical signals use only candles completed by the decision timestamp."
};
console.log("EARLY_ENTRY_HISTORICAL_BACKTEST " + JSON.stringify(report));
