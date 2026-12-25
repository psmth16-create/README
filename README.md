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
