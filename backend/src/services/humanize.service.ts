import { env } from '../config/env.js';
import {
  HumanizationHistoryModel,
  type HistoryTone,
} from '../models/humanization-history.model.js';
import type { AuthenticatedContext, HumanizeResponseDto } from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import { logger } from '../utils/logger.js';
import { countWords } from '../utils/word-count.js';
import {
  getHumanizerProvider,
  type AiHumanizerProvider,
  type HumanizeLength,
  type HumanizeTone,
} from './ai/index.js';
import {
  commitWordCredits,
  refundWordCredits,
  reserveWordCredits,
  type CreditReservation,
} from './usage.service.js';

const TONE_TO_HISTORY_TONE: Readonly<Record<HumanizeTone, HistoryTone>> = {
  natural: 'Natural',
  professional: 'Professional',
  academic: 'Academic',
  friendly: 'Friendly',
};

export interface PersistedHistoryRecord {
  readonly id: string;
  readonly createdAt: Date;
}

export interface HumanizeServiceDependencies {
  readonly getProvider: () => AiHumanizerProvider;
  readonly reserveCredits: (
    authContext: AuthenticatedContext,
    text: string,
  ) => Promise<CreditReservation>;
  readonly commitCredits: (reservation: CreditReservation) => boolean;
  readonly refundCredits: (reservation: CreditReservation) => Promise<boolean>;
  readonly saveHistory: (entry: {
    userId: CreditReservation['userId'];
    originalText: string;
    rewrittenText: string;
    tone: HistoryTone;
    wordCount: number;
  }) => Promise<PersistedHistoryRecord>;
}

const defaultDeps: HumanizeServiceDependencies = {
  getProvider: getHumanizerProvider,
  reserveCredits: (authContext, text) => reserveWordCredits(authContext, text),
  commitCredits: commitWordCredits,
  refundCredits: refundWordCredits,
  saveHistory: async (entry) => {
    const doc = await HumanizationHistoryModel.create(entry);
    return {
      id: doc._id.toString(),
      createdAt: doc.createdAt instanceof Date ? doc.createdAt : new Date(),
    };
  },
};

export interface ExecuteHumanizeParams {
  readonly authContext: AuthenticatedContext;
  readonly text: string;
  readonly tone: HumanizeTone;
  readonly length: HumanizeLength;
}

/**
 * Creates a humanization workflow executor that enforces atomic credit reservation,
 * AI execution, history persistence, and safe credit refund on failure.
 */
export function createHumanizeExecutor(
  overrides?: Partial<HumanizeServiceDependencies>,
) {
  const deps: HumanizeServiceDependencies = {
    ...defaultDeps,
    ...overrides,
  };

  return async function executeHumanize(
    params: ExecuteHumanizeParams,
  ): Promise<HumanizeResponseDto> {
    const trimmedText = params.text.trim();
    const originalWordCount = countWords(trimmedText);
    if (originalWordCount === 0) {
      throw new AppError('Field "text" must contain at least one word', 400, 'VALIDATION_ERROR');
    }

    if (originalWordCount > env.ai.maxInputWords) {
      throw new AppError(
        `Input text exceeds maximum allowed limit of ${env.ai.maxInputWords} words per request`,
        400,
        'MAX_INPUT_WORDS_EXCEEDED',
      );
    }

    const provider = deps.getProvider();
    if (!(await provider.isReady())) {
      throw new AppError(
        'AI rewriting service is temporarily unconfigured. Please contact support.',
        503,
        'AI_NOT_CONFIGURED',
      );
    }

    const reservation = await deps.reserveCredits(params.authContext, trimmedText);

    try {
      const aiResult = await provider.humanize({
        text: trimmedText,
        tone: params.tone,
        length: params.length,
        preserveFormatting: true,
      });

      const humanizedText = aiResult.humanizedText.trim();
      const outputWordCount = countWords(humanizedText);
      if (humanizedText.length === 0 || outputWordCount === 0) {
        throw new AppError(
          'AI provider returned an empty rewrite. Your credits have been refunded.',
          502,
          'AI_EMPTY_OUTPUT',
        );
      }

      const historyRecord = await deps.saveHistory({
        userId: reservation.userId,
        originalText: trimmedText,
        rewrittenText: humanizedText,
        tone: TONE_TO_HISTORY_TONE[params.tone],
        wordCount: reservation.reservedWords,
      });

      deps.commitCredits(reservation);

      logger.info('Humanization completed', {
        clerkUserId: params.authContext.clerkUserId,
        provider: aiResult.provider,
        model: aiResult.model,
        plan: reservation.plan,
        tone: params.tone,
        length: params.length,
        originalWordCount: reservation.reservedWords,
        outputWordCount,
        ...(aiResult.latencyMs !== undefined ? { latencyMs: aiResult.latencyMs } : {}),
        ...(aiResult.usage?.inputTokens !== undefined
          ? { inputTokens: aiResult.usage.inputTokens }
          : {}),
        ...(aiResult.usage?.outputTokens !== undefined
          ? { outputTokens: aiResult.usage.outputTokens }
          : {}),
        ...(aiResult.usage?.totalTokens !== undefined
          ? { totalTokens: aiResult.usage.totalTokens }
          : {}),
      });

      return {
        historyId: historyRecord.id,
        originalText: trimmedText,
        humanizedText,
        tone: params.tone,
        length: params.length,
        originalWordCount: reservation.reservedWords,
        outputWordCount,
        provider: aiResult.provider,
        model: aiResult.model,
        quota: {
          plan: reservation.plan,
          billingPeriod: reservation.billingPeriod,
          wordsUsed: reservation.wordsUsedAfterReservation,
          wordLimit: reservation.wordLimit,
          remainingWords: reservation.remainingWordsAfterReservation,
        },
        createdAt: historyRecord.createdAt.toISOString(),
      };
    } catch (error) {
      try {
        await deps.refundCredits(reservation);
      } catch (refundError) {
        logger.error('Failed to refund reserved credits after humanization error', {
          clerkUserId: params.authContext.clerkUserId,
          reservedWords: reservation.reservedWords,
          refundErrorName: refundError instanceof Error ? refundError.name : typeof refundError,
        });
      }

      if (error instanceof AppError) {
        throw error;
      }

      logger.error('Humanization transaction failed after credit reservation', {
        clerkUserId: params.authContext.clerkUserId,
        errorName: error instanceof Error ? error.name : typeof error,
      });
      throw new AppError(
        'Unable to complete humanization request. Any reserved word credits have been refunded.',
        500,
        'HUMANIZATION_FAILED',
      );
    }
  };
}

export const humanizeText = createHumanizeExecutor();
