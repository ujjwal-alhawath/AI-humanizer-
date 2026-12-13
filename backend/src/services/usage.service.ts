import type { Types } from 'mongoose';
import { type PlanId } from '../config/plans.js';
import { UsageModel, UserModel } from '../models/index.js';
import type { AuthenticatedContext } from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import { countWords } from '../utils/word-count.js';
import {
  defaultIdentityResolver,
  ensureUserInitialized,
  type ClerkIdentityResolver,
} from './account.service.js';
import { resolveActiveSubscriptionEntitlement } from './billing/subscription-entitlement.js';

export interface CreditReservation {
  readonly userId: Types.ObjectId;
  readonly clerkUserId: string;
  readonly plan: PlanId;
  readonly billingPeriod: string;
  readonly reservedWords: number;
  readonly wordLimit: number;
  readonly wordsUsedAfterReservation: number;
  readonly remainingWordsAfterReservation: number;
  refunded: boolean;
  committed: boolean;
}

export interface QuotaCheckResult {
  readonly serverWordCount: number;
  readonly plan: PlanId;
  readonly quotaWindow: 'lifetime' | 'monthly';
  readonly limit: number;
  readonly wordsUsed: number;
  readonly remainingWords: number;
  readonly allowed: boolean;
}

/**
 * Computes quota eligibility strictly on the server from MongoDB state and raw text.
 */
export async function checkWordQuota(
  authContext: AuthenticatedContext,
  text: string,
  identityResolver: ClerkIdentityResolver = defaultIdentityResolver,
): Promise<QuotaCheckResult> {
  const serverWordCount = countWords(text);
  if (serverWordCount <= 0) {
    throw new AppError('Input text must contain at least 1 word', 400, 'EMPTY_TEXT');
  }

  const initialized = await ensureUserInitialized(authContext, identityResolver);
  const { user, userDoc, subscriptionDoc, usage } = initialized;
  const entitlement = resolveActiveSubscriptionEntitlement(userDoc, subscriptionDoc);

  const limit = entitlement.wordLimit;
  const wordsUsed = user.plan === 'free' ? user.wordsUsed : usage.totalWordsUsed;
  const remainingWords = Math.max(0, limit - wordsUsed);
  const paidEligible = user.plan === 'free' || entitlement.hasActivePaidAccess;

  return {
    serverWordCount,
    plan: user.plan,
    quotaWindow: entitlement.quotaWindow,
    limit,
    wordsUsed,
    remainingWords,
    allowed: paidEligible && serverWordCount <= remainingWords,
  };
}

/**
 * Atomically reserves word credits in MongoDB so parallel concurrent requests
 * can never exceed the user's 300-word lifetime Free limit or monthly paid limit.
 */
export async function reserveWordCredits(
  authContext: AuthenticatedContext,
  text: string,
  identityResolver: ClerkIdentityResolver = defaultIdentityResolver,
): Promise<CreditReservation> {
  const requestedWords = countWords(text);
  if (requestedWords <= 0) {
    throw new AppError('Input text must contain at least 1 word', 400, 'EMPTY_TEXT');
  }

  const initialized = await ensureUserInitialized(authContext, identityResolver);
  const { userDoc, subscriptionDoc } = initialized;
  const entitlement = resolveActiveSubscriptionEntitlement(userDoc, subscriptionDoc);
  const billingPeriod = entitlement.billingPeriod;

  if (userDoc.plan === 'free') {
    const updatedUser = await UserModel.findOneAndUpdate(
      {
        _id: userDoc._id,
        plan: 'free',
        $expr: {
          $lte: [{ $add: ['$wordsUsed', requestedWords] }, '$freeWordLimit'],
        },
      },
      {
        $inc: { wordsUsed: requestedWords },
      },
      { returnDocument: 'after' },
    );

    if (!updatedUser) {
      const latestUser = await UserModel.findById(userDoc._id).lean();
      const currentUsed = latestUser?.wordsUsed ?? userDoc.wordsUsed;
      const limit = latestUser?.freeWordLimit ?? userDoc.freeWordLimit;
      const remainingWords = Math.max(0, limit - currentUsed);

      throw new AppError(
        `Free lifetime word limit (${limit} words) exceeded`,
        403,
        'WORD_LIMIT_EXCEEDED',
        {
          plan: 'free',
          limit,
          wordsUsed: currentUsed,
          remainingWords,
          requestedWords,
        },
      );
    }

    try {
      await UsageModel.findOneAndUpdate(
        { userId: userDoc._id, billingPeriod: 'lifetime' },
        {
          $inc: { totalWordsUsed: requestedWords, requestCount: 1 },
        },
        { upsert: true },
      );
    } catch (error) {
      await UserModel.updateOne(
        { _id: userDoc._id, wordsUsed: { $gte: requestedWords } },
        { $inc: { wordsUsed: -requestedWords } },
      );
      throw error;
    }

    return {
      userId: userDoc._id,
      clerkUserId: authContext.clerkUserId,
      plan: 'free',
      billingPeriod: 'lifetime',
      reservedWords: requestedWords,
      wordLimit: updatedUser.freeWordLimit,
      wordsUsedAfterReservation: updatedUser.wordsUsed,
      remainingWordsAfterReservation: Math.max(
        0,
        updatedUser.freeWordLimit - updatedUser.wordsUsed,
      ),
      refunded: false,
      committed: false,
    };
  }

  if (!entitlement.hasActivePaidAccess) {
    throw new AppError(
      'Active subscription is required for this plan',
      403,
      'SUBSCRIPTION_INACTIVE',
    );
  }

  const monthlyLimit = entitlement.wordLimit;

  await UsageModel.findOneAndUpdate(
    { userId: userDoc._id, billingPeriod },
    {
      $setOnInsert: {
        userId: userDoc._id,
        totalWordsUsed: 0,
        requestCount: 0,
        billingPeriod,
      },
    },
    { upsert: true },
  );

  const updatedUsage = await UsageModel.findOneAndUpdate(
    {
      userId: userDoc._id,
      billingPeriod,
      $expr: {
        $lte: [{ $add: ['$totalWordsUsed', requestedWords] }, monthlyLimit],
      },
    },
    {
      $inc: { totalWordsUsed: requestedWords, requestCount: 1 },
    },
    { returnDocument: 'after' },
  );

  if (!updatedUsage) {
    const latestUsage = await UsageModel.findOne({ userId: userDoc._id, billingPeriod }).lean();
    const currentUsed = latestUsage?.totalWordsUsed ?? 0;
    const remainingWords = Math.max(0, monthlyLimit - currentUsed);

    throw new AppError(
      `Monthly word limit (${monthlyLimit} words) exceeded`,
      403,
      'WORD_LIMIT_EXCEEDED',
      {
        plan: userDoc.plan,
        limit: monthlyLimit,
        wordsUsed: currentUsed,
        remainingWords,
        requestedWords,
      },
    );
  }

  return {
    userId: userDoc._id,
    clerkUserId: authContext.clerkUserId,
    plan: userDoc.plan,
    billingPeriod,
    reservedWords: requestedWords,
    wordLimit: monthlyLimit,
    wordsUsedAfterReservation: updatedUsage.totalWordsUsed,
    remainingWordsAfterReservation: Math.max(0, monthlyLimit - updatedUsage.totalWordsUsed),
    refunded: false,
    committed: false,
  };
}

/**
 * Marks a word-credit reservation as committed after downstream AI processing
 * and history persistence have both succeeded, preventing subsequent refunds.
 */
export function commitWordCredits(reservation: CreditReservation): boolean {
  if (reservation.refunded || reservation.committed) {
    return false;
  }

  reservation.committed = true;
  return true;
}

/**
 * Refunds previously reserved word credits when a downstream operation fails.
 * Protected against refunding already-committed or already-refunded reservations.
 * Free plan refunds both UserModel lifetime words and lifetime UsageModel;
 * paid plans refund strictly the active monthly billingCycleKey UsageModel record.
 */
export async function refundWordCredits(reservation: CreditReservation): Promise<boolean> {
  if (reservation.refunded || reservation.committed || reservation.reservedWords <= 0) {
    return false;
  }

  reservation.refunded = true;
  const { userId, plan, billingPeriod, reservedWords } = reservation;

  const operations: Promise<unknown>[] = [
    UsageModel.updateOne(
      {
        userId,
        billingPeriod,
        totalWordsUsed: { $gte: reservedWords },
        requestCount: { $gte: 1 },
      },
      { $inc: { totalWordsUsed: -reservedWords, requestCount: -1 } },
    ),
  ];

  if (plan === 'free') {
    operations.push(
      UserModel.updateOne(
        { _id: userId, wordsUsed: { $gte: reservedWords } },
        { $inc: { wordsUsed: -reservedWords } },
      ),
    );
  }

  await Promise.all(operations);

  return true;
}

/**
 * Executes an async operation inside an atomic word-credit reservation,
 * automatically refunding reserved credits if the operation throws.
 */
export async function withReservedWordCredits<T>(
  authContext: AuthenticatedContext,
  text: string,
  operation: (reservation: CreditReservation) => Promise<T>,
  identityResolver: ClerkIdentityResolver = defaultIdentityResolver,
): Promise<{ result: T; reservation: CreditReservation }> {
  const reservation = await reserveWordCredits(authContext, text, identityResolver);
  try {
    const result = await operation(reservation);
    commitWordCredits(reservation);
    return { result, reservation };
  } catch (error) {
    await refundWordCredits(reservation);
    throw error;
  }
}
