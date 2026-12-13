import { AppError } from '../../utils/app-error.js';
import { countWords } from '../../utils/word-count.js';
import type { HumanizeLength } from './humanizer.interface.js';

const LENGTH_TOKEN_CONFIG: Readonly<
  Record<HumanizeLength, { factor: number; min: number; buffer: number }>
> = {
  concise: { factor: 1.8, min: 128, buffer: 64 },
  balanced: { factor: 2.4, min: 256, buffer: 128 },
  expanded: { factor: 3.2, min: 384, buffer: 256 },
};

/**
 * Normalizes API keys and rejects empty or placeholder strings so no mock/template
 * credentials are transmitted to upstream model providers.
 */
export function sanitizeApiKey(rawKey: string | undefined): string | undefined {
  if (typeof rawKey !== 'string') {
    return undefined;
  }
  const trimmed = rawKey.trim();
  if (trimmed.length === 0 || /^(YOUR_|replace[-_]?with|<[^>]+>|PASTE_)/i.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

/**
 * Computes an explicit upper output token bound proportional to input length,
 * clamped to the configured provider cap so generation remains safe and bounded.
 */
export function computeMaxOutputTokens(
  inputWordCount: number,
  length: HumanizeLength,
  configuredCap: number,
): number {
  const { factor, min, buffer } = LENGTH_TOKEN_CONFIG[length];
  const estimated = Math.max(min, Math.ceil(inputWordCount * factor) + buffer);
  return Math.max(64, Math.min(estimated, configuredCap));
}

export function validateProviderInput(
  rawText: string,
  maxInputWords: number,
): { readonly trimmedText: string; readonly inputWordCount: number } {
  const trimmedText = rawText.trim();
  const inputWordCount = countWords(trimmedText);

  if (inputWordCount === 0) {
    throw new AppError('Input text must contain at least one word.', 400, 'INVALID_INPUT');
  }

  if (inputWordCount > maxInputWords) {
    throw new AppError(
      `Input text exceeds the maximum allowed limit of ${maxInputWords} words per request.`,
      400,
      'MAX_INPUT_WORDS_EXCEEDED',
    );
  }

  return { trimmedText, inputWordCount };
}

export function isAbortLikeError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.name === 'AbortError' || error.name === 'APIUserAbortError';
}

/**
 * Strips accidental outer delimiter echoes (`<source_text>`, wrapping code fences)
 * only when those wrappers were not already present in the user's source text.
 */
export function sanitizeHumanizedOutput(rawOutput: string, originalText: string): string {
  let cleaned = rawOutput.trim();

  if (!originalText.includes('<source_text>') && !originalText.includes('</source_text>')) {
    const xmlMatch = /^<source_text>\s*([\s\S]*?)\s*<\/source_text>$/i.exec(cleaned);
    if (xmlMatch?.[1]) {
      cleaned = xmlMatch[1].trim();
    }
  }

  if (!originalText.includes('```')) {
    const fenceMatch = /^```(?:text|markdown|md|plain)?\s*\n([\s\S]*?)\n```$/i.exec(cleaned);
    if (fenceMatch?.[1]) {
      cleaned = fenceMatch[1].trim();
    }
  }

  return cleaned;
}
