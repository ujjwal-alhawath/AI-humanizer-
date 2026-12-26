import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import express, { type Request, type Response } from 'express';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { createClerkAuthMiddleware } from '../src/middleware/auth.middleware.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createHumanizeExecutor } from '../src/services/humanize.service.js';
import {
  HUMANIZE_LENGTHS,
  HUMANIZE_TONES,
  buildHumanizePrompt,
} from '../src/services/ai/index.js';
import { sanitizeHumanizedOutput } from '../src/services/ai/provider-utils.js';
import { AppError } from '../src/utils/app-error.js';
import {
  parsePaginationParams,
  validateHumanizeRequest,
  validateNoSpoofedIdentity,
} from '../src/utils/validation.js';
import { countWords } from '../src/utils/word-count.js';

test('Clerk auth middleware rejects missing, malformed, expired, invalid, and missing-sub JWTs', async () => {
  const middleware = createClerkAuthMiddleware(async (token) => {
    if (token === 'expired_token') {
      const err = new Error('Token is expired');
      throw err;
    }
    if (token === 'bad_azp_token') {
      throw new AppError('Token authorized party is not allowed', 401, 'INVALID_TOKEN');
    }
    if (token === 'missing_sub_token') {
      return { sid: 'sess_1' };
    }
    if (token === 'valid_token') {
      return { sub: 'user_verified_123', sid: 'sess_ok', email: 'user@example.com' };
    }
    throw new Error('Signature verification failed');
  });

  async function invokeMiddleware(authHeader?: string): Promise<{ req: Request; err: unknown }> {
    const req = { headers: authHeader ? { authorization: authHeader } : {} } as Request;
    const res = {} as Response;
    let capturedErr: unknown = null;
    await middleware(req, res, (err?: unknown) => {
      capturedErr = err ?? null;
    });
    return { req, err: capturedErr };
  }

  const missing = await invokeMiddleware(undefined);
  assert.ok(missing.err instanceof AppError);
  assert.equal(missing.err.statusCode, 401);
  assert.equal(missing.err.code, 'AUTHENTICATION_REQUIRED');

  const malformedScheme = await invokeMiddleware('Basic abc123');
  assert.ok(malformedScheme.err instanceof AppError);
  assert.equal(malformedScheme.err.statusCode, 401);
  assert.equal(malformedScheme.err.code, 'AUTHENTICATION_REQUIRED');

  const expired = await invokeMiddleware('Bearer expired_token');
  assert.ok(expired.err instanceof AppError);
  assert.equal(expired.err.statusCode, 401);
  assert.equal(expired.err.code, 'TOKEN_EXPIRED');

  const badSig = await invokeMiddleware('Bearer forged_token');
  assert.ok(badSig.err instanceof AppError);
  assert.equal(badSig.err.statusCode, 401);
  assert.equal(badSig.err.code, 'INVALID_TOKEN');

  const badAzp = await invokeMiddleware('Bearer bad_azp_token');
  assert.ok(badAzp.err instanceof AppError);
  assert.equal(badAzp.err.statusCode, 401);
  assert.equal(badAzp.err.code, 'INVALID_TOKEN');

  const missingSub = await invokeMiddleware('Bearer missing_sub_token');
  assert.ok(missingSub.err instanceof AppError);
  assert.equal(missingSub.err.statusCode, 401);
  assert.equal(missingSub.err.code, 'INVALID_TOKEN');

  const valid = await invokeMiddleware('Bearer valid_token');
  assert.equal(valid.err, null);
  assert.equal(valid.req.authContext?.clerkUserId, 'user_verified_123');
  assert.equal(valid.req.authContext?.sessionId, 'sess_ok');
});

test('All protected endpoints reject unauthenticated HTTP callers cleanly with 401', async (t) => {
  const app = createApp();
  const server = app.listen(0);
  t.after(() => server.close());

  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}${env.apiPrefix}`;

  const protectedRoutes: Array<{ method: 'GET' | 'POST'; path: string; body?: unknown }> = [
    { method: 'GET', path: '/users/session' },
    { method: 'POST', path: '/users/init', body: {} },
    { method: 'GET', path: '/users/me' },
    { method: 'GET', path: '/dashboard' },
    { method: 'GET', path: '/history' },
    { method: 'POST', path: '/usage/check', body: { text: 'Check my words.' } },
    { method: 'POST', path: '/humanize', body: { text: 'Test', tone: 'natural', length: 'balanced' } },
    { method: 'GET', path: '/billing/status' },
    { method: 'POST', path: '/billing/orders', body: { plan: 'pro', billingInterval: 'monthly' } },
    { method: 'POST', path: '/billing/checkout', body: { plan: 'pro' } },
    {
      method: 'POST',
      path: '/billing/verify',
      body: {
        order_id: 'cf_hai_test_123456',
      },
    },
    { method: 'POST', path: '/billing/cancel', body: { cancelAtCycleEnd: true } },
    { method: 'GET', path: '/admin/overview' },
    { method: 'GET', path: '/admin/transactions' },
    { method: 'GET', path: '/admin/subscriptions' },
    { method: 'GET', path: '/admin/audit-logs' },
  ];

  for (const route of protectedRoutes) {
    const res = await fetch(`${baseUrl}${route.path}`, {
      method: route.method,
      headers: route.body ? { 'Content-Type': 'application/json' } : undefined,
      body: route.body ? JSON.stringify(route.body) : undefined,
    });
    assert.equal(res.status, 401, `Expected 401 for ${route.method} ${route.path}, got ${res.status}`);
  }
});

test('Input validation enforces 3000-word ceiling, 100k char ceiling, and blocks NoSQL operator objects', async (t) => {
  const exactlyThreeThousandWords = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(' ');
  const overThreeThousandWords = `${exactlyThreeThousandWords} extra`;

  const ok3000 = validateHumanizeRequest(
    { text: exactlyThreeThousandWords, tone: 'natural', length: 'balanced' },
    3000,
  );
  assert.equal(ok3000.originalWordCount, 3000);

  assert.throws(
    () =>
      validateHumanizeRequest(
        { text: overThreeThousandWords, tone: 'natural', length: 'balanced' },
        3000,
      ),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 400 && err.code === 'MAX_INPUT_WORDS_EXCEEDED',
  );

  assert.throws(
    () =>
      validateHumanizeRequest(
        { text: 'a'.repeat(100_001), tone: 'natural', length: 'balanced' },
        3000,
      ),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
  );

  assert.throws(
    () => validateHumanizeRequest({ text: { $ne: '' }, tone: 'natural', length: 'balanced' }, 3000),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
  );

  assert.throws(
    () => parsePaginationParams({ page: { $ne: '1' } }),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
  );

  // Express query-level userId spoofing rejection
  const spoofApp = express();
  spoofApp.use(express.json());
  spoofApp.get('/history', validateNoSpoofedIdentity, (_req, res) => {
    res.status(200).json({ ok: true });
  });
  spoofApp.use(errorHandler);
  const server = spoofApp.listen(0);
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;

  const spoofRes = await fetch(`http://127.0.0.1:${port}/history?userId=victim_123`);
  assert.equal(spoofRes.status, 400);
});

test('User isolation scopes saved history strictly by authenticated clerkUserId', async () => {
  const historyStore: Array<{ owner: string; originalText: string; rewrittenText: string }> = [];

  const execute = createHumanizeExecutor({
    getProvider: () => ({
      providerName: 'gemini',
      modelName: 'gemini-3.5-flash-lite',
      async isReady() {
        return true;
      },
      async humanize(input) {
        return {
          humanizedText: `Clean version: ${input.text}`,
          inputWordCount: countWords(input.text),
          outputWordCount: countWords(input.text) + 2,
          provider: 'gemini',
          model: 'gemini-3.5-flash-lite',
        };
      },
    }),
    reserveCredits: async (auth, text) => {
      const requested = countWords(text);
      return {
        userId: auth.clerkUserId as never,
        clerkUserId: auth.clerkUserId,
        plan: 'free',
        billingPeriod: 'lifetime',
        reservedWords: requested,
        wordLimit: 300,
        wordsUsedAfterReservation: requested,
        remainingWordsAfterReservation: 300 - requested,
        refunded: false,
        committed: false,
      };
    },
    commitCredits: () => true,
    refundCredits: async () => true,
    saveHistory: async (entry) => {
      historyStore.push({
        owner: String(entry.userId),
        originalText: entry.originalText,
        rewrittenText: entry.rewrittenText,
      });
      return { id: `hist_${historyStore.length}`, createdAt: new Date() };
    },
  });

  await execute({
    authContext: { clerkUserId: 'clerk_user_alpha' },
    text: 'Alpha confidential note.',
    tone: 'natural',
    length: 'balanced',
  });

  await execute({
    authContext: { clerkUserId: 'clerk_user_beta' },
    text: 'Beta confidential note.',
    tone: 'professional',
    length: 'concise',
  });

  const alphaItems = historyStore.filter((item) => item.owner === 'clerk_user_alpha');
  const betaItems = historyStore.filter((item) => item.owner === 'clerk_user_beta');

  assert.equal(alphaItems.length, 1);
  assert.equal(betaItems.length, 1);
  assert.ok(alphaItems[0]?.originalText.includes('Alpha'));
  assert.ok(!alphaItems.some((item) => item.originalText.includes('Beta')));
});

test('sanitizeHumanizedOutput strips unintended XML or markdown fences without harming genuine source formatting', () => {
  assert.equal(
    sanitizeHumanizedOutput('<source_text>\nClear output here.\n</source_text>', 'Raw draft text.'),
    'Clear output here.',
  );

  assert.equal(
    sanitizeHumanizedOutput('```markdown\nClean prose without fence wrappers.\n```', 'Plain prose input.'),
    'Clean prose without fence wrappers.',
  );

  const sourceWithCodeBlock = 'Keep this block:\n```\nconst x = 1;\n```';
  const outputWithCodeBlock = 'Please keep this block:\n```\nconst x = 1;\n```';
  assert.equal(sanitizeHumanizedOutput(outputWithCodeBlock, sourceWithCodeBlock), outputWithCodeBlock);
});

test('Prompt builder covers all tones/lengths with strict fidelity rules and zero detector-evasion claims', () => {
  for (const tone of HUMANIZE_TONES) {
    for (const length of HUMANIZE_LENGTHS) {
      const built = buildHumanizePrompt({
        text: 'Invoice #91 was paid on 2026-10-01 for $450.',
        tone,
        length,
      });

      assert.match(built.instructions, /Preserve every factual claim/i);
      assert.match(built.instructions, /Never introduce formatting delimiters/i);
      assert.match(built.instructions, /light-touch refinement/i);
      assert.doesNotMatch(
        built.instructions,
        /undetectable|bypass.*detector|evade.*detector|plagiarism/i,
      );
      assert.match(built.input, /<source_text>\nInvoice #91/);
    }
  }
});

test('Production env validation rejects localhost CORS_ORIGINS and honors MONGODB_DB_NAME', () => {
  assert.throws(() => {
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type=module',
        '-e',
        "import './src/config/env.ts'",
      ],
      {
        env: {
          ...process.env,
          NODE_ENV: 'production',
          CORS_ORIGINS: 'http://localhost:3000',
        },
        stdio: 'pipe',
      },
    );
  });

  const out = execFileSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      "import { env } from './src/config/env.ts'; console.log(JSON.stringify({ db: env.mongodb.dbName, cors: env.corsOrigins, trustProxy: env.trustProxy }))",
    ],
    {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://staging.humanizeai.example',
        MONGODB_DB_NAME: 'humanizeai_staging',
        TRUST_PROXY: '2',
      },
      encoding: 'utf8',
      stdio: 'pipe',
    },
  );

  const parsed = JSON.parse(out.trim()) as {
    db: string;
    cors: string[];
    trustProxy: number | boolean;
  };
  assert.equal(parsed.db, 'humanizeai_staging');
  assert.deepEqual(parsed.cors, ['https://staging.humanizeai.example']);
  assert.equal(parsed.trustProxy, 2);
});
