# BTC 15-Minute Kalshi Dashboard

A real-time dashboard for tracking BTC price movements on 15-minute intervals for Kalshi prediction markets.

## Tech Stack

- **Cloudflare Workers** – serverless runtime for fetching and serving live market data

## Data Sources & Disclaimers

- Spot price data is sourced from **Coinbase** and **Binance** public APIs.
- **Important:** Coinbase and Binance spot prices are **not** official Kalshi settlement data. Kalshi uses its own designated settlement sources to determine market outcomes. This dashboard is for informational and educational purposes only and should not be used as a definitive reference for settlement resolution.
