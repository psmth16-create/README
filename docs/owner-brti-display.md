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

## Optional public Kalshi BTC perp reference (separate product)
Kalshi documents KXBTCPERP as BRTI-derived and its public Get Market response includes a source timestamp and per-API-contract reference price. We use only that documented reference_price, never its last trade, mark, funding, quotes or order endpoints. One API contract represents 0.0001 BTC and a multiplier of 1; the ingested price is divided by these documented units and labelled approximate/rounded. Reject different units, malformed/stale timestamps, and inaccessible endpoints. No raw CF feed is obtained or reconstructed at tick precision. The series is distinct from exchange proxy and direct entitled BRTI and is never persisted. Only the authenticated owner’s visible LIVE chart can request it. Set KALSHI_PUBLIC_REFERENCE_ENABLED=true only after confirming the owner is a Kalshi member, has accepted the Developer Agreement, and is permitted to privately use the API for their own trading; no API key, account access, trade, or paid margin product is required for the documented public GET. Never share with visitors, use in model training, or enable as a workaround for a restricted CF entitlement. If both flags are true only the licensed CF reader is attempted. Sampling is at most every 3s per Worker isolate, with rate/access/invalid backoff. This option is disabled by default in code; this deployment opts in after owner authorization. The licensed raw CF route remains disabled.

References:
- https://help.kalshi.com/en/articles/19008067-crypto
- https://help.kalshi.com/en/articles/19008084-index-price
- https://docs.kalshi.com/margin-rest/market/get-market
- https://assets.kalshi.com/Kalshi-Developer-Agreement.pdf
- https://kalshi-public-docs.s3.amazonaws.com/kalshi-data-terms-of-service.pdf
