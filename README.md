# Humanize AI

Commercial AI-powered writing assistant SaaS that transforms stiff, overly formal, repetitive, or generic drafts into natural, clear, and engaging human prose while preserving original meaning, facts, entities, numbers, and citations.

---

## Business Model & Tiers

| Tier | Word Allowance | Quota Window | Reference Pricing (INR) |
| --- | --- | --- | --- |
| **Free** | 300 words | Lifetime per account | ₹0 (No payment required) |
| **Pro** | 30,000 words | Monthly word allowance | ₹399/month or ₹2,999/year |
| **Premium** | 100,000 words | Monthly word allowance | ₹699/month or ₹5,999/year |

Paid tier pricing (`CASHFREE_PRO_PRICE_PAISE`, `CASHFREE_PRO_YEARLY_PRICE_PAISE`, `CASHFREE_PREMIUM_PRICE_PAISE`, `CASHFREE_PREMIUM_YEARLY_PRICE_PAISE`) and monthly word limits (`CASHFREE_PRO_WORD_LIMIT`, `CASHFREE_PREMIUM_WORD_LIMIT`) are driven by backend environment configuration and fetched dynamically by `/pricing`.

---

## Current System Architecture

```text
TuringPass/
├── frontend/                     # Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, shadcn/ui
│   ├── public/                   # Static assets
│   ├── tests/                    # Automated frontend unit tests (tsx --test)
│   └── src/
│       ├── proxy.ts              # Clerk session protection middleware (/dashboard)
│       ├── app/                  # Routes: /, /humanizer, /pricing, /dashboard, /sign-in, /sign-up, /privacy, /terms
│       ├── components/
│       │   ├── auth/             # Clerk auth controls & setup notices
│       │   ├── dashboard/        # Authenticated dashboard overview & subscription management card
│       │   ├── history/          # Paginated side-by-side history inspector
│       │   ├── humanizer/        # AI editor workspace, counters, tone/length selectors, error mapping
│       │   ├── landing/          # Hero, features, how-it-works, pricing preview, FAQ sections
│       │   ├── layout/           # Responsive header & footer
│       │   ├── admin/            # Cashfree payment, subscription & audit administration console
│       │   ├── pricing/          # Pricing cards & Cashfree Checkout orchestrator
│       │   ├── status/           # Live backend readiness status card
│       │   └── ui/               # shadcn/ui primitives
│       ├── lib/                  # API client, error classifier, plan constants, text metrics, Cashfree loader
│       └── types/                # Frontend TypeScript API contracts
├── backend/                      # Node.js + Express.js + TypeScript REST API
│   ├── tests/                    # Automated security, AI provider, lifecycle & Cashfree billing tests
│   └── src/
│       ├── config/               # Env parsing/validation, MongoDB connection manager, plan baselines
│       ├── controllers/          # HTTP request/response controllers (health, account, humanize, billing, admin)
│       ├── middleware/           # Clerk JWT auth, Admin allowlist guard, DB guard, rate limiters, JSON error handler
│       ├── models/               # Mongoose schemas: User, Subscription, Usage, HumanizationHistory, Payment, WebhookEvent, PaymentAuditLog
│       ├── routes/               # Express v1 routers (/api/v1/*)
│       ├── services/
│       │   ├── ai/               # Modular AI abstraction (Gemini primary, OpenAI alternate, future custom QLoRA)
│       │   ├── billing/          # Cashfree PG SDK wrapper, plan catalog, entitlement resolver, webhook processor
│       │   ├── admin/            # Cashfree overview, transaction reconciliation, and audited subscription revocation
│       │   ├── account.service.ts# Idempotent user init, dashboard queries, paginated history
│       │   ├── humanize.service.ts# Atomic reservation -> AI rewrite -> history save -> commit/refund lifecycle
│       │   └── usage.service.ts  # Atomic Free lifetime & monthly paid quota enforcement
│       ├── types/                # Backend API contracts & Express Request augmentation (rawBody, authContext)
│       ├── utils/                # Structured logger, AppError, server-side word counter, payload validators
│       ├── app.ts                # Express app factory (Helmet, CORS, rawBody capture, rate limits, routes)
│       └── server.ts             # Entrypoint with graceful SIGINT/SIGTERM shutdown
├── ml/                           # Reserved for future Python / PyTorch / Hugging Face / QLoRA fine-tuning
├── scripts/                      # Monorepo development runner scripts
├── .env.example                  # Root environment overview
└── package.json                  # npm workspaces root scripts
```

> **Deployment Isolation:** `frontend/tsconfig.json` and `backend/tsconfig.json` are self-contained so Vercel can deploy `frontend/` independently and AWS/Docker/cloud runtimes can deploy `backend/` independently.

---

## Prerequisites

- **Node.js:** v20+ (verified on Node v23.1.0)
- **npm:** v10+
- **Git:** v2.x+
- **External Services Required for Full Stack:**
  - **Clerk:** Publishable + Secret keys for authentication
  - **MongoDB Atlas:** Database connection URI (`humanizeai` database)
  - **Google Gemini API (or OpenAI):** Backend API key for live AI rewriting
  - **Cashfree (Optional until live billing):** Sandbox/Production Client ID, Client Secret, Webhook Secret, and Admin Allowlist

---

## Environment Variables

Copy the example templates to local untracked files (never commit `.env` or `.env.local`, and never place secrets inside `NEXT_PUBLIC_*`):

- Backend template: [`backend/.env.example`](backend/.env.example) -> `backend/.env`
- Frontend template: [`frontend/.env.example`](frontend/.env.example) -> `frontend/.env.local`

### Backend Variables (`backend/.env`)

| Variable | Purpose | Default / Example |
| --- | --- | --- |
| `NODE_ENV` | Runtime mode (`development`, `production`, `test`) | `development` |
| `PORT` / `HOST` | HTTP listen port and optional bind host | `5000` |
| `API_PREFIX` | REST API base path | `/api/v1` |
| `LOG_LEVEL` | Minimum structured log level (`debug`, `info`, `warn`, `error`) | `info` |
| `TRUST_PROXY` | Proxy hop count (`0`-`10`, `true`, `false`) for accurate `req.ip` | `false` (`1` in prod) |
| `CORS_ORIGINS` | Comma-separated allowed browser origins | `http://localhost:3000` |
| `RATE_LIMIT_WINDOW_MS` | Rate-limit window duration in ms | `900000` (15 min) |
| `RATE_LIMIT_MAX_REQUESTS` | Global `/api/v1` IP request ceiling per window | `120` |
| `RATE_LIMIT_SENSITIVE_MAX_REQUESTS` | Sensitive auth/humanize/billing limit per window | `30` |
| `MONGODB_URI` | MongoDB Atlas connection string (`humanizeai` DB) | Secret |
| `CLERK_SECRET_KEY` | Clerk Backend Secret Key for JWT verification & profile lookup | Secret |
| `CLERK_PUBLISHABLE_KEY` | Optional Clerk publishable identifier on backend | Optional |
| `CLERK_JWT_KEY` | Optional PEM public key for networkless JWT verification | Optional |
| `CLERK_AUTHORIZED_PARTIES` | Allowed `azp` origins for browser Clerk session JWTs | Matches `CORS_ORIGINS` |
| `AI_PROVIDER` | Active AI backend (`gemini` \| `openai` \| `custom-hf`) | `gemini` |
| `AI_TIMEOUT_MS` | Fallback provider request timeout (ms) | `60000` |
| `AI_MAX_INPUT_WORDS` | Fallback maximum words per request | `3000` |
| `GEMINI_API_KEY` | Google Gemini API key (backend-only) | Secret |
| `GEMINI_MODEL` | Active Gemini model identifier | `gemini-3.5-flash-lite` |
| `GEMINI_TIMEOUT_MS` / `GEMINI_MAX_INPUT_WORDS` | Provider-specific timeout & input limit | `60000` / `3000` |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | Alternate OpenAI Responses API configuration | Secret / `gpt-6.2-sol` |
| `CASHFREE_ENVIRONMENT` / `CASHFREE_API_VERSION` | Cashfree mode (`sandbox` \| `production`) and PG API version | `sandbox` / `2026-01-01` |
| `CASHFREE_CLIENT_ID` / `CASHFREE_CLIENT_SECRET` | Cashfree API credentials (Client Secret strictly backend-only) | Secret |
| `CASHFREE_WEBHOOK_SECRET` / `CASHFREE_WEBHOOK_TOLERANCE_SECONDS` | Optional dedicated webhook secret (defaults to Client Secret) & replay window | Secret / `600` |
| `CASHFREE_CURRENCY` / `CASHFREE_FALLBACK_CUSTOMER_PHONE` | Payment currency & fallback phone required by Cashfree Orders API | `INR` / `9999999999` |
| `CASHFREE_PRO_PRICE_PAISE`, `CASHFREE_PRO_YEARLY_PRICE_PAISE`, `CASHFREE_PRO_WORD_LIMIT` | Pro monthly/yearly paise prices and monthly word allowance | `39900` / `299900` / `30000` |
| `CASHFREE_PREMIUM_PRICE_PAISE`, `CASHFREE_PREMIUM_YEARLY_PRICE_PAISE`, `CASHFREE_PREMIUM_WORD_LIMIT` | Premium monthly/yearly paise prices and monthly word allowance | `69900` / `599900` / `100000` |
| `ADMIN_USER_IDS` / `ADMIN_EMAIL` | Protected backend allowlist for `/api/v1/admin/*` routes | Optional |

### Frontend Variables (`frontend/.env.local`)

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_APP_URL` | Public branding and canonical app URL (`http://localhost:3000`) |
| `NEXT_PUBLIC_API_URL` | Backend REST API URL (`http://localhost:5000/api/v1`) |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk Next.js SSR + client auth configuration |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL`, fallback URLs | Clerk routing redirects |

---

## Local Development & Verification Commands

```bash
# 1. Install workspace dependencies
npm install

# 2. Run both frontend (localhost:3000) and backend (localhost:5000) together
npm run dev

# Override ports if 3000/5000 are occupied (PowerShell):
$env:BACKEND_PORT="5001"; $env:FRONTEND_PORT="3001"; npm run dev

# 3. Verification scripts
npm run typecheck
npm run lint
npm run build
npm test --workspace=frontend
npm test --workspace=backend
```

---

## API Endpoint Reference (`/api/v1`)

All protected endpoints require `Authorization: Bearer <Clerk_Session_JWT>` and enforce strict user identity extraction from `req.authContext.clerkUserId` (any client-supplied `userId`, `clerkUserId`, usage counts, or billing prices/limits are rejected with `400 VALIDATION_ERROR`).

| Method & Path | Auth | Rate Limit / Guard | Purpose |
| --- | --- | --- | --- |
| `GET /health` | Public | None | Lightweight process liveness check |
| `GET /api/v1/health` | Public | Global IP | Detailed readiness (`database`, `auth`, `aiService`, `payments`) |
| `GET /api/v1/users/session` | Clerk JWT | Global IP | Verifies Clerk JWT without requiring MongoDB |
| `POST /api/v1/users/init` | Clerk JWT | User/IP (`30/15m`) + DB | Idempotently provisions Free account, Subscription & Usage docs |
| `GET /api/v1/users/me` | Clerk JWT | Global IP + DB | Returns user profile and live quota metrics |
| `GET /api/v1/dashboard` | Clerk JWT | Global IP + DB | Returns user profile, subscription, usage, and recent history |
| `GET /api/v1/history` | Clerk JWT | Global IP + DB | Paginated user history (`page`, `limit <= 50`) scoped strictly to `userId` |
| `POST /api/v1/usage/check` | Clerk JWT | Global IP + DB | Server-side word count & remaining quota check |
| `POST /api/v1/humanize` | Clerk JWT | User/IP (`30/15m`) + DB | Validates text/tone/length, atomically reserves credits, calls AI, saves history, refunds on error |
| `GET /api/v1/billing/plans` | Public | Global IP | Returns plan pricing, allowances, and checkout availability flags |
| `GET /api/v1/billing/status` | Clerk JWT | User/IP (`30/15m`) + DB | Returns current subscription state and payment receipts |
| `POST /api/v1/billing/orders` | Clerk JWT | User/IP (`30/15m`) + DB | Creates Cashfree PG order with server-computed INR amount & returns checkout `paymentSessionId` |
| `POST /api/v1/billing/verify` | Clerk JWT | User/IP (`30/15m`) + DB | Verifies order ownership, Cashfree `PGFetchOrder` + `PGOrderFetchPayments`, amount & currency before activation |
| `POST /api/v1/billing/webhook` | `x-webhook-signature` + `x-webhook-timestamp` | Global IP + DB | Timing-safe Base64 HMAC verification (`timestamp + rawBody`) + idempotent Cashfree webhook handling |
| `GET/POST /api/v1/admin/*` | Clerk JWT + Admin Allowlist | User/IP + DB | Admin Cashfree overview, searchable transactions, reconciliation, subscription history, audited revoke |

---

## AI Provider Configuration & Editorial Policy

- **Active Provider Selection:** Configured explicitly via `AI_PROVIDER` (`gemini` or `openai`). The backend never silently falls back between providers if credentials or models fail, preventing unexpected billing or silent quality changes.
- **Tones & Lengths:** Supports `natural`, `professional`, `academic`, and `friendly` tones across `concise`, `balanced`, and `expanded` lengths.
- **Fidelity & Ethical Guarantees:** System prompts enforce preservation of names, dates, percentages, numbers, citations, and code/technical identifiers (`temperature: 0.45` on Gemini, bounded output tokens capped by `MAX_OUTPUT_TOKENS`, strict 3,000-word / 100,000-char request limits). Humanize AI makes **no claim or guarantee** of AI-detector evasion or plagiarism bypass.
- **Usage & Cost Telemetry:** Completion logs emit token counts (`inputTokens`, `outputTokens`, `totalTokens`), `latencyMs`, provider/model, and word counts without ever logging user text, prompts, emails, or API secrets.

---

## Subscription & Quota Logic

1. **Free Tier Protection:** `User.wordsUsed` strictly tracks Free lifetime consumption against `User.freeWordLimit` (`300`). Paid usage is isolated in monthly `Usage` documents keyed by `billingCycleKey` (`cf_ord_<orderId>:m0..m11`), so purchasing Pro/Premium and later expiring preserves exact prior Free word consumption and `HumanizationHistory`.
2. **Concurrency & Refunds:** Credits are reserved atomically via MongoDB conditional updates (`$expr: { $lte: [used + requested, limit] }`). If AI generation fails, times out, returns empty output, or history persistence fails, reserved credits are automatically refunded and no partial history is stored.
3. **Billing Verification & Expiry:** Paid plans have fixed 1-month or 12-month UTC terms with manual renewal (no automatic recurring charges). Plans only activate after server-side Cashfree `PGFetchOrder` + `PGOrderFetchPayments` verification (amount, currency, and `SUCCESS` settlement) or timing-safe Base64 HMAC webhook processing (`WebhookEvent` deduplication), and automatically return to Free once `currentPeriodEnd <= now`.

---

## Known Limitations

- **Cashfree Sandbox Checkout Pending Credentials:** Cashfree merchant credentials (`CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, optional `CASHFREE_WEBHOOK_SECRET`) are configured separately in local `backend/.env`; live/sandbox gateway transactions cannot be initiated until credentials are supplied.
- **Single-Instance Rate-Limit Store:** Express `express-rate-limit` uses in-memory storage. Horizontally scaling multiple backend instances requires attaching a shared Redis store.
- **MongoDB Standalone vs Replica Set Transactions:** `runInTransaction` uses multi-document ACID transactions on MongoDB Atlas replica sets and safely falls back to sequential atomic operations on standalone MongoDB instances without replica sets.
- **Minor LLM Formatting Nuance:** Under `academic` mode, Gemini may occasionally wrap plain-text statistical notations (e.g., `N = 1,420`, `p < 0.01`) in inline math delimiters (`$...$`). Always verify mathematical notation in the side-by-side comparison pane before publishing.
- **Free-Tier AI Quota:** Development Gemini API keys remain subject to upstream free-tier RPM and daily token ceilings; traffic spikes can trigger HTTP `429 AI_RATE_LIMITED` or `503`.

---

## Security Recommendations & Deployment Prerequisites

For step-by-step controlled staging setup, see [STAGING_DEPLOYMENT_GUIDE.md](STAGING_DEPLOYMENT_GUIDE.md). For the full production architecture, monitoring, backups, rollback, and manual responsive QA checklist, see [DEPLOYMENT_AND_PRODUCTION_CHECKLIST.md](DEPLOYMENT_AND_PRODUCTION_CHECKLIST.md).

- **Rotate Development Keys Before Production:** Replace any development Clerk, Gemini, OpenAI, and MongoDB Atlas credentials with scoped production secrets in cloud secret managers (Vercel Env Vars for `frontend/`, AWS Secrets Manager / ECS / App Runner env vars for `backend/`).
- **Proxy Configuration:** Set `TRUST_PROXY` to your exact reverse proxy hop count (e.g., `1` behind AWS ALB/Render, `2` behind Cloudflare + ALB) so rate limiters inspect true client IPs.
- **Strict CORS & `azp` Lock:** Restrict `CORS_ORIGINS` and `CLERK_AUTHORIZED_PARTIES` strictly to your production HTTPS frontend domain (no `localhost` in production).
- **HTTPS Webhook Endpoint:** Expose `POST /api/v1/billing/webhook` strictly over TLS (`https://`) in the Cashfree Merchants Dashboard and enable `PAYMENT_SUCCESS_WEBHOOK`, `PAYMENT_FAILED_WEBHOOK`, `PAYMENT_USER_DROPPED_WEBHOOK`, and `REFUND_STATUS_WEBHOOK`.
- **Database Hardening:** Enable MongoDB Atlas IP access lists (cloud NAT/egress IPs), TLS enforcement, and least-privilege DB credentials scoped strictly to the `humanizeai` database.
