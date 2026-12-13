export interface TextMetrics {
  readonly words: number;
  readonly characters: number;
  readonly sentences: number;
  readonly readingMinutes: number;
}

const WORD_TOKEN_REGEX = /\S+/g;
const SENTENCE_END_REGEX = /[^.!?]+(?:[.!?]+|$)/g;

/**
 * Computes deterministic text metrics for editor feedback without splitting large
 * strings into huge temporary arrays on every keystroke.
 */
export function computeTextMetrics(text: string): TextMetrics {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return {
      words: 0,
      characters: 0,
      sentences: 0,
      readingMinutes: 0,
    };
  }

  let words = 0;
  WORD_TOKEN_REGEX.lastIndex = 0;
  while (WORD_TOKEN_REGEX.exec(trimmed) !== null) {
    words += 1;
  }

  let sentences = 0;
  SENTENCE_END_REGEX.lastIndex = 0;
  let sentenceMatch: RegExpExecArray | null;
  while ((sentenceMatch = SENTENCE_END_REGEX.exec(trimmed)) !== null) {
    if (sentenceMatch[0].replace(/[.!?]+$/, "").trim().length > 0) {
      sentences += 1;
    }
  }

  const characters = text.length;
  const readingMinutes = Math.max(1, Math.ceil(words / 200));

  return {
    words,
    characters,
    sentences,
    readingMinutes,
  };
}
