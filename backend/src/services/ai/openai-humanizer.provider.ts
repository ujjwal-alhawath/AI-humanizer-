import { OpenAI } from 'openai';
import type {
  Response as OpenAIResponse,
  ResponseCreateParamsNonStreaming,
} from 'openai/resources/responses/responses';
import { AppError } from '../../utils/app-error.js';
import { logger } from '../../utils/logger.js';
import { countWords } from '../../utils/word-count.js';
import type {
  AiHumanizerProvider,
  HumanizeInput,
  HumanizeResult,
} from './humanizer.interface.js';
import { buildHumanizePrompt } from './prompts.js';
import {
  computeMaxOutputTokens,
  isAbortLikeError as isSharedAbortError,
  sanitizeApiKey,
  sanitizeHumanizedOutput,
  validateProviderInput,
} from './provider-utils.js';

export { computeMaxOutputTokens };

export interface OpenAIRequestOptions {
  timeout?: number;
  maxRetries?: number;
  signal?: AbortSignal | null;
}

export interface OpenAIResponsesClient {
  responses: {
    create(
      body: ResponseCreateParamsNonStreaming,
      options?: OpenAIRequestOptions,
    ): Promise<
      Pick<
        OpenAIResponse,
        'id' | 'model' | 'status' | 'output_text' | 'incomplete_details' | 'usage'
      >
    >;
  };
}

export interface OpenAIHumanizerConfig {
  readonly apiKey?: string;
  readonly model: string;
  readonly timeoutMs: number;
  readonly maxInputWords: number;
  readonly maxOutputTokens: number;
}

function isAbortLikeError(error: unknown): boolean {
  return isSharedAbortError(error) || error instanceof OpenAI.APIUserAbortError;
}

function isModelUnavailableError(error: unknown): boolean {
  if (error instanceof OpenAI.NotFoundError) {
    return true;
  }
  if (error instanceof OpenAI.BadRequestError || error instanceof OpenAI.APIError) {
    if (error.code === 'model_not_found' || error.code === 'unsupported_model') {
      return true;
    }
    if (error.status === 404) {
      return true;
    }
    if (
      error.status === 400 &&
      /\bmodel\b.*(not found|does not exist|unavailable|unsupported|invalid)/i.test(error.message)
    ) {
      return true;
    }
  }
  return false;
}

export class OpenAIHumanizerProvider implements AiHumanizerProvider {
  public readonly providerName = 'openai';
  public readonly modelName: string;

  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;
  private readonly maxInputWords: number;
  private readonly maxOutputTokens: number;
  private client: OpenAIResponsesClient | null;

  constructor(
    config: OpenAIHumanizerConfig,
    deps?: { client?: OpenAIResponsesClient },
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

  private getClient(): OpenAIResponsesClient {
    if (!this.apiKey) {
      throw new AppError(
        'OpenAI service is not configured. Please set a valid OPENAI_API_KEY on the server.',
        503,
        'AI_NOT_CONFIGURED',
      );
    }

    if (this.modelName.length === 0) {
      throw new AppError(
        'OpenAI model is not configured on the server.',
        503,
        'AI_MODEL_NOT_CONFIGURED',
      );
    }

    if (!this.client) {
      this.client = new OpenAI({
        apiKey: this.apiKey,
        timeout: this.timeoutMs,
        maxRetries: 0,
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
    const maxOutputTokens = computeMaxOutputTokens(inputWordCount, input.length, tokenCap);

    const controller = new AbortController();
    let timedOut = false;
    const startedAt = Date.now();
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, effectiveTimeoutMs);

    try {
      const response = await client.responses.create(
        {
          model: this.modelName,
          instructions: prompt.instructions,
          input: prompt.input,
          max_output_tokens: maxOutputTokens,
        },
        {
          timeout: effectiveTimeoutMs,
          maxRetries: 0,
          signal: controller.signal,
        },
      );

      if (response.incomplete_details?.reason === 'content_filter') {
        throw new AppError(
          'The submitted text could not be rewritten due to safety policies.',
          422,
          'AI_CONTENT_REJECTED',
        );
      }

      if (
        response.status === 'incomplete' &&
        response.incomplete_details?.reason === 'max_output_tokens'
      ) {
        throw new AppError(
          'Rewritten output exceeded the maximum response size and was truncated. Please try a shorter passage.',
          502,
          'AI_OUTPUT_INCOMPLETE',
        );
      }

      const humanizedText =
        typeof response.output_text === 'string'
          ? sanitizeHumanizedOutput(response.output_text, trimmedText)
          : '';
      if (humanizedText.length === 0) {
        throw new AppError(
          'AI provider returned an empty response. Please try again.',
          502,
          'AI_EMPTY_OUTPUT',
        );
      }

      const usage = response.usage
        ? {
            inputTokens: response.usage.input_tokens,
            outputTokens: response.usage.output_tokens,
            totalTokens: response.usage.total_tokens,
          }
        : undefined;

      return {
        humanizedText,
        inputWordCount,
        outputWordCount: countWords(humanizedText),
        provider: this.providerName,
        model: response.model || this.modelName,
        latencyMs: Date.now() - startedAt,
        ...(usage ? { usage } : {}),
      };
    } catch (error) {
      throw this.mapProviderError(error, timedOut);
    } finally {
      clearTimeout(timer);
    }
  }

  private mapProviderError(error: unknown, timedOut: boolean): AppError {
    if (error instanceof AppError) {
      return error;
    }

    if (
      timedOut ||
      error instanceof OpenAI.APIConnectionTimeoutError ||
      (timedOut && isAbortLikeError(error))
    ) {
      logger.warn('OpenAI Responses request timed out', {
        provider: this.providerName,
        model: this.modelName,
        timeoutMs: this.timeoutMs,
      });
      return new AppError(
        'AI rewriting timed out before completion. No credits were charged.',
        504,
        'AI_TIMEOUT',
      );
    }

    if (isAbortLikeError(error)) {
      return new AppError(
        'AI rewriting request was aborted before completion.',
        504,
        'AI_TIMEOUT',
      );
    }

    if (error instanceof OpenAI.RateLimitError) {
      if (error.code === 'credit_balance_exhausted' || error.code === 'insufficient_quota') {
        logger.error('OpenAI account credit balance or quota exhausted', {
          provider: this.providerName,
          model: this.modelName,
          status: error.status,
          code: error.code,
        });
        return new AppError(
          'AI service is temporarily unavailable. Please contact support.',
          503,
          'AI_PROVIDER_UNAVAILABLE',
        );
      }

      logger.warn('OpenAI rate limit reached', {
        provider: this.providerName,
        model: this.modelName,
        status: error.status,
        code: error.code,
      });
      return new AppError(
        'AI service is experiencing high traffic right now. Please try again in a moment.',
        429,
        'AI_RATE_LIMITED',
      );
    }

    if (isModelUnavailableError(error)) {
      const apiErr = error instanceof OpenAI.APIError ? error : null;
      logger.error('Configured OpenAI model unavailable', {
        provider: this.providerName,
        model: this.modelName,
        status: apiErr?.status,
        code: apiErr?.code,
      });
      return new AppError(
        `Configured OpenAI model "${this.modelName}" is unavailable or unsupported.`,
        503,
        'AI_MODEL_UNAVAILABLE',
      );
    }

    if (
      error instanceof OpenAI.AuthenticationError ||
      error instanceof OpenAI.PermissionDeniedError
    ) {
      logger.error('OpenAI authentication or permission failure', {
        provider: this.providerName,
        model: this.modelName,
        status: error.status,
        code: error.code,
      });
      return new AppError(
        'AI service authentication failed. Please contact support.',
        503,
        'AI_PROVIDER_UNAVAILABLE',
      );
    }

    if (error instanceof OpenAI.BadRequestError || error instanceof OpenAI.UnprocessableEntityError) {
      logger.warn('OpenAI rejected request payload', {
        provider: this.providerName,
        model: this.modelName,
        status: error.status,
        code: error.code,
      });
      return new AppError(
        'The submitted text could not be processed by the AI provider.',
        400,
        'AI_BAD_REQUEST',
      );
    }

    if (
      error instanceof OpenAI.APIConnectionError ||
      error instanceof OpenAI.InternalServerError ||
      error instanceof OpenAI.APIError
    ) {
      logger.error('OpenAI upstream error', {
        provider: this.providerName,
        model: this.modelName,
        status: error instanceof OpenAI.APIError ? error.status : undefined,
        code: error instanceof OpenAI.APIError ? error.code : undefined,
      });
      return new AppError(
        'AI provider is temporarily unavailable. Please try again shortly.',
        503,
        'AI_PROVIDER_UNAVAILABLE',
      );
    }

    logger.error('Unexpected AI provider error', {
      provider: this.providerName,
      model: this.modelName,
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return new AppError(
      'AI provider encountered an unexpected failure. Please try again.',
      502,
      'AI_PROVIDER_ERROR',
    );
  }
}
