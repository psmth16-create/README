# RAJA BUCKO PRO MAX — automated bot specification

Status: implementation target based on the user's recovered V9 instructions and later V10 refinements. This is not represented as the verbatim V10 prompt.

## 1. Purpose and output
Continuously analyze the active Kalshi BTC 15-minute contract and produce UP, DOWN, or WAIT without requiring a manual READ command. Main-window direction and any separate scalp must be evaluated independently. The interface should keep the final instruction simple while preserving the full analysis behind it.

## 2. Contract verification
For every refresh, identify the exact active contract ticker, title, strike/threshold, open and close times, time remaining, settlement rules, official settlement reference, and market status. Never carry forward an expired contract or stale snapshot. If the current contract cannot be verified, suppress a trade recommendation.

## 3. Market data and redundancy
Retrieve Kalshi market quotes and order book, including UP/DOWN bid and ask, spread, depth, recent volume, and open interest when published. Retrieve fresh BTC spot and candles from independent sources. Record source timestamps and freshness. Detect disagreement and missing feeds. A spot feed is not a substitute for the contract's official settlement index.

## 4. Multi-timeframe technical analysis
Evaluate 1-minute, 3-minute, 5-minute, and 15-minute completed candles. Consider trend alignment, EMA structure, RSI, MACD/momentum, ATR/volatility, volume expansion, candle closes, market structure, support/resistance, supply/demand, divergences, breakout/retest, failed breakout, liquidity sweep, reclaim/rejection, and continuation versus reversal. Incomplete candles must not be treated as confirmed closes.

## 5. Two-sided setup search
Evaluate bullish and bearish scenarios independently. Do not anchor on current spot being above or below strike. Require an identifiable trigger, confirmation, invalidation, and a reason the setup is still timely. Do not force a direction when evidence conflicts.

## 6. Settlement forecast versus contract purchase
Keep the forecast of the settlement outcome separate from the decision to buy an UP or DOWN contract. A direction can be likely while the available contract price is still poor value. Use the contract's actual settlement rules and official reference where available.

## 7. Contract value, fees, and expected value
Read the actual executable ask and spread. Calculate fee-adjusted break-even and expected value only when the applicable Kalshi fee schedule and a calibrated probability estimate are available. Do not convert a heuristic indicator score into a probability. Until historical calibration and fee validation exist, label EV and fair value as unavailable/unvalidated and do not claim a positive edge.

## 8. Main trade
Output one main direction (UP, DOWN, or WAIT), setup type, trigger/entry reference, maximum acceptable entry only when value can be calculated, target, invalidation, time remaining, and concise reasons. If a necessary quote, contract rule, or data feed is stale or missing, state the gap and withhold unsupported entry prices.

## 9. Separate scalp
Evaluate a short-horizon scalp independently from the full-window settlement forecast. Require its own trigger, entry reference, invalidation, target, and time cutoff. A scalp signal must not be used as evidence for the main 15-minute contract.

## 10. Risk controls
Paper-only. Never place orders. Suppress signals with inadequate data, stale feeds, wide/illiquid books, conflicting sources, no confirmed trigger, or too little time remaining. Show invalidation and avoid presenting a signal as guaranteed.

## 11. Historical validation
Before claiming an edge, build a timestamp-aligned historical dataset containing contract identifiers, settlement reference/outcome, quotes/order book at decision time, fees, candles, signal, and fill assumptions. Use chronological train/validation/test splits and walk-forward testing. Include spread, fees, slippage, missed fills, and changing market regimes. Report sample size, win rate, average net return, expectancy, drawdown, and confidence intervals. Do not tune and report performance on the same sample.

## 12. Continuous operation
Refresh automatically while the dashboard is open, display last successful update and data ages, and recalculate on new data. Make clear that iOS may suspend browser activity in the background; no always-on service or push alert should be claimed unless separately implemented and verified.

## 13. Required user-facing summary
- WHAT IS HAPPENING?
- WHAT SHOULD I BUY? (UP / DOWN / WAIT, with entry, max entry only if validated, target, invalidation)
- IS THERE A QUICK SCALP?
- WHY?
- FINAL INSTRUCTION

## 14. Non-negotiable integrity rules
Never invent prices, strikes, timestamps, indicators, probabilities, fees, historical results, or source confirmations. Distinguish verified data from unavailable data. Never reuse expired contracts. Never claim profitability before out-of-sample, fee-adjusted validation. All current builds remain PAPER_ONLY and non-executable.
