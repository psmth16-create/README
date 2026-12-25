const finite = value => Number.isFinite(Number(value)) ? Number(value) : null;

function readFeatures(row) {
  let diagnostic = {};
  try { diagnostic = JSON.parse(row.diagnostic_json || "{}"); } catch {}
  const metrics = diagnostic.metrics || {};
  const rsi = finite(metrics.rsi_1m);
  const volume = finite(metrics.volume_ratio);
  const spread = finite(diagnostic.paper_entry?.spread ?? diagnostic.paper_entry?.spread_at_entry);
  const score = finite(diagnostic.forecast?.score ?? diagnostic.window_score);
  return {
    direction: row.direction,
    rsi_band: rsi === null ? "UNKNOWN" : rsi < 40 ? "RSI_LOW" : rsi > 60 ? "RSI_HIGH" : "RSI_MID",
    volume_band: volume === null ? "UNKNOWN" : volume < 1 ? "LOW_VOLUME" : volume < 1.5 ? "NORMAL_VOLUME" : "HIGH_VOLUME",
    spread_band: spread === null ? "UNKNOWN" : spread <= .03 ? "TIGHT_SPREAD" : spread <= .06 ? "MEDIUM_SPREAD" : "WIDE_SPREAD",
    score_band: score === null ? "UNKNOWN" : score < 2 ? "LOW_SCORE" : score < 3 ? "MID_SCORE" : "HIGH_SCORE",
    rsi, volume, spread, score,
    net: finite(row.net_pnl_per_contract) ?? 0,
    won: Number(row.won) === 1
  };
}

function summarize(rows) {
  const wins = rows.filter(x => x.won).length;
  const pnl = rows.map(x => x.net);
  const profit = pnl.filter(x => x > 0).reduce((a, x) => a + x, 0);
  const loss = Math.abs(pnl.filter(x => x < 0).reduce((a, x) => a + x, 0));
  return {
    trades: rows.length, wins, losses: rows.length - wins,
    win_rate: rows.length ? wins / rows.length : null,
    net_per_contract: pnl.reduce((a, x) => a + x, 0),
    average_net_per_contract: rows.length ? pnl.reduce((a, x) => a + x, 0) / rows.length : null,
    profit_factor: loss > 0 ? profit / loss : profit > 0 ? null : 0
  };
}

function wilsonLower(wins, total, z = 1.645) {
  if (!total) return 0;
  const p = wins / total, z2 = z * z;
  return (p + z2 / (2 * total) - z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / (1 + z2 / total);
}

export function buildLearningReport(trades = []) {
  const rows = trades.filter(x => ["RESOLVED", "VOID"].includes(x.status) && x.status === "RESOLVED" && x.won !== null && finite(x.net_pnl_per_contract) !== null).map(readFeatures);
  const directions = {};
  for (const direction of ["UP", "DOWN"]) directions[direction] = summarize(rows.filter(x => x.direction === direction));
  const dimensions = ["rsi_band", "volume_band", "spread_band", "score_band"];
  const cohorts = [];
  for (const dimension of dimensions) {
    const values = [...new Set(rows.map(x => x[dimension]))].filter(x => x !== "UNKNOWN");
    for (const value of values) {
      const group = rows.filter(x => x[dimension] === value);
      if (group.length >= 5) cohorts.push({ dimension, value, ...summarize(group) });
    }
  }
  const recommendations = cohorts
    .filter(x => x.trades >= 8 && (x.average_net_per_contract ?? 0) < 0 && (x.profit_factor ?? 0) < 1)
    .sort((a, b) => (a.average_net_per_contract ?? 0) - (b.average_net_per_contract ?? 0))
    .slice(0, 5)
    .map(x => ({ ...x, action: "WATCH_AND_VALIDATE", note: "Losing historical cohort; do not change the strategy on this sample alone." }));
  return {
    model: "SETTLEMENT_FEEDBACK_V1",
    settled_sample: rows.length,
    directions,
    cohorts,
    recommendations,
    adaptive_policy: {
      minimum_cohort_trades: 25,
      rule: "A direction + RSI cohort is blocked only after at least 25 settled examples when its average net P/L per contract is non-positive and profit factor is below 1.",
      small_sample_policy: "Continue collecting paper-only data; do not tune on small samples.",
      live_orders: false
    }
  };
}

export function learningEntryGate(trades = [], { direction, metrics = {} } = {}) {
  if (!["UP", "DOWN"].includes(direction)) return { blocked: false, reason: null, cohort: null };
  const rsi = finite(metrics.rsi_1m);
  if (rsi === null) return { blocked: false, reason: null, cohort: null };
  const rsiBand = rsi < 40 ? "RSI_LOW" : rsi > 60 ? "RSI_HIGH" : "RSI_MID";
  const rows = trades.filter(x => x.status === "RESOLVED" && x.direction === direction && x.won !== null && finite(x.net_pnl_per_contract) !== null)
    .map(readFeatures).filter(x => x.rsi_band === rsiBand);
  if (rows.length < 25) return { blocked: false, reason: null, cohort: direction + "_" + rsiBand, sample: rows.length, minimum: 25 };
  const stats = summarize(rows);
  const lowerBound = wilsonLower(stats.wins, stats.trades);
  const blocked = stats.average_net_per_contract <= 0 && stats.profit_factor < 1;
  return {
    blocked,
    reason: blocked ? direction + " " + rsiBand + " has " + rows.length + " settled trades with negative net expectancy and profit factor below 1; learning gate paused this cohort." : null,
    cohort: direction + "_" + rsiBand,
    sample: rows.length,
    win_rate: stats.win_rate,
    conservative_win_rate: lowerBound,
    average_net_per_contract: stats.average_net_per_contract,
    profit_factor: stats.profit_factor
  };
}
