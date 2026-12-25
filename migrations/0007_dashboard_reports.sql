-- One materialized snapshot per public dashboard report. Existing ledgers are not modified.
CREATE TABLE IF NOT EXISTS dashboard_reports (
 cache_key TEXT PRIMARY KEY CHECK(cache_key IN ('performance','backtest')),
 generated_at TEXT NOT NULL,
 payload_json TEXT NOT NULL
);
-- Lifecycle expiry scans only active contracts and their close time.
CREATE INDEX IF NOT EXISTS idx_signal_lifecycle_status_close_time ON signal_lifecycle(status,close_time);
