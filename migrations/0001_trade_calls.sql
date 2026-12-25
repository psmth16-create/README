CREATE TABLE IF NOT EXISTS trade_calls (
 call_key TEXT PRIMARY KEY, ticker TEXT NOT NULL, direction TEXT NOT NULL CHECK(direction IN ('UP','DOWN')),
 setup TEXT NOT NULL, created_at TEXT NOT NULL, entry_ask REAL, confidence REAL, diagnostic_json TEXT NOT NULL DEFAULT '{}',
 status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','RESOLVED','VOID')), result TEXT, won INTEGER,
 settled_at TEXT, settlement_value REAL, fee_per_contract REAL, gross_pnl_per_contract REAL, net_pnl_per_contract REAL, miss_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_trade_calls_status ON trade_calls(status,created_at);
