CREATE TABLE IF NOT EXISTS session_forecasts (
 ticker TEXT PRIMARY KEY,
 direction TEXT NOT NULL CHECK(direction IN ('UP','DOWN')),
 locked_at TEXT NOT NULL,
 reference_price REAL,
 strike REAL,
 close_time TEXT,
 forecast_score REAL,
 diagnostic_json TEXT NOT NULL DEFAULT '{}',
 status TEXT NOT NULL DEFAULT 'PENDING',
 result TEXT,
 won INTEGER,
 settled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_session_forecasts_status ON session_forecasts(status,locked_at);
