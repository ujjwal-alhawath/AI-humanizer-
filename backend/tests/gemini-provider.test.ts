import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError, FinishReason } from '@google/genai';
import { Types } from 'mongoose';
import { env } from '../src/config/env.js';
import {
  GeminiHumanizerProvider,
  HUMANIZE_LENGTHS,
  HUMANIZE_TONES,
  OpenAIHumanizerProvider,
  createHumanizerProvider,
  type GeminiModelsClient,
} from '../src/services/ai/index.js';
import { createHumanizeExecutor } from '../src/services/humanize.service.js';
import { commitWordCredits, type CreditReservation } from '../src/services/usage.service.js';
import type { AuthenticatedContext } from '../src/types/api.js';
import { AppError } from '../src/utils/app-error.js';
import { countWords } from '../src/utils/word-count.js';

const BASE_GEMINI_CONFIG = {
  apiKey: 'fake-gemini-unit-test-key',
  model: 'gemini-3.5-flash-lite',
  timeoutMs: 60_000,
  maxInputWords: 3000,
  maxOutputTokens: 12_000,
};

test('GeminiHumanizerProvider initialization and readiness check', async () => {
  const readyProvider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG);
  assert.equal(readyProvider.providerName, 'gemini');
  assert.equal(readyProvider.modelName, 'gemini-3.5-flash-lite');
  assert.equal(await readyProvider.isReady(), true);

  for (const badKey of [undefined, '', '   ', 'YOUR_GEMINI_API_KEY', 'PASTE_KEY_HERE']) {
    const unready = new GeminiHumanizerProvider({ ...BASE_GEMINI_CONFIG, apiKey: badKey });
    assert.equal(await unready.isReady(), false);
  }

  const missingModel = new GeminiHumanizerProvider({ ...BASE_GEMINI_CONFIG, model: '   ' });
  assert.equal(await missingModel.isReady(), false);
});

test('Missing or placeholder Gemini API key fails safely without calling SDK or leaking secret', async () => {
  for (const badKey of [undefined, '', 'YOUR_GEMINI_API_KEY']) {
    const provider = new GeminiHumanizerProvider({ ...BASE_GEMINI_CONFIG, apiKey: badKey });
    await assert.rejects(
      () =>
        provider.humanize({
          text: 'Clear test sentence for Gemini.',
          tone: 'natural',
          length: 'balanced',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 503);
        assert.equal(err.code, 'AI_NOT_CONFIGURED');
        assert.ok(!err.message.includes('YOUR_GEMINI_API_KEY'));
        return true;
      },
    );
  }
});

test('Mocked Gemini generateContent succeeds across all 4 tones and 3 lengths with token & latency metadata', async () => {
  const capturedCalls: Array<{
    model: string;
    contents: unknown;
    systemInstruction: unknown;
    maxOutputTokens: number | undefined;
  }> = [];

  const mockClient: GeminiModelsClient = {
    models: {
      async generateContent(params) {
        capturedCalls.push({
          model: params.model,
          contents: params.contents,
          systemInstruction: params.config?.systemInstruction,
          maxOutputTokens: params.config?.maxOutputTokens,
        });
        return {
          text: 'Our software makes writing clearer and easier to read.',
          modelVersion: 'gemini-3.5-flash-lite',
          candidates: [{ finishReason: FinishReason.STOP }],
          usageMetadata: {
            promptTokenCount: 142,
            candidatesTokenCount: 11,
            totalTokenCount: 153,
          },
        };
      },
    },
  };

  const provider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG, { client: mockClient });

  for (const tone of HUMANIZE_TONES) {
    for (const length of HUMANIZE_LENGTHS) {
      const result = await provider.humanize({
        text: 'Our application facilitates user text improvement by making sentences more comprehensible.',
        tone,
        length,
      });

      assert.equal(result.provider, 'gemini');
      assert.equal(result.model, 'gemini-3.5-flash-lite');
      assert.equal(result.inputWordCount, 11);
      assert.equal(result.outputWordCount, 9);
      assert.equal(result.humanizedText, 'Our software makes writing clearer and easier to read.');
      assert.equal(typeof result.latencyMs, 'number');
      assert.deepEqual(result.usage, {
        inputTokens: 142,
        outputTokens: 11,
        totalTokens: 153,
      });
    }
  }

  assert.equal(capturedCalls.length, HUMANIZE_TONES.length * HUMANIZE_LENGTHS.length);
  for (const call of capturedCalls) {
    assert.equal(call.model, 'gemini-3.5-flash-lite');
    assert.match(String(call.systemInstruction), /Preserve every factual claim/i);
    assert.doesNotMatch(String(call.systemInstruction), /undetectable|bypass.*detector|plagiarism/i);
    assert.match(String(call.contents), /<source_text>/);
    assert.ok(call.maxOutputTokens !== undefined && call.maxOutputTokens >= 512);
  }
});

test('Gemini invalid API key maps safely without exposing secret value', async () => {
  for (const sdkErr of [
    new ApiError({
      status: 400,
      message: `API key not valid. Invalid key: ${BASE_GEMINI_CONFIG.apiKey}`,
    }),
    new ApiError({ status: 401, message: 'Request had invalid authentication credentials.' }),
  ]) {
    const provider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG, {
      client: {
        models: {
          async generateContent() {
            throw sdkErr;
          },
        },
      },
    });

    await assert.rejects(
      () => provider.humanize({ text: 'Invalid key test.', tone: 'natural', length: 'balanced' }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 503);
        assert.equal(err.code, 'AI_PROVIDER_UNAVAILABLE');
        assert.match(err.message, /authentication failed/i);
        assert.ok(!err.message.includes(BASE_GEMINI_CONFIG.apiKey));
        return true;
      },
    );
  }
});

test('Gemini quota exhaustion vs rate limit map to distinct sanitized errors', async () => {
  const quotaProvider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG, {
    client: {
      models: {
        async generateContent() {
          throw new ApiError({
            status: 429,
            message: 'You exceeded your current quota, please check your plan and billing details.',
          });
        },
      },
    },
  });

  await assert.rejects(
    () => quotaProvider.humanize({ text: 'Quota test.', tone: 'professional', length: 'concise' }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 503 &&
      err.code === 'AI_PROVIDER_UNAVAILABLE' &&
      /quota exceeded/i.test(err.message),
  );

  const rateLimitProvider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG, {
    client: {
      models: {
        async generateContent() {
          throw new ApiError({
            status: 429,
            message: 'RESOURCE_EXHAUSTED: Requests per minute limit reached.',
          });
        },
      },
    },
  });

  await assert.rejects(
    () => rateLimitProvider.humanize({ text: 'Rate limit test.', tone: 'friendly', length: 'balanced' }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 429 && err.code === 'AI_RATE_LIMITED',
  );
});

test('Gemini unavailable model surfaces clear error without silent fallback', async () => {
  let calls = 0;
  const calledModels: string[] = [];

  for (const sdkErr of [
    new ApiError({ status: 404, message: 'models/gemini-3.5-flash-lite is not found for API version v1beta' }),
    new ApiError({ status: 400, message: 'models/gemini-3.5-flash-lite is not supported for generateContent' }),
  ]) {
    const provider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG, {
      client: {
        models: {
          async generateContent(params) {
            calls += 1;
            calledModels.push(params.model);
            throw sdkErr;
          },
        },
      },
    });

    await assert.rejects(
      () => provider.humanize({ text: 'Model check.', tone: 'natural', length: 'balanced' }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 503 &&
        err.code === 'AI_MODEL_UNAVAILABLE' &&
        err.message.includes('gemini-3.5-flash-lite'),
    );
  }

  assert.equal(calls, 2);
  assert.deepEqual(calledModels, ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
});

test('Gemini timeout handling covers upstream timeouts and client AbortSignal', async () => {
  const upstreamTimeoutProvider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG, {
    client: {
      models: {
        async generateContent() {
          throw new ApiError({ status: 504, message: 'Deadline exceeded' });
        },
      },
    },
  });

  await assert.rejects(
    () => upstreamTimeoutProvider.humanize({ text: 'Timeout test.', tone: 'natural', length: 'balanced' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 504 && err.code === 'AI_TIMEOUT',
  );

  const slowProvider = new GeminiHumanizerProvider(
    { ...BASE_GEMINI_CONFIG, timeoutMs: 25 },
    {
      client: {
        models: {
          generateContent(params) {
            return new Promise((_resolve, reject) => {
              params.config?.abortSignal?.addEventListener('abort', () => {
                const abortErr = new Error('The operation was aborted.');
                abortErr.name = 'AbortError';
                reject(abortErr);
              });
            });
          },
        },
      },
    },
  );

  await assert.rejects(
    () => slowProvider.humanize({ text: 'Slow call timeout.', tone: 'academic', length: 'expanded' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 504 && err.code === 'AI_TIMEOUT',
  );
});

test('Gemini provider rejects malformed, empty, truncated, and safety-blocked responses', async () => {
  const cases: Array<{
    response: unknown;
    expectedStatus: number;
    expectedCode: string;
  }> = [
    { response: null, expectedStatus: 502, expectedCode: 'AI_INVALID_RESPONSE' },
    { response: { text: 12345 }, expectedStatus: 502, expectedCode: 'AI_INVALID_RESPONSE' },
    { response: { text: '   ' }, expectedStatus: 502, expectedCode: 'AI_EMPTY_OUTPUT' },
    {
      response: {
        text: 'Incomplete cut',
        candidates: [{ finishReason: FinishReason.MAX_TOKENS }],
      },
      expectedStatus: 502,
      expectedCode: 'AI_OUTPUT_INCOMPLETE',
    },
    {
      response: {
        text: '',
        candidates: [{ finishReason: FinishReason.SAFETY }],
      },
      expectedStatus: 422,
      expectedCode: 'AI_CONTENT_REJECTED',
    },
    {
      response: {
        text: '',
        promptFeedback: { blockReason: 'SAFETY' as never },
      },
      expectedStatus: 422,
      expectedCode: 'AI_CONTENT_REJECTED',
    },
  ];

  for (const testCase of cases) {
    const provider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG, {
      client: {
        models: {
          async generateContent() {
            return testCase.response as never;
          },
        },
      },
    });

    await assert.rejects(
      () => provider.humanize({ text: 'Valid sentence input.', tone: 'natural', length: 'balanced' }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === testCase.expectedStatus &&
        err.code === testCase.expectedCode,
    );
  }
});

test('Provider factory switches explicitly between Gemini and OpenAI without silent fallback', () => {
  const gemini = createHumanizerProvider({
    provider: 'gemini',
    geminiConfig: BASE_GEMINI_CONFIG,
  });
  assert.ok(gemini instanceof GeminiHumanizerProvider);
  assert.equal(gemini.providerName, 'gemini');
  assert.equal(gemini.modelName, 'gemini-3.5-flash-lite');

  const openai = createHumanizerProvider({
    provider: 'openai',
    openaiConfig: {
      apiKey: 'sk-test-fake',
      model: 'gpt-6.2-sol',
      timeoutMs: 60_000,
      maxInputWords: 3000,
      maxOutputTokens: 12_000,
    },
  });
  assert.ok(openai instanceof OpenAIHumanizerProvider);
  assert.equal(openai.providerName, 'openai');

  assert.throws(
    () => createHumanizerProvider({ provider: 'anthropic' }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 503 && err.code === 'AI_PROVIDER_NOT_IMPLEMENTED',
  );

  // Runtime backend config must select gemini as active provider
  assert.equal(env.ai.provider, 'gemini');
  assert.equal(env.gemini.model, 'gemini-3.5-flash-lite');
  assert.equal(env.gemini.configured, true);
  assert.equal(env.readiness.aiConfigured, true);
});

test('Humanize service reserves, commits, and refunds credits cleanly using GeminiHumanizerProvider', async () => {
  const userId = new Types.ObjectId();
  let wordsUsed = 10;
  let shouldFailGemini = false;
  const savedHistory: Array<{ tone: string; wordCount: number }> = [];

  const provider = new GeminiHumanizerProvider(BASE_GEMINI_CONFIG, {
    client: {
      models: {
        async generateContent() {
          if (shouldFailGemini) {
            throw new ApiError({ status: 429, message: 'Quota exceeded for requests' });
          }
          return {
            text: 'Clean natural sentence output.',
            modelVersion: 'gemini-3.5-flash-lite',
            candidates: [{ finishReason: FinishReason.STOP }],
            usageMetadata: { promptTokenCount: 95, candidatesTokenCount: 5, totalTokenCount: 100 },
          };
        },
      },
    },
  });

  const reserveCredits = async (
    authContext: AuthenticatedContext,
    text: string,
  ): Promise<CreditReservation> => {
    const requested = countWords(text);
    wordsUsed += requested;
    return {
      userId,
      clerkUserId: authContext.clerkUserId,
      plan: 'free',
      billingPeriod: 'lifetime',
      reservedWords: requested,
      wordLimit: 300,
      wordsUsedAfterReservation: wordsUsed,
      remainingWordsAfterReservation: 300 - wordsUsed,
      refunded: false,
      committed: false,
    };
  };

  const refundCredits = async (reservation: CreditReservation): Promise<boolean> => {
    if (reservation.refunded || reservation.committed) return false;
    reservation.refunded = true;
    wordsUsed -= reservation.reservedWords;
    return true;
  };

  const execute = createHumanizeExecutor({
    getProvider: () => provider,
    reserveCredits,
    commitCredits: commitWordCredits,
    refundCredits,
    saveHistory: async (entry) => {
      savedHistory.push({ tone: entry.tone, wordCount: entry.wordCount });
      return { id: new Types.ObjectId().toString(), createdAt: new Date() };
    },
  });

  const success = await execute({
    authContext: { clerkUserId: 'clerk_gemini_user' },
    text: 'Five input words for test.',
    tone: 'natural',
    length: 'balanced',
  });
  assert.equal(success.provider, 'gemini');
  assert.equal(success.model, 'gemini-3.5-flash-lite');
  assert.equal(wordsUsed, 15);
  assert.equal(savedHistory.length, 1);

  shouldFailGemini = true;
  await assert.rejects(
    () =>
      execute({
        authContext: { clerkUserId: 'clerk_gemini_user' },
        text: 'Four more input words.',
        tone: 'academic',
        length: 'concise',
      }),
    (err: unknown) => err instanceof AppError && err.statusCode === 503 && err.code === 'AI_PROVIDER_UNAVAILABLE',
  );
  assert.equal(wordsUsed, 15);
  assert.equal(savedHistory.length, 1);
});

test(
  'Controlled live Gemini generateContent smoke test when explicitly opted in',
  {
    skip: !env.gemini.configured || process.env.RUN_LIVE_GEMINI_TEST !== '1',
  },
  async () => {
    const provider = createHumanizerProvider({ provider: 'gemini' });
    const result = await provider.humanize({
      text: 'Our application helps users improve their writing by making sentences clearer and easier to understand.',
      tone: 'natural',
      length: 'balanced',
    });
    assert.ok(result.humanizedText.trim().length > 10);
    assert.ok(result.outputWordCount > 0);
  },
);
