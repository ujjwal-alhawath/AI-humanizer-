import assert from 'node:assert/strict';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Types } from 'mongoose';
import OpenAI from 'openai';
import { createApp } from '../src/app.js';
import { createHumanizeController } from '../src/controllers/humanize.controller.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { humanizeRateLimiter } from '../src/middleware/rate-limit.middleware.js';
import { HumanizationHistoryModel, type HistoryTone } from '../src/models/humanization-history.model.js';
import {
  OpenAIHumanizerProvider,
  type OpenAIResponsesClient,
} from '../src/services/ai/index.js';
import { createHumanizeExecutor } from '../src/services/humanize.service.js';
import { commitWordCredits, type CreditReservation } from '../src/services/usage.service.js';
import type { AuthenticatedContext } from '../src/types/api.js';
import { AppError } from '../src/utils/app-error.js';
import { validateHumanizeRequest, validateNoSpoofedIdentity } from '../src/utils/validation.js';
import { countWords } from '../src/utils/word-count.js';

interface AtomicQuotaStore {
  wordsUsed: number;
  freeWordLimit: number;
  requestCount: number;
  history: Array<{
    id: string;
    userId: Types.ObjectId;
    originalText: string;
    rewrittenText: string;
    tone: string;
    wordCount: number;
  }>;
}

function createInMemoryQuotaHarness(initialWordsUsed = 0, freeWordLimit = 300) {
  const userId = new Types.ObjectId();
  const store: AtomicQuotaStore = {
    wordsUsed: initialWordsUsed,
    freeWordLimit,
    requestCount: 0,
    history: [],
  };

  async function reserveCredits(
    authContext: AuthenticatedContext,
    text: string,
  ): Promise<CreditReservation> {
    const requestedWords = countWords(text);
    // Simulate single-document atomic MongoDB $expr: { $lte: [wordsUsed + requested, freeWordLimit] }
    if (store.wordsUsed + requestedWords > store.freeWordLimit) {
      throw new AppError(
        `Free lifetime word limit (${store.freeWordLimit} words) exceeded`,
        403,
        'WORD_LIMIT_EXCEEDED',
      );
    }

    store.wordsUsed += requestedWords;
    store.requestCount += 1;

    return {
      userId,
      clerkUserId: authContext.clerkUserId,
      plan: 'free',
      billingPeriod: 'lifetime',
      reservedWords: requestedWords,
      wordLimit: store.freeWordLimit,
      wordsUsedAfterReservation: store.wordsUsed,
      remainingWordsAfterReservation: Math.max(0, store.freeWordLimit - store.wordsUsed),
      refunded: false,
      committed: false,
    };
  }

  async function refundCredits(reservation: CreditReservation): Promise<boolean> {
    if (reservation.refunded || reservation.committed || reservation.reservedWords <= 0) {
      return false;
    }
    reservation.refunded = true;
    store.wordsUsed = Math.max(0, store.wordsUsed - reservation.reservedWords);
    store.requestCount = Math.max(0, store.requestCount - 1);
    return true;
  }

  return { store, reserveCredits, refundCredits };
}

test('Request validation strictly checks input text, tone, length, max words, and rejects spoofed fields', () => {
  assert.throws(
    () => validateHumanizeRequest({ text: '   ', tone: 'natural', length: 'balanced' }, 3000),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
  );

  assert.throws(
    () => validateHumanizeRequest({ text: 'Valid text.', tone: 'robotic', length: 'balanced' }, 3000),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
  );

  assert.throws(
    () => validateHumanizeRequest({ text: 'Valid text.', tone: 'Natural', length: 'balanced' }, 3000),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
  );

  assert.throws(
    () => validateHumanizeRequest({ text: 'Valid text.', tone: 'natural', length: 'tiny' }, 3000),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
  );

  assert.throws(
    () =>
      validateHumanizeRequest(
        { text: 'one two three four five six', tone: 'natural', length: 'balanced' },
        5,
      ),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 400 && err.code === 'MAX_INPUT_WORDS_EXCEEDED',
  );

  for (const spoofedPayload of [
    { userId: 'usr_evil', text: 'Hello world', tone: 'natural', length: 'balanced' },
    { clerkUserId: 'usr_evil', text: 'Hello world', tone: 'natural', length: 'balanced' },
    { wordsUsed: 0, text: 'Hello world', tone: 'natural', length: 'balanced' },
    { originalWordCount: 1, text: 'Hello world', tone: 'natural', length: 'balanced' },
    { plan: 'premium', text: 'Hello world', tone: 'natural', length: 'balanced' },
  ]) {
    assert.throws(
      () => validateHumanizeRequest(spoofedPayload, 3000),
      (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'VALIDATION_ERROR',
    );
  }

  const valid = validateHumanizeRequest(
    { text: '  Alpha beta gamma delta.  ', tone: 'friendly', length: 'concise' },
    3000,
  );
  assert.equal(valid.text, 'Alpha beta gamma delta.');
  assert.equal(valid.tone, 'friendly');
  assert.equal(valid.length, 'concise');
  assert.equal(valid.originalWordCount, 4);
});

test('Humanize lifecycle: credit reservation, AI rewrite, history persistence, and post-commit lock', async () => {
  const { store, reserveCredits, refundCredits } = createInMemoryQuotaHarness(50, 300);
  let capturedReservation: CreditReservation | null = null;

  const mockProvider = new OpenAIHumanizerProvider(
    {
      apiKey: 'sk-test-fake',
      model: 'gpt-6.2-sol',
      timeoutMs: 60_000,
      maxInputWords: 3000,
      maxOutputTokens: 12_000,
    },
    {
      client: {
        responses: {
          async create() {
            return {
              id: 'resp_1',
              model: 'gpt-6.2-sol',
              status: 'completed',
              output_text: 'Refined human sentence keeping every fact intact.',
              incomplete_details: null,
            };
          },
        },
      },
    },
  );

  const execute = createHumanizeExecutor({
    getProvider: () => mockProvider,
    reserveCredits: async (auth, text) => {
      capturedReservation = await reserveCredits(auth, text);
      return capturedReservation;
    },
    commitCredits: commitWordCredits,
    refundCredits,
    saveHistory: async (entry) => {
      const id = new Types.ObjectId().toString();
      store.history.push({ id, ...entry });
      return { id, createdAt: new Date('2026-12-07T10:00:00.000Z') };
    },
  });

  const result = await execute({
    authContext: { clerkUserId: 'clerk_user_1' },
    text: 'This synthetic statement contains exactly eight words.',
    tone: 'friendly',
    length: 'balanced',
  });

  assert.equal(result.originalWordCount, 7);
  assert.equal(result.outputWordCount, 7);
  assert.equal(result.tone, 'friendly');
  assert.equal(result.length, 'balanced');
  assert.equal(result.quota.wordsUsed, 57);
  assert.equal(result.quota.remainingWords, 243);
  assert.equal(store.wordsUsed, 57);
  assert.equal(store.requestCount, 1);
  assert.equal(store.history.length, 1);
  assert.equal(store.history[0]?.tone, 'Friendly');
  assert.equal(store.history[0]?.wordCount, 7);

  // Committed reservations cannot be refunded retroactively
  assert.ok(capturedReservation);
  assert.equal(capturedReservation.committed, true);
  assert.equal(await refundCredits(capturedReservation), false);
  assert.equal(store.wordsUsed, 57);
});

test('Humanize lifecycle refunds reserved credits on OpenAI failure and never persists history', async () => {
  const { store, reserveCredits, refundCredits } = createInMemoryQuotaHarness(100, 300);

  const failingProvider = new OpenAIHumanizerProvider(
    {
      apiKey: 'sk-test-fake',
      model: 'gpt-6.2-sol',
      timeoutMs: 60_000,
      maxInputWords: 3000,
      maxOutputTokens: 12_000,
    },
    {
      client: {
        responses: {
          async create() {
            throw new OpenAI.RateLimitError(
              429,
              { message: 'Rate limited' },
              'Rate limited',
              new Headers(),
            );
          },
        },
      },
    },
  );

  const execute = createHumanizeExecutor({
    getProvider: () => failingProvider,
    reserveCredits,
    commitCredits: commitWordCredits,
    refundCredits,
    saveHistory: async (entry) => {
      store.history.push({ id: 'should-not-exist', ...entry });
      return { id: 'should-not-exist', createdAt: new Date() };
    },
  });

  await assert.rejects(
    () =>
      execute({
        authContext: { clerkUserId: 'clerk_user_2' },
        text: 'Ten words submitted while upstream rate limit triggers immediate refund.',
        tone: 'professional',
        length: 'balanced',
      }),
    (err: unknown) => err instanceof AppError && err.statusCode === 429 && err.code === 'AI_RATE_LIMITED',
  );

  assert.equal(store.wordsUsed, 100);
  assert.equal(store.requestCount, 0);
  assert.equal(store.history.length, 0);
});

test('Humanize lifecycle refunds reserved credits if MongoDB history persistence fails', async () => {
  const { store, reserveCredits, refundCredits } = createInMemoryQuotaHarness(20, 300);

  const mockProvider = new OpenAIHumanizerProvider(
    {
      apiKey: 'sk-test-fake',
      model: 'gpt-6.2-sol',
      timeoutMs: 60_000,
      maxInputWords: 3000,
      maxOutputTokens: 12_000,
    },
    {
      client: {
        responses: {
          async create() {
            return {
              id: 'resp_db_fail',
              model: 'gpt-6.2-sol',
              status: 'completed',
              output_text: 'Rewritten text output.',
              incomplete_details: null,
            };
          },
        },
      },
    },
  );

  const execute = createHumanizeExecutor({
    getProvider: () => mockProvider,
    reserveCredits,
    commitCredits: commitWordCredits,
    refundCredits,
    saveHistory: async () => {
      throw new Error('MongoServerError: writeConcern timeout');
    },
  });

  await assert.rejects(
    () =>
      execute({
        authContext: { clerkUserId: 'clerk_user_3' },
        text: 'Five words before DB failure.',
        tone: 'academic',
        length: 'expanded',
      }),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 500);
      assert.equal(err.code, 'HUMANIZATION_FAILED');
      assert.doesNotMatch(err.message, /MongoServerError/);
      return true;
    },
  );

  assert.equal(store.wordsUsed, 20);
  assert.equal(store.requestCount, 0);
  assert.equal(store.history.length, 0);
});

test('Concurrent parallel humanization requests cannot exceed atomic word quota', async () => {
  const { store, reserveCredits, refundCredits } = createInMemoryQuotaHarness(0, 300);
  const hundredWords = Array.from({ length: 100 }, (_, i) => `token${i}`).join(' ');

  const mockProvider = new OpenAIHumanizerProvider(
    {
      apiKey: 'sk-test-fake',
      model: 'gpt-6.2-sol',
      timeoutMs: 60_000,
      maxInputWords: 3000,
      maxOutputTokens: 12_000,
    },
    {
      client: {
        responses: {
          async create() {
            await new Promise((r) => setTimeout(r, 15));
            return {
              id: 'resp_parallel',
              model: 'gpt-6.2-sol',
              status: 'completed',
              output_text: 'Concise concurrent output.',
              incomplete_details: null,
            };
          },
        },
      },
    },
  );

  const execute = createHumanizeExecutor({
    getProvider: () => mockProvider,
    reserveCredits,
    commitCredits: commitWordCredits,
    refundCredits,
    saveHistory: async (entry) => {
      const id = new Types.ObjectId().toString();
      store.history.push({ id, ...entry });
      return { id, createdAt: new Date() };
    },
  });

  const outcomes = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      execute({
        authContext: { clerkUserId: 'clerk_concurrent' },
        text: hundredWords,
        tone: 'natural',
        length: 'balanced',
      }),
    ),
  );

  const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
  const rejected = outcomes.filter((o) => o.status === 'rejected');

  assert.equal(fulfilled.length, 3);
  assert.equal(rejected.length, 2);
  for (const r of rejected) {
    assert.ok(r.reason instanceof AppError);
    assert.equal(r.reason.statusCode, 403);
    assert.equal(r.reason.code, 'WORD_LIMIT_EXCEEDED');
  }
  assert.equal(store.wordsUsed, 300);
  assert.equal(store.requestCount, 3);
  assert.equal(store.history.length, 3);
});

test('HTTP integration: health readiness, unauthenticated 401 guard, and Express endpoint error/success contract', async (t) => {
  // 1. Test full app unauthenticated guard and health module readiness
  const fullApp = createApp();
  const fullServer = fullApp.listen(0);
  t.after(() => fullServer.close());

  const fullPort = (fullServer.address() as AddressInfo).port;
  const fullBase = `http://127.0.0.1:${fullPort}`;

  const healthRes = await fetch(`${fullBase}/api/v1/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as {
    success: boolean;
    data: { modules: { aiService: string } };
  };
  assert.equal(healthJson.success, true);
  assert.equal(typeof healthJson.data.modules.aiService, 'string');

  const unauthRes = await fetch(`${fullBase}/api/v1/humanize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello', tone: 'natural', length: 'balanced' }),
  });
  assert.equal(unauthRes.status, 401);
  const unauthJson = (await unauthRes.json()) as { success: boolean; error: { code: string } };
  assert.equal(unauthJson.success, false);
  assert.equal(unauthJson.error.code, 'AUTHENTICATION_REQUIRED');

  // 2. Test authenticated route pipeline with mocked Responses client and real middleware
  const { store, reserveCredits, refundCredits } = createInMemoryQuotaHarness(0, 300);
  let clientBehavior: 'success' | 'timeout' | 'rate_limit' = 'success';

  const dynamicMockClient: OpenAIResponsesClient = {
    responses: {
      async create() {
        if (clientBehavior === 'timeout') {
          throw new OpenAI.APIConnectionTimeoutError({ message: 'Timed out' });
        }
        if (clientBehavior === 'rate_limit') {
          throw new OpenAI.RateLimitError(
            429,
            { message: 'Too many requests' },
            'Too many requests',
            new Headers(),
          );
        }
        return {
          id: 'resp_http',
          model: 'gpt-6.2-sol',
          status: 'completed',
          output_text: 'Polished sentence delivered over HTTP.',
          incomplete_details: null,
        };
      },
    },
  };

  const provider = new OpenAIHumanizerProvider(
    {
      apiKey: 'sk-test-fake',
      model: 'gpt-6.2-sol',
      timeoutMs: 60_000,
      maxInputWords: 3000,
      maxOutputTokens: 12_000,
    },
    { client: dynamicMockClient },
  );

  const executor = createHumanizeExecutor({
    getProvider: () => provider,
    reserveCredits,
    commitCredits: commitWordCredits,
    refundCredits,
    saveHistory: async (entry) => {
      const id = new Types.ObjectId().toString();
      store.history.push({ id, ...entry });
      return { id, createdAt: new Date() };
    },
  });

  const testApp = express();
  testApp.use(express.json());
  const injectAuth = (req: Request, _res: Response, next: NextFunction) => {
    req.authContext = { clerkUserId: 'clerk_http_user' };
    next();
  };
  testApp.post(
    '/api/v1/humanize',
    injectAuth,
    humanizeRateLimiter,
    validateNoSpoofedIdentity,
    createHumanizeController(executor),
  );
  testApp.use(errorHandler);

  const testServer = testApp.listen(0);
  t.after(() => testServer.close());
  const testPort = (testServer.address() as AddressInfo).port;
  const endpoint = `http://127.0.0.1:${testPort}/api/v1/humanize`;

  // Valid request -> 200
  const okRes = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: 'This robotic message requires natural smoothing.',
      tone: 'natural',
      length: 'balanced',
    }),
  });
  assert.equal(okRes.status, 200);
  assert.ok(okRes.headers.has('ratelimit'));
  const okJson = (await okRes.json()) as {
    success: boolean;
    data: { humanizedText: string; originalWordCount: number; quota: { remainingWords: number } };
  };
  assert.equal(okJson.success, true);
  assert.equal(okJson.data.humanizedText, 'Polished sentence delivered over HTTP.');
  assert.equal(okJson.data.originalWordCount, 6);
  assert.equal(okJson.data.quota.remainingWords, 294);

  // Invalid tone -> 400
  const badToneRes = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello world', tone: 'casual', length: 'balanced' }),
  });
  assert.equal(badToneRes.status, 400);

  // Spoofed userId -> 400
  const spoofRes = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: 'other_user',
      text: 'Hello world',
      tone: 'natural',
      length: 'balanced',
    }),
  });
  assert.equal(spoofRes.status, 400);

  // Timeout -> 504 with refund
  clientBehavior = 'timeout';
  const timeoutRes = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello world timeout test', tone: 'natural', length: 'balanced' }),
  });
  assert.equal(timeoutRes.status, 504);
  assert.equal(store.wordsUsed, 6);

  // Rate limit -> 429 with refund
  clientBehavior = 'rate_limit';
  const rlRes = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Hello world rate limit', tone: 'academic', length: 'concise' }),
  });
  assert.equal(rlRes.status, 429);
  assert.equal(store.wordsUsed, 6);
});

test('Humanize service skips credit reservation when provider is unconfigured and validates Mongoose history tones', async () => {
  let reserveCalled = false;
  const unconfiguredProvider = new OpenAIHumanizerProvider({
    apiKey: 'YOUR_OPENAI_API_KEY',
    model: 'gpt-6.2-sol',
    timeoutMs: 60_000,
    maxInputWords: 3000,
    maxOutputTokens: 12_000,
  });

  const execute = createHumanizeExecutor({
    getProvider: () => unconfiguredProvider,
    reserveCredits: async () => {
      reserveCalled = true;
      throw new Error('Should not reserve when AI is not configured');
    },
  });

  await assert.rejects(
    () =>
      execute({
        authContext: { clerkUserId: 'clerk_unconfigured' },
        text: 'Hello unconfigured test.',
        tone: 'natural',
        length: 'balanced',
      }),
    (err: unknown) => err instanceof AppError && err.statusCode === 503 && err.code === 'AI_NOT_CONFIGURED',
  );
  assert.equal(reserveCalled, false);

  const validObjectId = new Types.ObjectId();
  for (const tone of ['Natural', 'Professional', 'Academic', 'Friendly'] satisfies HistoryTone[]) {
    const doc = new HumanizationHistoryModel({
      userId: validObjectId,
      originalText: 'Original text here.',
      rewrittenText: 'Humanized text here.',
      tone,
      wordCount: 3,
    });
    await doc.validate();
  }
});
