# Database Models (MongoDB Atlas + Mongoose)

Mongoose schemas and model interfaces for Humanize AI:

- `user.model.ts`: Account identity (`clerkUserId`), active plan tier (`free` | `pro` | `premium`), and lifetime Free usage counters (`wordsUsed` / `freeWordLimit = 300`)
- `subscription.model.ts`: Active/expired subscription cycle timestamps (`currentPeriodStart`, `currentPeriodEnd`), Cashfree order/payment references, and `billingCycleKey`
- `usage.model.ts`: Atomic per-cycle word usage counters (`lifetime` or `cf_ord_<orderId>:m0..m11`)
- `payment.model.ts`: Verified Cashfree order/payment ledger, INR amounts, status, and refund state (no raw card/bank details stored)
- `webhook-event.model.ts`: Idempotent Cashfree webhook deduplication store
- `payment-audit-log.model.ts`: Immutable ledger of order creation, verifications, webhooks, refunds, expirations, and admin revocations
- `humanization-history.model.ts`: User-scoped rewrite history entries
