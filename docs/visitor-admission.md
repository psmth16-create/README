# Visitor admission and owner recovery

Deploy only after the owner has independently rotated both the previously shared ADMIN_PASSWORD and AUTH_SECRET and confirmed the new owner credential. No visitor password or account is created by deploying this change.

1. Open `/admin` (or the **Owner sign in** link) using the private owner password. Old session cookies are invalidated by the new schema. The owner-only recovery route does not depend on the admission service.
2. In **Visitor access**, choose a different password (12–128 characters) and repeat the owner password to confirm setup. This stores a salted PBKDF2 verifier protected by AUTH_SECRET, not plaintext. Setup disables entry and invalidates all existing visitors.
3. Choose **Enable requests** deliberately. The regular login accepts only the separate visitor password and establishes a pending, browser-specific request lasting 15 minutes. Share only the visitor password.
4. Approve an individual request; approved access lasts 12 hours and is limited to ten simultaneous approved browsers. Deny or revoke individually, revoke all, or disable requests to revoke everyone. A revoked visitor cannot access protected data on their next request. Previously downloaded material, screenshots, or an already displayed offline page cannot be erased.

The SQLite-backed Durable Object stores the admission state independently of D1; owner authorization is independent of it. Visitor access fails closed if admission storage is unavailable. Existing Worker platform limits still apply. The owner can still open the dashboard and admin, even if admissions fail. If AUTH_SECRET is rotated again, all sessions are invalidated and the visitor password must be reconfigured. Avoid rolling back to the legacy shared-password build after admissions are enabled. No real-money execution is enabled by this feature.

No raw session tokens, password verifiers, or password values are returned to the owner console. Server-side visitor checks run on every protected request and visitor heartbeat writes are rate-limited and tied to the approved browser. The visitor may choose a display label; it is not a verified identity.
