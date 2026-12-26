import crypto from 'node:crypto';
import type { OrderEntity, PaymentEntity, RefundEntity } from 'cashfree-pg';
import mongoose, { type ClientSession, type Types } from 'mongoose';
import { env, type CashfreeEnvironmentMode } from '../../config/env.js';
import {
  isBillingInterval,
  isPaidPlanId,
  SUBSCRIPTION_PLANS,
  type BillingInterval,
  type PaidPlanId,
  type PlanId,
} from '../../config/plans.js';
import {
  PaymentAuditLogModel,
  PaymentModel,
  SubscriptionModel,
  UsageModel,
  UserModel,
  WebhookEventModel,
  type IPayment,
  type IPaymentAuditLog,
  type ISubscription,
  type PaymentDocument,
  type PaymentRefundStatus,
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
  getCashfreeGatewayClient,
  verifyCashfreeWebhookSignature,
  type CashfreeGatewayClient,
} from './cashfree-client.js';
import {
  getBillingPlanCatalog,
  majorAmountToPaise,
  resolveConfiguredPaidPlan,
  type CashfreeRuntimeEnvConfig,
} from './plan-catalog.js';
import {
  addUtcBillingMonths,
  resolveActiveSubscriptionEntitlement,
} from './subscription-entitlement.js';

export interface BillingRuntimeConfig extends CashfreeRuntimeEnvConfig {
  readonly environment: CashfreeEnvironmentMode;
  readonly clientId: string | undefined;
  readonly clientSecret: string | undefined;
  readonly apiVersion: string;
  readonly webhookSecret: string | undefined;
  readonly webhookToleranceSeconds: number;
  readonly webhookConfigured: boolean;
  readonly fallbackCustomerPhone: string;
  readonly appBaseUrl: string;
  readonly environmentError?: string | undefined;
}

export interface VerifyPaymentInput {
  readonly orderId: string;
}

export interface WebhookInput {
  readonly rawBody: Buffer | string;
  readonly timestamp: string;
  readonly signature: string;
  readonly idempotencyKeyHeader?: string;
}

export interface WebhookProcessResult {
  readonly received: true;
  readonly deduplicated: boolean;
  readonly eventType: string;
  readonly status: 'processed' | 'ignored' | 'deduplicated';
}

interface CashfreeWebhookPayload {
  type?: string;
  event_time?: string;
  data?: {
    order?: {
      order_id?: string | null;
      cf_order_id?: string | number | null;
      order_amount?: number | string | null;
      order_currency?: string | null;
      order_status?: string | null;
      order_tags?: Record<string, string> | null;
    };
    payment?: {
      cf_payment_id?: string | number | null;
      payment_status?: string | null;
      payment_amount?: number | string | null;
      payment_currency?: string | null;
      payment_message?: string | null;
      payment_time?: string | null;
      bank_reference?: string | null;
      payment_group?: string | null;
    };
    customer_details?: {
      customer_id?: string | null;
      customer_email?: string | null;
      customer_name?: string | null;
    };
    error_details?: {
      error_code?: string | null;
      error_description?: string | null;
      error_reason?: string | null;
    };
    refund?: {
      cf_refund_id?: string | number | null;
      cf_payment_id?: string | number | null;
      refund_id?: string | null;
      order_id?: string | null;
      refund_amount?: number | string | null;
      refund_currency?: string | null;
      refund_status?: string | null;
      status_description?: string | null;
      processed_at?: string | null;
    };
  };
}

export interface RecordOrderPaymentInput {
  readonly userId: Types.ObjectId;
  readonly clerkUserId: string;
  readonly customerEmail?: string | null;
  readonly plan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly mode: CashfreeEnvironmentMode;
  readonly receipt?: string | null;
  readonly cashfreeOrderId: string | null;
  readonly cashfreeCfOrderId?: string | null;
  readonly cashfreePaymentId?: string | null;
  readonly paymentSessionId?: string | null;
  readonly amountPaise: number;
  readonly currency: string;
  readonly status: IPayment['status'];
  readonly rawGatewayStatus?: string | null;
  readonly signatureVerified: boolean;
  readonly activationApplied?: boolean;
  readonly paidAt?: Date | null;
  readonly failureReason?: string | null;
  readonly refundStatus?: PaymentRefundStatus;
  readonly refundId?: string | null;
  readonly refundedAmountPaise?: number;
  readonly refundedAt?: Date | null;
  readonly lastWebhookEventId?: string | null;
  readonly billingCycleStart?: Date | null;
  readonly billingCycleEnd?: Date | null;
}

export interface ClaimAndActivateParams {
  readonly paymentDocId: Types.ObjectId;
  readonly subscriptionDocId: Types.ObjectId;
  readonly userId: Types.ObjectId;
  readonly clerkUserId: string;
  readonly targetPlan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly wordLimit: number;
  readonly cashfreeOrderId: string;
  readonly cashfreePaymentId: string;
  readonly rawGatewayStatus: string;
  readonly signatureVerified: boolean;
  readonly paidAt: Date;
  readonly now: Date;
  readonly lastWebhookEventId?: string | null;
  readonly actorRole: IPaymentAuditLog['actorRole'];
  readonly actorClerkUserId: string;
  readonly actorEmail?: string | null;
}

export interface BillingStoreAdapter {
  ensureUser(
    authContext: AuthenticatedContext,
  ): Promise<{ userDoc: UserDocument; subscription: SubscriptionDocument }>;
  findUserById(userId: Types.ObjectId): Promise<UserDocument | null>;
  findUserByClerkId(clerkUserId: string): Promise<UserDocument | null>;
  findSubscriptionByUserId(userId: Types.ObjectId): Promise<SubscriptionDocument | null>;
  findPaymentByOrderId(orderId: string): Promise<PaymentDocument | null>;
  findPaymentByPaymentId(paymentId: string): Promise<PaymentDocument | null>;
  listPaymentsForUser(userId: Types.ObjectId, limit: number): Promise<PaymentHistoryItemDto[]>;
  runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T>;
  createOrderPayment(entry: RecordOrderPaymentInput, session?: ClientSession): Promise<PaymentDocument>;
  updatePaymentRecord(
    paymentDocId: Types.ObjectId,
    updates: Partial<IPayment>,
    session?: ClientSession,
  ): Promise<PaymentDocument | null>;
  claimPaymentAndActivateSubscription(
    params: ClaimAndActivateParams,
    session?: ClientSession,
  ): Promise<{
    readonly activatedNow: boolean;
    readonly subscription: SubscriptionSummaryDto;
  }>;
  revokeSubscriptionForRefund(
    params: {
      readonly userId: Types.ObjectId;
      readonly subscriptionDocId: Types.ObjectId;
      readonly paymentDocId: Types.ObjectId;
      readonly refundId: string | null;
      readonly refundedAmountPaise: number;
      readonly refundStatus: PaymentRefundStatus;
      readonly isFullRefund: boolean;
      readonly refundedAt: Date;
      readonly webhookEventId: string | null;
    },
    session?: ClientSession,
  ): Promise<{ readonly subscriptionRevoked: boolean; readonly previousPlan: PlanId }>;
  appendAuditLog(
    entry: Omit<IPaymentAuditLog, 'createdAt'>,
    session?: ClientSession,
  ): Promise<void>;
  claimWebhookEvent(params: {
    eventKey: string;
    eventId: string | null;
    eventType: string;
    cashfreeOrderId: string | null;
    cashfreePaymentId: string | null;
    webhookTimestamp: string | null;
    payloadCreatedAt: number | null;
  }): Promise<{ claimed: boolean; existingStatus?: string }>;
  finalizeWebhookEvent(
    eventKey: string,
    status: 'processed' | 'ignored' | 'failed',
    errorReason?: string | null,
  ): Promise<void>;
}

const PLAN_TIER_RANK: Readonly<Record<PlanId, number>> = {
  free: 0,
  pro: 1,
  premium: 2,
};

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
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

function coerceIdString(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  return str.length > 0 ? str : null;
}

function sanitizeCashfreeCustomerId(clerkUserId: string): string {
  const sanitized = clerkUserId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return sanitized.length > 0 ? sanitized : 'humanize_customer';
}

function toPaymentHistoryDto(doc: IPayment & { _id: Types.ObjectId }): PaymentHistoryItemDto {
  return {
    id: doc._id.toString(),
    plan: doc.plan,
    billingInterval: doc.billingInterval ?? 'monthly',
    billingProvider: doc.billingProvider ?? 'cashfree',
    amountPaise: doc.amountPaise,
    currency: doc.currency,
    status: doc.status,
    signatureVerified: Boolean(doc.signatureVerified),
    cashfreeOrderId: doc.cashfreeOrderId ?? null,
    cashfreePaymentId: doc.cashfreePaymentId ?? null,
    failureReason: doc.failureReason ?? null,
    refundStatus: doc.refundStatus ?? 'none',
    refundedAmountPaise: doc.refundedAmountPaise ?? 0,
    paidAt: doc.paidAt ? doc.paidAt.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
  };
}

function computeNextPaidCycle(params: {
  existingSub: Pick<
    ISubscription,
    | 'plan'
    | 'status'
    | 'billingInterval'
    | 'currentPeriodStart'
    | 'currentPeriodEnd'
    | 'billingCycleKey'
  >;
  targetPlan: PaidPlanId;
  billingInterval: BillingInterval;
  orderId: string;
  now: Date;
}): {
  readonly actionKind: 'subscription_activated' | 'subscription_renewed' | 'subscription_upgraded';
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly billingCycleKey: string;
  readonly previousPlan: PlanId;
  readonly previousPeriodEnd: Date | null;
} {
  const { existingSub, targetPlan, billingInterval, orderId, now } = params;
  const monthsToAdd = billingInterval === 'yearly' ? 12 : 1;
  const previousPlan = existingSub.plan;
  const previousPeriodEnd = existingSub.currentPeriodEnd ?? null;

  const isActivePaid =
    existingSub.plan !== 'free' &&
    existingSub.status === 'active' &&
    Boolean(
      existingSub.currentPeriodEnd &&
        new Date(existingSub.currentPeriodEnd).getTime() > now.getTime(),
    );

  if (!isActivePaid) {
    const periodEnd = addUtcBillingMonths(now, monthsToAdd);
    return {
      actionKind: 'subscription_activated',
      periodStart: now,
      periodEnd,
      billingCycleKey: `cf_ord_${orderId}`,
      previousPlan,
      previousPeriodEnd,
    };
  }

  if (existingSub.plan === targetPlan) {
    const baseExpiry = new Date(existingSub.currentPeriodEnd!);
    const periodEnd = addUtcBillingMonths(baseExpiry, monthsToAdd);
    const sameInterval = (existingSub.billingInterval ?? 'monthly') === billingInterval;
    const preservedKey =
      sameInterval && existingSub.billingCycleKey
        ? existingSub.billingCycleKey
        : `cf_ord_${orderId}`;

    return {
      actionKind: 'subscription_renewed',
      periodStart: sameInterval ? new Date(existingSub.currentPeriodStart) : now,
      periodEnd,
      billingCycleKey: preservedKey,
      previousPlan,
      previousPeriodEnd,
    };
  }

  const periodEnd = addUtcBillingMonths(now, monthsToAdd);
  return {
    actionKind: 'subscription_upgraded',
    periodStart: now,
    periodEnd,
    billingCycleKey: `cf_ord_${orderId}`,
    previousPlan,
    previousPeriodEnd,
  };
}

function selectAuthoritativeCashfreePayment(payments: readonly PaymentEntity[]): PaymentEntity | null {
  if (payments.length === 0) return null;

  const success = payments.find(
    (p) => String(p.payment_status ?? '').toUpperCase() === 'SUCCESS',
  );
  if (success) return success;

  const pending = payments.find(
    (p) => String(p.payment_status ?? '').toUpperCase() === 'PENDING',
  );
  if (pending) return pending;

  // Sort latest completion/initiation timestamp first
  const sorted = [...payments].sort((a, b) => {
    const ta = Date.parse(a.payment_completion_time ?? a.payment_time ?? '') || 0;
    const tb = Date.parse(b.payment_completion_time ?? b.payment_time ?? '') || 0;
    return tb - ta;
  });

  return sorted[0] ?? null;
}

export function createMongooseBillingStore(
  identityResolver: ClerkIdentityResolver = defaultIdentityResolver,
): BillingStoreAdapter {
  return {
    async ensureUser(authContext) {
      const initialized = await ensureUserInitialized(authContext, identityResolver);
      return { userDoc: initialized.userDoc, subscription: initialized.subscriptionDoc };
    },

    findUserById(userId) {
      return UserModel.findById(userId);
    },

    findUserByClerkId(clerkUserId) {
      return UserModel.findOne({ clerkUserId });
    },

    findSubscriptionByUserId(userId) {
      return SubscriptionModel.findOne({ userId });
    },

    findPaymentByOrderId(orderId) {
      return PaymentModel.findOne({ cashfreeOrderId: orderId });
    },

    findPaymentByPaymentId(paymentId) {
      return PaymentModel.findOne({ cashfreePaymentId: paymentId });
    },

    async listPaymentsForUser(userId, limit) {
      const docs = await PaymentModel.find({ userId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();

      return docs.map((doc) => toPaymentHistoryDto(doc as IPayment & { _id: Types.ObjectId }));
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

    async createOrderPayment(entry, session) {
      const opts = session ? { session } : {};
      const [created] = await PaymentModel.create(
        [
          {
            userId: entry.userId,
            clerkUserId: entry.clerkUserId,
            customerEmail: entry.customerEmail ?? null,
            plan: entry.plan,
            billingInterval: entry.billingInterval,
            billingProvider: 'cashfree',
            mode: entry.mode,
            receipt: entry.receipt ?? null,
            cashfreeOrderId: entry.cashfreeOrderId,
            cashfreeCfOrderId: entry.cashfreeCfOrderId ?? null,
            cashfreePaymentId: entry.cashfreePaymentId ?? null,
            paymentSessionId: entry.paymentSessionId ?? null,
            amountPaise: entry.amountPaise,
            currency: entry.currency,
            status: entry.status,
            rawGatewayStatus: entry.rawGatewayStatus ?? null,
            signatureVerified: entry.signatureVerified,
            activationApplied: entry.activationApplied ?? false,
            paidAt: entry.paidAt ?? null,
            failureReason: entry.failureReason ?? null,
            refundStatus: entry.refundStatus ?? 'none',
            refundId: entry.refundId ?? null,
            refundedAmountPaise: entry.refundedAmountPaise ?? 0,
            refundedAt: entry.refundedAt ?? null,
            lastWebhookEventId: entry.lastWebhookEventId ?? null,
            billingCycleStart: entry.billingCycleStart ?? null,
            billingCycleEnd: entry.billingCycleEnd ?? null,
          },
        ],
        opts,
      );
      return created!;
    },

    async updatePaymentRecord(paymentDocId, updates, session) {
      return PaymentModel.findOneAndUpdate(
        { _id: paymentDocId },
        { $set: updates },
        { returnDocument: 'after', ...(session ? { session } : {}) },
      );
    },

    async claimPaymentAndActivateSubscription(params, session) {
      const sessionOpt = session ? { session } : {};

      // Atomically claim the un-applied payment so concurrent verify + webhook never activate twice
      const claimedPayment = await PaymentModel.findOneAndUpdate(
        { _id: params.paymentDocId, activationApplied: false },
        {
          $set: {
            activationApplied: true,
            status: 'captured',
            rawGatewayStatus: params.rawGatewayStatus,
            cashfreePaymentId: params.cashfreePaymentId,
            signatureVerified: params.signatureVerified,
            paidAt: params.paidAt,
            failureReason: null,
            ...(params.lastWebhookEventId ? { lastWebhookEventId: params.lastWebhookEventId } : {}),
          },
        },
        { returnDocument: 'after', ...sessionOpt },
      );

      const existingSub = await SubscriptionModel.findById(
        params.subscriptionDocId,
        null,
        sessionOpt,
      );
      if (!existingSub) {
        throw new AppError('Subscription record not found', 404, 'SUBSCRIPTION_NOT_FOUND');
      }

      if (!claimedPayment) {
        if (params.lastWebhookEventId) {
          await PaymentModel.updateOne(
            { _id: params.paymentDocId },
            { $set: { lastWebhookEventId: params.lastWebhookEventId } },
            sessionOpt,
          );
        }
        return {
          activatedNow: false,
          subscription: toSubscriptionDto(existingSub),
        };
      }

      const cycle = computeNextPaidCycle({
        existingSub,
        targetPlan: params.targetPlan,
        billingInterval: params.billingInterval,
        orderId: params.cashfreeOrderId,
        now: params.now,
      });

      const initialBucketKey = cycle.billingCycleKey.startsWith('cf_ord_')
        ? `${cycle.billingCycleKey}:m0`
        : cycle.billingCycleKey;

      await UsageModel.findOneAndUpdate(
        { userId: params.userId, billingPeriod: initialBucketKey },
        {
          $setOnInsert: {
            userId: params.userId,
            totalWordsUsed: 0,
            requestCount: 0,
            billingPeriod: initialBucketKey,
          },
        },
        { upsert: true, ...sessionOpt },
      );

      const [updatedSub] = await Promise.all([
        SubscriptionModel.findOneAndUpdate(
          { _id: params.subscriptionDocId },
          {
            $set: {
              plan: params.targetPlan,
              status: 'active',
              billingInterval: params.billingInterval,
              paymentSource: 'cashfree',
              monthlyWordLimit: params.wordLimit,
              currentPeriodStart: cycle.periodStart,
              currentPeriodEnd: cycle.periodEnd,
              billingCycleKey: cycle.billingCycleKey,
              lastOrderId: params.cashfreeOrderId,
              lastPaymentId: params.cashfreePaymentId,
              lastEventAt: params.now,
              cancelAtCycleEnd: false,
              cancelledAt: null,
              pendingPlan: null,
            },
          },
          { returnDocument: 'after', ...sessionOpt },
        ),
        UserModel.updateOne(
          { _id: params.userId },
          { $set: { plan: params.targetPlan } },
          sessionOpt,
        ),
        PaymentModel.updateOne(
          { _id: params.paymentDocId },
          {
            $set: {
              billingCycleStart: cycle.periodStart,
              billingCycleEnd: cycle.periodEnd,
            },
          },
          sessionOpt,
        ),
      ]);

      if (!updatedSub) {
        throw new AppError('Failed to update subscription record', 500, 'SUBSCRIPTION_UPDATE_ERROR');
      }

      await PaymentAuditLogModel.create(
        [
          {
            action: cycle.actionKind,
            paymentId: claimedPayment._id,
            userId: params.userId,
            clerkUserId: params.clerkUserId,
            actorClerkUserId: params.actorClerkUserId,
            actorRole: params.actorRole,
            actorEmail: params.actorEmail ?? claimedPayment.customerEmail ?? null,
            plan: params.targetPlan,
            billingInterval: params.billingInterval,
            amountPaise: claimedPayment.amountPaise,
            cashfreeOrderId: params.cashfreeOrderId,
            cashfreePaymentId: params.cashfreePaymentId,
            webhookEventId: params.lastWebhookEventId ?? null,
            previousPlan: cycle.previousPlan,
            previousPeriodEnd: cycle.previousPeriodEnd,
            newPeriodStart: cycle.periodStart,
            newPeriodEnd: cycle.periodEnd,
            reason: `Cashfree payment verified (${params.actorRole})`,
          },
        ],
        sessionOpt,
      );

      return {
        activatedNow: true,
        subscription: toSubscriptionDto(updatedSub),
      };
    },

    async revokeSubscriptionForRefund(params, session) {
      const sessionOpt = session ? { session } : {};
      await PaymentModel.updateOne(
        { _id: params.paymentDocId },
        {
          $set: {
            ...(params.isFullRefund ? { status: 'refunded' } : {}),
            refundStatus: params.refundStatus,
            refundId: params.refundId,
            refundedAmountPaise: params.refundedAmountPaise,
            refundedAt: params.refundedAt,
            ...(params.webhookEventId ? { lastWebhookEventId: params.webhookEventId } : {}),
          },
        },
        sessionOpt,
      );

      const sub = await SubscriptionModel.findById(params.subscriptionDocId, null, sessionOpt);
      const previousPlan: PlanId = sub?.plan ?? 'free';
      const targetPaymentDoc = await PaymentModel.findById(
        params.paymentDocId,
        'cashfreeOrderId cashfreePaymentId',
        sessionOpt,
      );

      if (
        !params.isFullRefund ||
        !sub ||
        sub.plan === 'free' ||
        (sub.lastOrderId && targetPaymentDoc?.cashfreeOrderId !== sub.lastOrderId)
      ) {
        return { subscriptionRevoked: false, previousPlan };
      }

      await Promise.all([
        SubscriptionModel.updateOne(
          { _id: params.subscriptionDocId },
          {
            $set: {
              plan: 'free',
              status: 'cancelled',
              billingInterval: null,
              monthlyWordLimit: 0,
              cancelAtCycleEnd: false,
              cancelledAt: params.refundedAt,
              currentPeriodEnd: params.refundedAt,
              billingCycleKey: null,
              lastEventAt: params.refundedAt,
            },
          },
          sessionOpt,
        ),
        UserModel.updateOne(
          { _id: params.userId },
          { $set: { plan: 'free' } },
          sessionOpt,
        ),
      ]);

      return { subscriptionRevoked: true, previousPlan };
    },

    async appendAuditLog(entry, session) {
      await PaymentAuditLogModel.create([entry], session ? { session } : undefined);
    },

    async claimWebhookEvent(params) {
      try {
        await WebhookEventModel.create({
          provider: 'cashfree',
          eventKey: params.eventKey,
          eventId: params.eventId,
          eventType: params.eventType,
          cashfreeOrderId: params.cashfreeOrderId,
          cashfreePaymentId: params.cashfreePaymentId,
          webhookTimestamp: params.webhookTimestamp,
          payloadCreatedAt: params.payloadCreatedAt,
          status: 'processing',
        });
        return { claimed: true };
      } catch (error) {
        if (!isDuplicateKeyError(error)) {
          throw error;
        }
        const existing = await WebhookEventModel.findOne({
          provider: 'cashfree',
          eventKey: params.eventKey,
        });
        if (existing && existing.status === 'failed') {
          const reclaimed = await WebhookEventModel.findOneAndUpdate(
            { provider: 'cashfree', eventKey: params.eventKey, status: 'failed' },
            { $set: { status: 'processing', errorReason: null } },
            { returnDocument: 'after' },
          );
          if (reclaimed) {
            return { claimed: true };
          }
        }
        return { claimed: false, existingStatus: existing?.status ?? 'processed' };
      }
    },

    async finalizeWebhookEvent(eventKey, status, errorReason = null) {
      await WebhookEventModel.updateOne(
        { provider: 'cashfree', eventKey },
        { $set: { status, errorReason, processedAt: new Date() } },
      );
    },
  };
}

export interface BillingServiceDependencies {
  readonly config: BillingRuntimeConfig;
  readonly getGateway: () => CashfreeGatewayClient;
  readonly store: BillingStoreAdapter;
  readonly verifyWebhookSignature: typeof verifyCashfreeWebhookSignature;
  readonly now: () => Date;
}

export function createBillingService(overrides?: Partial<BillingServiceDependencies>) {
  const defaultConfig: BillingRuntimeConfig = {
    ...env.cashfree,
    appBaseUrl: env.appBaseUrl,
  };
  const effectiveConfig = overrides?.config ?? defaultConfig;

  const deps: BillingServiceDependencies = {
    config: effectiveConfig,
    getGateway:
      overrides?.getGateway ??
      (() =>
        getCashfreeGatewayClient({
          clientId: effectiveConfig.clientId,
          clientSecret: effectiveConfig.clientSecret,
          environment: effectiveConfig.environment,
          apiVersion: effectiveConfig.apiVersion,
        })),
    store: overrides?.store ?? createMongooseBillingStore(),
    verifyWebhookSignature:
      overrides?.verifyWebhookSignature ?? verifyCashfreeWebhookSignature,
    now: overrides?.now ?? (() => new Date()),
  };

  function assertGatewayReady(): void {
    if (deps.config.environmentError) {
      throw new AppError(deps.config.environmentError, 500, 'CASHFREE_ENVIRONMENT_INVALID');
    }
    if (!deps.config.configured || !deps.config.clientId || !deps.config.clientSecret) {
      throw new AppError(
        'Cashfree payment gateway credentials are not configured on the server.',
        503,
        'PAYMENTS_NOT_CONFIGURED',
      );
    }
  }

  function getPlansCatalog(): BillingPlanDto[] {
    return getBillingPlanCatalog(deps.config);
  }

  async function getBillingStatus(authContext: AuthenticatedContext): Promise<BillingStatusDto> {
    const { userDoc, subscription } = await deps.store.ensureUser(authContext);
    const payments = await deps.store.listPaymentsForUser(userDoc._id, 15);

    return {
      subscription: toSubscriptionDto(subscription),
      payments,
      paymentsConfigured: deps.config.configured,
      cashfreeEnvironment: deps.config.environment,
    };
  }

  async function createOrderCheckout(
    authContext: AuthenticatedContext,
    requestedPlan: PlanId,
    billingInterval: BillingInterval = 'monthly',
  ): Promise<BillingCheckoutDto> {
    assertGatewayReady();

    if (!isPaidPlanId(requestedPlan)) {
      throw new AppError(
        'Only Pro and Premium plans require Cashfree checkout.',
        400,
        'INVALID_PLAN',
      );
    }

    const planConfig = resolveConfiguredPaidPlan(requestedPlan, deps.config, billingInterval);
    const { userDoc, subscription } = await deps.store.ensureUser(authContext);
    const currentNow = deps.now();
    const entitlement = resolveActiveSubscriptionEntitlement(userDoc, subscription, currentNow);

    // Prevent accidental mid-cycle downgrade while a higher tier is active
    if (
      userDoc.plan !== 'free' &&
      entitlement.hasActivePaidAccess &&
      PLAN_TIER_RANK[requestedPlan] < PLAN_TIER_RANK[userDoc.plan]
    ) {
      throw new AppError(
        'Your current Premium subscription stays active until expiry. A Pro plan can be purchased once the current period ends.',
        409,
        'PLAN_DOWNGRADE_NOT_ALLOWED_MID_CYCLE',
      );
    }

    const gateway = deps.getGateway();
    const receipt = `hai_${userDoc._id.toString().slice(-8)}_${currentNow.getTime().toString(36)}`.slice(
      0,
      40,
    );
    const merchantOrderId = `cf_hai_${userDoc._id.toString().slice(-8)}_${currentNow
      .getTime()
      .toString(36)}_${crypto.randomBytes(3).toString('hex')}`.slice(0, 48);

    const returnUrl = `${deps.config.appBaseUrl}/pricing?order_id={order_id}&plan=${requestedPlan}&interval=${billingInterval}`;
    const orderExpiryTime = new Date(currentNow.getTime() + 30 * 60 * 1000).toISOString();

    const createdOrder: OrderEntity = await gateway.createOrder({
      order_id: merchantOrderId,
      order_amount: planConfig.orderAmountMajor,
      order_currency: planConfig.currency,
      customer_details: {
        customer_id: sanitizeCashfreeCustomerId(authContext.clerkUserId),
        customer_email: userDoc.email,
        customer_phone: deps.config.fallbackCustomerPhone,
        customer_name: userDoc.name,
      },
      order_meta: {
        return_url: returnUrl,
      },
      order_expiry_time: orderExpiryTime,
      order_note: `Humanize AI ${planConfig.name} (${billingInterval})`,
      order_tags: {
        clerkUserId: authContext.clerkUserId,
        internalUserId: userDoc._id.toString(),
        plan: requestedPlan,
        billingInterval,
        expectedAmountPaise: String(planConfig.pricePaise),
        wordLimit: String(planConfig.wordLimit),
        environment: deps.config.environment,
      },
    });

    const returnedOrderId = createdOrder.order_id?.trim() || merchantOrderId;
    const cfOrderId = coerceIdString(createdOrder.cf_order_id);
    const paymentSessionId = createdOrder.payment_session_id?.trim() ?? '';

    if (!paymentSessionId) {
      throw new AppError(
        'Cashfree did not return a valid payment session ID for this order.',
        502,
        'PAYMENT_GATEWAY_ERROR',
      );
    }

    await deps.store.runInTransaction(async (session) => {
      const paymentDoc = await deps.store.createOrderPayment(
        {
          userId: userDoc._id,
          clerkUserId: authContext.clerkUserId,
          customerEmail: userDoc.email,
          plan: requestedPlan,
          billingInterval,
          mode: deps.config.environment,
          receipt,
          cashfreeOrderId: returnedOrderId,
          cashfreeCfOrderId: cfOrderId,
          paymentSessionId,
          amountPaise: planConfig.pricePaise,
          currency: planConfig.currency,
          status: 'created',
          rawGatewayStatus: createdOrder.order_status ?? 'ACTIVE',
          signatureVerified: false,
          activationApplied: false,
        },
        session,
      );

      await deps.store.appendAuditLog(
        {
          action: 'order_created',
          paymentId: paymentDoc._id,
          userId: userDoc._id,
          clerkUserId: authContext.clerkUserId,
          actorClerkUserId: authContext.clerkUserId,
          actorRole: 'customer',
          actorEmail: userDoc.email,
          plan: requestedPlan,
          billingInterval,
          amountPaise: planConfig.pricePaise,
          cashfreeOrderId: returnedOrderId,
          reason: `Created Cashfree order (${deps.config.environment} mode)`,
        },
        session,
      );
    });

    return {
      environment: deps.config.environment,
      orderId: returnedOrderId,
      cfOrderId,
      paymentSessionId,
      receipt,
      plan: planConfig.id,
      planName: planConfig.name,
      billingInterval: planConfig.billingInterval,
      amountPaise: planConfig.pricePaise,
      currency: planConfig.currency,
      wordLimit: planConfig.wordLimit,
      returnUrl,
    };
  }

  async function verifyPayment(
    authContext: AuthenticatedContext,
    input: VerifyPaymentInput,
  ): Promise<BillingVerificationResultDto> {
    assertGatewayReady();

    const { userDoc, subscription } = await deps.store.ensureUser(authContext);
    const localPayment = await deps.store.findPaymentByOrderId(input.orderId);

    if (!localPayment) {
      throw new AppError('Order could not be found.', 404, 'ORDER_NOT_FOUND');
    }

    if (localPayment.clerkUserId !== authContext.clerkUserId) {
      throw new AppError(
        'Order does not belong to the authenticated account.',
        403,
        'PAYMENT_OWNERSHIP_MISMATCH',
      );
    }

    // Fast path idempotency check if this exact order was already applied
    if (localPayment.activationApplied) {
      const refreshedSub = (await deps.store.findSubscriptionByUserId(userDoc._id)) ?? subscription;
      const planConfig = resolveConfiguredPaidPlan(
        localPayment.plan,
        deps.config,
        localPayment.billingInterval,
      );
      return {
        verificationStatus: 'active',
        plan: refreshedSub.plan,
        wordLimit: planConfig.wordLimit,
        subscription: toSubscriptionDto(refreshedSub),
        paymentId: localPayment.cashfreePaymentId ?? null,
        orderId: input.orderId,
        alreadyProcessed: true,
        message: `${planConfig.name} subscription is already active for this payment.`,
      };
    }

    const gateway = deps.getGateway();
    const [remoteOrder, remotePayments] = await Promise.all([
      gateway.fetchOrder(input.orderId),
      gateway.fetchOrderPayments(input.orderId),
    ]);

    const tagClerkId =
      typeof remoteOrder.order_tags?.clerkUserId === 'string'
        ? remoteOrder.order_tags.clerkUserId.trim()
        : null;
    if (tagClerkId && tagClerkId !== authContext.clerkUserId) {
      throw new AppError(
        'Verified Cashfree order does not match the authenticated account.',
        403,
        'PAYMENT_OWNERSHIP_MISMATCH',
      );
    }

    const expectedCustomerId = sanitizeCashfreeCustomerId(authContext.clerkUserId);
    const remoteCustomerId = remoteOrder.customer_details?.customer_id?.trim();
    if (remoteCustomerId && remoteCustomerId !== expectedCustomerId) {
      throw new AppError(
        'Verified Cashfree customer identifier does not match the authenticated account.',
        403,
        'PAYMENT_OWNERSHIP_MISMATCH',
      );
    }

    const planConfig = resolveConfiguredPaidPlan(
      localPayment.plan,
      deps.config,
      localPayment.billingInterval,
    );

    const orderAmountPaise =
      remoteOrder.order_amount !== undefined
        ? majorAmountToPaise(Number(remoteOrder.order_amount))
        : NaN;
    const orderCurrency = String(remoteOrder.order_currency ?? '').toUpperCase();

    const matchedPayment = selectAuthoritativeCashfreePayment(remotePayments);
    const paymentStatusUpper = String(matchedPayment?.payment_status ?? '').toUpperCase();
    const orderStatusUpper = String(remoteOrder.order_status ?? '').toUpperCase();

    const paymentCurrency = matchedPayment
      ? String(matchedPayment.payment_currency ?? remoteOrder.order_currency ?? '').toUpperCase()
      : orderCurrency;
    const paymentAmountPaise = matchedPayment
      ? majorAmountToPaise(Number(matchedPayment.payment_amount ?? matchedPayment.order_amount))
      : orderAmountPaise;
    const cfPaymentId = coerceIdString(matchedPayment?.cf_payment_id);

    if (
      !Number.isFinite(orderAmountPaise) ||
      orderAmountPaise !== localPayment.amountPaise ||
      orderCurrency !== localPayment.currency ||
      (matchedPayment &&
        (!Number.isFinite(paymentAmountPaise) ||
          paymentAmountPaise !== localPayment.amountPaise ||
          paymentCurrency !== localPayment.currency))
    ) {
      await deps.store.updatePaymentRecord(localPayment._id, {
        status: 'failed',
        rawGatewayStatus: paymentStatusUpper || orderStatusUpper || 'AMOUNT_MISMATCH',
        cashfreePaymentId: cfPaymentId,
        signatureVerified: true,
        failureReason: 'Verified Cashfree order/payment amount or currency did not match expected server plan price',
      });

      await deps.store.appendAuditLog({
        action: 'payment_failed',
        paymentId: localPayment._id,
        userId: userDoc._id,
        clerkUserId: authContext.clerkUserId,
        actorClerkUserId: authContext.clerkUserId,
        actorRole: 'customer',
        actorEmail: userDoc.email,
        plan: localPayment.plan,
        billingInterval: localPayment.billingInterval,
        amountPaise: Number.isFinite(paymentAmountPaise) ? paymentAmountPaise : 0,
        cashfreeOrderId: input.orderId,
        cashfreePaymentId: cfPaymentId,
        reason: 'Payment amount or currency mismatch against server plan',
      });

      throw new AppError(
        'Verified payment amount or currency does not match the selected plan.',
        400,
        'PAYMENT_AMOUNT_MISMATCH',
      );
    }

    if (paymentStatusUpper === 'SUCCESS' || (orderStatusUpper === 'PAID' && cfPaymentId && paymentStatusUpper !== 'FAILED')) {
      const remoteRefunds: RefundEntity[] = await gateway
        .fetchOrderRefunds(input.orderId)
        .catch(() => []);
      const totalSuccessRefundPaise = remoteRefunds
        .filter((r) => String(r.refund_status ?? '').toUpperCase() === 'SUCCESS')
        .reduce((acc, r) => acc + majorAmountToPaise(Number(r.refund_amount ?? 0)), 0);

      if (totalSuccessRefundPaise >= localPayment.amountPaise) {
        const latestRefund = remoteRefunds[0];
        await deps.store.updatePaymentRecord(localPayment._id, {
          status: 'refunded',
          rawGatewayStatus: 'REFUNDED',
          cashfreePaymentId: cfPaymentId,
          signatureVerified: true,
          refundStatus: 'processed',
          refundId: coerceIdString(latestRefund?.cf_refund_id ?? latestRefund?.refund_id),
          refundedAmountPaise: totalSuccessRefundPaise,
        });
        throw new AppError(
          'This payment has already been refunded and cannot activate a subscription.',
          409,
          'PAYMENT_ALREADY_REFUNDED',
        );
      }

      if (!cfPaymentId) {
        throw new AppError(
          'Cashfree reported PAID status without a verifiable payment ID.',
          502,
          'PAYMENT_GATEWAY_ERROR',
        );
      }

      const now = deps.now();
      const paidAtStr = matchedPayment?.payment_completion_time ?? matchedPayment?.payment_time;
      const parsedPaidAt = paidAtStr ? new Date(paidAtStr) : now;
      const paidAt = Number.isNaN(parsedPaidAt.getTime()) ? now : parsedPaidAt;

      const activation = await deps.store.runInTransaction(async (session) =>
        deps.store.claimPaymentAndActivateSubscription(
          {
            paymentDocId: localPayment._id,
            subscriptionDocId: subscription._id,
            userId: userDoc._id,
            clerkUserId: authContext.clerkUserId,
            targetPlan: planConfig.id,
            billingInterval: planConfig.billingInterval,
            wordLimit: planConfig.wordLimit,
            cashfreeOrderId: input.orderId,
            cashfreePaymentId: cfPaymentId,
            rawGatewayStatus: paymentStatusUpper || orderStatusUpper || 'SUCCESS',
            signatureVerified: true,
            paidAt,
            now,
            actorRole: 'customer',
            actorClerkUserId: authContext.clerkUserId,
            actorEmail: userDoc.email,
          },
          session,
        ),
      );

      return {
        verificationStatus: 'active',
        plan: activation.subscription.plan,
        wordLimit: planConfig.wordLimit,
        subscription: activation.subscription,
        paymentId: cfPaymentId,
        orderId: input.orderId,
        alreadyProcessed: !activation.activatedNow,
        message: activation.activatedNow
          ? `${planConfig.name} (${planConfig.billingInterval}) plan is now active (${planConfig.wordLimit.toLocaleString()} words/month).`
          : `${planConfig.name} (${planConfig.billingInterval}) plan is already active.`,
      };
    }

    const isTerminalFailure =
      orderStatusUpper !== 'PAID' &&
      (paymentStatusUpper === 'FAILED' ||
        paymentStatusUpper === 'USER_DROPPED' ||
        paymentStatusUpper === 'CANCELLED' ||
        paymentStatusUpper === 'VOID' ||
        orderStatusUpper === 'EXPIRED' ||
        orderStatusUpper === 'TERMINATED');

    if (isTerminalFailure) {
      const failureReason =
        matchedPayment?.error_details?.error_description ||
        matchedPayment?.payment_message ||
        (paymentStatusUpper === 'USER_DROPPED' || paymentStatusUpper === 'CANCELLED'
          ? 'Checkout was cancelled or closed before payment completion'
          : orderStatusUpper === 'EXPIRED'
            ? 'Cashfree order expired before payment completion'
            : 'Payment failed at Cashfree gateway');

      await deps.store.updatePaymentRecord(localPayment._id, {
        status: 'failed',
        rawGatewayStatus: paymentStatusUpper || orderStatusUpper || 'FAILED',
        cashfreePaymentId: cfPaymentId,
        signatureVerified: true,
        failureReason,
      });

      await deps.store.appendAuditLog({
        action: 'payment_failed',
        paymentId: localPayment._id,
        userId: userDoc._id,
        clerkUserId: authContext.clerkUserId,
        actorClerkUserId: authContext.clerkUserId,
        actorRole: 'customer',
        actorEmail: userDoc.email,
        plan: localPayment.plan,
        billingInterval: localPayment.billingInterval,
        amountPaise: paymentAmountPaise,
        cashfreeOrderId: input.orderId,
        cashfreePaymentId: cfPaymentId,
        reason: failureReason,
      });

      throw new AppError(
        failureReason,
        402,
        paymentStatusUpper === 'USER_DROPPED' || paymentStatusUpper === 'CANCELLED'
          ? 'PAYMENT_CANCELLED'
          : 'PAYMENT_FAILED',
      );
    }

    // Payment is still PENDING / NOT_ATTEMPTED / order ACTIVE
    await deps.store.updatePaymentRecord(localPayment._id, {
      status: 'pending',
      rawGatewayStatus: paymentStatusUpper || orderStatusUpper || 'PENDING',
      cashfreePaymentId: cfPaymentId,
      signatureVerified: true,
    });

    const currentWordLimit =
      userDoc.plan === 'free'
        ? userDoc.freeWordLimit
        : subscription.monthlyWordLimit || SUBSCRIPTION_PLANS[userDoc.plan].wordLimit;

    return {
      verificationStatus: 'pending',
      plan: userDoc.plan,
      wordLimit: currentWordLimit,
      subscription: toSubscriptionDto(subscription),
      paymentId: cfPaymentId,
      orderId: input.orderId,
      message:
        'Your Cashfree payment is currently pending bank confirmation. No subscription changes were applied yet.',
    };
  }

  async function processWebhook(input: WebhookInput): Promise<WebhookProcessResult> {
    if (deps.config.environmentError) {
      throw new AppError(deps.config.environmentError, 500, 'CASHFREE_ENVIRONMENT_INVALID');
    }
    if (!deps.config.webhookConfigured) {
      throw new AppError(
        'Cashfree webhook verification secret is not configured on the server.',
        503,
        'PAYMENTS_NOT_CONFIGURED',
      );
    }

    const sigCheck = deps.verifyWebhookSignature({
      rawBody: input.rawBody,
      timestamp: input.timestamp,
      signature: input.signature,
      secrets: [deps.config.webhookSecret, deps.config.clientSecret],
      nowMs: deps.now().getTime(),
      toleranceSeconds: deps.config.webhookToleranceSeconds,
    });

    if (!sigCheck.valid) {
      logger.warn('Rejected invalid Cashfree webhook signature or timestamp', {
        reason: sigCheck.reason,
      });
      throw new AppError(
        sigCheck.reason ?? 'Invalid Cashfree webhook signature',
        401,
        'INVALID_WEBHOOK_SIGNATURE',
      );
    }

    let parsed: CashfreeWebhookPayload;
    try {
      const rawStr = Buffer.isBuffer(input.rawBody)
        ? input.rawBody.toString('utf8')
        : input.rawBody;
      parsed = JSON.parse(rawStr) as CashfreeWebhookPayload;
    } catch {
      throw new AppError('Malformed Cashfree webhook JSON payload', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const eventType = typeof parsed.type === 'string' ? parsed.type.trim() : '';
    if (!eventType) {
      throw new AppError('Webhook event type is missing', 400, 'INVALID_WEBHOOK_PAYLOAD');
    }

    const orderEntity = parsed.data?.order;
    const paymentEntity = parsed.data?.payment;
    const refundEntity = parsed.data?.refund;
    const customerEntity = parsed.data?.customer_details;

    const cfOrderIdValue = orderEntity?.order_id ?? refundEntity?.order_id ?? null;
    const cfPaymentIdValue = coerceIdString(paymentEntity?.cf_payment_id ?? refundEntity?.cf_payment_id);
    const cfRefundIdValue = coerceIdString(refundEntity?.cf_refund_id ?? refundEntity?.refund_id);

    const explicitIdempotencyKey =
      input.idempotencyKeyHeader && input.idempotencyKeyHeader.trim().length > 0
        ? input.idempotencyKeyHeader.trim()
        : null;

    const eventKey =
      explicitIdempotencyKey ??
      crypto
        .createHash('sha256')
        .update(
          `${eventType}:${cfOrderIdValue ?? ''}:${cfPaymentIdValue ?? ''}:${cfRefundIdValue ?? ''}:${parsed.event_time ?? input.timestamp}`,
        )
        .digest('hex');

    const eventTimeMs = parsed.event_time ? Date.parse(parsed.event_time) : NaN;
    const payloadCreatedAt = Number.isFinite(eventTimeMs) ? Math.floor(eventTimeMs / 1000) : null;

    const claim = await deps.store.claimWebhookEvent({
      eventKey,
      eventId: explicitIdempotencyKey,
      eventType,
      cashfreeOrderId: cfOrderIdValue,
      cashfreePaymentId: cfPaymentIdValue,
      webhookTimestamp: input.timestamp,
      payloadCreatedAt,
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
      let paymentDoc =
        (cfOrderIdValue ? await deps.store.findPaymentByOrderId(cfOrderIdValue) : null) ??
        (cfPaymentIdValue ? await deps.store.findPaymentByPaymentId(cfPaymentIdValue) : null);

      const tags = orderEntity?.order_tags;
      const tagClerkId =
        typeof tags?.clerkUserId === 'string'
          ? tags.clerkUserId.trim()
          : typeof customerEntity?.customer_id === 'string'
            ? customerEntity.customer_id.trim()
            : '';
      const tagPlan = isPaidPlanId(tags?.plan) ? tags.plan : null;
      const tagInterval: BillingInterval = isBillingInterval(tags?.billingInterval)
        ? tags.billingInterval
        : 'monthly';

      let targetUser: UserDocument | null = null;
      if (paymentDoc) {
        targetUser = await deps.store.findUserById(paymentDoc.userId);
      } else if (tagClerkId) {
        targetUser = await deps.store.findUserByClerkId(tagClerkId);
      }

      if (!targetUser) {
        await deps.store.finalizeWebhookEvent(eventKey, 'ignored', 'User record not found');
        return { received: true, deduplicated: false, eventType, status: 'ignored' };
      }

      const targetSub = await deps.store.findSubscriptionByUserId(targetUser._id);
      if (!targetSub) {
        await deps.store.finalizeWebhookEvent(eventKey, 'ignored', 'Subscription record not found');
        return { received: true, deduplicated: false, eventType, status: 'ignored' };
      }

      if (eventType === 'PAYMENT_SUCCESS_WEBHOOK') {
        const resolvedPlan = paymentDoc?.plan ?? tagPlan;
        const resolvedInterval = paymentDoc?.billingInterval ?? tagInterval;
        if (!resolvedPlan) {
          await deps.store.finalizeWebhookEvent(eventKey, 'ignored', 'Missing plan reference');
          return { received: true, deduplicated: false, eventType, status: 'ignored' };
        }

        const planConfig = resolveConfiguredPaidPlan(resolvedPlan, deps.config, resolvedInterval);
        const gatewayAmountMajor =
          paymentEntity?.payment_amount !== undefined && paymentEntity?.payment_amount !== null
            ? Number(paymentEntity.payment_amount)
            : Number(orderEntity?.order_amount);
        const gatewayAmountPaise = Number.isFinite(gatewayAmountMajor)
          ? majorAmountToPaise(gatewayAmountMajor)
          : NaN;
        const gatewayCurrency = String(
          paymentEntity?.payment_currency ?? orderEntity?.order_currency ?? deps.config.currency,
        ).toUpperCase();

        const effectiveOrderId = cfOrderIdValue ?? paymentDoc?.cashfreeOrderId;
        const effectivePaymentId = cfPaymentIdValue ?? paymentDoc?.cashfreePaymentId;
        if (!effectiveOrderId || !effectivePaymentId) {
          await deps.store.finalizeWebhookEvent(eventKey, 'ignored', 'Missing Cashfree order or payment ID');
          return { received: true, deduplicated: false, eventType, status: 'ignored' };
        }

        const expectedAmount = paymentDoc?.amountPaise ?? planConfig.pricePaise;
        const expectedCurrency = paymentDoc?.currency ?? planConfig.currency;

        if (
          !Number.isFinite(gatewayAmountPaise) ||
          gatewayAmountPaise !== expectedAmount ||
          gatewayCurrency !== expectedCurrency
        ) {
          if (paymentDoc && !paymentDoc.activationApplied) {
            await deps.store.updatePaymentRecord(paymentDoc._id, {
              status: 'failed',
              rawGatewayStatus: String(paymentEntity?.payment_status ?? 'AMOUNT_MISMATCH'),
              cashfreePaymentId: effectivePaymentId,
              lastWebhookEventId: eventKey,
              failureReason: 'Webhook captured amount/currency mismatch against server plan',
            });
          }
          await deps.store.finalizeWebhookEvent(eventKey, 'processed', 'Amount mismatch rejected');
          return { received: true, deduplicated: false, eventType, status: 'processed' };
        }

        if (!paymentDoc) {
          paymentDoc = await deps.store.createOrderPayment({
            userId: targetUser._id,
            clerkUserId: targetUser.clerkUserId,
            customerEmail: targetUser.email,
            plan: planConfig.id,
            billingInterval: resolvedInterval,
            mode: deps.config.environment,
            cashfreeOrderId: effectiveOrderId,
            cashfreeCfOrderId: coerceIdString(orderEntity?.cf_order_id),
            cashfreePaymentId: effectivePaymentId,
            amountPaise: expectedAmount,
            currency: expectedCurrency,
            status: 'pending',
            rawGatewayStatus: String(paymentEntity?.payment_status ?? 'SUCCESS'),
            signatureVerified: true,
            activationApplied: false,
          });
        }

        const now = deps.now();
        const paymentTimeStr = paymentEntity?.payment_time ?? parsed.event_time;
        const parsedPaidAt = paymentTimeStr ? new Date(paymentTimeStr) : now;
        const paidAt = Number.isNaN(parsedPaidAt.getTime()) ? now : parsedPaidAt;

        await deps.store.runInTransaction(async (session) =>
          deps.store.claimPaymentAndActivateSubscription(
            {
              paymentDocId: paymentDoc!._id,
              subscriptionDocId: targetSub._id,
              userId: targetUser!._id,
              clerkUserId: targetUser!.clerkUserId,
              targetPlan: planConfig.id,
              billingInterval: resolvedInterval,
              wordLimit: planConfig.wordLimit,
              cashfreeOrderId: effectiveOrderId,
              cashfreePaymentId: effectivePaymentId,
              rawGatewayStatus: String(paymentEntity?.payment_status ?? 'SUCCESS'),
              signatureVerified: true,
              paidAt,
              now,
              lastWebhookEventId: eventKey,
              actorRole: 'webhook',
              actorClerkUserId: `webhook:${eventType}`,
              actorEmail: targetUser!.email,
            },
            session,
          ),
        );

        await deps.store.finalizeWebhookEvent(eventKey, 'processed');
        return { received: true, deduplicated: false, eventType, status: 'processed' };
      }

      if (
        eventType === 'PAYMENT_FAILED_WEBHOOK' ||
        eventType === 'PAYMENT_USER_DROPPED_WEBHOOK' ||
        eventType === 'PAYMENT_CHARGES_WEBHOOK'
      ) {
        if (eventType === 'PAYMENT_CHARGES_WEBHOOK') {
          await deps.store.finalizeWebhookEvent(eventKey, 'ignored', 'Informational charges webhook');
          return { received: true, deduplicated: false, eventType, status: 'ignored' };
        }

        // Out-of-order protection: never downgrade an already verified successful/refunded payment
        if (
          paymentDoc &&
          (paymentDoc.activationApplied ||
            paymentDoc.status === 'captured' ||
            paymentDoc.status === 'refunded')
        ) {
          await deps.store.finalizeWebhookEvent(
            eventKey,
            'ignored',
            'Ignored late failure/dropped event for already captured/refunded order',
          );
          return { received: true, deduplicated: false, eventType, status: 'ignored' };
        }

        const failureReason =
          parsed.data?.error_details?.error_description ||
          paymentEntity?.payment_message ||
          (eventType === 'PAYMENT_USER_DROPPED_WEBHOOK'
            ? 'Customer dropped off during Cashfree checkout'
            : 'Payment failed reported by Cashfree webhook');

        const rawStatus = String(
          paymentEntity?.payment_status ??
            (eventType === 'PAYMENT_USER_DROPPED_WEBHOOK' ? 'USER_DROPPED' : 'FAILED'),
        );

        await deps.store.runInTransaction(async (session) => {
          if (paymentDoc) {
            await deps.store.updatePaymentRecord(
              paymentDoc._id,
              {
                status: 'failed',
                rawGatewayStatus: rawStatus,
                cashfreePaymentId: cfPaymentIdValue ?? paymentDoc.cashfreePaymentId ?? null,
                signatureVerified: true,
                lastWebhookEventId: eventKey,
                failureReason,
              },
              session,
            );
            await deps.store.appendAuditLog(
              {
                action: 'payment_failed',
                paymentId: paymentDoc._id,
                userId: targetUser!._id,
                clerkUserId: targetUser!.clerkUserId,
                actorClerkUserId: `webhook:${eventType}`,
                actorRole: 'webhook',
                actorEmail: targetUser!.email,
                plan: paymentDoc.plan,
                billingInterval: paymentDoc.billingInterval,
                amountPaise: paymentDoc.amountPaise,
                cashfreeOrderId: paymentDoc.cashfreeOrderId ?? cfOrderIdValue,
                cashfreePaymentId: cfPaymentIdValue,
                webhookEventId: eventKey,
                reason: failureReason,
              },
              session,
            );
          } else if (tagPlan && cfOrderIdValue) {
            const majorAmt = Number(paymentEntity?.payment_amount ?? orderEntity?.order_amount ?? 0);
            const createdFail = await deps.store.createOrderPayment(
              {
                userId: targetUser!._id,
                clerkUserId: targetUser!.clerkUserId,
                customerEmail: targetUser!.email,
                plan: tagPlan,
                billingInterval: tagInterval,
                mode: deps.config.environment,
                cashfreeOrderId: cfOrderIdValue,
                cashfreeCfOrderId: coerceIdString(orderEntity?.cf_order_id),
                cashfreePaymentId: cfPaymentIdValue,
                amountPaise: Number.isFinite(majorAmt) ? majorAmountToPaise(majorAmt) : 0,
                currency: String(
                  paymentEntity?.payment_currency ?? orderEntity?.order_currency ?? deps.config.currency,
                ).toUpperCase(),
                status: 'failed',
                rawGatewayStatus: rawStatus,
                signatureVerified: true,
                failureReason,
                lastWebhookEventId: eventKey,
              },
              session,
            );
            await deps.store.appendAuditLog(
              {
                action: 'payment_failed',
                paymentId: createdFail._id,
                userId: targetUser!._id,
                clerkUserId: targetUser!.clerkUserId,
                actorClerkUserId: `webhook:${eventType}`,
                actorRole: 'webhook',
                actorEmail: targetUser!.email,
                plan: createdFail.plan,
                billingInterval: createdFail.billingInterval,
                amountPaise: createdFail.amountPaise,
                cashfreeOrderId: cfOrderIdValue,
                cashfreePaymentId: cfPaymentIdValue,
                webhookEventId: eventKey,
                reason: failureReason,
              },
              session,
            );
          }
        });

        await deps.store.finalizeWebhookEvent(eventKey, 'processed');
        return { received: true, deduplicated: false, eventType, status: 'processed' };
      }

      if (eventType === 'REFUND_STATUS_WEBHOOK') {
        if (!paymentDoc) {
          await deps.store.finalizeWebhookEvent(eventKey, 'ignored', 'Refund target payment not found');
          return { received: true, deduplicated: false, eventType, status: 'ignored' };
        }

        const rawRefundStatus = String(refundEntity?.refund_status ?? '').toUpperCase();
        const rawRefundMajor = Number(refundEntity?.refund_amount ?? 0);
        const refundedPaise =
          Number.isFinite(rawRefundMajor) && rawRefundMajor > 0
            ? majorAmountToPaise(rawRefundMajor)
            : paymentDoc.amountPaise;

        if (rawRefundStatus === 'FAILED' || rawRefundStatus === 'CANCELLED') {
          await deps.store.updatePaymentRecord(paymentDoc._id, {
            refundStatus: 'failed',
            refundId: cfRefundIdValue ?? paymentDoc.refundId ?? null,
            lastWebhookEventId: eventKey,
          });
          await deps.store.finalizeWebhookEvent(eventKey, 'processed');
          return { received: true, deduplicated: false, eventType, status: 'processed' };
        }

        const isFullRefund = refundedPaise >= paymentDoc.amountPaise;
        const refundStatus: PaymentRefundStatus =
          rawRefundStatus === 'SUCCESS'
            ? isFullRefund
              ? 'processed'
              : 'partial'
            : 'pending';
        const refundedAt = deps.now();

        await deps.store.runInTransaction(async (session) => {
          const outcome = await deps.store.revokeSubscriptionForRefund(
            {
              userId: targetUser!._id,
              subscriptionDocId: targetSub._id,
              paymentDocId: paymentDoc!._id,
              refundId: cfRefundIdValue ?? paymentDoc!.refundId ?? null,
              refundedAmountPaise: refundedPaise,
              refundStatus,
              isFullRefund: isFullRefund && refundStatus === 'processed',
              refundedAt,
              webhookEventId: eventKey,
            },
            session,
          );

          await deps.store.appendAuditLog(
            {
              action: 'payment_refunded',
              paymentId: paymentDoc!._id,
              userId: targetUser!._id,
              clerkUserId: targetUser!.clerkUserId,
              actorClerkUserId: `webhook:${eventType}`,
              actorRole: 'webhook',
              actorEmail: targetUser!.email,
              plan: outcome.subscriptionRevoked ? 'free' : paymentDoc!.plan,
              billingInterval: paymentDoc!.billingInterval,
              amountPaise: refundedPaise,
              cashfreeOrderId: paymentDoc!.cashfreeOrderId ?? cfOrderIdValue,
              cashfreePaymentId: paymentDoc!.cashfreePaymentId ?? cfPaymentIdValue,
              webhookEventId: eventKey,
              previousPlan: outcome.previousPlan,
              reason: `Cashfree refund ${refundStatus} (${refundedPaise} paise)`,
            },
            session,
          );
        });

        await deps.store.finalizeWebhookEvent(eventKey, 'processed');
        return { received: true, deduplicated: false, eventType, status: 'processed' };
      }

      await deps.store.finalizeWebhookEvent(eventKey, 'ignored', `Unhandled event type: ${eventType}`);
      return { received: true, deduplicated: false, eventType, status: 'ignored' };
    } catch (error) {
      const msg = error instanceof Error ? error.message.slice(0, 200) : 'Webhook processing failed';
      await deps.store.finalizeWebhookEvent(eventKey, 'failed', msg).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Reconciles a local Payment record directly against Cashfree Orders & Payments APIs.
   * Used by the Admin Console to sync pending, delayed, failed, or refunded transactions safely.
   */
  async function reconcilePaymentById(
    adminAuthContext: AuthenticatedContext,
    adminEmail: string | null,
    paymentDocId: string,
  ): Promise<{
    readonly updatedStatus: IPayment['status'];
    readonly activationApplied: boolean;
    readonly gatewayStatus: string | null;
  }> {
    assertGatewayReady();

    if (!mongoose.isValidObjectId(paymentDocId)) {
      throw new AppError('Invalid payment record ID', 400, 'VALIDATION_ERROR');
    }

    const paymentDoc = await PaymentModel.findById(paymentDocId);
    if (!paymentDoc) {
      throw new AppError('Payment transaction not found', 404, 'PAYMENT_NOT_FOUND');
    }

    const orderId = paymentDoc.cashfreeOrderId;
    if (!orderId) {
      throw new AppError(
        'Cannot reconcile a legacy non-Cashfree payment record without a Cashfree Order ID.',
        400,
        'UNSUPPORTED_PAYMENT_RECONCILIATION',
      );
    }

    const gateway = deps.getGateway();
    const [remoteOrder, remotePayments] = await Promise.all([
      gateway.fetchOrder(orderId),
      gateway.fetchOrderPayments(orderId),
    ]);

    const targetPayment = selectAuthoritativeCashfreePayment(remotePayments);
    const sub = await deps.store.findSubscriptionByUserId(paymentDoc.userId);
    const user = await deps.store.findUserById(paymentDoc.userId);
    if (!sub || !user) {
      throw new AppError('Associated account subscription not found', 404, 'ACCOUNT_NOT_FOUND');
    }

    if (!targetPayment) {
      const gatewayStatus = remoteOrder.order_status ?? null;
      await deps.store.appendAuditLog({
        action: 'payment_reconciled_admin',
        paymentId: paymentDoc._id,
        userId: paymentDoc.userId,
        clerkUserId: paymentDoc.clerkUserId,
        actorClerkUserId: adminAuthContext.clerkUserId,
        actorRole: 'admin',
        actorEmail: adminEmail,
        plan: paymentDoc.plan,
        billingInterval: paymentDoc.billingInterval,
        amountPaise: paymentDoc.amountPaise,
        cashfreeOrderId: orderId,
        cashfreePaymentId: paymentDoc.cashfreePaymentId ?? null,
        reason: `Reconciled Cashfree order (${gatewayStatus ?? 'no payment attempts yet'})`,
      });
      return {
        updatedStatus: paymentDoc.status,
        activationApplied: paymentDoc.activationApplied,
        gatewayStatus,
      };
    }

    const paymentStatusUpper = String(targetPayment.payment_status ?? '').toUpperCase();
    const cfPaymentId = coerceIdString(targetPayment.cf_payment_id) ?? paymentDoc.cashfreePaymentId ?? '';
    const planConfig = resolveConfiguredPaidPlan(
      paymentDoc.plan,
      deps.config,
      paymentDoc.billingInterval,
    );
    const gatewayAmountPaise = majorAmountToPaise(
      Number(targetPayment.payment_amount ?? targetPayment.order_amount ?? 0),
    );
    const gatewayCurr = String(
      targetPayment.payment_currency ?? remoteOrder.order_currency ?? '',
    ).toUpperCase();

    const refunds = await gateway.fetchOrderRefunds(orderId).catch(() => []);
    const totalSuccessRefundPaise = refunds
      .filter((r) => String(r.refund_status ?? '').toUpperCase() === 'SUCCESS')
      .reduce((acc, r) => acc + majorAmountToPaise(Number(r.refund_amount ?? 0)), 0);

    if (totalSuccessRefundPaise > 0) {
      const isFull = totalSuccessRefundPaise >= paymentDoc.amountPaise;
      const latestRefund = refunds[0];
      await deps.store.runInTransaction(async (session) => {
        await deps.store.revokeSubscriptionForRefund(
          {
            userId: user._id,
            subscriptionDocId: sub._id,
            paymentDocId: paymentDoc._id,
            refundId: coerceIdString(latestRefund?.cf_refund_id ?? latestRefund?.refund_id),
            refundedAmountPaise: totalSuccessRefundPaise,
            refundStatus: isFull ? 'processed' : 'partial',
            isFullRefund: isFull,
            refundedAt: deps.now(),
            webhookEventId: null,
          },
          session,
        );
      });

      await deps.store.appendAuditLog({
        action: 'payment_reconciled_admin',
        paymentId: paymentDoc._id,
        userId: user._id,
        clerkUserId: user.clerkUserId,
        actorClerkUserId: adminAuthContext.clerkUserId,
        actorRole: 'admin',
        actorEmail: adminEmail,
        plan: isFull ? 'free' : paymentDoc.plan,
        billingInterval: paymentDoc.billingInterval,
        amountPaise: totalSuccessRefundPaise,
        cashfreeOrderId: orderId,
        cashfreePaymentId: cfPaymentId || null,
        reason: 'Admin reconciliation synced Cashfree refund state',
      });

      return {
        updatedStatus: isFull ? 'refunded' : paymentDoc.status,
        activationApplied: paymentDoc.activationApplied,
        gatewayStatus: 'REFUNDED',
      };
    }

    if (
      paymentStatusUpper === 'SUCCESS' &&
      gatewayAmountPaise === paymentDoc.amountPaise &&
      gatewayCurr === paymentDoc.currency &&
      cfPaymentId
    ) {
      const now = deps.now();
      const activation = await deps.store.runInTransaction(async (session) =>
        deps.store.claimPaymentAndActivateSubscription(
          {
            paymentDocId: paymentDoc._id,
            subscriptionDocId: sub._id,
            userId: user._id,
            clerkUserId: user.clerkUserId,
            targetPlan: planConfig.id,
            billingInterval: planConfig.billingInterval,
            wordLimit: planConfig.wordLimit,
            cashfreeOrderId: orderId,
            cashfreePaymentId: cfPaymentId,
            rawGatewayStatus: paymentStatusUpper,
            signatureVerified: true,
            paidAt: paymentDoc.paidAt ?? now,
            now,
            actorRole: 'admin',
            actorClerkUserId: adminAuthContext.clerkUserId,
            actorEmail: adminEmail,
          },
          session,
        ),
      );

      await deps.store.appendAuditLog({
        action: 'payment_reconciled_admin',
        paymentId: paymentDoc._id,
        userId: user._id,
        clerkUserId: user.clerkUserId,
        actorClerkUserId: adminAuthContext.clerkUserId,
        actorRole: 'admin',
        actorEmail: adminEmail,
        plan: planConfig.id,
        billingInterval: planConfig.billingInterval,
        amountPaise: paymentDoc.amountPaise,
        cashfreeOrderId: orderId,
        cashfreePaymentId: cfPaymentId,
        reason: activation.activatedNow
          ? 'Admin reconciliation verified Cashfree SUCCESS payment and activated subscription'
          : 'Admin reconciliation confirmed already-active Cashfree payment',
      });

      return {
        updatedStatus: 'captured',
        activationApplied: true,
        gatewayStatus: paymentStatusUpper,
      };
    }

    const mappedStatus: IPayment['status'] =
      paymentStatusUpper === 'FAILED' ||
      paymentStatusUpper === 'USER_DROPPED' ||
      paymentStatusUpper === 'CANCELLED' ||
      paymentStatusUpper === 'VOID'
        ? 'failed'
        : paymentStatusUpper === 'PENDING' || paymentStatusUpper === 'NOT_ATTEMPTED'
          ? 'pending'
          : paymentDoc.status;

    if (!paymentDoc.activationApplied) {
      await deps.store.updatePaymentRecord(paymentDoc._id, {
        status: mappedStatus,
        cashfreePaymentId: cfPaymentId || null,
        rawGatewayStatus: paymentStatusUpper || remoteOrder.order_status || null,
        ...(mappedStatus === 'failed'
          ? {
              failureReason:
                targetPayment.error_details?.error_description ||
                targetPayment.payment_message ||
                `Reconciled as ${paymentStatusUpper || 'FAILED'} on Cashfree`,
            }
          : {}),
      });
    }

    await deps.store.appendAuditLog({
      action: 'payment_reconciled_admin',
      paymentId: paymentDoc._id,
      userId: user._id,
      clerkUserId: user.clerkUserId,
      actorClerkUserId: adminAuthContext.clerkUserId,
      actorRole: 'admin',
      actorEmail: adminEmail,
      plan: paymentDoc.plan,
      billingInterval: paymentDoc.billingInterval,
      amountPaise: paymentDoc.amountPaise,
      cashfreeOrderId: orderId,
      cashfreePaymentId: cfPaymentId || null,
      reason: `Admin reconciliation checked Cashfree status (${paymentStatusUpper || remoteOrder.order_status || 'unknown'})`,
    });

    return {
      updatedStatus: mappedStatus,
      activationApplied: paymentDoc.activationApplied,
      gatewayStatus: paymentStatusUpper || remoteOrder.order_status || null,
    };
  }

  async function cancelSubscription(
    authContext: AuthenticatedContext,
    _options: { cancelAtCycleEnd: boolean },
  ): Promise<SubscriptionSummaryDto> {
    const { subscription } = await deps.store.ensureUser(authContext);
    if (subscription.plan === 'free') {
      throw new AppError(
        'You do not have an active paid subscription to cancel.',
        400,
        'NO_ACTIVE_SUBSCRIPTION',
      );
    }
    return toSubscriptionDto(subscription);
  }

  return {
    getPlansCatalog,
    getBillingStatus,
    createOrderCheckout,
    verifyPayment,
    processWebhook,
    reconcilePaymentById,
    cancelSubscription,
  };
}

export const billingService = createBillingService();
