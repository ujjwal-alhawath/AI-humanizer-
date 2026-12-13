import { env } from '../../config/env.js';
import { AppError } from '../../utils/app-error.js';
import {
  GeminiHumanizerProvider,
  type GeminiHumanizerConfig,
  type GeminiModelsClient,
} from './gemini-humanizer.provider.js';
import type { AiHumanizerProvider } from './humanizer.interface.js';
import {
  OpenAIHumanizerProvider,
  type OpenAIHumanizerConfig,
  type OpenAIResponsesClient,
} from './openai-humanizer.provider.js';

export {
  HUMANIZE_LENGTHS,
  HUMANIZE_TONES,
  type AiHumanizerProvider,
  type HumanizeInput,
  type HumanizeLength,
  type HumanizeResult,
  type HumanizeTokenUsage,
  type HumanizeTone,
} from './humanizer.interface.js';
export {
  GeminiHumanizerProvider,
  type GeminiGenerateResponse,
  type GeminiHumanizerConfig,
  type GeminiModelsClient,
} from './gemini-humanizer.provider.js';
export {
  OpenAIHumanizerProvider,
  computeMaxOutputTokens,
  type OpenAIHumanizerConfig,
  type OpenAIResponsesClient,
} from './openai-humanizer.provider.js';
export { buildHumanizePrompt, type BuiltHumanizePrompt } from './prompts.js';

let cachedDefaultProvider: AiHumanizerProvider | null = null;

export function createHumanizerProvider(options?: {
  provider?: string;
  geminiConfig?: Partial<GeminiHumanizerConfig>;
  geminiClient?: GeminiModelsClient;
  openaiConfig?: Partial<OpenAIHumanizerConfig>;
  openaiClient?: OpenAIResponsesClient;
}): AiHumanizerProvider {
  const providerName = (options?.provider ?? env.ai.provider ?? 'gemini').trim().toLowerCase();

  if (providerName === 'gemini') {
    const config: GeminiHumanizerConfig = {
      apiKey:
        options?.geminiConfig && 'apiKey' in options.geminiConfig
          ? options.geminiConfig.apiKey
          : env.gemini.apiKey,
      model: options?.geminiConfig?.model ?? env.gemini.model,
      timeoutMs: options?.geminiConfig?.timeoutMs ?? env.gemini.timeoutMs,
      maxInputWords: options?.geminiConfig?.maxInputWords ?? env.gemini.maxInputWords,
      maxOutputTokens: options?.geminiConfig?.maxOutputTokens ?? env.gemini.maxOutputTokens,
    };

    return new GeminiHumanizerProvider(
      config,
      options?.geminiClient ? { client: options.geminiClient } : undefined,
    );
  }

  if (providerName === 'openai') {
    const config: OpenAIHumanizerConfig = {
      apiKey:
        options?.openaiConfig && 'apiKey' in options.openaiConfig
          ? options.openaiConfig.apiKey
          : env.openai.apiKey,
      model: options?.openaiConfig?.model ?? env.openai.model,
      timeoutMs: options?.openaiConfig?.timeoutMs ?? env.openai.timeoutMs,
      maxInputWords: options?.openaiConfig?.maxInputWords ?? env.openai.maxInputWords,
      maxOutputTokens: options?.openaiConfig?.maxOutputTokens ?? env.openai.maxOutputTokens,
    };

    return new OpenAIHumanizerProvider(
      config,
      options?.openaiClient ? { client: options.openaiClient } : undefined,
    );
  }

  throw new AppError(
    `Configured AI provider "${providerName}" is not supported yet.`,
    503,
    'AI_PROVIDER_NOT_IMPLEMENTED',
  );
}

/**
 * Returns the configured application-wide AI provider instance.
 * Decouples controllers and services from specific SDKs so Gemini, OpenAI,
 * or future self-hosted PyTorch / Hugging Face / QLoRA backends swap cleanly.
 */
export function getHumanizerProvider(): AiHumanizerProvider {
  if (!cachedDefaultProvider) {
    cachedDefaultProvider = createHumanizerProvider();
  }
  return cachedDefaultProvider;
}
