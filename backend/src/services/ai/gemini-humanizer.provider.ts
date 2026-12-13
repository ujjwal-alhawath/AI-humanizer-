import {
  ApiError,
  FinishReason,
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';
import { AppError } from '../../utils/app-error.js';
import { logger } from '../../utils/logger.js';
import { countWords } from '../../utils/word-count.js';
import type {
  AiHumanizerProvider,
  HumanizeInput,
  HumanizeResult,
  HumanizeTokenUsage,
} from './humanizer.interface.js';
import { buildHumanizePrompt } from './prompts.js';
import {
  computeMaxOutputTokens,
  isAbortLikeError,
  sanitizeApiKey,
  sanitizeHumanizedOutput,
  validateProviderInput,
} from './provider-utils.js';

export type GeminiGenerateResponse = Pick<
  GenerateContentResponse,
  'text' | 'candidates' | 'promptFeedback' | 'usageMetadata' | 'modelVersion'
>;

export interface GeminiModelsClient {
  models: {
    generateContent(params: GenerateContentParameters): Promise<GeminiGenerateResponse>;
  };
}

export interface GeminiHumanizerConfig {
  readonly apiKey?: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxInputWords: number;
  readonly maxOutputTokens: number;
}

const BLOCKED_FINISH_REASONS = new Set<string>([
  FinishReason.SAFETY,
  FinishReason.RECITATION,
  FinishReason.LANGUAGE,
  FinishReason.BLOCKLIST,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.SPII,
  FinishReason.IMAGE_SAFETY,
  FinishReason.IMAGE_PROHIBITED_CONTENT,
]);

function extractHttpStatus(error: unknown): number | undefined {
  if (error instanceof ApiError && typeof error.status === 'number') {
    return error.status;
  }
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const raw = (error as { status?: unknown }).status;
    if (typeof raw === 'number') {
      return raw;
    }
  }
  return undefined;
}

function extractSafeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

function isQuotaExhaustedSignal(status: number | undefined, message: string): boolean {
  if (status !== 429 && status !== 403) {
    return false;
  }
  return /current quota|quota exceeded|exceeded your.*quota|billing|limit:\s*0|free.*tier.*limit|spending/i.test(
    message,
  );
}

function isInvalidApiKeySignal(status: number | undefined, message: string): boolean {
  if (status === 401) {
    return true;
  }
  if (status === 400 || status === 403) {
    return /API_KEY_INVALID|API key not valid|invalid api key|API key expired|PERMISSION_DENIED.*API key/i.test(
      message,
    );
  }
  return false;
}

function isModelUnavailableSignal(status: number | undefined, message: string): boolean {
  if (status === 404) {
    return true;
  }
  if (status === 400) {
    return /\bmodels?\/?.*\b(not found|not supported|unsupported|unavailable|deprecated)\b|is not found for API version/i.test(
      message,
    );
  }
  return false;
}

function buildUsageMetadata(
  metadata: GeminiGenerateResponse['usageMetadata'] | undefined,
): HumanizeTokenUsage | undefined {
  if (!metadata || typeof metadata !== 'object') {
    return undefined;
  }

  const inputTokens = typeof metadata.promptTokenCount === 'number' ? metadata.promptTokenCount : undefined;
  const outputTokens =
    typeof metadata.candidatesTokenCount === 'number' ? metadata.candidatesTokenCount : undefined;
  const totalTokens = typeof metadata.totalTokenCount === 'number' ? metadata.totalTokenCount : undefined;

  if (inputTokens === undefined && outputTokens === undefined && totalTokens === undefined) {
    return undefined;
  }

  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

export class GeminiHumanizerProvider implements AiHumanizerProvider {
  public readonly providerName = 'gemini';
  public readonly modelName: string;

  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxInputWords: number;
  private readonly maxOutputTokens: number;
  private client: GeminiModelsClient | null;

  constructor(
    config: GeminiHumanizerConfig,
    deps?: { client?: GeminiModelsClient },
  ) {
    this.apiKey = sanitizeApiKey(config.apiKey);
    this.modelName = config.model.trim();
    this.timeoutMs = config.timeoutMs;
    this.maxInputWords = config.maxInputWords;
    this.maxOutputTokens = config.maxOutputTokens;
    this.client = deps?.client ?? null;
  }

  public async isReady(): Promise<boolean> {
    return Boolean(this.apiKey && this.modelName.length > 0);
  }

  private getClient(): GeminiModelsClient {
    if (!this.apiKey) {
      throw new AppError(
        'Gemini service is not configured. Please set a valid GEMINI_API_KEY on the server.',
        503,
        'AI_NOT_CONFIGURED',
      );
    }

    if (this.modelName.length === 0) {
      throw new AppError(
        'Gemini model is not configured on the server.',
        503,
        'AI_MODEL_NOT_CONFIGURED',
      );
    }

    if (!this.client) {
      this.client = new GoogleGenAI({
        apiKey: this.apiKey,
        httpOptions: {
          timeout: this.timeoutMs,
        },
      });
    }

    return this.client;
  }

  public async humanize(input: HumanizeInput): Promise<HumanizeResult> {
    const { trimmedText, inputWordCount } = validateProviderInput(input.text, this.maxInputWords);
    const client = this.getClient();

    const prompt = buildHumanizePrompt({
      text: trimmedText,
      tone: input.tone,
      length: input.length,
      preserveFormatting: input.preserveFormatting,
    });

    const effectiveTimeoutMs = input.timeoutMs ?? this.timeoutMs;
    const tokenCap = input.maxOutputTokens ?? this.maxOutputTokens;
    // Provide modest reasoning/headroom floor for short passages while keeping generation bounded
    const computedTokens = computeMaxOutputTokens(inputWordCount, input.length, tokenCap);
    const maxOutputTokens = Math.min(tokenCap, Math.max(512, computedTokens));

    const controller = new AbortController();
    let timedOut = false;
    const startedAt = Date.now();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, effectiveTimeoutMs);

    try {
      const response = await client.models.generateContent({
        model: this.modelName,
        contents: prompt.input,
        config: {
          systemInstruction: prompt.instructions,
          temperature: 0.45,
          maxOutputTokens,
          abortSignal: controller.signal,
          httpOptions: {
            timeout: effectiveTimeoutMs,
          },
        },
      });

      if (!response || typeof response !== 'object') {
        throw new AppError(
          'AI provider returned an invalid response structure. Please try again.',
          502,
          'AI_INVALID_RESPONSE',
        );
      }

      if (response.promptFeedback?.blockReason) {
        throw new AppError(
          'The submitted text could not be rewritten due to safety policies.',
          422,
          'AI_CONTENT_REJECTED',
        );
      }

      const firstCandidate = Array.isArray(response.candidates) ? response.candidates[0] : undefined;
      const finishReason = firstCandidate?.finishReason;

      if (finishReason && BLOCKED_FINISH_REASONS.has(finishReason)) {
        throw new AppError(
          'The submitted text could not be rewritten due to safety policies.',
          422,
          'AI_CONTENT_REJECTED',
        );
      }

      if (finishReason === FinishReason.MAX_TOKENS) {
        throw new AppError(
          'Rewritten output exceeded the maximum response size and was truncated. Please try a shorter passage.',
          502,
          'AI_OUTPUT_INCOMPLETE',
        );
      }

      if (response.text !== undefined && typeof response.text !== 'string') {
        throw new AppError(
          'AI provider returned a malformed response payload. Please try again.',
          502,
          'AI_INVALID_RESPONSE',
        );
      }

      const humanizedText =
        typeof response.text === 'string'
          ? sanitizeHumanizedOutput(response.text, trimmedText)
          : '';
      if (humanizedText.length === 0) {
        throw new AppError(
          'AI provider returned an empty response. Please try again.',
          502,
          'AI_EMPTY_OUTPUT',
        );
      }

      const usage = buildUsageMetadata(response.usageMetadata);

      return {
        humanizedText,
        inputWordCount,
        outputWordCount: countWords(humanizedText),
        provider: this.providerName,
        model: response.modelVersion || this.modelName,
        latencyMs: Date.now() - startedAt,
        ...(usage ? { usage } : {}),
      };
    } catch (error) {
      throw this.mapProviderError(error, timedOut, effectiveTimeoutMs);
    } finally {
      clearTimeout(timer);
    }
  }

  private mapProviderError(error: unknown, timedOut: boolean, timeoutMs: number): AppError {
    if (error instanceof AppError) {
      return error;
    }

    const status = extractHttpStatus(error);
    const message = extractSafeErrorMessage(error);

    if (
      timedOut ||
      isAbortLikeError(error) ||
      status === 408 ||
      status === 504 ||
      /\b(timed out|timeout|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)\b/i.test(message)
    ) {
      logger.warn('Gemini generateContent request timed out', {
        provider: this.providerName,
        model: this.modelName,
        timeoutMs,
      });
      return new AppError(
        'AI rewriting timed out before completion. No credits were charged.',
        504,
        'AI_TIMEOUT',
      );
    }

    if (isInvalidApiKeySignal(status, message)) {
      logger.error('Gemini authentication failure', {
        provider: this.providerName,
        model: this.modelName,
        status,
      });
      return new AppError(
        'AI service authentication failed. Please contact support.',
        503,
        'AI_PROVIDER_UNAVAILABLE',
      );
    }

    if (isQuotaExhaustedSignal(status, message)) {
      logger.error('Gemini quota exhausted', {
        provider: this.providerName,
        model: this.modelName,
        status,
      });
      return new AppError(
        'AI service quota exceeded. Please try again later or upgrade capacity.',
        503,
        'AI_PROVIDER_UNAVAILABLE',
      );
    }

    if (status === 429) {
      logger.warn('Gemini rate limit reached', {
        provider: this.providerName,
        model: this.modelName,
        status,
      });
      return new AppError(
        'AI service is experiencing high traffic right now. Please try again in a moment.',
        429,
        'AI_RATE_LIMITED',
      );
    }

    if (isModelUnavailableSignal(status, message)) {
      logger.error('Configured Gemini model unavailable', {
        provider: this.providerName,
        model: this.modelName,
        status,
      });
      return new AppError(
        `Configured Gemini model "${this.modelName}" is unavailable or unsupported.`,
        503,
        'AI_MODEL_UNAVAILABLE',
      );
    }

    if (status === 403) {
      logger.error('Gemini permission denied', {
        provider: this.providerName,
        model: this.modelName,
        status,
      });
      return new AppError(
        'AI service authentication failed. Please contact support.',
        503,
        'AI_PROVIDER_UNAVAILABLE',
      );
    }

    if (status === 400 || status === 422) {
      logger.warn('Gemini rejected request payload', {
        provider: this.providerName,
        model: this.modelName,
        status,
      });
      return new AppError(
        'The submitted text could not be processed by the AI provider.',
        400,
        'AI_BAD_REQUEST',
      );
    }

    if (status !== undefined && status >= 500) {
      logger.error('Gemini upstream server error', {
        provider: this.providerName,
        model: this.modelName,
        status,
      });
      return new AppError(
        'AI provider is temporarily unavailable. Please try again shortly.',
        503,
        'AI_PROVIDER_UNAVAILABLE',
      );
    }

    logger.error('Gemini provider request failed', {
      provider: this.providerName,
      model: this.modelName,
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return new AppError(
      'AI provider is temporarily unavailable. Please try again shortly.',
      503,
      'AI_PROVIDER_UNAVAILABLE',
    );
  }
}
