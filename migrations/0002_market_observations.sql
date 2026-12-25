CREATE TABLE IF NOT EXISTS market_observations (
 observation_key TEXT PRIMARY KEY,
 ticker TEXT NOT NULL,
 observed_at TEXT NOT NULL,
 direction TEXT NOT NULL CHECK(direction IN ('UP','DOWN','WAIT')),
 setup TEXT NOT NULL,
 confidence REAL,
 spot_price REAL,
 strike REAL,
 seconds_remaining INTEGER,
 diagnostic_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_market_observations_ticker_time ON market_observations(ticker,observed_at);
