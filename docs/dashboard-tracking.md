# Dashboard tracking and quota recovery

The dashboard previously rebuilt a 10,000-candle backtest on each page load,
including a database backfill and observation write. Browser reload frequency
therefore translated directly into D1 rows read. The per-isolate retention
timestamp could also reset on each Worker cold start, causing repeated scans.

The cron collector now materializes the latest paper performance report
(about every five minutes) and historical backtest (about every six hours)
in one row per report. Public GETs read those bounded rows, not full ledgers,
never write observations, and use single-flight memory/Cloudflare edge caching.
The edge cache is best effort and does not guarantee an older report exists
in every location. On database failure, old genuine history is explicitly
marked stale with its original generated_at; if nothing has been generated,
performance is unavailable (not zero or a guessed win rate). An exchange-only
backtest fallback is labelled partial and never substitutes exchange candles
for official Kalshi settlement outcomes. Report failure does not interrupt
the core collector's official settlement/tracking writes.

Daily usage/retention cleanup runs at 00:20 UTC, with a 00:50 UTC retry and a
persisted daily timestamp, never every cold start. Existing retention cutoffs
are preserved (ties retained); paper calls and session-forecast ledgers are
not deleted. Existing ticker entries no longer repeat learning and sizing
scans. Future contract settlements are not queried prematurely. Lifecycle rows
are settled according to their own direction, including when a prior signal
and later reversal differ.

The owner login remains unchanged. /admin now displays aggregate visitor
counts and explicitly labels active anonymous browsers as IDs seen within
the last two minutes, not unique people. The public stats route remains
admin-only, counts are cached, lifetime/today totals have a separate timestamp,
and failed queries return unavailable rather than fabricated zeros.

The D1 row-read quota already exhausted today cannot be reset by code. The
existing deployment retry at 00:10 UTC applies migrations after the free
daily quota reset. The next five-minute collector slot can generate genuine
performance history. When no previously cached report is available, a fresh
report cannot be recovered before D1 is readable. No paid-plan or access
changes are included. Production must verify after the quota resets.
