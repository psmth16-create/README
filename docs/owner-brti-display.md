# Optional official BRTI display (owner only)
Kalshi BTC 15-minute settlement uses CF Benchmarks' Bitcoin Real-Time Index (BRTI), with the final 60-second average. Coinbase BTC/USD, Kraken BTC/USD, and Binance.US BTC/USDT are distinct exchange proxies; display labels now include the source and response-receipt time, not an asserted exchange event time. Historical candle charts are exchange data and remain separate.

The official optional reader uses Kalshi's documented CF Benchmarks REST passthrough, GET /trade-api/v2/cfbenchmarks/latest_values?id=BRTI&maxResolution=PER_SECOND. The signature excludes the query string. A normal owner page in visible LIVE mode can request a sample no more than once per 3 seconds per Worker isolate; parallel requests in that isolate coalesce. The API read cost is 50 tokens per request; upstream 429 triggers a 60-second cooldown, authorization/entitlement errors trigger 120 seconds, and invalid or stale data is rejected. Cross-isolate throttling remains subject to the upstream account rate limit. BRTI samples are not the whole real-time index stream or the actual settlement average. No request is made by default; no data is used in trading or research.

## Before enabling
Confirm account access to this endpoint and express CF Benchmarks entitlement/license for private display. Do not enable visitor or monitor distribution. In the owner's authenticated Kalshi account, select a dedicated read-only API key (not the default read/write scope). In the owner's authenticated Cloudflare Worker dashboard, add the key ID and private PEM as private Worker secrets named KALSHI_CF_READ_KEY_ID and KALSHI_CF_READ_PRIVATE_KEY. Never paste the private key into chat, GitHub, source, logs, or a browser client. After confirming entitlement, explicitly set KALSHI_CF_BRTI_ENABLED=true in Worker configuration. Keep disabled until access is verified; no credential creation or paid service is automatic. Revoke the key and remove the flag to disable.

Owner-only GET /api/snapshot?chart_index=1 is private/no-store; no index goes into the shared snapshot cache, research, monitor response, visitor response, D1, or browser persistent storage. A source switch starts a separate sampled series. Without valid fresh BRTI, the dashboard presents the exchange proxy, clearly labeled. Official live validation still requires entitled credentials.

Official references:
- https://help.kalshi.com/en/articles/13823838-crypto-markets
- https://assets.kalshi.com/contract_terms/CRYPTO15M.pdf
- https://docs.kalshi.com/cfbenchmarks/rest-passthrough
- https://docs.cfbenchmarks.com/api/rest/latest-values/
- https://docs.kalshi.com/getting_started/api_keys
- https://docs.kalshi.com/getting_started/rate_limits
- https://www.cfbenchmarks.com/data/indices/brti
