CREATE TABLE IF NOT EXISTS site_visitors (
 visitor_id TEXT PRIMARY KEY,
 first_seen TEXT NOT NULL,
 last_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_site_visitors_last_seen ON site_visitors(last_seen);
CREATE INDEX IF NOT EXISTS idx_site_visitors_first_seen ON site_visitors(first_seen);
