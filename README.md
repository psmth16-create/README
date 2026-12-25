# BTC 15-Minute Kalshi Paper Bot

A mobile-first BTC 15-minute Kalshi market monitor with a deterministic, paper-only signal engine.

## Current components

- Cloudflare Worker API in `src/index.js`.
- Mobile dashboard in `public/index.html`.
- Multi-timeframe signal logic in `src/strategy.js`.
- Automated safety tests in `tests/strategy.test.js`.

## Data feeds

- Kalshi public market discovery and order book: `https://external-api.kalshi.com/trade-api/v2`.
- Coinbase spot and 1-minute BTC-USD candles.
- Binance BTC-USDT spot as a secondary reference.

The worker reads the active KXBTC15M contract and its published settlement rules. Coinbase and Binance spot prices are not substitutes for Kalshi's official settlement reference. The bot must not infer settlement solely from whether spot is above or below the strike.

## Signal engine

The signal engine evaluates 1-minute, aggregated 5-minute and aggregated 15-minute candles, EMA alignment, RSI, ATR, volume expansion, recent range breaks and liquidity-sweep/reclaim patterns. A breakout requires a candle close beyond the recent range and elevated volume. It returns UP, DOWN or WAIT with the setup label, supporting reasons, metrics and an invalidation reference.

The displayed confidence is a heuristic score, not a calibrated probability or a guarantee. The engine blocks a new signal in the final 90 seconds of the contract window and returns WAIT when data is insufficient.

## Safety status

**PAPER ONLY. No orders are sent.** The current repository does not contain a Kalshi private key, account integration, order placement, position sizing, or persistent risk ledger. Do not treat a signal as an instruction to place a live trade. Live execution must be added only after the account's API access, signing, order validation, position limits, loss limits, duplicate-order protection, and emergency stop are implemented and tested.

## Run tests

```sh
npm test
```

## Deploy

The GitHub Actions workflow tests the signal engine and then deploys the Worker and static assets to Cloudflare. Deployment requires the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Never commit credentials or paste private keys into chat.

## Reliability limits

The dashboard refreshes while the browser page is active. Mobile browsers may suspend background work, and public market-data endpoints may rate-limit or become unavailable. Every signal must be treated as stale when its data timestamp is old.


## Background tracking, health, and signal lifecycle

The Cloudflare Worker runs a scheduled collector every minute independently of whether the dashboard is open. Each cycle retries transient database operations up to three times with backoff, then records the run and source health in D1. Repeated browser requests do not create duplicate trade calls or candle rows; the existing market/ticker keys and unique indexes keep writes idempotent.

The health panel reports Kalshi market and order-book status, Coinbase/Binance/Kraken spot feeds, completed candle freshness, settlement verification, D1 connectivity, and tracking-write status. A source is marked stale when its last successful update is more than 150 seconds old. The panel also reports per-table row counts and the last scheduled run. Exact D1 storage consumption and account-level read/write quota usage must be checked in Cloudflare account analytics; SQL row counts are not a substitute for those account metrics.

Signal lifecycle rows record when an UP or DOWN setup first becomes active, when it is last observed, and whether it is invalidated, expires with its contract window, or is later settlement-verified. The performance endpoint refreshes every 60 seconds and reports active, invalidated, expired, and settled signal counts alongside the existing paper-trade statistics.

All trading remains paper-only. The collector does not submit Kalshi orders, and the technical signal is not treated as the official settlement reference.

The collector continues saving BTC candles when Kalshi market discovery is unavailable. Daily database-usage snapshots avoid repeated full-table counts during dashboard polling, and the dashboard reads those snapshots instead of rescanning the tables every few seconds. To control D1 growth, candle history is capped at 10,000 rows, minute-level market observations at 50,000 rows, tracking-run history at 10,000 rows, and terminal signal-lifecycle history at 20,000 rows. Settlement-verified trade and session-forecast history is retained for performance analysis.

The deploy workflow always applies pending D1 migrations before deploying the Worker. It also retries the deploy daily at 00:10 UTC, after Cloudflare's UTC daily D1 quota reset, so a temporary free-tier row-read limit does not leave the schema permanently pending. A manual workflow dispatch is also available after the quota resets.

If the D1 free-tier daily row-read quota is exhausted, the Worker remains schema-aware: it continues writing to the existing market-observation, candle, session-forecast, and paper-trade tables, while the new health and signal-lifecycle ledger stays visibly marked as pending. The deployment workflow allows that compatible fallback to deploy and retries the migration automatically at 00:10 UTC.

### Generic early-entry candle backtest

The automated `npm run backtest:early` comparison retrieves completed unique BTCUSDT 1-minute candles only from Binance.US, up to 30 days (1,000 bars per public request). If the permitted source is unavailable or insufficient, it uses the existing committed offline archive by itself, reports `source_kind: ARCHIVED_FIXTURE`, and explicitly identifies it as not verified Binance.US and not current. Online source and offline fixture are never mixed. The generic candle-only proxy is not an official Kalshi settlement or executable-return test; its existing strategy and coverage calculations are unchanged. The separate Binance.US forward replay uses official Kalshi outcomes and quotes.
