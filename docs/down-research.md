# Frozen DOWN research candidate — v1 (2026-12-25)

**Research only.** This model is isolated from the live UP/DOWN recommendation and actual paper-trade ledger. It cannot place orders or authorize a buy. The separate workflow replays settled Kalshi 15-minute contracts and emits per-ticker results; use the ticker to deduplicate overlapping scheduled runs.

## Training and independent checks

Data: 2,272 settled KXBTC15M markets over 24 days before 2026-12-18 18:00 UTC, plus 636 later settled contracts through 2026-12-25 16:48 UTC. Actual Kalshi settlement outcome and historical 1-minute bid/ask closing quotes were matched to completed public Binance BTCUSDT candles. A regularized logistic regression (standardized features, C=0.2) estimated DOWN probability at exactly 12 minutes remaining. The earlier sample was split chronologically into 1,363 training, 454 validation, and 455 untouched historical holdout markets. Candidate probability and edge thresholds were chosen on validation only, with at least 25 qualifying calls. A later 636-market period provided a separate chronological check.

Features use only pre-decision data: DOWN quote midpoint log odds; strike distance normalized by ATR; move since contract open; 1m/3m/5m/15m returns; quote midpoint change; recent volatility; last-candle close location; relative volume; spread. Coefficients, scaling, and fitted thresholds are frozen in `src/down-research-parameters.json`. Eligibility: estimated DOWN probability at least 65%, estimated probability minus DOWN ask and estimated fee at least 2 cents; spread no greater than 12 cents.

| Period | Qualified hypothetical DOWN entries | Correct | Net (one contract per entry, estimated fees) |
|---|---:|---:|---:|
| Training | 41 | 38 (92.7%) | +$8.07 |
| Validation | 38 | 29 (76.3%) | +$1.78 |
| Historical holdout | 15 | 15 (100.0%) | +$3.94 |
| Later week | 29 | 22 (75.9%) | +$0.65 |

Combined separate test periods: 37/44 (84.1%), +$4.59 simulated net. Coverage was only 3.3% and 4.6% of available markets; the sample is small. Selection on the validation interval means the validation result is not independent. Do not infer future win rate or profitability from these figures. The original directional rules are not altered. The historical quote-close ask is not a fill guarantee; the quote book depth and intraminute execution were not replayed. The fee is an estimate matching the existing paper-entry code.

The first fresh three contracts after the later-week sample all settled DOWN; estimated DOWN probability was above 50% on all three, but the quoted asks and fees failed the model's estimated-edge filter, so no simulated entries qualified.

## Run

```sh
node --test tests/down-research.test.js
node scripts/down-research-replay.mjs
```

This uses official public Kalshi outcomes and minute quote candles without the Cloudflare D1 database. The comparison to the existing strict DOWN signal omits historical multi-feed and order-book vetoes, so it is a diagnostic replay, not a record of actual bot decisions. API or missing input failures make the workflow fail rather than emit invented outcomes.
