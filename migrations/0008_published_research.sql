-- A single replace-only slot for independent shadow research; no raw source data.
CREATE TABLE IF NOT EXISTS published_research (
 slot INTEGER PRIMARY KEY CHECK(slot=1),
 ticker TEXT NOT NULL,
 decision_ts INTEGER NOT NULL,
 close_ts INTEGER NOT NULL,
 payload_json TEXT NOT NULL
);
