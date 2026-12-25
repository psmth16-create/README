CREATE TABLE IF NOT EXISTS tracking_runs (
  run_id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('HEALTHY','DEGRADED','FAILED')),
  ticker TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 1,
  source_health_json TEXT NOT NULL DEFAULT '{}',
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_tracking_runs_completed ON tracking_runs(completed_at);

CREATE TABLE IF NOT EXISTS source_health (
  source TEXT PRIMARY KEY,
  last_success_at TEXT,
  last_failure_at TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_latency_ms INTEGER,
  last_status TEXT NOT NULL DEFAULT 'UNKNOWN',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_source_health_updated ON source_health(updated_at);

CREATE TABLE IF NOT EXISTS signal_lifecycle (
  signal_id TEXT PRIMARY KEY,
  ticker TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('UP','DOWN')),
  setup TEXT NOT NULL,
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  close_time TEXT,
  status TEXT NOT NULL CHECK(status IN ('ACTIVE','INVALIDATED','EXPIRED','SETTLED')),
  invalidated_at TEXT,
  invalidation_reason TEXT,
  settled_result TEXT,
  won INTEGER,
  settled_at TEXT,
  diagnostic_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_signal_lifecycle_ticker_status ON signal_lifecycle(ticker,status);
CREATE INDEX IF NOT EXISTS idx_signal_lifecycle_started ON signal_lifecycle(started_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_signal_lifecycle_one_active_per_ticker
 ON signal_lifecycle(ticker) WHERE status='ACTIVE';
CREATE INDEX IF NOT EXISTS idx_trade_calls_created_at ON trade_calls(created_at);
CREATE INDEX IF NOT EXISTS idx_trade_calls_status_settled_at ON trade_calls(status,settled_at);
CREATE INDEX IF NOT EXISTS idx_market_observations_observed_at ON market_observations(observed_at);
CREATE INDEX IF NOT EXISTS idx_session_forecasts_locked_at ON session_forecasts(locked_at);
CREATE INDEX IF NOT EXISTS idx_signal_lifecycle_status_time ON signal_lifecycle(status,started_at);

-- Tracking health schema is applied before the Worker that reads these tables is deployed.

-- Re-run migration detection alongside the final collector retention changes.

-- Keep schema deployment synchronized with the settlement retry update.

CREATE TABLE IF NOT EXISTS database_usage_snapshots (
  snapshot_at TEXT PRIMARY KEY,
  trade_calls INTEGER NOT NULL DEFAULT 0,
  market_observations INTEGER NOT NULL DEFAULT 0,
  market_candles INTEGER NOT NULL DEFAULT 0,
  session_forecasts INTEGER NOT NULL DEFAULT 0,
  signal_lifecycle INTEGER NOT NULL DEFAULT 0,
  tracking_runs INTEGER NOT NULL DEFAULT 0,
  source_health INTEGER NOT NULL DEFAULT 0,
  site_visitors INTEGER NOT NULL DEFAULT 0,
  total_rows INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_database_usage_snapshots_time ON database_usage_snapshots(snapshot_at);
