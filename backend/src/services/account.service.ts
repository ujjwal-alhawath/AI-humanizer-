import { createClerkClient } from '@clerk/express';
import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { SUBSCRIPTION_PLANS } from '../config/plans.js';
import { isAuthorizedAdmin } from '../middleware/admin.middleware.js';
import {
  HumanizationHistoryModel,
  SubscriptionModel,
  UsageModel,
  UserModel,
  type ISubscription,
  type IUsage,
  type IUser,
  type SubscriptionDocument,
  type UserDocument,
} from '../models/index.js';
import type {
  AuthenticatedContext,
  DashboardDataDto,
  HumanizationHistoryItemDto,
  SubscriptionSummaryDto,
  UsageSummaryDto,
  UserProfileDto,
} from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import { resolveActiveSubscriptionEntitlement } from './billing/subscription-entitlement.js';
import { expirePaidSubscriptionAtomically } from './payments/subscription-expiry.service.js';

export interface ResolvedClerkIdentity {
  readonly email: string;
  readonly name: string;
}

export type ClerkIdentityResolver = (
  authContext: AuthenticatedContext,
) => Promise<ResolvedClerkIdentity>;

let cachedClerkClient: ReturnType<typeof createClerkClient> | null = null;

function getClerkBackendClient(): ReturnType<typeof createClerkClient> | null {
  if (!env.clerk.secretKey) return null;
  if (!cachedClerkClient) {
    cachedClerkClient = createClerkClient({ secretKey: env.clerk.secretKey });
  }
  return cachedClerkClient;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

export async function defaultIdentityResolver(
  authContext: AuthenticatedContext,
): Promise<ResolvedClerkIdentity> {
  const client = getClerkBackendClient();
  if (client) {
    const clerkUser = await client.users.getUser(authContext.clerkUserId);
    const primaryEmail =
      clerkUser.emailAddresses.find(
        (entry) => entry.id === clerkUser.primaryEmailAddressId,
      )?.emailAddress ?? clerkUser.emailAddresses[0]?.emailAddress;

    const fullName = [clerkUser.firstName, clerkUser.lastName]
      .filter((part): part is string => Boolean(part && part.trim().length > 0))
      .join(' ')
      .trim();

    const name = fullName || clerkUser.username || 'Humanize AI User';
    if (!primaryEmail) {
      throw new AppError(
        'Authenticated user account does not have an email address',
        422,
        'MISSING_USER_EMAIL',
      );
    }

    return {
      email: primaryEmail.toLowerCase(),
      name,
    };
  }

  if (authContext.emailFromClaims) {
    return {
      email: authContext.emailFromClaims.toLowerCase(),
      name: authContext.nameFromClaims?.trim() || 'Humanize AI User',
    };
  }

  throw new AppError(
    'Unable to resolve verified user profile from authentication provider',
    503,
    'AUTH_PROVIDER_UNAVAILABLE',
  );
}

function computeQuotaMetrics(
  user: Pick<IUser, 'plan' | 'wordsUsed' | 'freeWordLimit'>,
  subscription: Pick<
    ISubscription,
    | 'plan'
    | 'status'
    | 'monthlyWordLimit'
    | 'currentPeriodStart'
    | 'currentPeriodEnd'
    | 'cancelAtCycleEnd'
    | 'billingCycleKey'
  > | null,
  usage: Pick<IUsage, 'totalWordsUsed'> | null,
): {
  wordLimit: number;
  wordsUsed: number;
  remainingWords: number;
  usagePercentage: number;
} {
  const entitlement = resolveActiveSubscriptionEntitlement(user, subscription);
  const wordLimit = entitlement.wordLimit;
  const wordsUsed =
    user.plan === 'free' ? user.wordsUsed : (usage?.totalWordsUsed ?? 0);
  const remainingWords = Math.max(0, wordLimit - wordsUsed);
  const usagePercentage =
    wordLimit > 0 ? Math.min(100, Math.round((wordsUsed / wordLimit) * 100)) : 0;

  return { wordLimit, wordsUsed, remainingWords, usagePercentage };
}

function toUserProfileDto(
  user: UserDocument,
  subscription: Pick<
    ISubscription,
    | 'plan'
    | 'status'
    | 'monthlyWordLimit'
    | 'currentPeriodStart'
    | 'currentPeriodEnd'
    | 'cancelAtCycleEnd'
    | 'billingCycleKey'
  > | null,
  usage: Pick<IUsage, 'totalWordsUsed'> | null,
): UserProfileDto {
  const quota = computeQuotaMetrics(user, subscription, usage);

  return {
    id: user._id.toString(),
    email: user.email,
    name: user.name,
    plan: user.plan,
    wordsUsed: quota.wordsUsed,
    freeWordLimit: user.freeWordLimit,
    wordLimit: quota.wordLimit,
    remainingWords: quota.remainingWords,
    usagePercentage: quota.usagePercentage,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

export function toSubscriptionDto(subscription: ISubscription): SubscriptionSummaryDto {
  return {
    plan: subscription.plan,
    status: subscription.status,
    billingInterval: subscription.billingInterval ?? null,
    paymentSource:
      subscription.paymentSource ?? (subscription.plan === 'free' ? 'free' : 'razorpay'),
    monthlyWordLimit: subscription.monthlyWordLimit,
    currentPeriodStart: subscription.currentPeriodStart.toISOString(),
    currentPeriodEnd: subscription.currentPeriodEnd
      ? subscription.currentPeriodEnd.toISOString()
      : null,
    cancelAtCycleEnd: Boolean(subscription.cancelAtCycleEnd),
    cancelledAt: subscription.cancelledAt ? subscription.cancelledAt.toISOString() : null,
    pendingPlan: subscription.pendingPlan ?? null,
    hasActiveRazorpaySubscription: Boolean(
      subscription.razorpaySubscriptionId &&
        subscription.plan !== 'free' &&
        (subscription.status === 'active' ||
          (subscription.status === 'cancelled' && subscription.cancelAtCycleEnd)),
    ),
  };
}

function toUsageDto(usage: IUsage): UsageSummaryDto {
  return {
    totalWordsUsed: usage.totalWordsUsed,
    requestCount: usage.requestCount,
    billingPeriod: usage.billingPeriod,
    updatedAt: usage.updatedAt.toISOString(),
  };
}

async function ensureBillingRecords(userDoc: UserDocument) {
  let subscription =
    (await SubscriptionModel.findOne({ userId: userDoc._id })) ??
    (await SubscriptionModel.findOneAndUpdate(
      { userId: userDoc._id },
      {
        $setOnInsert: {
          userId: userDoc._id,
          plan: 'free',
          status: 'active',
          monthlyWordLimit: 0,
          currentPeriodStart: new Date(),
          currentPeriodEnd: null,
        },
      },
      { upsert: true, returnDocument: 'after' },
    ));

  if (!subscription) {
    throw new AppError('Failed to initialize subscription record', 500, 'ACCOUNT_INIT_ERROR');
  }

  let entitlement = resolveActiveSubscriptionEntitlement(userDoc, subscription);

  // Transition naturally expired paid periods back to Free while keeping history intact
  if (entitlement.isExpired && userDoc.plan !== 'free') {
    const expiredResult = await expirePaidSubscriptionAtomically({
      subscription,
      userDoc,
      actorRole: 'system',
      actorClerkUserId: userDoc.clerkUserId,
    });
    subscription = expiredResult.updatedSubscription;
    entitlement = resolveActiveSubscriptionEntitlement(userDoc, subscription);
  }

  const usage =
    (await UsageModel.findOne({
      userId: userDoc._id,
      billingPeriod: entitlement.billingPeriod,
    })) ??
    (await UsageModel.findOneAndUpdate(
      { userId: userDoc._id, billingPeriod: entitlement.billingPeriod },
      {
        $setOnInsert: {
          userId: userDoc._id,
          totalWordsUsed: 0,
          requestCount: 0,
          billingPeriod: entitlement.billingPeriod,
        },
      },
      { upsert: true, returnDocument: 'after' },
    ));

  if (!usage) {
    throw new AppError('Failed to initialize account usage records', 500, 'ACCOUNT_INIT_ERROR');
  }

  return { subscription, usage };
}

export interface InitializeAccountResult {
  readonly created: boolean;
  readonly userDoc: UserDocument;
  readonly subscriptionDoc: SubscriptionDocument;
  readonly user: UserProfileDto;
  readonly subscription: SubscriptionSummaryDto;
  readonly usage: UsageSummaryDto;
}

/**
 * Idempotently initializes a MongoDB profile, Free plan subscription (300 lifetime words),
 * and usage record when a verified Clerk user first accesses the platform.
 */
export async function ensureUserInitialized(
  authContext: AuthenticatedContext,
  identityResolver: ClerkIdentityResolver = defaultIdentityResolver,
): Promise<InitializeAccountResult> {
  let created = false;
  let userDoc = await UserModel.findOne({ clerkUserId: authContext.clerkUserId });

  if (!userDoc) {
    const identity = await identityResolver(authContext);
    try {
      userDoc = await UserModel.create({
        clerkUserId: authContext.clerkUserId,
        email: identity.email,
        name: identity.name,
        plan: 'free',
        wordsUsed: 0,
        freeWordLimit: SUBSCRIPTION_PLANS.free.wordLimit,
      });
      created = true;
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
      userDoc = await UserModel.findOne({ clerkUserId: authContext.clerkUserId });
    }
  }

  if (!userDoc) {
    throw new AppError('Unable to load or initialize user account', 500, 'ACCOUNT_INIT_ERROR');
  }

  const { subscription, usage } = await ensureBillingRecords(userDoc);
  const adminStatus = await isAuthorizedAdmin(authContext, { identityResolver }).catch(() => false);
  const profile = toUserProfileDto(userDoc, subscription, usage);

  return {
    created,
    userDoc,
    subscriptionDoc: subscription,
    user: {
      ...profile,
      isAdmin: adminStatus,
    },
    subscription: toSubscriptionDto(subscription),
    usage: toUsageDto(usage),
  };
}

export async function getAuthenticatedDashboard(
  authContext: AuthenticatedContext,
  historyLimit = 10,
  identityResolver: ClerkIdentityResolver = defaultIdentityResolver,
): Promise<DashboardDataDto> {
  const initialized = await ensureUserInitialized(authContext, identityResolver);

  const historyDocs = await HumanizationHistoryModel.find({
    userId: initialized.userDoc._id,
  })
    .sort({ createdAt: -1 })
    .limit(historyLimit)
    .lean();

  const history: HumanizationHistoryItemDto[] = historyDocs.map((entry) => ({
    id: entry._id.toString(),
    originalText: entry.originalText,
    rewrittenText: entry.rewrittenText,
    tone: entry.tone,
    wordCount: entry.wordCount,
    createdAt: entry.createdAt.toISOString(),
  }));

  return {
    user: initialized.user,
    subscription: initialized.subscription,
    usage: initialized.usage,
    history,
  };
}

export async function getPaginatedHistory(
  authContext: AuthenticatedContext,
  page: number,
  limit: number,
  identityResolver: ClerkIdentityResolver = defaultIdentityResolver,
): Promise<{
  items: HumanizationHistoryItemDto[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const initialized = await ensureUserInitialized(authContext, identityResolver);
  const skip = (page - 1) * limit;

  const [docs, total] = await Promise.all([
    HumanizationHistoryModel.find({ userId: initialized.userDoc._id })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    HumanizationHistoryModel.countDocuments({ userId: initialized.userDoc._id }),
  ]);

  return {
    items: docs.map((entry) => ({
      id: entry._id.toString(),
      originalText: entry.originalText,
      rewrittenText: entry.rewrittenText,
      tone: entry.tone,
      wordCount: entry.wordCount,
      createdAt: entry.createdAt.toISOString(),
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}
