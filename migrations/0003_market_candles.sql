CREATE TABLE IF NOT EXISTS market_candles (
 time INTEGER PRIMARY KEY,
 open REAL NOT NULL,
 high REAL NOT NULL,
 low REAL NOT NULL,
 close REAL NOT NULL,
 volume REAL NOT NULL,
 source TEXT NOT NULL DEFAULT 'unknown'
);
CREATE INDEX IF NOT EXISTS idx_market_candles_time ON market_candles(time);
