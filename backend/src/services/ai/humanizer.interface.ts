export const HUMANIZE_TONES = ['natural', 'professional', 'academic', 'friendly'] as const;
export type HumanizeTone = (typeof HUMANIZE_TONES)[number];

export const HUMANIZE_LENGTHS = ['concise', 'balanced', 'expanded'] as const;
export type HumanizeLength = (typeof HUMANIZE_LENGTHS)[number];

export interface HumanizeInput {
  text: string;
  tone: HumanizeTone;
  length: HumanizeLength;
  preserveFormatting?: boolean;
  maxOutputTokens?: number;
  timeoutMs?: number;
}

export interface HumanizeTokenUsage {
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly totalTokens?: number;
}

export interface HumanizeResult {
  humanizedText: string;
  inputWordCount: number;
  outputWordCount: number;
  provider: string;
  model: string;
  latencyMs?: number;
  usage?: HumanizeTokenUsage;
}

/**
 * Provider abstraction keeping the AI layer decoupled from vendor SDKs.
 * Implementations can target an external LLM API initially or a self-hosted
 * PyTorch / Hugging Face / QLoRA inference server later.
 */
export interface AiHumanizerProvider {
  readonly providerName: string;
  readonly modelName: string;
  humanize(input: HumanizeInput): Promise<HumanizeResult>;
  isReady(): Promise<boolean>;
}
