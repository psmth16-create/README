# Binance.US 12-minute frozen exploratory shadow model

**Research only. Do not promote to the recommendation, order placement or existing paper-trade strategy.** This is a newly fitted source-matched model, not a substitute data feed for the original global Binance model. The original frozen global parameters and historical research remain separate. The source-specific reader is wired only to the existing snapshot research_candidate display as EXPLORATORY/SHADOW_ONLY; it cannot affect primary BUY logic.

## Data, splits and reproducibility

Public Binance.US BTCUSDT 1-minute historical OHLCV candles, official Kalshi KXBTC15M settlements and exact completed Kalshi 1-minute quote closes. 2,000 of 2,000 official contracts had complete matched inputs, spanning Dec 4 2026 17:00 UTC (first opening) to Dec 25 2026 19:00 UTC (last close). Decision occurs exactly 720 seconds before close. Only the preceding 35 exact completed minute bars, current decision quote close and previous minute quote close are used. No market outcome is input to inference.

Chronological split by settlement:
- Train: first 1,200, closing on/before Dec 17 07:00 UTC.
- Validate: next 400, ending Dec 21 13:00 UTC.
- Holdout: last 400, ending Dec 25 19:00 UTC. Untouched until after fitting and threshold selection.

Feature order, fitted means, population-standard-deviation scales, regression coefficients and intercept are frozen in `src/us-research-parameters.json`. The features are the original quote/spot distance/momentum/volatility/volume/spread definitions but calculated from Binance.US, not global Binance. ATR is mean true range over 15 bars. Normalize using training-only means/scales and clip each standardized value to [-8,+8]. Initialize all weights and intercept to zero, run 1,000 full-batch logistic gradient descent iterations with step 0.1, L2 weight penalty 0.01, and no intercept penalty. Standard deviation floor 1e-8. DOWN is the positive class, UP is its complement.

Side-specific thresholds chosen on validation only by checking p in [.55,.60,.65,.70,.75,.80], net edge in [.01,.02,.03,.04,.05], and choosing highest positive total hypothetical net with at least 25 eligible calls (ties use the first grid candidate). Maximum spread 12 cents, positive maximum payout, estimated one-contract fee rounded upward to the cent with formula ceil(0.07 * ask * (1-ask) * 100)/100, with tiny floating tolerance. No threshold changes after holdout. The resulting thresholds are min probability .55 UP/.60 DOWN; min estimated net edge .01 each. DOWN and UP eligible sets are mutually exclusive.

## Historical evidence

Entire holdout: 269/400 forecast correct (67.25%) versus market-midpoint directional baseline 67.0%; model Brier score .20917 vs market .21081. This is only marginal broad directional improvement, not a 90% predictor.

| Side | Validation selected calls | Validation net | Holdout selected wins/calls | Holdout cost incl fee | Holdout net | Holdout coverage |
|---|---:|---:|---:|---:|---:|---:|
| UP | 52/74 correct | +$0.658 | 45/62 (72.6%) | $42.629 | +$2.371 | 15.5% |
| DOWN | 43/53 correct | +$5.22 | 32/43 (74.4%) | $30.060 | +$1.940 | 10.75% |
| Combined holdout | — | — | 77/105 (73.3%) | $72.689 | +$4.311 | 26.25% |

A second independent run over all 400 frozen holdout contracts using the saved inference code recovered exactly those counts, total costs and net amounts: total settlement payout $77 less $72.689 quote-plus-estimated-fee = $4.311. Net for each entry equals official $1 or $0 payout less its quoted ask and estimated fee; quote closes are not proven execution or available size. Old global-model thresholds .65/.02 performed worse for Binance.US DOWN (15/24, −$1.95). No silent threshold transplantation.

The combined selected-win approximate Wilson 95% interval is 64.2–80.9%, and the small selected sample, temporal dependence, threshold choice and hypothetical fills warrant caution. This is historical evidence, not a proven live result.

## Forward only and parity

`node --test tests/us-research.test.js` tests independent feature/probability parity on three actual historical held-out snapshots, invalid/missing/future inputs, wrong source and exact 360-minute live-shadow guard, and net arithmetic. These fixtures are not new forward observations. `node scripts/us-research-forward.mjs` and its separate 15-minute scheduled GitHub workflow score only contracts officially settled after the frozen 19:00 UTC cutoff. The workflow is best effort; recent overlapping runs must be deduplicated by ticker + model ID. If no newly settled market exists, the output reports no fresh samples, no win rate and null net. The initial independent post-cutoff check had zero new official settlements; no fresh accuracy or profit is claimed.

No API keys, orders, D1 writes, additional runner secret, source proxy, geopolitical bypass or Binance global data access. Forward replay uses Binance.US only and aborts on access denial. Future fresh evidence and source availability must be assessed before production promotion. The live research reader validates exactly 360 completed Binance.US bars, deduplicates concurrent reads, caches completed decisions for their current contract only, retries missing inputs after 10 seconds and provider failures after 30 seconds. The primary spot and candle source requests no longer race known blocked global Binance endpoints; Binance.US is preserved, with existing Kraken/Coinbase fallbacks when it is unavailable. The primary BUY gates/entry/position/quote logic and owner privacy are unchanged. This branch does not deploy.

The original global Binance replay GitHub workflow has been removed (including schedule, push and manual triggers) while its script, model parameters, parity fixture/tests and historical evidence remain archived. Only the Binance.US forward workflow is scheduled for current ongoing source-matched research.
