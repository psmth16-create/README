const finite = value => value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const parseDiagnostic = row => { try { return JSON.parse(row.diagnostic_json || "{}"); } catch { return {}; } };

function readFeatures(row) {
  const diagnostic = parseDiagnostic(row), metrics = diagnostic.metrics || {};
  const rsi = finite(metrics.rsi_1m), volume = finite(metrics.volume_ratio);
  const spread = finite(diagnostic.paper_entry?.spread ?? diagnostic.paper_entry?.spread_at_entry);
  const score = finite(diagnostic.forecast?.score ?? diagnostic.window_score);
  const downFrames = finite(metrics.down_timeframes), upFrames = finite(metrics.up_timeframes);
  const macd = finite(metrics.macd_1m?.histogram ?? metrics.macd_1m);
  return {
    ticker: row.ticker || null, direction: row.direction,
    settled_at: row.settled_at || row.created_at || row.time || null,
    rsi_band: rsi === null ? "UNKNOWN" : rsi < 40 ? "RSI_LOW" : rsi > 60 ? "RSI_HIGH" : "RSI_MID",
    volume_band: volume === null ? "UNKNOWN" : volume < 1 ? "LOW_VOLUME" : volume < 1.5 ? "NORMAL_VOLUME" : "HIGH_VOLUME",
    spread_band: spread === null ? "UNKNOWN" : spread <= .03 ? "TIGHT_SPREAD" : spread <= .06 ? "MEDIUM_SPREAD" : "WIDE_SPREAD",
    score_band: score === null ? "UNKNOWN" : score < 2 ? "LOW_SCORE" : score < 3 ? "MID_SCORE" : "HIGH_SCORE",
    trend_band: downFrames !== null && upFrames !== null ? (row.direction === "DOWN" ? (downFrames >= 3 ? "BEARISH_ALIGNED" : "BEARISH_MIXED") : (upFrames >= 3 ? "BULLISH_ALIGNED" : "BULLISH_MIXED")) : "UNKNOWN",
    macd_band: macd === null ? "UNKNOWN" : macd < 0 ? "NEGATIVE_MACD" : macd > 0 ? "POSITIVE_MACD" : "FLAT_MACD",
    rsi, volume, spread, score, net: finite(row.net_pnl_per_contract) ?? 0,
    won: Number(row.won) === 1, miss_reason: String(row.miss_reason || "")
  };
}

function summarize(rows) {
  const wins = rows.filter(x => x.won).length, pnl = rows.map(x => x.net);
  const profit = pnl.filter(x => x > 0).reduce((a, x) => a + x, 0);
  const loss = Math.abs(pnl.filter(x => x < 0).reduce((a, x) => a + x, 0));
  let equity = 0, peak = 0, maxDrawdown = 0;
  for (const value of pnl) { equity += value; peak = Math.max(peak, equity); maxDrawdown = Math.max(maxDrawdown, peak - equity); }
  return {
    trades: rows.length, wins, losses: rows.length - wins,
    win_rate: rows.length ? wins / rows.length : null,
    net_per_contract: pnl.reduce((a, x) => a + x, 0),
    average_net_per_contract: rows.length ? pnl.reduce((a, x) => a + x, 0) / rows.length : null,
    profit_factor: loss > 0 ? profit / loss : profit > 0 ? null : 0,
    max_drawdown_per_contract: maxDrawdown
  };
}

function countReasons(rows) {
  const counts = new Map();
  for (const row of rows) {
    const raw = row.miss_reason.trim();
    if (!raw) continue;
    const reasons = raw.startsWith("No single entry indicator explains") ? ["UNEXPLAINED_LOSS_REQUIRES_CANDLE_REVIEW"] : raw.split(";").map(x => x.trim()).filter(x => x && !x.startsWith("review the full candle path"));
    for (const reason of reasons) counts.set(reason, (counts.get(reason) || 0) + 1);
  }
  return [...counts.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

function groupMarketWindows(trades) {
  const groups = new Map();
  for (const row of trades) {
    // Multiple entries in one contract window are correlated observations, not
    // independent evidence. Group by ticker + side before the chronological split.
    const key = row.ticker ? row.ticker + "|" + row.direction : (row.call_key || row.created_at || String(groups.size));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map(members => {
    const sorted = members.slice().sort((a, b) => Date.parse(a.created_at || a.time || 0) - Date.parse(b.created_at || b.time || 0));
    const base = readFeatures(sorted[0]);
    const avgNet = members.reduce((sum, row) => sum + (finite(row.net_pnl_per_contract) ?? 0), 0) / members.length;
    const outcomes = members.map(x => Number(x.won) === 1);
    return { ...base, net: avgNet, won: outcomes.every(x => x) ? true : outcomes.every(x => !x) ? false : avgNet > 0, entry_count: members.length };
  });
}

export function buildLearningReport(trades = []) {
  // Only settlement-verified, priced trades qualify. Sort by settlement time before
  // splitting so recent outcomes can never leak into the historical training segment.
  const eligibleTrades = trades.filter(x => x.status === "RESOLVED" && x.won !== null && finite(x.net_pnl_per_contract) !== null);
  const tradeEntries = eligibleTrades.length;
  const rows = groupMarketWindows(eligibleTrades).sort((a, b) => Date.parse(a.settled_at || 0) - Date.parse(b.settled_at || 0));
  const splitAt = Math.floor(rows.length * .7), training = rows.slice(0, splitAt), holdout = rows.slice(splitAt);
  const directions = {};
  for (const direction of ["UP", "DOWN"]) {
    const all = rows.filter(x => x.direction === direction);
    const train = training.filter(x => x.direction === direction), test = holdout.filter(x => x.direction === direction);
    directions[direction] = { ...summarize(all), chronological_training: summarize(train), untouched_holdout: summarize(test) };
  }

  // Direction-specific cohorts prevent strong UP results from hiding weak DOWN behavior.
  const dimensions = ["rsi_band", "volume_band", "spread_band", "score_band", "trend_band", "macd_band"];
  const cohorts = [];
  for (const direction of ["UP", "DOWN"]) for (const dimension of dimensions) {
    const values = [...new Set(rows.filter(x => x.direction === direction).map(x => x[dimension]))].filter(x => x !== "UNKNOWN");
    for (const value of values) {
      const group = rows.filter(x => x.direction === direction && x[dimension] === value);
      if (group.length >= 25) cohorts.push({ direction, dimension, value, ...summarize(group) });
    }
  }
  const recommendations = cohorts
    .filter(x => x.trades >= 25 && (x.average_net_per_contract ?? 0) < 0 && (x.profit_factor ?? 0) < 1)
    .sort((a, b) => (a.average_net_per_contract ?? 0) - (b.average_net_per_contract ?? 0))
    .slice(0, 8)
    .map(x => ({ ...x, action: "SHADOW_TEST_CANDIDATE", note: "Losing direction-specific cohort. Test a proposed filter on a new chronological holdout; do not change live paper-entry rules from this report." }));

  const recent = rows.slice(-10).reverse().map(x => ({
    ticker: x.ticker, direction: x.direction, settled_at: x.settled_at,
    entry_count: x.entry_count, won: x.won, average_net_per_contract: x.net, miss_reason: x.miss_reason || null
  }));
  return {
    model: "SETTLEMENT_FEEDBACK_V2",
    settled_sample: rows.length,
    settled_trade_entries: tradeEntries,
    independent_market_windows: rows.length,
    chronological_split: { method: "First 70% of settlement-ordered trades for historical analysis; final 30% untouched holdout.", training_sample: training.length, holdout_sample: holdout.length },
    overall: { ...summarize(rows), chronological_training: summarize(training), untouched_holdout: summarize(holdout) },
    directions, cohorts, recommendations,
    recurring_loss_reasons: countReasons(rows.filter(x => !x.won)),
    recent_feedback: recent,
    learning_status: rows.length < 100 || holdout.length < 40 ? "COLLECTING_EVIDENCE" : "ELIGIBLE_FOR_CANDIDATE_REVIEW",
    adaptive_policy: {
      minimum_cohort_trades: 25,
      rule: "OBSERVE_DIAGNOSE_SHADOW_TEST: every resolved priced trade updates direction-specific outcome, feature cohorts, loss reasons, and chronological holdout metrics. Reports do not directly change entries.",
      promotion_requirements: "At least 100 settled paper trades overall and 40 untouched chronological holdout trades. A candidate must improve holdout net P/L per contract after fees, have positive holdout expectancy and profit factor above 1, and not worsen drawdown versus the unchanged baseline. Human approval is required before promotion.",
      small_sample_policy: "Keep collecting paper-only data. Do not tune thresholds from small samples or repeatedly reuse the holdout.",
      automatic_strategy_changes: false, live_orders: false
    }
  };
}

export function learningEntryGate(trades = [], { direction, metrics = {} } = {}) {
  if (!["UP", "DOWN"].includes(direction)) return { blocked: false, mode: "ADVISORY_ONLY", reason: null, cohort: null };
  const rsi = finite(metrics.rsi_1m);
  if (rsi === null) return { blocked: false, mode: "ADVISORY_ONLY", reason: null, cohort: null };
  const rsiBand = rsi < 40 ? "RSI_LOW" : rsi > 60 ? "RSI_HIGH" : "RSI_MID";
  const rows = trades.filter(x => x.status === "RESOLVED" && x.direction === direction && x.won !== null && finite(x.net_pnl_per_contract) !== null)
    .map(readFeatures).filter(x => x.rsi_band === rsiBand);
  const stats = summarize(rows);
  return {
    blocked: false, mode: "ADVISORY_ONLY", reason: null,
    cohort: direction + "_" + rsiBand, sample: rows.length, minimum_for_review: 25,
    win_rate: stats.win_rate, average_net_per_contract: stats.average_net_per_contract,
    profit_factor: stats.profit_factor,
    note: "Settlement feedback is attached to the next paper decision for review; this advisory does not alter the entry."
  };
}
