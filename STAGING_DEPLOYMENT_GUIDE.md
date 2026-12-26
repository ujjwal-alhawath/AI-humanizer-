# Humanize AI — Controlled Staging Deployment Guide

Step-by-step guide to deploy **Humanize AI** to its first controlled **staging environment** (Vercel frontend + AWS/Render Express backend + MongoDB Atlas staging DB + Clerk staging auth + Gemini API) with **Cashfree Sandbox / Test Mode** kept disabled or strictly sandbox-only until ready.

> Do **not** commit credentials to Git or reuse production/local development secrets in staging.

---

## 1. Pre-Deployment Preparation Summary

| Component | Target Host | Branch / Root | Notes |
| --- | --- | --- | --- |
| **Frontend** | Vercel | `frontend` | Next.js 16 App Router (`npm run build`), Node >= 20 |
| **Backend** | AWS App Runner / ECS / EC2 (or Render) | `backend` | Express 5 TypeScript (`backend/Dockerfile` or `npm run build && npm run start`), uses `process.env.PORT` |
| **Database** | MongoDB Atlas | Separate Staging Cluster or `MONGODB_DB_NAME=humanizeai_staging` | Replica set recommended (`M0`/`Flex` for staging, `M10+` for prod) |
| **Auth** | Clerk | Separate Staging App (`pk_test_*` / `sk_test_*`) | Enforces JWT `azp` against `CLERK_AUTHORIZED_PARTIES` |
| **AI** | Google Gemini API | Staging Key | `AI_PROVIDER=gemini`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `GEMINI_MAX_INPUT_WORDS=3000` |
| **Payments** | Cashfree PG | Disabled / Sandbox on Staging | Leave `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, and `CASHFREE_WEBHOOK_SECRET` unset until ready (`CASHFREE_ENVIRONMENT=sandbox`) |

---

## 2. Database Setup (MongoDB Atlas — Isolated Staging)

1. In MongoDB Atlas, create a dedicated staging project/cluster (e.g., `humanizeai-staging`)—or if temporarily sharing a cluster, isolate collections cleanly by setting **`MONGODB_DB_NAME=humanizeai_staging`** on the backend. Never point staging at production user records.
2. **Create Least-Privilege DB User:**
   - Under **Database Access**, create a dedicated staging user (`humanizeai_stage_app`) with **`readWrite`** privileges restricted to `humanizeai_staging` only.
3. **Configure Network Access / IP Allowlists:**
   - Preferred: VPC Peering / AWS NAT Gateway static IP allowlist.
   - Temporary Staging Option: allowlist your Render/AWS backend outbound egress IPs (avoid `0.0.0.0/0` in production).
4. **Connection Pooling & Indexes:**
   - `backend/src/config/database.ts` connects with `maxPoolSize: 20`, `minPoolSize: 2`, `serverSelectionTimeoutMS: 8000`, `socketTimeoutMS: 45000`, and automatically initializes unique/compound indexes across `User`, `Subscription`, `Usage`, `HumanizationHistory`, `Payment`, and `WebhookEvent`.
5. **Backups & Recovery:**
   - Free M0 clusters do **not** include automated cloud snapshots; use Atlas **Flex** or **M10+** before storing critical data, and verify `mongodump` / Cloud Backup PITR restores prior to public launch.

---

## 3. Domain, DNS & SSL / HTTPS Configuration

Suppose your staging domain is **`staging.humanizeai.example`** and backend API subdomain is **`api-staging.humanizeai.example`**:

1. **DNS Records (at Cloudflare / Route 53 / Porkbun):**
   - `staging` -> `CNAME` pointing to Vercel's provided project target (e.g., `cname.vercel-dns.com`)
   - `api-staging` -> `A` / `ALIAS` / `CNAME` pointing to your AWS ALB, App Runner custom domain target, or Render custom domain target
   - Clerk DNS records (`clerk.staging`, `accounts.staging`, DKIM mail CNAMEs) per Clerk Dashboard custom domain wizard (for production custom domains; default `*.clerk.accounts.dev` works in staging Development mode).
2. **SSL / HTTPS:**
   - **Frontend:** Vercel provisions automatic Let's Encrypt TLS certificates once `CNAME` verifies. HTTPS is enforced automatically (`next.config.ts` sets `poweredByHeader: false`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`).
   - **Backend:** Provision an ACM certificate (AWS ALB / App Runner) or Render managed TLS certificate so `https://api-staging.humanizeai.example` serves strict HTTPS (TLS 1.2+/1.3).
   - **Proxy Trust:** `NODE_ENV=production` automatically sets Express `trust proxy = 1` (override via `TRUST_PROXY=2` if sitting behind two proxies such as Cloudflare + AWS ALB).

---

## 4. Authentication & AI Service Configuration

### Clerk Staging Setup
1. Use a separate **Development / Staging Clerk Application** (never reuse production keys on staging).
2. Add redirect/origin URLs in Clerk Dashboard:
   - Sign-in path: `/sign-in`, Sign-up path: `/sign-up`
   - Allowed origins / frontend URL: `https://staging.humanizeai.example`
3. Copy keys locally into your hosting secret stores (never commit or paste into chats):
   - Backend: `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `CLERK_AUTHORIZED_PARTIES=https://staging.humanizeai.example`
   - Frontend: `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`

### Google Gemini Staging Setup
1. Generate a dedicated staging Gemini API key inside Google AI Studio / Google Cloud Console with spending limits / quota alerts enabled.
2. Keep `GEMINI_API_KEY` exclusively on the backend (`AI_PROVIDER=gemini`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `GEMINI_TIMEOUT_MS=60000`, `GEMINI_MAX_INPUT_WORDS=3000`, `GEMINI_MAX_OUTPUT_TOKENS=12000`).

---

## 5. Step-by-Step Backend Deployment (AWS or Render)

### Option A — AWS App Runner / ECS Fargate (Container Build)
1. Push repository to GitHub/ECR and set build context to **`./backend`** using [`backend/Dockerfile`](backend/Dockerfile).
   - Dockerfile runs a multi-stage Node 22 Alpine build, prunes devDependencies, executes as unprivileged user `node`, binds `process.env.PORT`, and configures Docker `HEALTHCHECK` against `GET /health`.
2. Configure **Environment Variables / AWS Secrets Manager** (set `NODE_ENV=production`, **zero `localhost` URLs**):
   - `NODE_ENV=production`
   - `PORT=5000` (or platform-injected port; `backend/src/config/env.ts` validates `PORT`)
   - `API_PREFIX=/api/v1`
   - `LOG_LEVEL=info`
   - `TRUST_PROXY=1` (or `2` if Cloudflare sits in front of AWS ALB)
   - `CORS_ORIGINS=https://staging.humanizeai.example`
   - `MONGODB_URI=<staging-atlas-srv-uri>`
   - `MONGODB_DB_NAME=humanizeai_staging`
   - `CLERK_SECRET_KEY=<staging-clerk-secret>`
   - `CLERK_PUBLISHABLE_KEY=<staging-clerk-pub-key>`
   - `CLERK_AUTHORIZED_PARTIES=https://staging.humanizeai.example`
   - `AI_PROVIDER=gemini`
   - `GEMINI_API_KEY=<staging-gemini-key>`
   - `GEMINI_MODEL=gemini-3.5-flash-lite`
   - `GEMINI_TIMEOUT_MS=60000`
   - `GEMINI_MAX_INPUT_WORDS=3000`
   - `GEMINI_MAX_OUTPUT_TOKENS=12000`
   - **Keep Cashfree Disabled (or Sandbox Only) in Staging:** leave `CASHFREE_CLIENT_ID`, `CASHFREE_CLIENT_SECRET`, and `CASHFREE_WEBHOOK_SECRET` **unset** (or set `CASHFREE_ENVIRONMENT=sandbox` with sandbox keys only). Retain `CASHFREE_PRO_PRICE_PAISE=39900`, `CASHFREE_PRO_YEARLY_PRICE_PAISE=299900`, `CASHFREE_PRO_WORD_LIMIT=30000`, `CASHFREE_PREMIUM_PRICE_PAISE=69900`, `CASHFREE_PREMIUM_YEARLY_PRICE_PAISE=599900`, `CASHFREE_PREMIUM_WORD_LIMIT=100000`.
3. Set platform Health Check path to `GET /health` (or `GET /api/v1/health`).

### Option B — Render Web Service (Fastest Staging Setup)
1. Connect repository -> **Root Directory:** `backend`.
2. **Build Command:** `npm install --no-audit --no-fund && npm run build`
3. **Start Command:** `npm run start` (`node dist/server.js`)
4. **Health Check Path:** `/health`
5. Add the exact same backend environment variables listed above (`NODE_ENV=production`, `TRUST_PROXY=1`, HTTPS `CORS_ORIGINS`, `MONGODB_DB_NAME=humanizeai_staging`). Note: Render injects `PORT` dynamically (default `10000` on Render), which `env.ts` reads automatically.

---

## 6. Step-by-Step Frontend Deployment (Vercel)

1. Import repository in Vercel -> set **Root Directory** to **`frontend`** (`frontend/tsconfig.json` and `frontend/package.json` are standalone).
2. Confirm Framework Preset: **Next.js** (Install: `npm install`, Build Command: `npm run build`).
3. Configure Vercel **Environment Variables** (scoped per Staging/Preview vs Production; mark `CLERK_SECRET_KEY` as **Sensitive/Secret**; **NEVER** prefix backend secrets with `NEXT_PUBLIC_`):
   - `NEXT_PUBLIC_APP_NAME="Humanize AI"`
   - `NEXT_PUBLIC_APP_URL=https://staging.humanizeai.example`
   - `NEXT_PUBLIC_API_URL=https://api-staging.humanizeai.example/api/v1`
   - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=<staging-clerk-pub-key>`
   - `CLERK_SECRET_KEY=<staging-clerk-secret>` (server-only)
   - `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`
   - `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`
   - `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/dashboard`
   - `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/dashboard`
4. Deploy **Preview / Staging** first (do not attach production domain until checks pass).

---

## 7. Post-Deploy Verification & Health Checks

1. **Backend Liveness & Readiness:**
   - `curl -sS https://api-staging.humanizeai.example/health` -> expects HTTP `200`, `{ "status": "ok" }`
   - `curl -sS https://api-staging.humanizeai.example/api/v1/health` -> expects:
     - `database: "connected"`
     - `auth: "configured"`
     - `aiService: "configured"`
     - `payments: "not_configured"` (expected while Cashfree credentials remain unset)
2. **Public Billing Catalog Safety Check:**
   - `curl -sS https://api-staging.humanizeai.example/api/v1/billing/plans` -> expects `checkoutAvailable: false` on Pro & Premium, `Free: 300`, `Pro: 30000`, `Premium: 100000`.
3. **Frontend & Auth Route Smoke Verification:**
   - Visit `/`, `/humanizer`, `/pricing`, `/privacy`, `/terms`, `/sign-in`, `/sign-up` over HTTPS (all HTTP `200`).
   - Confirm unauthenticated `/dashboard` redirects (`307`) to `/sign-in`.
   - Execute full manual desktop (`1280x800`), tablet (`768x1024`), and mobile (`390x844`) responsive QA in [`DEPLOYMENT_AND_PRODUCTION_CHECKLIST.md`](DEPLOYMENT_AND_PRODUCTION_CHECKLIST.md).
   - Sign up a test account, run a short `Natural` rewrite, verify MongoDB `humanizeai_staging` records `wordsUsed` and `HumanizationHistory`, confirm Browser DevTools Network headers show zero `Access-Control-Allow-Origin: *` and zero leaked API secrets.

---

## 8. Security & Rollback Instructions

### Security Checklist
- [ ] Zero `localhost` URLs in `CORS_ORIGINS`, `CLERK_AUTHORIZED_PARTIES`, `NEXT_PUBLIC_API_URL`, or `NEXT_PUBLIC_APP_URL`.
- [ ] Backend rejects boot if `CORS_ORIGINS` is empty, HTTP-only, or contains `localhost` when `NODE_ENV=production`.
- [ ] Frontend refuses silent `localhost:5000` fallback when `NODE_ENV=production` and `NEXT_PUBLIC_API_URL` is unset.
- [ ] Only `CLERK_SECRET_KEY` (server-side) and `NEXT_PUBLIC_*` non-secrets exist on Vercel; `MONGODB_URI`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `CASHFREE_CLIENT_SECRET`, and `CASHFREE_WEBHOOK_SECRET` stay strictly on backend.
- [ ] MongoDB Atlas user scoped strictly to staging DB, TLS enabled, IP allowlist active.
- [ ] Clerk staging instance separated from future production `pk_live_*` keys.

### Rollback Procedure
1. **Frontend (Vercel):** Open Vercel -> **Deployments** -> select previous known-good release -> click **Instant Rollback**.
2. **Backend (AWS App Runner / ECS / Render):** Re-deploy previous immutable container image digest or Git tag; verify `GET /api/v1/health` returns `database: "connected"` within 30s.
3. **Schema Compatibility:** All Mongoose models use additive/optional fields with backward-compatible defaults (`MONGODB_DB_NAME`, sparse indexes on Cashfree fields), so rolling back application code preserves existing records cleanly.
4. **Incident Emergency Toggles:** Clear `AI_PROVIDER` / rotate compromised API keys in secret manager immediately, or clear Cashfree credentials to pause checkouts without rebuilding containers.
