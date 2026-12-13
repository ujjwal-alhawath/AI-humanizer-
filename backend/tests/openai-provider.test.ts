import assert from 'node:assert/strict';
import test from 'node:test';
import OpenAI from 'openai';
import { env } from '../src/config/env.js';
import {
  HUMANIZE_LENGTHS,
  HUMANIZE_TONES,
  OpenAIHumanizerProvider,
  buildHumanizePrompt,
  computeMaxOutputTokens,
  type OpenAIResponsesClient,
} from '../src/services/ai/index.js';
import { AppError } from '../src/utils/app-error.js';

const BASE_CONFIG = {
  apiKey: 'sk-test-fake-unit-key',
  model: 'gpt-6.2-sol',
  timeoutMs: 60_000,
  maxInputWords: 3000,
  maxOutputTokens: 12_000,
};

test('OpenAIHumanizerProvider initialization and readiness check', async () => {
  const readyProvider = new OpenAIHumanizerProvider(BASE_CONFIG);
  assert.equal(readyProvider.providerName, 'openai');
  assert.equal(readyProvider.modelName, 'gpt-6.2-sol');
  assert.equal(await readyProvider.isReady(), true);

  const missingKeyProvider = new OpenAIHumanizerProvider({ ...BASE_CONFIG, apiKey: undefined });
  assert.equal(await missingKeyProvider.isReady(), false);

  const placeholderKeyProvider = new OpenAIHumanizerProvider({
    ...BASE_CONFIG,
    apiKey: 'YOUR_OPENAI_API_KEY',
  });
  assert.equal(await placeholderKeyProvider.isReady(), false);

  const missingModelProvider = new OpenAIHumanizerProvider({ ...BASE_CONFIG, model: '   ' });
  assert.equal(await missingModelProvider.isReady(), false);
});

test('Missing or placeholder API key fails safely without calling OpenAI or leaking secret', async () => {
  for (const badKey of [undefined, '', '   ', 'YOUR_OPENAI_API_KEY']) {
    const provider = new OpenAIHumanizerProvider({ ...BASE_CONFIG, apiKey: badKey });
    await assert.rejects(
      () =>
        provider.humanize({
          text: 'This is a straightforward test sentence.',
          tone: 'natural',
          length: 'balanced',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 503);
        assert.equal(err.code, 'AI_NOT_CONFIGURED');
        assert.ok(!err.message.includes('YOUR_OPENAI_API_KEY'));
        return true;
      },
    );
  }
});

test('Missing or unavailable model throws clear error and never silently falls back', async () => {
  const missingModelProvider = new OpenAIHumanizerProvider({ ...BASE_CONFIG, model: '' });
  await assert.rejects(
    () =>
      missingModelProvider.humanize({
        text: 'Hello world from Humanize AI.',
        tone: 'natural',
        length: 'balanced',
      }),
    (err: unknown) => {
      assert.ok(err instanceof AppError);
      assert.equal(err.statusCode, 503);
      assert.equal(err.code, 'AI_MODEL_NOT_CONFIGURED');
      return true;
    },
  );

  for (const sdkError of [
    new OpenAI.NotFoundError(
      404,
      { code: 'model_not_found', message: 'The model gpt-6.2-sol does not exist' },
      'The model gpt-6.2-sol does not exist',
      new Headers(),
    ),
    new OpenAI.BadRequestError(
      400,
      { code: 'model_not_found', message: 'The requested model is unsupported' },
      'The requested model is unsupported',
      new Headers(),
    ),
  ]) {
    let callCount = 0;
    const calledModels: string[] = [];

    const mockClient: OpenAIResponsesClient = {
      responses: {
        async create(body) {
          callCount += 1;
          calledModels.push(body.model as string);
          throw sdkError;
        },
      },
    };

    const provider = new OpenAIHumanizerProvider(BASE_CONFIG, { client: mockClient });
    await assert.rejects(
      () =>
        provider.humanize({
          text: 'Text targeting configured model.',
          tone: 'professional',
          length: 'balanced',
        }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 503);
        assert.equal(err.code, 'AI_MODEL_UNAVAILABLE');
        assert.match(err.message, /gpt-6\.2-sol/);
        return true;
      },
    );

    assert.equal(callCount, 1);
    assert.deepEqual(calledModels, ['gpt-6.2-sol']);
  }
});

test('Mocked OpenAI Responses API succeeds across all tones and lengths', async () => {
  const capturedPayloads: Array<{ model: string; instructions: string; input: string; maxOutputTokens: number }> = [];

  const mockClient: OpenAIResponsesClient = {
    responses: {
      async create(body) {
        capturedPayloads.push({
          model: String(body.model),
          instructions: String(body.instructions ?? ''),
          input: String(body.input ?? ''),
          maxOutputTokens: Number(body.max_output_tokens ?? 0),
        });
        return {
          id: 'resp_mock_123',
          model: 'gpt-6.2-sol',
          status: 'completed',
          output_text: 'Clear and natural prose delivering 42 metrics on schedule.',
          incomplete_details: null,
        };
      },
    },
  };

  const provider = new OpenAIHumanizerProvider(BASE_CONFIG, { client: mockClient });

  for (const tone of HUMANIZE_TONES) {
    for (const length of HUMANIZE_LENGTHS) {
      const result = await provider.humanize({
        text: 'The automated pipeline delivered 42 metrics accurately on schedule.',
        tone,
        length,
      });

      assert.equal(result.provider, 'openai');
      assert.equal(result.model, 'gpt-6.2-sol');
      assert.equal(result.inputWordCount, 9);
      assert.equal(result.outputWordCount, 9);
      assert.equal(
        result.humanizedText,
        'Clear and natural prose delivering 42 metrics on schedule.',
      );
    }
  }

  assert.equal(capturedPayloads.length, HUMANIZE_TONES.length * HUMANIZE_LENGTHS.length);
  for (const call of capturedPayloads) {
    assert.equal(call.model, 'gpt-6.2-sol');
    assert.match(call.instructions, /Preserve every factual claim/i);
    assert.match(call.input, /<source_text>/);
    assert.ok(call.maxOutputTokens >= 64 && call.maxOutputTokens <= BASE_CONFIG.maxOutputTokens);
  }
});

test('OpenAI prompt preserves fidelity instructions and rejects detector evasion language', () => {
  const prompt = buildHumanizePrompt({
    text: 'Revenue grew 18% in Q3 2025 per Smith (2025).',
    tone: 'academic',
    length: 'concise',
  });

  assert.match(prompt.instructions, /Tone: Academic/i);
  assert.match(prompt.instructions, /Length: Concise/i);
  assert.match(prompt.instructions, /citation/i);
  assert.doesNotMatch(prompt.instructions, /undetectable|bypass.*detector|plagiarism/i);
  assert.match(prompt.input, /Revenue grew 18% in Q3 2025/);
});

test('Provider rejects empty input and over-limit input words before network call', async () => {
  let called = false;
  const mockClient: OpenAIResponsesClient = {
    responses: {
      async create() {
        called = true;
        return {
          id: 'resp',
          model: 'gpt-6.2-sol',
          status: 'completed',
          output_text: 'should not happen',
          incomplete_details: null,
        };
      },
    },
  };

  const provider = new OpenAIHumanizerProvider({ ...BASE_CONFIG, maxInputWords: 10 }, { client: mockClient });

  await assert.rejects(
    () => provider.humanize({ text: '   \n\t ', tone: 'natural', length: 'balanced' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === 'INVALID_INPUT',
  );

  const elevenWords = Array.from({ length: 11 }, (_, idx) => `word${idx}`).join(' ');
  await assert.rejects(
    () => provider.humanize({ text: elevenWords, tone: 'natural', length: 'balanced' }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 400 && err.code === 'MAX_INPUT_WORDS_EXCEEDED',
  );

  assert.equal(called, false);
});

test('OpenAI timeout handling covers SDK timeout error and wall-clock abort', async () => {
  const sdkTimeoutClient: OpenAIResponsesClient = {
    responses: {
      async create() {
        throw new OpenAI.APIConnectionTimeoutError({ message: 'Request timed out.' });
      },
    },
  };
  const provider1 = new OpenAIHumanizerProvider(BASE_CONFIG, { client: sdkTimeoutClient });

  await assert.rejects(
    () => provider1.humanize({ text: 'Timeout test sentence.', tone: 'natural', length: 'balanced' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 504 && err.code === 'AI_TIMEOUT',
  );

  const slowClient: OpenAIResponsesClient = {
    responses: {
      create(_body, options) {
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            reject(new OpenAI.APIUserAbortError({ message: 'Aborted' }));
          });
        });
      },
    },
  };
  const provider2 = new OpenAIHumanizerProvider(
    { ...BASE_CONFIG, timeoutMs: 25 },
    { client: slowClient },
  );

  await assert.rejects(
    () => provider2.humanize({ text: 'Slow response timeout.', tone: 'friendly', length: 'concise' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 504 && err.code === 'AI_TIMEOUT',
  );
});

test('OpenAI rate-limit and provider-unavailable errors map safely without secret leakage', async () => {
  const rateLimitProvider = new OpenAIHumanizerProvider(BASE_CONFIG, {
    client: {
      responses: {
        async create() {
          throw new OpenAI.RateLimitError(
            429,
            { message: 'Rate limit reached' },
            'Rate limit reached',
            new Headers(),
          );
        },
      },
    },
  });

  await assert.rejects(
    () => rateLimitProvider.humanize({ text: 'Rate limit sample.', tone: 'natural', length: 'balanced' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 429 && err.code === 'AI_RATE_LIMITED',
  );

  for (const upstreamErr of [
    new OpenAI.APIConnectionError({ message: 'Network unavailable' }),
    new OpenAI.RateLimitError(
      429,
      { code: 'credit_balance_exhausted', message: 'You exceeded your current quota' },
      'You exceeded your current quota',
      new Headers(),
    ),
    new OpenAI.AuthenticationError(
      401,
      { message: `Invalid key ${BASE_CONFIG.apiKey}` },
      `Invalid key ${BASE_CONFIG.apiKey}`,
      new Headers(),
    ),
    new OpenAI.InternalServerError(
      500,
      { message: 'Upstream failure' },
      'Upstream failure',
      new Headers(),
    ),
  ]) {
    const provider = new OpenAIHumanizerProvider(BASE_CONFIG, {
      client: {
        responses: {
          async create() {
            throw upstreamErr;
          },
        },
      },
    });

    await assert.rejects(
      () => provider.humanize({ text: 'Upstream check.', tone: 'natural', length: 'balanced' }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 503);
        assert.equal(err.code, 'AI_PROVIDER_UNAVAILABLE');
        assert.ok(!err.message.includes(BASE_CONFIG.apiKey));
        return true;
      },
    );
  }
});

test('Provider handles empty, truncated, and content-filtered outputs safely', async () => {
  const emptyProvider = new OpenAIHumanizerProvider(BASE_CONFIG, {
    client: {
      responses: {
        async create() {
          return {
            id: 'resp_empty',
            model: 'gpt-6.2-sol',
            status: 'completed',
            output_text: '   ',
            incomplete_details: null,
          };
        },
      },
    },
  });
  await assert.rejects(
    () => emptyProvider.humanize({ text: 'Valid input.', tone: 'natural', length: 'balanced' }),
    (err: unknown) => err instanceof AppError && err.statusCode === 502 && err.code === 'AI_EMPTY_OUTPUT',
  );

  const truncatedProvider = new OpenAIHumanizerProvider(BASE_CONFIG, {
    client: {
      responses: {
        async create() {
          return {
            id: 'resp_trunc',
            model: 'gpt-6.2-sol',
            status: 'incomplete',
            output_text: 'Partial text cut',
            incomplete_details: { reason: 'max_output_tokens' },
          };
        },
      },
    },
  });
  await assert.rejects(
    () => truncatedProvider.humanize({ text: 'Valid input.', tone: 'natural', length: 'expanded' }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 502 && err.code === 'AI_OUTPUT_INCOMPLETE',
  );

  const filteredProvider = new OpenAIHumanizerProvider(BASE_CONFIG, {
    client: {
      responses: {
        async create() {
          return {
            id: 'resp_filter',
            model: 'gpt-6.2-sol',
            status: 'incomplete',
            output_text: '',
            incomplete_details: { reason: 'content_filter' },
          };
        },
      },
    },
  });
  await assert.rejects(
    () => filteredProvider.humanize({ text: 'Valid input.', tone: 'natural', length: 'balanced' }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 422 && err.code === 'AI_CONTENT_REJECTED',
  );
});

test('computeMaxOutputTokens enforces bounded range across lengths and caps', () => {
  const concise = computeMaxOutputTokens(100, 'concise', 12_000);
  const balanced = computeMaxOutputTokens(100, 'balanced', 12_000);
  const expanded = computeMaxOutputTokens(100, 'expanded', 12_000);

  assert.ok(concise < balanced && balanced < expanded);
  assert.equal(computeMaxOutputTokens(3000, 'expanded', 12_000), 9856);
  assert.equal(computeMaxOutputTokens(5000, 'expanded', 12_000), 12_000);
});

test(
  'Controlled live OpenAI Responses smoke test when explicitly opted in',
  {
    skip: !env.openai.configured || process.env.RUN_LIVE_OPENAI_TEST !== '1',
  },
  async () => {
    const provider = new OpenAIHumanizerProvider(env.openai);
    const result = await provider.humanize({
      text: 'Technology has significantly transformed the educational landscape by providing students with access to diverse learning resources.',
      tone: 'natural',
      length: 'balanced',
    });
    assert.ok(result.humanizedText.trim().length > 10);
    assert.ok(result.outputWordCount > 0);
  },
);
