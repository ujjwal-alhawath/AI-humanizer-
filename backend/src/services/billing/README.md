# Billing Service (Planned — Razorpay)

This directory will house real Razorpay subscription lifecycle logic in the payments phase:

- Subscription plan mapping (`pro`, `premium`)
- Razorpay order/subscription creation via official Razorpay SDK
- Cryptographic webhook & payment signature verification (`HMAC-SHA256`)

> Note: Per project rules, no mock or simulated payment endpoints are included in Phase 1.
