import crypto from 'node:crypto';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { env } from '../../config/env.js';
import {
  isPaidPlanId,
  SUBSCRIPTION_PLANS,
  type BillingInterval,
  type PaidPlanId,
  type PlanId,
} from '../../config/plans.js';
import {
  PaymentModel,
  SubscriptionModel,
  UsageModel,
  UserModel,
  WebhookEventModel,
  type IPayment,
  type ISubscription,
  type SubscriptionDocument,
  type UserDocument,
} from '../../models/index.js';
import type {
  AuthenticatedContext,
  BillingCheckoutDto,
  BillingPlanDto,
  BillingStatusDto,
  BillingVerificationResultDto,
  PaymentHistoryItemDto,
  SubscriptionSummaryDto,
} from '../../types/api.js';
import { AppError } from '../../utils/app-error.js';
import { logger } from '../../utils/logger.js';
import {
  defaultIdentityResolver,
  ensureUserInitialized,
  toSubscriptionDto,
  type ClerkIdentityResolver,
} from '../account.service.js';
import {
  getBillingPlanCatalog,
  resolveConfiguredPaidPlan,
  resolvePaidPlanByRazorpayPlanId,
  type RazorpayRuntimeEnvConfig,
} from './plan-catalog.js';
import {
  getRazorpayGatewayClient,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  type RazorpayGatewayClient,
} from './razorpay-client.js';

export interface BillingRuntimeConfig extends RazorpayRuntimeEnvConfig {
  readonly keyId: string | undefined;
  readonly keySecret: string | undefined;
  readonly webhookSecret: string | undefined;
  readonly totalCount: number;
  readonly webhookConfigured: boolean;
}

export interface VerifyPaymentInput {
  readonly razorpayPaymentId: string;
  readonly razorpaySubscriptionId: string;
  readonly razorpaySignature: string;
}

export interface WebhookInput {
  readonly rawBody: Buffer | string;
  readonly signature: string;
  readonly eventIdHeader?: string;
}

export interface WebhookProcessResult {
  readonly received: true;
  readonly deduplicated: boolean;
  readonly eventType: string;
  readonly status: 'processed' | 'ignored' | 'deduplicated';
}

interface RazorpayWebhookPayload {
  event?: string;
  created_at?: number;
  payload?: {
    subscription?: {
      entity?: {
        id?: string;
        plan_id?: string;
        customer_id?: string | null;
        status?: string;
        current_start?: number | null;
        current_end?: number | null;
        ended_at?: number | null;
        notes?: Record<string, unknown>;
      };
    };
    payment?: {
      entity?: {
        id?: string;
        order_id?: string | null;
        invoice_id?: string | null;
        subscription_id?: string | null;
        amount?: number | string;
        currency?: string;
        status?: string;
        error_description?: string | null;
        error_reason?: string | null;
      };
    };
    invoice?: {
      entity?: {
        id?: string;
        subscription_id?: string | null;
      };
    };
  };
}

export interface BillingStoreAdapter {
  ensureUser(
    authContext: AuthenticatedContext,
  ): Promise<{ userDoc: UserDocument; subscription: SubscriptionDocument }>;
  findSubscriptionByUserId(userId: Types.ObjectId): Promise<SubscriptionDocument | null>;
  findSubscriptionByRazorpayId(subscriptionId: string): Promise<SubscriptionDocument | null>;
  findUserById(userId: Types.ObjectId): Promise<UserDocument | null>;
  findUserByClerkId(clerkUserId: string): Promise<UserDocument | null>;
  findPaymentBySubscriptionAndClerk(
    clerkUserId: string,
    razorpaySubscriptionId: string,
  ): Promise<IPayment | null>;
  listPaymentsForUser(userId: Types.ObjectId, limit: number): Promise<PaymentHistoryItemDto[]>;
  runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T>;
  recordPayment(
    entry: {
      userId: Types.ObjectId;
      clerkUserId: string;
      plan: PaidPlanId;
      razorpaySubscriptionId: string;
      razorpayPlanId: string;
      razorpayPaymentId?: string | null;
      razorpayOrderId?: string | null;
      razorpayInvoiceId?: string | null;
      amountPaise: number;
      currency: string;
      status: IPayment['status'];
      signatureVerified: boolean;
      failureReason?: string | null;
      billingCycleStart?: Date | null;
      billingCycleEnd?: Date | null;
    },
    session?: ClientSession,
  ): Promise<void>;
  setPendingCheckout(
    params: {
      subscriptionId: Types.ObjectId;
      pendingPlan: PaidPlanId;
      pendingRazorpaySubscriptionId: string;
    },
    session?: ClientSession,
  ): Promise<void>;
  activateOrRenewCycle(
    params: {
      userId: Types.ObjectId;
      subscriptionDocId: Types.ObjectId;
      targetPlan: PaidPlanId;
      wordLimit: number;
      razorpaySubscriptionId: string;
      razorpayPlanId: string;
      razorpayCustomerId: string | null;
      lastPaymentId: string | null;
      periodStart: Date;
      periodEnd: Date;
      billingCycleKey: string;
    },
    session?: ClientSession,
  ): Promise<SubscriptionSummaryDto>;
  updateSubscriptionLifecycle(
    params: {
      userId: Types.ObjectId;
      subscriptionDocId: Types.ObjectId;
      revertUserToFree: boolean;
      updateFields: Partial<ISubscription>;
    },
    session?: ClientSession,
  ): Promise<SubscriptionSummaryDto>;
  claimWebhookEvent(params: {
    eventKey: string;
    eventType: string;
    razorpaySubscriptionId: string | null;
    razorpayPaymentId: string | null;
    payloadCreatedAt: number | null;
  }): Promise<{ claimed: boolean; existingStatus?: string }>;
  finalizeWebhookEvent(eventKey: string, status: 'processed' | 'ignored' | 'failed'): Promise<void>;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

const PLAN_TIER_RANK: Readonly<Record<PlanId, number>> = {
  free: 0,
  pro: 1,
  premium: 2,
};

const TERMINAL_GATEWAY_SUBSCRIPTION_STATUSES = new Set([
  'cancelled',
  'completed',
  'expired',
  'halted',
]);

/**
 * Idempotently cancels an older active Razorpay subscription before committing an upgrade
 * locally, so two paid subscriptions never remain active simultaneously. If external
 * cancellation fails, throws safely and preserves the user's existing subscription state.
 */
async function cancelSupersededSubscriptionIdempotently(
  gateway: RazorpayGatewayClient,
  existingSubscription: Pick<ISubscription, 'plan' | 'status' | 'razorpaySubscriptionId'>,
  newRazorpaySubscriptionId: string,
): Promise<string | null> {
  const oldSubId = existingSubscription.razorpaySubscriptionId?.trim() || null;
  if (
    !oldSubId ||
    oldSubId === newRazorpaySubscriptionId ||
    existingSubscription.plan === 'free'
  ) {
    return null;
  }

  try {
    const remoteOldSub = await gateway.subscriptions.fetch(oldSubId);
    const remoteOldStatus =
      typeof remoteOldSub.status === 'string' ? remoteOldSub.status.toLowerCase() : '';
    if (remoteOldStatus && TERMINAL_GATEWAY_SUBSCRIPTION_STATUSES.has(remoteOldStatus)) {
      logger.info('Superseded Razorpay subscription is already inactive on gateway', {
        oldSubId,
        newSubId: newRazorpaySubscriptionId,
        remoteOldStatus,
      });
      return oldSubId;
    }
  } catch (error) {
    logger.error('Failed to verify existing Razorpay subscription before upgrade', {
      oldSubId,
      newSubId: newRazorpaySubscriptionId,
      errorName: error instanceof Error ? error.name : typeof error,
    });
    throw new AppError(
      'Unable to verify your previous paid subscription during upgrade. Your existing subscription remains intact—please retry shortly.',
      502,
      'SUBSCRIPTION_UPGRADE_FAILED',
    );
  }

  try {
    await gateway.subscriptions.cancel(oldSubId, false);
    logger.info('Cancelled superseded Razorpay subscription during upgrade', {
      oldSubId,
      newSubId: newRazorpaySubscriptionId,
    });
    return oldSubId;
  } catch (cancelError) {
    // Re-check remote state in case an async webhook already cancelled the old subscription
    try {
      const checkSub = await gateway.subscriptions.fetch(oldSubId);
      const checkedStatus =
        typeof checkSub.status === 'string' ? checkSub.status.toLowerCase() : '';
      if (checkedStatus && TERMINAL_GATEWAY_SUBSCRIPTION_STATUSES.has(checkedStatus)) {
        return oldSubId;
      }
    } catch {
      // Ignore secondary probe errors and return primary safe preservation failure
    }

    logger.error('Failed to cancel superseded Razorpay subscription during upgrade', {
      oldSubId,
      newSubId: newRazorpaySubscriptionId,
      errorName: cancelError instanceof Error ? cancelError.name : typeof cancelError,
    });
    throw new AppError(
      'Unable to cancel your previous paid subscription during upgrade. Your existing plan remains unchanged—please retry safely.',
      502,
      'SUBSCRIPTION_UPGRADE_FAILED',
    );
  }
}

function isStandaloneTransactionUnsupported(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return (
    code === 20 ||
    /Transaction numbers are only allowed on a replica set/i.test(error.message) ||
    /does not support transactions/i.test(error.message)
  );
}

function buildCycleDates(
  currentStartUnix?: number | null,
  currentEndUnix?: number | null,
  now: Date = new Date(),
): { periodStart: Date; periodEnd: Date; billingCycleKeyPrefix: string } {
  const periodStart =
    typeof currentStartUnix === 'number' && currentStartUnix > 0
      ? new Date(currentStartUnix * 1000)
      : now;

  const fallbackEnd = new Date(periodStart.getTime() + 30 * 24 * 60 * 60 * 1000);
  const periodEnd =
    typeof currentEndUnix === 'number' && currentEndUnix > 0
      ? new Date(currentEndUnix * 1000)
      : fallbackEnd;

  return {
    periodStart,
    periodEnd,
    billingCycleKeyPrefix: String(Math.floor(periodStart.getTime() / 1000)),
  };
}

export function createMongooseBillingStore(
  identityResolver: ClerkIdentityResolver = defaultIdentityResolver,
): BillingStoreAdapter {
  return {
    async ensureUser(authContext) {
      const initialized = await ensureUserInitialized(authContext, identityResolver);
      return { userDoc: initialized.userDoc, subscription: initialized.subscriptionDoc };
    },

    findSubscriptionByUserId(userId) {
      return SubscriptionModel.findOne({ userId });
    },

    findSubscriptionByRazorpayId(subscriptionId) {
      return SubscriptionModel.findOne({
        $or: [
          { razorpaySubscriptionId: subscriptionId },
          { pendingRazorpaySubscriptionId: subscriptionId },
        ],
      });
    },

    findUserById(userId) {
      return UserModel.findById(userId);
    },

    findUserByClerkId(clerkUserId) {
      return UserModel.findOne({ clerkUserId });
    },

    findPaymentBySubscriptionAndClerk(clerkUserId, razorpaySubscriptionId) {
      return PaymentModel.findOne({ clerkUserId, razorpaySubscriptionId }).lean();
    },

    async listPaymentsForUser(userId, limit) {
      const docs = await PaymentModel.find({ userId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();

      return docs.map((doc) => ({
        id: doc._id.toString(),
        plan: doc.plan,
        amountPaise: doc.amountPaise,
        currency: doc.currency,
        status: doc.status,
        signatureVerified: doc.signatureVerified,
        failureReason: doc.failureReason ?? null,
        createdAt: doc.createdAt.toISOString(),
      }));
    },

    async runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T> {
      if (mongoose.connection.readyState !== 1) {
        return fn(undefined);
      }

      const session = await mongoose.startSession();
      try {
        let output!: T;
        await session.withTransaction(async () => {
          output = await fn(session);
        });
        return output;
      } catch (error) {
        if (isStandaloneTransactionUnsupported(error)) {
          return fn(undefined);
        }
        throw error;
      } finally {
        await session.endSession();
      }
    },

    async recordPayment(entry, session) {
      const opts = session ? { session } : {};
      if (entry.razorpayPaymentId) {
        await PaymentModel.findOneAndUpdate(
          { razorpayPaymentId: entry.razorpayPaymentId },
          {
            $set: {
              userId: entry.userId,
              clerkUserId: entry.clerkUserId,
              plan: entry.plan,
              billingProvider: 'razorpay',
              razorpaySubscriptionId: entry.razorpaySubscriptionId,
              razorpayPlanId: entry.razorpayPlanId,
              razorpayOrderId: entry.razorpayOrderId ?? null,
              razorpayInvoiceId: entry.razorpayInvoiceId ?? null,
              amountPaise: entry.amountPaise,
              currency: entry.currency,
              status: entry.status,
              signatureVerified: entry.signatureVerified,
              failureReason: entry.failureReason ?? null,
              billingCycleStart: entry.billingCycleStart ?? null,
              billingCycleEnd: entry.billingCycleEnd ?? null,
            },
          },
          { upsert: true, ...opts },
        );
        return;
      }

      await PaymentModel.create(
        [
          {
            userId: entry.userId,
            clerkUserId: entry.clerkUserId,
            plan: entry.plan,
            billingProvider: 'razorpay',
            razorpaySubscriptionId: entry.razorpaySubscriptionId,
            razorpayPlanId: entry.razorpayPlanId,
            razorpayPaymentId: null,
            razorpayOrderId: entry.razorpayOrderId ?? null,
            razorpayInvoiceId: entry.razorpayInvoiceId ?? null,
            amountPaise: entry.amountPaise,
            currency: entry.currency,
            status: entry.status,
            signatureVerified: entry.signatureVerified,
            failureReason: entry.failureReason ?? null,
            billingCycleStart: entry.billingCycleStart ?? null,
            billingCycleEnd: entry.billingCycleEnd ?? null,
          },
        ],
        opts,
      );
    },

    async setPendingCheckout(params, session) {
      await SubscriptionModel.updateOne(
        { _id: params.subscriptionId },
        {
          $set: {
            pendingPlan: params.pendingPlan,
            pendingRazorpaySubscriptionId: params.pendingRazorpaySubscriptionId,
          },
        },
        session ? { session } : undefined,
      );
    },

    async activateOrRenewCycle(params, session) {
      const sessionOpt = session ? { session } : {};
      const existing = await SubscriptionModel.findById(params.subscriptionDocId, null, sessionOpt);
      if (!existing) {
        throw new AppError('Subscription record not found', 404, 'SUBSCRIPTION_NOT_FOUND');
      }

      const isSameActiveCycle =
        existing.razorpaySubscriptionId === params.razorpaySubscriptionId &&
        existing.billingCycleKey === params.billingCycleKey &&
        existing.plan === params.targetPlan &&
        existing.status === 'active';

      // Ensure fresh usage record exists ONLY for the new cycle key without double-resetting same cycle
      await UsageModel.findOneAndUpdate(
        { userId: params.userId, billingPeriod: params.billingCycleKey },
        {
          $setOnInsert: {
            userId: params.userId,
            totalWordsUsed: 0,
            requestCount: 0,
            billingPeriod: params.billingCycleKey,
          },
        },
        { upsert: true, ...sessionOpt },
      );

      const updatedSub = await SubscriptionModel.findOneAndUpdate(
        { _id: params.subscriptionDocId },
        {
          $set: {
            plan: params.targetPlan,
            status: 'active',
            monthlyWordLimit: params.wordLimit,
            razorpaySubscriptionId: params.razorpaySubscriptionId,
            razorpayPlanId: params.razorpayPlanId,
            ...(params.razorpayCustomerId ? { razorpayCustomerId: params.razorpayCustomerId } : {}),
            ...(isSameActiveCycle
              ? { currentPeriodEnd: params.periodEnd }
              : {
                  currentPeriodStart: params.periodStart,
                  currentPeriodEnd: params.periodEnd,
                  billingCycleKey: params.billingCycleKey,
                }),
            cancelAtCycleEnd: false,
            cancelledAt: null,
            pendingPlan: null,
            pendingRazorpaySubscriptionId: null,
            ...(params.lastPaymentId ? { lastPaymentId: params.lastPaymentId } : {}),
            lastEventAt: new Date(),
          },
        },
        { returnDocument: 'after', ...sessionOpt },
      );

      await UserModel.updateOne(
        { _id: params.userId },
        { $set: { plan: params.targetPlan } },
        sessionOpt,
      );

      if (!updatedSub) {
        throw new AppError('Failed to update subscription record', 500, 'SUBSCRIPTION_UPDATE_ERROR');
      }

      return toSubscriptionDto(updatedSub);
    },

    async updateSubscriptionLifecycle(params, session) {
      const sessionOpt = session ? { session } : {};
      const updatedSub = await SubscriptionModel.findOneAndUpdate(
        { _id: params.subscriptionDocId },
        { $set: { ...params.updateFields, lastEventAt: new Date() } },
        { returnDocument: 'after', ...sessionOpt },
      );

      if (params.revertUserToFree) {
        await UserModel.updateOne(
          { _id: params.userId },
          { $set: { plan: 'free' } },
          sessionOpt,
        );
      }

      if (!updatedSub) {
        throw new AppError('Failed to update subscription lifecycle', 500, 'SUBSCRIPTION_UPDATE_ERROR');
      }

      return toSubscriptionDto(updatedSub);
    },

    async claimWebhookEvent(params) {
      try {
        await WebhookEventModel.create({
          provider: 'razorpay',
          eventKey: params.eventKey,
          eventType: params.eventType,
          razorpaySubscriptionId: params.razorpaySubscriptionId,
          razorpayPaymentId: params.razorpayPaymentId,
          payloadCreatedAt: params.payloadCreatedAt,
          status: 'processing',
        });
        return { claimed: true };
      } catch (error) {
        if (!isDuplicateKeyError(error)) {
          throw error;
        }
        const existing = await WebhookEventModel.findOne({
          provider: 'razorpay',
          eventKey: params.eventKey,
        });
        if (existing && existing.status === 'failed') {
          const reclaimed = await WebhookEventModel.findOneAndUpdate(
            { provider: 'razorpay', eventKey: params.eventKey, status: 'failed' },
            { $set: { status: 'processing' } },
            { returnDocument: 'after' },
          );
          if (reclaimed) {
            return { claimed: true };
          }
        }
        return { claimed: false, existingStatus: existing?.status ?? 'processed' };
      }
    },

    async finalizeWebhookEvent(eventKey, status) {
      await WebhookEventModel.updateOne(
        { provider: 'razorpay', eventKey },
        { $set: { status, processedAt: new Date() } },
      );
    },
  };
}

export interface BillingServiceDependencies {
  readonly config: BillingRuntimeConfig;
  readonly getGateway: () => RazorpayGatewayClient;
  readonly store: BillingStoreAdapter;
  readonly verifyPaymentSignature: typeof verifyRazorpayPaymentSignature;
  readonly verifyWebhookSignature: typeof verifyRazorpayWebhookSignature;
}

export function createBillingService(overrides?: Partial<BillingServiceDependencies>) {
  const defaultConfig: BillingRuntimeConfig = env.razorpay;
  const deps: BillingServiceDependencies = {
    config: overrides?.config ?? defaultConfig,
    getGateway:
      overrides?.getGateway ??
      (() =>
        getRazorpayGatewayClient({
          keyId: (overrides?.config ?? defaultConfig).keyId,
          keySecret: (overrides?.config ?? defaultConfig).keySecret,
        })),
    store: overrides?.store ?? createMongooseBillingStore(),
    verifyPaymentSignature: overrides?.verifyPaymentSignature ?? verifyRazorpayPaymentSignature,
    verifyWebhookSignature: overrides?.verifyWebhookSignature ?? verifyRazorpayWebhookSignature,
  };

  function getPlansCatalog(): BillingPlanDto[] {
    return getBillingPlanCatalog(deps.config);
  }

  async function getBillingStatus(authContext: AuthenticatedContext): Promise<BillingStatusDto> {
    const { userDoc, subscription } = await deps.store.ensureUser(authContext);
    const payments = await deps.store.listPaymentsForUser(userDoc._id, 10);

    return {
      subscription: toSubscriptionDto(subscription),
      payments,
      paymentsConfigured: deps.config.configured,
    };
  }

  async function createSubscriptionCheckout(
    authContext: AuthenticatedContext,
    requestedPlan: PlanId,
    billingInterval: BillingInterval = 'monthly',
  ): Promise<BillingCheckoutDto> {
    if (!isPaidPlanId(requestedPlan)) {
      throw new AppError(
        'Only Pro and Premium plans require Razorpay checkout.',
        400,
        'INVALID_PLAN',
      );
    }

    const planConfig = resolveConfiguredPaidPlan(requestedPlan, deps.config, billingInterval);
    if (!deps.config.configured || !deps.config.keyId || !planConfig.razorpayPlanId) {
      throw new AppError(
        `Razorpay checkout for the ${planConfig.name} (${billingInterval}) plan is not configured on the server yet.`,
        503,
        'PAYMENTS_NOT_CONFIGURED',
      );
    }

    const { userDoc, subscription } = await deps.store.ensureUser(authContext);

    const periodEndMs = subscription.currentPeriodEnd
      ? new Date(subscription.currentPeriodEnd).getTime()
      : null;
    const isCurrentlyActiveCycle =
      subscription.status === 'active' && (periodEndMs === null || periodEndMs > Date.now());

    if (userDoc.plan === requestedPlan && isCurrentlyActiveCycle) {
      throw new AppError(
        `You already have an active ${planConfig.name} subscription for the current billing cycle.`,
        409,
        'ALREADY_SUBSCRIBED',
      );
    }

    if (
      userDoc.plan !== 'free' &&
      isCurrentlyActiveCycle &&
      !subscription.cancelAtCycleEnd &&
      PLAN_TIER_RANK[requestedPlan] < PLAN_TIER_RANK[userDoc.plan]
    ) {
      throw new AppError(
        'Cannot downgrade to a lower tier mid-cycle while your current subscription is active. Cancel auto-renewal first and switch after the current cycle ends.',
        409,
        'PLAN_DOWNGRADE_REQUIRES_CYCLE_END',
      );
    }

    const gateway = deps.getGateway();

    // Server-side verification of Razorpay Plan amount & currency
    const remotePlan = await gateway.plans.fetch(planConfig.razorpayPlanId);
    const remoteAmount = Number(remotePlan.item?.amount);
    const remoteCurrency = String(remotePlan.item?.currency ?? '').toUpperCase();

    if (
      !Number.isFinite(remoteAmount) ||
      remoteAmount !== planConfig.pricePaise ||
      remoteCurrency !== planConfig.currency
    ) {
      logger.error('Razorpay plan pricing mismatch detected', {
        plan: requestedPlan,
        expectedPaise: planConfig.pricePaise,
        expectedCurrency: planConfig.currency,
        remoteAmount,
        remoteCurrency,
      });
      throw new AppError(
        'Configured Razorpay plan pricing does not match server plan settings.',
        503,
        'PLAN_PRICE_MISMATCH',
      );
    }

    const rzpSubscription = await gateway.subscriptions.create({
      plan_id: planConfig.razorpayPlanId,
      total_count: deps.config.totalCount,
      customer_notify: 1,
      notes: {
        clerkUserId: authContext.clerkUserId,
        internalUserId: userDoc._id.toString(),
        targetPlan: requestedPlan,
        billingInterval,
        expectedAmountPaise: String(planConfig.pricePaise),
        currency: planConfig.currency,
      },
    });

    await deps.store.runInTransaction(async (session) => {
      await deps.store.setPendingCheckout(
        {
          subscriptionId: subscription._id,
          pendingPlan: requestedPlan,
          pendingRazorpaySubscriptionId: rzpSubscription.id,
        },
        session,
      );

      await deps.store.recordPayment(
        {
          userId: userDoc._id,
          clerkUserId: authContext.clerkUserId,
          plan: requestedPlan,
          razorpaySubscriptionId: rzpSubscription.id,
          razorpayPlanId: planConfig.razorpayPlanId!,
          amountPaise: planConfig.pricePaise,
          currency: planConfig.currency,
          status: 'created',
          signatureVerified: false,
        },
        session,
      );
    });

    return {
      keyId: deps.config.keyId,
      subscriptionId: rzpSubscription.id,
      plan: planConfig.id,
      planName: planConfig.name,
      billingInterval: planConfig.billingInterval,
      amountPaise: planConfig.pricePaise,
      currency: planConfig.currency,
      wordLimit: planConfig.wordLimit,
      customerPrefill: {
        name: userDoc.name,
        email: userDoc.email,
      },
    };
  }

  async function verifyPayment(
    authContext: AuthenticatedContext,
    input: VerifyPaymentInput,
  ): Promise<BillingVerificationResultDto> {
    if (!deps.config.configured || !deps.config.keySecret) {
      throw new AppError(
        'Razorpay payment verification is not configured on the server.',
        503,
        'PAYMENTS_NOT_CONFIGURED',
      );
    }

    const { userDoc, subscription } = await deps.store.ensureUser(authContext);
    const gateway = deps.getGateway();

    const locallyOwned =
      subscription.pendingRazorpaySubscriptionId === input.razorpaySubscriptionId ||
      subscription.razorpaySubscriptionId === input.razorpaySubscriptionId ||
      Boolean(
        await deps.store.findPaymentBySubscriptionAndClerk(
          authContext.clerkUserId,
          input.razorpaySubscriptionId,
        ),
      );

    if (!locallyOwned) {
      throw new AppError(
        'Subscription does not belong to the authenticated account.',
        403,
        'SUBSCRIPTION_OWNERSHIP_MISMATCH',
      );
    }

    const signatureValid = deps.verifyPaymentSignature({
      paymentId: input.razorpayPaymentId,
      subscriptionId: input.razorpaySubscriptionId,
      signature: input.razorpaySignature,
      keySecret: deps.config.keySecret,
    });

    if (!signatureValid) {
      logger.warn('Rejected invalid Razorpay payment signature', {
        clerkUserId: authContext.clerkUserId,
        subscriptionId: input.razorpaySubscriptionId,
      });
      throw new AppError(
        'Payment signature verification failed. No subscription changes were applied.',
        400,
        'INVALID_PAYMENT_SIGNATURE',
      );
    }

    const [remoteSub, remotePayment] = await Promise.all([
      gateway.subscriptions.fetch(input.razorpaySubscriptionId),
      gateway.payments.fetch(input.razorpayPaymentId),
    ]);

    const noteClerkUserId =
      typeof remoteSub.notes?.clerkUserId === 'string' ? remoteSub.notes.clerkUserId : null;
    if (noteClerkUserId && noteClerkUserId !== authContext.clerkUserId) {
      throw new AppError(
        'Verified subscription notes do not match the authenticated account.',
        403,
        'SUBSCRIPTION_OWNERSHIP_MISMATCH',
      );
    }

    if (
      remotePayment.subscription_id &&
      remotePayment.subscription_id !== input.razorpaySubscriptionId
    ) {
      throw new AppError(
        'Payment does not correspond to the verified subscription.',
        400,
        'PAYMENT_SUBSCRIPTION_MISMATCH',
      );
    }

    const planConfig = resolvePaidPlanByRazorpayPlanId(remoteSub.plan_id, deps.config);
    if (!planConfig) {
      throw new AppError(
        'Razorpay subscription references an unrecognized or unconfigured plan.',
        400,
        'INVALID_PLAN',
      );
    }

    const paymentAmount = Number(remotePayment.amount);
    const paymentCurrency = String(remotePayment.currency ?? '').toUpperCase();
    if (
      !Number.isFinite(paymentAmount) ||
      paymentAmount !== planConfig.pricePaise ||
      paymentCurrency !== planConfig.currency
    ) {
      await deps.store.recordPayment({
        userId: userDoc._id,
        clerkUserId: authContext.clerkUserId,
        plan: planConfig.id,
        razorpaySubscriptionId: remoteSub.id,
        razorpayPlanId: remoteSub.plan_id,
        razorpayPaymentId: remotePayment.id,
        razorpayOrderId: remotePayment.order_id ?? null,
        razorpayInvoiceId: remotePayment.invoice_id ?? null,
        amountPaise: Number.isFinite(paymentAmount) ? paymentAmount : 0,
        currency: paymentCurrency || planConfig.currency,
        status: 'failed',
        signatureVerified: true,
        failureReason: 'Payment amount or currency mismatch against server plan',
      });

      throw new AppError(
        'Verified payment amount or currency does not match the selected plan.',
        400,
        'PAYMENT_AMOUNT_MISMATCH',
      );
    }

    const { periodStart, periodEnd, billingCycleKeyPrefix } = buildCycleDates(
      remoteSub.current_start,
      remoteSub.current_end,
    );
    const billingCycleKey = `rzp_${remoteSub.id}_${billingCycleKeyPrefix}`;

    if (remotePayment.status === 'failed') {
      await deps.store.recordPayment({
        userId: userDoc._id,
        clerkUserId: authContext.clerkUserId,
        plan: planConfig.id,
        razorpaySubscriptionId: remoteSub.id,
        razorpayPlanId: remoteSub.plan_id,
        razorpayPaymentId: remotePayment.id,
        razorpayOrderId: remotePayment.order_id ?? null,
        razorpayInvoiceId: remotePayment.invoice_id ?? null,
        amountPaise: paymentAmount,
        currency: paymentCurrency,
        status: 'failed',
        signatureVerified: true,
        failureReason: 'Payment failed during gateway authorization',
      });

      throw new AppError(
        'Your payment failed at the payment gateway. No credits were granted.',
        402,
        'PAYMENT_FAILED',
      );
    }

    const isCapturedOrActivated =
      remotePayment.status === 'captured' ||
      (remotePayment.status === 'authorized' && remoteSub.status === 'active');

    if (!isCapturedOrActivated) {
      await deps.store.recordPayment({
        userId: userDoc._id,
        clerkUserId: authContext.clerkUserId,
        plan: planConfig.id,
        razorpaySubscriptionId: remoteSub.id,
        razorpayPlanId: remoteSub.plan_id,
        razorpayPaymentId: remotePayment.id,
        razorpayOrderId: remotePayment.order_id ?? null,
        razorpayInvoiceId: remotePayment.invoice_id ?? null,
        amountPaise: paymentAmount,
        currency: paymentCurrency,
        status: 'pending',
        signatureVerified: true,
      });

      return {
        verificationStatus: 'pending',
        plan: userDoc.plan,
        wordLimit:
          userDoc.plan === 'free'
            ? userDoc.freeWordLimit
            : subscription.monthlyWordLimit || SUBSCRIPTION_PLANS[userDoc.plan].wordLimit,
        subscription: toSubscriptionDto(subscription),
        message:
          'Payment signature is verified and awaiting capture confirmation from Razorpay.',
      };
    }

    // Safely cancel any active older Razorpay subscription BEFORE switching local records
    await cancelSupersededSubscriptionIdempotently(gateway, subscription, remoteSub.id);

    const updatedSubscription = await deps.store.runInTransaction(async (session) => {
      const subDto = await deps.store.activateOrRenewCycle(
        {
          userId: userDoc._id,
          subscriptionDocId: subscription._id,
          targetPlan: planConfig.id,
          wordLimit: planConfig.wordLimit,
          razorpaySubscriptionId: remoteSub.id,
          razorpayPlanId: remoteSub.plan_id,
          razorpayCustomerId: remoteSub.customer_id ?? null,
          lastPaymentId: remotePayment.id,
          periodStart,
          periodEnd,
          billingCycleKey,
        },
        session,
      );

      await deps.store.recordPayment(
        {
          userId: userDoc._id,
          clerkUserId: authContext.clerkUserId,
          plan: planConfig.id,
          razorpaySubscriptionId: remoteSub.id,
          razorpayPlanId: remoteSub.plan_id,
          razorpayPaymentId: remotePayment.id,
          razorpayOrderId: remotePayment.order_id ?? null,
          razorpayInvoiceId: remotePayment.invoice_id ?? null,
          amountPaise: paymentAmount,
          currency: paymentCurrency,
          status: 'captured',
          signatureVerified: true,
          billingCycleStart: periodStart,
          billingCycleEnd: periodEnd,
        },
        session,
      );

      return subDto;
    });

    return {
      verificationStatus: 'active',
      plan: planConfig.id,
      wordLimit: planConfig.wordLimit,
      subscription: updatedSubscription,
      message: `${planConfig.name} subscription is active (${planConfig.wordLimit.toLocaleString()} words/month).`,
    };
  }

  async function cancelSubscription(
    authContext: AuthenticatedContext,
    options: { cancelAtCycleEnd: boolean },
  ): Promise<SubscriptionSummaryDto> {
    if (!deps.config.configured) {
      throw new AppError(
        'Razorpay payment gateway is not configured on the server.',
        503,
        'PAYMENTS_NOT_CONFIGURED',
      );
    }

    const { userDoc, subscription } = await deps.store.ensureUser(authContext);
    if (!subscription.razorpaySubscriptionId || subscription.plan === 'free') {
      throw new AppError(
        'You do not have an active paid Razorpay subscription to cancel.',
        400,
        'NO_ACTIVE_SUBSCRIPTION',
      );
    }

    if (subscription.status === 'cancelled' && !options.cancelAtCycleEnd) {
      return deps.store.runInTransaction(async (session) =>
        deps.store.updateSubscriptionLifecycle(
          {
            userId: userDoc._id,
            subscriptionDocId: subscription._id,
            revertUserToFree: true,
            updateFields: {
              plan: 'free',
              status: 'cancelled',
              monthlyWordLimit: 0,
              cancelAtCycleEnd: false,
              currentPeriodEnd: new Date(),
              cancelledAt: subscription.cancelledAt ?? new Date(),
              billingCycleKey: null,
            },
          },
          session,
        ),
      );
    }

    const gateway = deps.getGateway();
    const cancelledRemote = await gateway.subscriptions.cancel(
      subscription.razorpaySubscriptionId,
      options.cancelAtCycleEnd,
    );

    const now = new Date();
    const { periodEnd: computedCycleEnd } = buildCycleDates(
      cancelledRemote.current_start,
      cancelledRemote.current_end,
      subscription.currentPeriodStart,
    );
    const periodEnd =
      cancelledRemote.current_end && cancelledRemote.current_end > 0
        ? new Date(cancelledRemote.current_end * 1000)
        : subscription.currentPeriodEnd ?? computedCycleEnd;

    const keepUntilCycleEnd = options.cancelAtCycleEnd && periodEnd.getTime() > now.getTime();

    return deps.store.runInTransaction(async (session) =>
      deps.store.updateSubscriptionLifecycle(
        {
          userId: userDoc._id,
          subscriptionDocId: subscription._id,
          revertUserToFree: !keepUntilCycleEnd,
          updateFields: keepUntilCycleEnd
            ? {
                status: 'cancelled',
                cancelAtCycleEnd: true,
                cancelledAt: now,
                currentPeriodEnd: periodEnd,
              }
            : {
                plan: 'free',
                status: 'cancelled',
                monthlyWordLimit: 0,
                cancelAtCycleEnd: false,
                cancelledAt: now,
                currentPeriodEnd: now,
                billingCycleKey: null,
              },
        },
        session,
      ),
    );
  }

  async function processWebhook(input: WebhookInput): Promise<WebhookProcessResult> {
    if (!deps.config.webhookConfigured || !deps.config.webhookSecret) {
      throw new AppError(
        'Razorpay webhook secret is not configured on the server.',
        503,
        'PAYMENTS_NOT_CONFIGURED',
      );
    }

    const signatureValid = deps.verifyWebhookSignature({
      rawBody: input.rawBody,
      signature: input.signature,
      webhookSecret: deps.config.webhookSecret,
    });

    if (!signatureValid) {
      logger.warn('Rejected invalid Razorpay webhook signature');
      throw new AppError('Invalid Razorpay webhook signature', 401, 'INVALID_WEBHOOK_SIGNATURE');
    }

    let parsed: RazorpayWebhookPayload;
    try {
      const rawStr = Buffer.isBuffer(input.rawBody)
        ? input.rawBody.toString('utf8')
        : input.rawBody;
      parsed = JSON.parse(rawStr) as RazorpayWebhookPayload;
    } catch {
      throw new AppError('Malformed Razorpay webhook JSON payload', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const eventType = typeof parsed.event === 'string' ? parsed.event.trim() : '';
    if (!eventType) {
      throw new AppError('Webhook event type is missing', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const subEntity = parsed.payload?.subscription?.entity;
    const paymentEntity = parsed.payload?.payment?.entity;
    const invoiceEntity = parsed.payload?.invoice?.entity;

    const rzpSubscriptionId =
      subEntity?.id ?? paymentEntity?.subscription_id ?? invoiceEntity?.subscription_id ?? null;
    const rzpPaymentId = paymentEntity?.id ?? null;

    const eventKey =
      input.eventIdHeader && input.eventIdHeader.trim().length > 0
        ? input.eventIdHeader.trim()
        : crypto
            .createHash('sha256')
            .update(
              `${eventType}:${rzpSubscriptionId ?? ''}:${rzpPaymentId ?? ''}:${invoiceEntity?.id ?? ''}:${parsed.created_at ?? ''}`,
            )
            .digest('hex');

    const claim = await deps.store.claimWebhookEvent({
      eventKey,
      eventType,
      razorpaySubscriptionId: rzpSubscriptionId,
      razorpayPaymentId: rzpPaymentId,
      payloadCreatedAt: typeof parsed.created_at === 'number' ? parsed.created_at : null,
    });

    if (!claim.claimed) {
      return {
        received: true,
        deduplicated: true,
        eventType,
        status: 'deduplicated',
      };
    }

    try {
      let targetSub = rzpSubscriptionId
        ? await deps.store.findSubscriptionByRazorpayId(rzpSubscriptionId)
        : null;
      let targetUser: UserDocument | null = null;

      if (targetSub) {
        targetUser = await deps.store.findUserById(targetSub.userId);
      } else {
        const noteClerkId =
          typeof subEntity?.notes?.clerkUserId === 'string'
            ? subEntity.notes.clerkUserId.trim()
            : '';
        if (noteClerkId) {
          targetUser = await deps.store.findUserByClerkId(noteClerkId);
          if (targetUser) {
            targetSub = await deps.store.findSubscriptionByUserId(targetUser._id);
          }
        }
      }

      if (!targetSub || !targetUser) {
        await deps.store.finalizeWebhookEvent(eventKey, 'ignored');
        return {
          received: true,
          deduplicated: false,
          eventType,
          status: 'ignored',
        };
      }

      const planConfig = resolvePaidPlanByRazorpayPlanId(
        subEntity?.plan_id ?? targetSub.razorpayPlanId,
        deps.config,
      );

      if (
        (eventType === 'subscription.activated' || eventType === 'subscription.charged') &&
        planConfig
      ) {
        const paymentAmount = paymentEntity ? Number(paymentEntity.amount) : null;
        const paymentCurrency = paymentEntity
          ? String(paymentEntity.currency ?? '').toUpperCase()
          : null;

        if (
          paymentEntity &&
          (paymentEntity.status === 'failed' ||
            paymentAmount !== planConfig.pricePaise ||
            paymentCurrency !== planConfig.currency)
        ) {
          await deps.store.recordPayment({
            userId: targetUser._id,
            clerkUserId: targetUser.clerkUserId,
            plan: planConfig.id,
            razorpaySubscriptionId: rzpSubscriptionId ?? targetSub.razorpaySubscriptionId ?? '',
            razorpayPlanId: planConfig.razorpayPlanId ?? '',
            razorpayPaymentId: paymentEntity.id ?? null,
            razorpayOrderId: paymentEntity.order_id ?? null,
            razorpayInvoiceId: paymentEntity.invoice_id ?? invoiceEntity?.id ?? null,
            amountPaise: Number.isFinite(paymentAmount) ? Number(paymentAmount) : 0,
            currency: paymentCurrency || planConfig.currency,
            status: 'failed',
            signatureVerified: true,
            failureReason: 'Webhook payment failed or mismatched server plan pricing',
          });

          await deps.store.finalizeWebhookEvent(eventKey, 'processed');
          return { received: true, deduplicated: false, eventType, status: 'processed' };
        }

        const { periodStart, periodEnd, billingCycleKeyPrefix } = buildCycleDates(
          subEntity?.current_start,
          subEntity?.current_end,
        );
        const subId = rzpSubscriptionId ?? targetSub.razorpaySubscriptionId ?? '';
        const billingCycleKey = `rzp_${subId}_${billingCycleKeyPrefix}`;

        if (
          targetSub.razorpaySubscriptionId &&
          targetSub.razorpaySubscriptionId !== subId &&
          targetSub.plan !== 'free'
        ) {
          await cancelSupersededSubscriptionIdempotently(deps.getGateway(), targetSub, subId);
        }

        await deps.store.runInTransaction(async (session) => {
          await deps.store.activateOrRenewCycle(
            {
              userId: targetUser._id,
              subscriptionDocId: targetSub._id,
              targetPlan: planConfig.id,
              wordLimit: planConfig.wordLimit,
              razorpaySubscriptionId: subId,
              razorpayPlanId: planConfig.razorpayPlanId ?? '',
              razorpayCustomerId: subEntity?.customer_id ?? null,
              lastPaymentId: paymentEntity?.id ?? null,
              periodStart,
              periodEnd,
              billingCycleKey,
            },
            session,
          );

          if (paymentEntity?.id) {
            await deps.store.recordPayment(
              {
                userId: targetUser._id,
                clerkUserId: targetUser.clerkUserId,
                plan: planConfig.id,
                razorpaySubscriptionId: subId,
                razorpayPlanId: planConfig.razorpayPlanId ?? '',
                razorpayPaymentId: paymentEntity.id,
                razorpayOrderId: paymentEntity.order_id ?? null,
                razorpayInvoiceId: paymentEntity.invoice_id ?? invoiceEntity?.id ?? null,
                amountPaise: paymentAmount ?? planConfig.pricePaise,
                currency: paymentCurrency ?? planConfig.currency,
                status: 'captured',
                signatureVerified: true,
                billingCycleStart: periodStart,
                billingCycleEnd: periodEnd,
              },
              session,
            );
          }
        });

        await deps.store.finalizeWebhookEvent(eventKey, 'processed');
        return { received: true, deduplicated: false, eventType, status: 'processed' };
      }

      if (eventType === 'subscription.authenticated' && planConfig) {
        await deps.store.setPendingCheckout({
          subscriptionId: targetSub._id,
          pendingPlan: planConfig.id,
          pendingRazorpaySubscriptionId: rzpSubscriptionId ?? targetSub.pendingRazorpaySubscriptionId ?? '',
        });
        await deps.store.finalizeWebhookEvent(eventKey, 'processed');
        return { received: true, deduplicated: false, eventType, status: 'processed' };
      }

      if (
        eventType === 'payment.failed' ||
        eventType === 'subscription.pending' ||
        eventType === 'subscription.halted'
      ) {
        const isCurrentActiveSub =
          !rzpSubscriptionId ||
          !targetSub.razorpaySubscriptionId ||
          rzpSubscriptionId === targetSub.razorpaySubscriptionId;

        if (!isCurrentActiveSub && eventType !== 'payment.failed') {
          await deps.store.finalizeWebhookEvent(eventKey, 'ignored');
          return { received: true, deduplicated: false, eventType, status: 'ignored' };
        }

        const failedPlan: PaidPlanId =
          planConfig?.id ??
          (isPaidPlanId(targetSub.pendingPlan)
            ? targetSub.pendingPlan
            : isPaidPlanId(targetSub.plan)
              ? targetSub.plan
              : 'pro');

        await deps.store.runInTransaction(async (session) => {
          if (paymentEntity?.id) {
            const amt = Number(paymentEntity.amount);
            await deps.store.recordPayment(
              {
                userId: targetUser._id,
                clerkUserId: targetUser.clerkUserId,
                plan: failedPlan,
                razorpaySubscriptionId: rzpSubscriptionId ?? targetSub.razorpaySubscriptionId ?? '',
                razorpayPlanId: planConfig?.razorpayPlanId ?? targetSub.razorpayPlanId ?? '',
                razorpayPaymentId: paymentEntity.id,
                razorpayOrderId: paymentEntity.order_id ?? null,
                razorpayInvoiceId: paymentEntity.invoice_id ?? invoiceEntity?.id ?? null,
                amountPaise: Number.isFinite(amt) ? amt : 0,
                currency: String(paymentEntity.currency ?? deps.config.currency).toUpperCase(),
                status: 'failed',
                signatureVerified: true,
                failureReason:
                  paymentEntity.error_description ||
                  paymentEntity.error_reason ||
                  'Payment failure reported by Razorpay webhook',
              },
              session,
            );
          }

          if (isCurrentActiveSub && eventType === 'subscription.halted' && targetSub.plan !== 'free') {
            await deps.store.updateSubscriptionLifecycle(
              {
                userId: targetUser._id,
                subscriptionDocId: targetSub._id,
                revertUserToFree: false,
                updateFields: { status: 'past_due' },
              },
              session,
            );
          } else if (
            isCurrentActiveSub &&
            eventType === 'subscription.pending' &&
            targetSub.plan !== 'free'
          ) {
            await deps.store.updateSubscriptionLifecycle(
              {
                userId: targetUser._id,
                subscriptionDocId: targetSub._id,
                revertUserToFree: false,
                updateFields: { status: 'pending' },
              },
              session,
            );
          }
        });

        await deps.store.finalizeWebhookEvent(eventKey, 'processed');
        return { received: true, deduplicated: false, eventType, status: 'processed' };
      }

      if (eventType === 'subscription.cancelled') {
        if (
          rzpSubscriptionId &&
          targetSub.razorpaySubscriptionId &&
          rzpSubscriptionId !== targetSub.razorpaySubscriptionId
        ) {
          await deps.store.finalizeWebhookEvent(eventKey, 'ignored');
          return { received: true, deduplicated: false, eventType, status: 'ignored' };
        }

        const now = new Date();
        const { periodEnd } = buildCycleDates(
          subEntity?.current_start,
          subEntity?.current_end,
          targetSub.currentPeriodStart,
        );
        const endedAt =
          typeof subEntity?.ended_at === 'number' && subEntity.ended_at > 0
            ? new Date(subEntity.ended_at * 1000)
            : null;
        const stillHasCycleAccess =
          (!endedAt || endedAt.getTime() > now.getTime()) &&
          periodEnd.getTime() > now.getTime() &&
          targetSub.plan !== 'free';

        await deps.store.runInTransaction(async (session) =>
          deps.store.updateSubscriptionLifecycle(
            {
              userId: targetUser._id,
              subscriptionDocId: targetSub._id,
              revertUserToFree: !stillHasCycleAccess,
              updateFields: stillHasCycleAccess
                ? {
                    status: 'cancelled',
                    cancelAtCycleEnd: true,
                    cancelledAt: now,
                    currentPeriodEnd: periodEnd,
                  }
                : {
                    plan: 'free',
                    status: 'cancelled',
                    monthlyWordLimit: 0,
                    cancelAtCycleEnd: false,
                    cancelledAt: endedAt ?? now,
                    currentPeriodEnd: endedAt ?? now,
                    billingCycleKey: null,
                  },
            },
            session,
          ),
        );

        await deps.store.finalizeWebhookEvent(eventKey, 'processed');
        return { received: true, deduplicated: false, eventType, status: 'processed' };
      }

      if (eventType === 'subscription.completed' || eventType === 'subscription.expired') {
        if (
          rzpSubscriptionId &&
          targetSub.razorpaySubscriptionId &&
          rzpSubscriptionId !== targetSub.razorpaySubscriptionId
        ) {
          await deps.store.finalizeWebhookEvent(eventKey, 'ignored');
          return { received: true, deduplicated: false, eventType, status: 'ignored' };
        }

        const endedAt =
          typeof subEntity?.ended_at === 'number' && subEntity.ended_at > 0
            ? new Date(subEntity.ended_at * 1000)
            : new Date();

        await deps.store.runInTransaction(async (session) =>
          deps.store.updateSubscriptionLifecycle(
            {
              userId: targetUser._id,
              subscriptionDocId: targetSub._id,
              revertUserToFree: true,
              updateFields: {
                plan: 'free',
                status: 'expired',
                monthlyWordLimit: 0,
                cancelAtCycleEnd: false,
                currentPeriodEnd: endedAt,
                pendingPlan: null,
                pendingRazorpaySubscriptionId: null,
                billingCycleKey: null,
              },
            },
            session,
          ),
        );

        await deps.store.finalizeWebhookEvent(eventKey, 'processed');
        return { received: true, deduplicated: false, eventType, status: 'processed' };
      }

      await deps.store.finalizeWebhookEvent(eventKey, 'ignored');
      return { received: true, deduplicated: false, eventType, status: 'ignored' };
    } catch (error) {
      await deps.store.finalizeWebhookEvent(eventKey, 'failed').catch(() => undefined);
      throw error;
    }
  }

  return {
    getPlansCatalog,
    getBillingStatus,
    createSubscriptionCheckout,
    verifyPayment,
    cancelSubscription,
    processWebhook,
  };
}

export const billingService = createBillingService();
