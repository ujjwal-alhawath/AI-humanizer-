# Humanize AI

Commercial AI-powered writing assistant SaaS that transforms stiff, overly formal, repetitive, or generic drafts into natural, clear, and engaging human prose while preserving original meaning, facts, entities, numbers, and citations.

---

## Business Model & Tiers

| Tier | Word Allowance | Quota Window | Reference Pricing (INR) |
| --- | --- | --- | --- |
| **Free** | 300 words | Lifetime per account | ₹0 (No payment required) |
| **Pro** | 30,000 words | Monthly word allowance | ₹399/month or ₹2,999/year |
| **Premium** | 100,000 words | Monthly word allowance | ₹699/month or ₹5,999/year |

Paid tier pricing (`RAZORPAY_PRO_PRICE_PAISE`, `RAZORPAY_PRO_YEARLY_PRICE_PAISE`, `RAZORPAY_PREMIUM_PRICE_PAISE`, `RAZORPAY_PREMIUM_YEARLY_PRICE_PAISE`) and monthly word limits (`RAZORPAY_PRO_WORD_LIMIT`, `RAZORPAY_PREMIUM_WORD_LIMIT`) are driven by backend environment configuration and fetched dynamically by `/pricing`.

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
│       │   ├── pricing/          # Pricing cards & Razorpay Checkout orchestrator
│       │   ├── status/           # Live backend readiness status card
│       │   └── ui/               # shadcn/ui primitives
│       ├── lib/                  # API client, error classifier, plan constants, text metrics, Razorpay loader
│       └── types/                # Frontend TypeScript API contracts
├── backend/                      # Node.js + Express.js + TypeScript REST API
│   ├── tests/                    # Automated security, AI provider, lifecycle & Razorpay tests
│   └── src/
│       ├── config/               # Env parsing/validation, MongoDB connection manager, plan baselines
│       ├── controllers/          # HTTP request/response controllers (health, account, humanize, billing)
│       ├── middleware/           # Clerk JWT auth, DB guard, per-user/IP rate limiters, JSON error handler
│       ├── models/               # Mongoose schemas: User, Subscription, Usage, HumanizationHistory, Payment, WebhookEvent
│       ├── routes/               # Express v1 routers (/api/v1/*)
│       ├── services/
│       │   ├── ai/               # Modular AI abstraction (Gemini primary, OpenAI alternate, future custom QLoRA)
│       │   ├── billing/          # Razorpay SDK wrapper, plan catalog, entitlement resolver, webhook processor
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
  - **Razorpay (Optional until live billing):** Test/Live API keys, Webhook Secret, and Monthly Plan IDs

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
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay API key pair (backend holds secret) | Secret |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook HMAC verification secret | Secret |
| `RAZORPAY_CURRENCY` / `RAZORPAY_SUBSCRIPTION_TOTAL_COUNT` | Subscription currency & billing cycles count | `INR` / `120` |
| `RAZORPAY_PRO_PLAN_ID`, `RAZORPAY_PRO_YEARLY_PLAN_ID`, `RAZORPAY_PRO_PRICE_PAISE`, `RAZORPAY_PRO_YEARLY_PRICE_PAISE`, `RAZORPAY_PRO_WORD_LIMIT` | Pro monthly/yearly plan IDs, paise prices, monthly word cap | Plan IDs / `39900` / `299900` / `30000` |
| `RAZORPAY_PREMIUM_PLAN_ID`, `RAZORPAY_PREMIUM_YEARLY_PLAN_ID`, `RAZORPAY_PREMIUM_PRICE_PAISE`, `RAZORPAY_PREMIUM_YEARLY_PRICE_PAISE`, `RAZORPAY_PREMIUM_WORD_LIMIT` | Premium monthly/yearly plan IDs, paise prices, monthly word cap | Plan IDs / `69900` / `599900` / `100000` |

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
| `POST /api/v1/billing/checkout` | Clerk JWT | User/IP (`30/15m`) + DB | Validates Razorpay remote plan price & creates pending checkout subscription |
| `POST /api/v1/billing/verify` | Clerk JWT | User/IP (`30/15m`) + DB | Validates ownership, timing-safe HMAC signature, & remote payment state before activation |
| `POST /api/v1/billing/cancel` | Clerk JWT | User/IP (`30/15m`) + DB | Cancels active Razorpay subscription (respects cycle-end grace when requested) |
| `POST /api/v1/billing/webhook` | `x-razorpay-signature` | Global IP + DB | Raw-body HMAC verification + idempotent webhook processing |

---

## AI Provider Configuration & Editorial Policy

- **Active Provider Selection:** Configured explicitly via `AI_PROVIDER` (`gemini` or `openai`). The backend never silently falls back between providers if credentials or models fail, preventing unexpected billing or silent quality changes.
- **Tones & Lengths:** Supports `natural`, `professional`, `academic`, and `friendly` tones across `concise`, `balanced`, and `expanded` lengths.
- **Fidelity & Ethical Guarantees:** System prompts enforce preservation of names, dates, percentages, numbers, citations, and code/technical identifiers (`temperature: 0.45` on Gemini, bounded output tokens capped by `MAX_OUTPUT_TOKENS`, strict 3,000-word / 100,000-char request limits). Humanize AI makes **no claim or guarantee** of AI-detector evasion or plagiarism bypass.
- **Usage & Cost Telemetry:** Completion logs emit token counts (`inputTokens`, `outputTokens`, `totalTokens`), `latencyMs`, provider/model, and word counts without ever logging user text, prompts, emails, or API secrets.

---

## Subscription & Quota Logic

1. **Free Tier Protection:** `User.wordsUsed` strictly tracks Free lifetime consumption against `User.freeWordLimit` (`300`). Paid usage is isolated in monthly `Usage` documents keyed by `billingCycleKey` (`rzp_<subId>_<periodStartSec>`), so subscribing to Pro/Premium and later expiring/cancelling preserves exact prior Free word consumption and `HumanizationHistory`.
2. **Concurrency & Refunds:** Credits are reserved atomically via MongoDB conditional updates (`$expr: { $lte: [used + requested, limit] }`). If AI generation fails, times out, returns empty output, or history persistence fails, reserved credits are automatically refunded and no partial history is stored.
3. **Billing Verification:** Plans only activate after server-side Razorpay signature verification (`crypto.timingSafeEqual` on `HMAC-SHA256`) and remote `plans.fetch` / `subscriptions.fetch` / `payments.fetch` amount & currency verification, or idempotent raw-body webhook processing (`WebhookEvent` deduplication).

---

## Known Limitations

- **Live Razorpay Checkout Pending Credentials:** Razorpay merchant keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) and Plan IDs (`RAZORPAY_PRO_PLAN_ID`, `RAZORPAY_PREMIUM_PLAN_ID`) are intentionally unconfigured in local `.env`; live gateway checkout cannot process transactions until configured.
- **Single-Instance Rate-Limit Store:** Express `express-rate-limit` uses in-memory storage. Horizontally scaling multiple backend instances requires attaching a shared Redis store.
- **Paid Plan Switching (Pro -> Premium):** Activating a new higher-tier Razorpay subscription does not automatically cancel an existing active lower-tier Razorpay subscription in Razorpay's API yet; plan switches should cancel the prior remote subscription once live billing verification runs.
- **MongoDB Standalone vs Replica Set Transactions:** `runInTransaction` uses multi-document ACID transactions on MongoDB Atlas replica sets and safely falls back to sequential atomic operations on standalone MongoDB instances without replica sets.
- **Minor LLM Formatting Nuance:** Under `academic` mode, Gemini may occasionally wrap plain-text statistical notations (e.g., `N = 1,420`, `p < 0.01`) in inline math delimiters (`$...$`). Always verify mathematical notation in the side-by-side comparison pane before publishing.
- **Free-Tier AI Quota:** Development Gemini API keys remain subject to upstream free-tier RPM and daily token ceilings; traffic spikes can trigger HTTP `429 AI_RATE_LIMITED` or `503`.

---

## Security Recommendations & Deployment Prerequisites

For step-by-step controlled staging setup, see [STAGING_DEPLOYMENT_GUIDE.md](STAGING_DEPLOYMENT_GUIDE.md). For the full production architecture, monitoring, backups, rollback, and manual responsive QA checklist, see [DEPLOYMENT_AND_PRODUCTION_CHECKLIST.md](DEPLOYMENT_AND_PRODUCTION_CHECKLIST.md).

- **Rotate Development Keys Before Production:** Replace any development Clerk, Gemini, OpenAI, and MongoDB Atlas credentials with scoped production secrets in cloud secret managers (Vercel Env Vars for `frontend/`, AWS Secrets Manager / ECS / App Runner env vars for `backend/`).
- **Proxy Configuration:** Set `TRUST_PROXY` to your exact reverse proxy hop count (e.g., `1` behind AWS ALB/Render, `2` behind Cloudflare + ALB) so rate limiters inspect true client IPs.
- **Strict CORS & `azp` Lock:** Restrict `CORS_ORIGINS` and `CLERK_AUTHORIZED_PARTIES` strictly to your production HTTPS frontend domain (no `localhost` in production).
- **HTTPS Webhook Endpoint:** Expose `POST /api/v1/billing/webhook` strictly over TLS (`https://`) in Razorpay Dashboard and enable `subscription.activated`, `subscription.charged`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `subscription.pending`, and `payment.failed`.
- **Database Hardening:** Enable MongoDB Atlas IP access lists (cloud NAT/egress IPs), TLS enforcement, and least-privilege DB credentials scoped strictly to the `humanizeai` database.
