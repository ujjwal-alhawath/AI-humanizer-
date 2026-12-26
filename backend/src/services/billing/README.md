# Billing Service (Cashfree Payment Gateway)

This directory houses Cashfree Payment Gateway integration (Orders API, Sandbox/Production) and subscription lifecycle logic:

- `plan-catalog.ts`: Server-side Free/Pro/Premium pricing and INR paise-to-rupees conversion
- `cashfree-client.ts`: Official `cashfree-pg` SDK wrapper (`PGCreateOrder`, `PGFetchOrder`, `PGOrderFetchPayments`, `PGOrderFetchRefunds`) and timing-safe Base64 `HMAC-SHA256(x-webhook-timestamp + rawBody)` webhook signature + replay timestamp verification
- `cashfree-billing.service.ts`: Authenticated order checkout creation, server-side payment verification, raw-body webhook deduplication & out-of-order protection, refund handling, and admin reconciliation
- `subscription-entitlement.ts`: Authoritative UTC calendar expiry and yearly monthly word-bucket resolver
