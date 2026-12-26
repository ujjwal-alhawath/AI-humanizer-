import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import express, { type Request, type Response } from 'express';
import vercelApp from '../src/index.js';
import { requireDatabase } from '../src/middleware/require-database.middleware.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { AppError } from '../src/utils/app-error.js';

const backendRoot = path.resolve(import.meta.dirname, '..');

test('Vercel backend entrypoint exports callable Express app cleanly without port binding conflicts', async () => {
  assert.equal(typeof vercelApp, 'function');

  // Verify @vercel/express entrypoint regex selects src/index.ts cleanly without src/app.ts shadowing
  const expressImportRegex = /(?:from|require|import)\s*(?:\(\s*)?["']express["']\s*(?:\))?/g;
  const appTsSource = fs.readFileSync(path.join(backendRoot, 'src', 'app.ts'), 'utf8');
  const indexTsSource = fs.readFileSync(path.join(backendRoot, 'src', 'index.ts'), 'utf8');
  const serverTsSource = fs.readFileSync(path.join(backendRoot, 'src', 'server.ts'), 'utf8');

  assert.equal(expressImportRegex.test(appTsSource), false);
  expressImportRegex.lastIndex = 0;
  assert.equal(expressImportRegex.test(serverTsSource), false);
  expressImportRegex.lastIndex = 0;
  assert.equal(expressImportRegex.test(indexTsSource), true);

  // Confirm backend/vercel.json sets framework=express and fluid=true without incompatible keys
  const vercelJson = JSON.parse(
    fs.readFileSync(path.join(backendRoot, 'vercel.json'), 'utf8'),
  ) as Record<string, unknown>;
  assert.equal(vercelJson.framework, 'express');
  assert.equal(vercelJson.fluid, true);
  assert.equal('memory' in vercelJson, false);
});

test('Vercel Express handler serves HTTP routes and preserves rawBody for webhook verification', async (t) => {
  // Simulate @vercel/node wrapping `export default app` with http.createServer(app)
  const server = http.createServer(vercelApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const liveness = await fetch(`${baseUrl}/health`);
  assert.equal(liveness.status, 200);
  const livenessJson = (await liveness.json()) as { status: string; service: string };
  assert.equal(livenessJson.status, 'ok');
  assert.equal(livenessJson.service, 'humanize-ai-backend');

  const apiHealth = await fetch(`${baseUrl}/api/v1/health`);
  assert.equal(apiHealth.status, 200);
  const apiHealthJson = (await apiHealth.json()) as {
    success: boolean;
    data: { modules: Record<string, string> };
  };
  assert.equal(apiHealthJson.success, true);
  assert.equal(typeof apiHealthJson.data.modules.payments, 'string');

  const plansRes = await fetch(`${baseUrl}/api/v1/billing/plans`);
  assert.equal(plansRes.status, 200);

  // Unverified webhook must still fail closed with 401 before touching DB
  const missingSigWebhook = await fetch(`${baseUrl}/api/v1/billing/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"type":"PAYMENT_SUCCESS_WEBHOOK"}',
  });
  assert.equal(missingSigWebhook.status, 401);

  // Verify rawBody capture preserves exact JSON whitespace/ordering (essential for HMAC checks)
  const rawProbeApp = express();
  rawProbeApp.use(
    express.json({
      limit: '1mb',
      verify(req, _res, buf) {
        (req as Request).rawBody = buf;
      },
    }),
  );
  rawProbeApp.post('/probe', (req: Request, res: Response) => {
    res.status(200).json({
      hasRawBody: Buffer.isBuffer(req.rawBody),
      exactRaw: req.rawBody?.toString('utf8') ?? null,
    });
  });

  const probeServer = http.createServer(rawProbeApp);
  await new Promise<void>((resolve) => probeServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => probeServer.close(() => resolve())));
  const probePort = (probeServer.address() as AddressInfo).port;
  const exactPayload = '{"b":  2, "a" : 1}';
  const probeRes = await fetch(`http://127.0.0.1:${probePort}/probe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: exactPayload,
  });
  const probeJson = (await probeRes.json()) as { hasRawBody: boolean; exactRaw: string | null };
  assert.equal(probeJson.hasRawBody, true);
  assert.equal(probeJson.exactRaw, exactPayload);
});

test('requireDatabase degrades safely (503 DATABASE_UNAVAILABLE) on cold serverless request without MONGODB_URI', () => {
  const out = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      [
        "import express from 'express';",
        "import http from 'node:http';",
        "import { requireDatabase } from './src/middleware/require-database.middleware.js';",
        "import { errorHandler } from './src/middleware/error.middleware.js';",
        "const app = express();",
        "app.get('/db-check', requireDatabase, (_req, res) => res.status(200).json({ ok: true }));",
        "app.use(errorHandler);",
        "const server = http.createServer(app);",
        "await new Promise((r) => server.listen(0, '127.0.0.1', r));",
        "try {",
        "  const res = await fetch('http://127.0.0.1:' + server.address().port + '/db-check');",
        "  const body = await res.json();",
        "  console.log(JSON.stringify({ status: res.status, code: body?.error?.code ?? null }));",
        "} finally {",
        "  server.close();",
        "}",
      ].join(' '),
    ],
    {
      env: {
        ...process.env,
        BACKEND_ENV_FILE: '.env.example',
        MONGODB_URI: '',
      },
      encoding: 'utf8',
      cwd: backendRoot,
      stdio: 'pipe',
    },
  );
  const parsed = JSON.parse(out.trim()) as { status: number; code: string | null };
  assert.equal(parsed.status, 503);
  assert.equal(parsed.code, 'DATABASE_UNAVAILABLE');
});

test('Vercel Staging profile supports NODE_ENV=production with Cashfree Sandbox and rejects mixed prod secrets', () => {
  const stagingOut = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      "import { env } from './src/config/env.ts'; console.log(JSON.stringify({ nodeEnv: env.nodeEnv, trustProxy: env.trustProxy, corsOrigins: env.corsOrigins, cashfreeEnv: env.cashfree.environment, cashfreeError: env.cashfree.environmentError ?? null, paymentsConfigured: env.readiness.paymentsConfigured }))",
    ],
    {
      env: {
        ...process.env,
        BACKEND_ENV_FILE: '.env.example',
        NODE_ENV: 'production',
        VERCEL: '1',
        TRUST_PROXY: '1',
        MONGODB_URI: '',
        CORS_ORIGINS: 'https://humanize-ai-frontend.vercel.app',
        CLERK_AUTHORIZED_PARTIES: 'https://humanize-ai-frontend.vercel.app',
        APP_BASE_URL: 'https://humanize-ai-frontend.vercel.app',
        CASHFREE_ENVIRONMENT: 'sandbox',
        ALLOW_CASHFREE_PRODUCTION: 'false',
        CASHFREE_CLIENT_ID: 'TEST100000000000',
        CASHFREE_CLIENT_SECRET: 'cfsk_ma_test_staging_only_secret',
        CASHFREE_WEBHOOK_SECRET: '',
      },
      encoding: 'utf8',
      cwd: backendRoot,
      stdio: 'pipe',
    },
  );
  const staging = JSON.parse(stagingOut.trim()) as {
    nodeEnv: string;
    trustProxy: number;
    corsOrigins: string[];
    cashfreeEnv: string;
    cashfreeError: string | null;
    paymentsConfigured: boolean;
  };
  assert.equal(staging.nodeEnv, 'production');
  assert.equal(staging.trustProxy, 1);
  assert.deepEqual(staging.corsOrigins, ['https://humanize-ai-frontend.vercel.app']);
  assert.equal(staging.cashfreeEnv, 'sandbox');
  assert.equal(staging.cashfreeError, null);
  assert.equal(staging.paymentsConfigured, true);

  // Mixing a cfsk_ma_prod_* secret into Vercel Staging (CASHFREE_ENVIRONMENT=sandbox) is rejected
  const mixedOut = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      "import { env } from './src/config/env.ts'; console.log(JSON.stringify({ cashfreeError: env.cashfree.environmentError ?? null, paymentsConfigured: env.readiness.paymentsConfigured }))",
    ],
    {
      env: {
        ...process.env,
        BACKEND_ENV_FILE: '.env.example',
        NODE_ENV: 'production',
        VERCEL: '1',
        MONGODB_URI: '',
        CORS_ORIGINS: 'https://humanize-ai-frontend.vercel.app',
        APP_BASE_URL: 'https://humanize-ai-frontend.vercel.app',
        CASHFREE_ENVIRONMENT: 'sandbox',
        CASHFREE_CLIENT_ID: '1234567890abcdef1234567890abcdef',
        CASHFREE_CLIENT_SECRET: 'cfsk_ma_prod_blocked_in_staging',
        CASHFREE_WEBHOOK_SECRET: '',
      },
      encoding: 'utf8',
      cwd: backendRoot,
      stdio: 'pipe',
    },
  );
  const mixed = JSON.parse(mixedOut.trim()) as {
    cashfreeError: string | null;
    paymentsConfigured: boolean;
  };
  assert.match(mixed.cashfreeError ?? '', /Production Cashfree credentials cannot be used/i);
  assert.equal(mixed.paymentsConfigured, false);
});
