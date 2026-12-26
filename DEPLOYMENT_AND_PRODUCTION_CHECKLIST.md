# Humanize AI — Staging & Production Deployment Checklist

Pre-deployment reference for promoting **Humanize AI** from local development into controlled **staging** (and later production) without activating live Cashfree production billing prematurely.

---

## 1. Frontend Hosting Configuration (Vercel)

- **Root Directory:** `frontend` (monorepo-isolated `tsconfig.json` and `package.json`).
- **Install / Build Commands:**
  - Install: `npm install`
  - Build: `npm run build` (`next build`)
- **Required Frontend Environment Variables:** Configure directly in Vercel Project Settings (separated per Preview/Staging vs Production):
  - `NEXT_PUBLIC_APP_NAME="Humanize AI"`
  - `NEXT_PUBLIC_APP_URL` — Exact canonical HTTPS domain (e.g., `https://staging.humanizeai.example`)
  - `NEXT_PUBLIC_API_URL` — Exact backend REST API base URL ending in `/api/v1` (e.g., `https://api-staging.humanizeai.example/api/v1`)
  - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` — Clerk staging/production publishable key (`pk_test_...` for staging, `pk_live_...` for production)
  - `CLERK_SECRET_KEY` — Encrypted server-only Vercel environment variable (never prefixed with `NEXT_PUBLIC_`)
  - `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`
  - `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`
  - `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/dashboard`
  - `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/dashboard`

---

## 2. Backend Hosting Configuration (AWS / Managed Node Container)

- **Deployment Target:** AWS App Runner, ECS Fargate, EC2 behind ALB, or managed Node PaaS building from `backend/`.
- **Build & Start Commands:**
  - Build: `npm run build --workspace=backend` (`tsc -p tsconfig.json` -> `backend/dist/`)
  - Container Build: [`backend/Dockerfile`](backend/Dockerfile) (`backend/` context, multi-stage Node 22 Alpine, unprivileged `node` user)
  - Start: `npm run start --workspace=backend` (`node dist/server.js`)
- **Runtime:** Node.js `v20+` / `v22 LTS`.
- **Health Checks:**
  - Container Liveness Probe: `GET /health` (expects HTTP `200`, `{ "status": "ok" }`)
  - Dependency Readiness Check: `GET /api/v1/health` (verifies `database`, `auth`, `aiService`, and `payments` configuration status)
- **Graceful Shutdown:** Process traps `SIGINT` / `SIGTERM`, drains active HTTP requests, and closes Mongoose cleanly within a `5s` timeout.

---

## 3. MongoDB Atlas Production Configuration

- **Cluster Tier:** Use an **Atlas Replica Set** (M10+ for production; M0/M2 replica set works for staging). Multi-document billing ACID transactions (`runInTransaction`) require replica set topology.
- **Database Name:** Controlled via `MONGODB_DB_NAME` (defaults to `humanizeai`; set `humanizeai_staging` / `humanizeai_prod` to isolate environments in `backend/src/config/database.ts`).
- **Network & Security:**
  - Restrict Network Access IP Allowlist strictly to backend static NAT/egress IPs or VPC peering (avoid `0.0.0.0/0` in production).
  - Use a dedicated least-privilege database user scoped exclusively to `readWrite` on `humanizeai`.
  - Store `MONGODB_URI` strictly in your backend secret manager; rotate staging/dev passwords prior to production launch.
- **Indexes Initialized on Startup:** `User.clerkUserId` (unique), `Subscription.userId` (unique), `Subscription.lastOrderId` (sparse), `Subscription.lastPaymentId` (sparse), `Usage.{userId, billingPeriod}` (unique), `HumanizationHistory.{userId, createdAt}`, `Payment.cashfreeOrderId` (sparse unique), `Payment.cashfreePaymentId` (sparse unique), `WebhookEvent.{provider, eventKey}` (unique).

---

## 4. Clerk Production Keys & Authorized Domains

- **Keys:** Use dedicated Clerk Production Instance (`pk_live_*`, `sk_live_*`) for production and a separate Development/Staging instance (`pk_test_*`, `sk_test_*`) for staging.
- **Domain Verification:** Configure Clerk custom frontend CNAME records (e.g., `clerk.humanizeai.example`) per Clerk Dashboard instructions so authentication session cookies function cleanly under HTTPS.
- **`CLERK_AUTHORIZED_PARTIES`:** Set on backend strictly to your exact frontend origins (matching `CORS_ORIGINS`, never wildcard `*`), e.g.:
  - `CLERK_AUTHORIZED_PARTIES=https://staging.humanizeai.example`
- **Optional Networkless Verification:** Configure `CLERK_JWT_KEY` (PEM public key, with `\n` escaped) in backend env for faster local signature checks when desired.

---

## 5. Gemini Production Key & Model Configuration

- **Provider Selection:** `AI_PROVIDER=gemini` (with `openai` kept modularly as fallback option only by explicit env switch, never automatic cross-vendor failover).
- **Billing Tier:** Upgrade Google AI Studio / Vertex AI project from free tier to Pay-as-you-go billing before production launch to avoid low free-tier RPM/daily quota exhaustion.
- **Model & Limits (`backend/.env`):**
  - `GEMINI_MODEL=gemini-3.5-flash-lite` (or verified supported model ID)
  - `GEMINI_TIMEOUT_MS=60000`
  - `GEMINI_MAX_INPUT_WORDS=3000`
  - `GEMINI_MAX_OUTPUT_TOKENS=12000`
  - Set API spending caps and quota alerts in Google Cloud Console.

---

## 6. CORS, Secure Cookies & HTTPS

- **CORS (`CORS_ORIGINS`):** Configure exact comma-separated HTTPS origins (e.g., `https://humanizeai.example`); remove all `http://localhost:*` origins in production.
- **HTTPS / TLS:** Terminate TLS 1.2+/1.3 at Vercel (frontend) and CloudFront/ALB/load balancer (backend). Both Express API and `/api/v1/billing/webhook` must sit strictly behind `https://`.
- **Reverse Proxy Trust (`TRUST_PROXY`):**
  - `NODE_ENV=production` defaults `trust proxy` to `1`. If deployed behind 2 proxies (e.g., Cloudflare + AWS ALB), set `TRUST_PROXY=2` explicitly so `req.ip` and rate limiters inspect the real client IP cleanly.
- **Session Cookies:** Clerk session cookies run `HttpOnly`, `Secure`, and `SameSite=Lax` automatically when served over `https://` on verified domains.

---

## 7. Complete Environment Variable Checklist (No Secret Values Stored)

- **Backend (Injected via Secret Manager):**
  - Server: `NODE_ENV=production`, `PORT`, `HOST`, `API_PREFIX=/api/v1`, `LOG_LEVEL=info`, `TRUST_PROXY`, `CORS_ORIGINS`
  - Rate limits: `RATE_LIMIT_WINDOW_MS=900000`, `RATE_LIMIT_MAX_REQUESTS=120`, `RATE_LIMIT_SENSITIVE_MAX_REQUESTS=30`
  - Database: `MONGODB_URI`
  - Auth: `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_JWT_KEY` (optional), `CLERK_AUTHORIZED_PARTIES`
  - AI: `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS`, `GEMINI_MAX_INPUT_WORDS`, `GEMINI_MAX_OUTPUT_TOKENS`, (`OPENAI_API_KEY` if alternate provider needed)
  - Billing (Keep `CASHFREE_ENVIRONMENT=sandbox` during staging; unlock live production payments only when explicitly ready by setting `CASHFREE_ENVIRONMENT=production`, `ALLOW_CASHFREE_PRODUCTION=true`, strict HTTPS `APP_BASE_URL` / `CORS_ORIGINS`, and Production credentials from `backend/.env.production.example` via your cloud secret manager): `CASHFREE_ENVIRONMENT`, `ALLOW_CASHFREE_PRODUCTION`, `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, `CASHFREE_API_VERSION=2026-01-01`, `CASHFREE_WEBHOOK_SECRET`, `CASHFREE_CURRENCY=INR`, `CASHFREE_PRO_PRICE_PAISE=39900`, `CASHFREE_PRO_YEARLY_PRICE_PAISE=299900`, `CASHFREE_PRO_WORD_LIMIT=30000`, `CASHFREE_PREMIUM_PRICE_PAISE=69900`, `CASHFREE_PREMIUM_YEARLY_PRICE_PAISE=599900`, `CASHFREE_PREMIUM_WORD_LIMIT=100000`

---

## 8. Logging & Monitoring

- **Structured JSON Logs:** When `NODE_ENV=production`, `logger.ts` outputs newline-delimited JSON logs (`timestamp`, `level`, `message`, structured metadata) suitable for CloudWatch, Datadog, or Logtail.
- **Privacy Guarantee:** Logs exclude submitted user text, rewritten text, raw JWTs, passwords, and API secrets.
- **Metrics & Alerts to Track:**
  - `Humanization completed` events: monitor `latencyMs`, `inputTokens`, `outputTokens`, `totalTokens`, and `originalWordCount`
  - Alerts on `503 DATABASE_UNAVAILABLE`, `503 AI_PROVIDER_UNAVAILABLE`, `504 AI_TIMEOUT`, `429 AI_RATE_LIMITED`, `401 INVALID_WEBHOOK_SIGNATURE`, and `502 SUBSCRIPTION_UPGRADE_FAILED`
- **Multi-Instance Scaling Note:** Attach an external Redis store to `express-rate-limit` before scaling backend horizontally past 1 container instance.

---

## 9. Backups & Recovery

- **Atlas Snapshots:** Enable MongoDB Atlas Continuous Cloud Backup with Point-in-Time Recovery (PITR) for `humanizeai`.
- **Verification Drill:** Periodically restore an automated snapshot to an isolated non-production cluster and confirm `User`, `Subscription`, `Usage`, `HumanizationHistory`, `Payment`, and `WebhookEvent` collections integrity.
- **Billing Ledger Audit:** In case of webhook delivery outage, replay missed events from the Cashfree Merchants Dashboard or reconcile/verify transactions via `POST /api/v1/billing/verify` or Admin Reconcile (all idempotent via `WebhookEvent.eventKey` and `activationApplied`).

---

## 10. Rollback Procedure

1. **Frontend Rollback:** Use Vercel Dashboard -> Deployments -> **Instant Rollback** to revert to the previous verified production build immediately.
2. **Backend Rollback:** Re-deploy the prior immutable container image / Git release tag (`NODE_ENV=production`, `npm run start --workspace=backend`) and confirm `GET /api/v1/health` returns `status: ok`.
3. **Database Compatibility:** Phase 3–4.5 schemas are backward-compatible and additive; no destructive collection drops are performed, allowing safe code rollbacks.
4. **Emergency Kill-Switches:**
   - Disable paid checkouts immediately without code deploy by clearing `CASHFREE_CLIENT_ID` / `CASHFREE_CLIENT_SECRET` on backend.
   - Swap active AI provider without code deploy by toggling `AI_PROVIDER=openai` / `gemini`.

---

## 11. Manual Browser Verification Checklist (`1280x800`, `768x1024`, `390x844`)

Run `npm run dev` (or visit staging) and verify zero horizontal scroll overflow and clean interactivity on:

- [ ] `/` (Landing): Hero cards wrap cleanly at 390px/768px/1280px; FAQ accordion & navigation links work; mobile menu drawer closes on route change and `Escape`.
- [ ] `/sign-in` & `/sign-up`: Clerk forms center cleanly on all 3 viewports; sign-in -> redirect to `/dashboard` and sign-out -> `/` work.
- [ ] `/humanizer`: Tone (`Natural`, `Professional`, `Academic`, `Friendly`) & Length (`Concise`, `Balanced`, `Expanded`) selectors, Insert Sample, Paste, Clear, Copy buttons, side-by-side (`lg:grid-cols-2`) vs stacked mobile/tablet cards, preflight `>3000`-word rejection, credit progress bar, history pagination, and "Load in editor" smooth scroll work cleanly.
- [ ] `/pricing`: Plan cards fit cleanly without button wrapping overflow at `768px` tablet (`md:grid-cols-3`) and `390px` mobile; comparison table scrolls cleanly inside `overflow-x-auto`.
- [ ] `/dashboard`: Plan status, word credits bar, account summary, recent history Inspector toggle (`aria-expanded`), Subscription Management card, and Backend Health card render real MongoDB/Clerk state cleanly.
- [ ] `/privacy` & `/terms`: Links open properly with up-to-date AI, storage, retention, cancellation, and legal-review draft notices.
