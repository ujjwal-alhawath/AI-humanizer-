# Database Models (Planned — MongoDB Atlas + Mongoose)

This directory will house Mongoose schemas and model interfaces in the database & authentication phase:

- `user.model.ts`: Account identity, active plan tier (`free` | `pro` | `premium`), and lifetime/monthly word usage counters.
- `subscription.model.ts`: Razorpay customer/subscription identifiers, billing cycle timestamps, and webhook state.
- `rewrite-history.model.ts`: Audit/history entries and token/word usage metering per request.
