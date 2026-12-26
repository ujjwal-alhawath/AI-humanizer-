import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test, { mock } from 'node:test';
import type { CreateOrderRequest, OrderEntity, PaymentEntity, RefundEntity } from 'cashfree-pg';
import { Types } from 'mongoose';
import { createApp } from '../src/app.js';
import {
  validateCashfreeCredentialsForEnvironment,
  validateCashfreeEnvironmentSetting,
} from '../src/config/env.js';
import { SUBSCRIPTION_PLANS } from '../src/config/plans.js';
import { isAuthorizedAdmin } from '../src/middleware/admin.middleware.js';
import {
  PaymentAuditLogModel,
  PaymentModel,
  SubscriptionModel,
  UserModel,
  WebhookEventModel,
  type IPayment,
  type IPaymentAuditLog,
  type ISubscription,
  type IUsage,
  type IUser,
  type PaymentDocument,
  type SubscriptionDocument,
  type UserDocument,
} from '../src/models/index.js';
import { createAdminPaymentService } from '../src/services/admin/admin-payment.service.js';
import {
  createBillingService,
  type BillingRuntimeConfig,
  type BillingStoreAdapter,
} from '../src/services/billing/cashfree-billing.service.js';
import {
  getCashfreeGatewayClient,
  parseAndValidateWebhookTimestamp,
  verifyCashfreeWebhookSignature,
  type CashfreeGatewayClient,
} from '../src/services/billing/cashfree-client.js';
import { getBillingPlanCatalog } from '../src/services/billing/plan-catalog.js';
import {
  addUtcBillingMonths,
  resolveActiveSubscriptionEntitlement,
} from '../src/services/billing/subscription-entitlement.js';
import {
  expireDueSubscriptionsSweep,
  expirePaidSubscriptionAtomically,
} from '../src/services/payments/subscription-expiry.service.js';
import type { AuthenticatedContext, PaymentHistoryItemDto } from '../src/types/api.js';
import { AppError } from '../src/utils/app-error.js';
import {
  validateAdminRevokePayload,
  validateCheckoutPayload,
  validateVerifyPaymentPayload,
} from '../src/utils/validation.js';

const TEST_BILLING_CONFIG: BillingRuntimeConfig = {
  environment: 'sandbox',
  clientId: 'TEST_CASHFREE_CLIENT_ID',
  clientSecret: 'test_cashfree_client_secret_key',
  apiVersion: '2026-01-01',
  webhookSecret: 'test_cashfree_webhook_secret_key',
  webhookToleranceSeconds: 600,
  currency: 'INR',
  fallbackCustomerPhone: '9999999999',
  appBaseUrl: 'http://localhost:3000',
  plans: {
    pro: {
      pricePaise: 39_900,
      yearlyPricePaise: 299_900,
      wordLimit: 30_000,
    },
    premium: {
      pricePaise: 69_900,
      yearlyPricePaise: 599_900,
      wordLimit: 100_000,
    },
  },
  configured: true,
  webhookConfigured: true,
};

function signCashfreeWebhook(rawBody: Buffer | string, timestamp: string, secret: string): string {
  const rawStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}${rawStr}`, 'utf8')
    .digest('base64');
}

function createInMemoryCashfreeBillingHarness(initialNow = new Date('2026-12-21T10:00:00.000Z')) {
  let currentNow = new Date(initialNow);
  const usersByClerk = new Map<string, IUser & { _id: Types.ObjectId }>();
  const subsByUser = new Map<string, ISubscription & { _id: Types.ObjectId }>();
  const usages = new Map<string, IUsage & { _id: Types.ObjectId }>();
  const payments: Array<IPayment & { _id: Types.ObjectId }> = [];
  const auditLogs: Array<IPaymentAuditLog & { _id: Types.ObjectId }> = [];
  const webhookEvents = new Map<string, { status: string; eventId: string | null }>();

  function seedUser(clerkUserId: string, wordsUsed = 45) {
    const userId = new Types.ObjectId();
    const now = new Date(currentNow);
    const user: IUser & { _id: Types.ObjectId } = {
      _id: userId,
      clerkUserId,
      email: `${clerkUserId}@example.com`,
      name: 'Sandbox User',
      plan: 'free',
      wordsUsed,
      freeWordLimit: 300,
      createdAt: now,
      updatedAt: now,
    };
    const sub: ISubscription & { _id: Types.ObjectId } = {
      _id: new Types.ObjectId(),
      userId,
      plan: 'free',
      status: 'active',
      billingInterval: null,
      paymentSource: 'free',
      monthlyWordLimit: 0,
      currentPeriodStart: now,
      currentPeriodEnd: null,
      lastOrderId: null,
      lastPaymentId: null,
      lastEventAt: null,
      billingCycleKey: null,
      cancelAtCycleEnd: false,
      cancelledAt: null,
      pendingPlan: null,
    };
    usersByClerk.set(clerkUserId, user);
    subsByUser.set(userId.toString(), sub);
    usages.set(`${userId.toString()}:lifetime`, {
      _id: new Types.ObjectId(),
      userId,
      totalWordsUsed: wordsUsed,
      requestCount: wordsUsed > 0 ? 1 : 0,
      billingPeriod: 'lifetime',
      updatedAt: now,
    });
    return { user, sub };
  }

  function computeCycle(
    existingSub: ISubscription,
    targetPlan: 'pro' | 'premium',
    billingInterval: 'monthly' | 'yearly',
    orderId: string,
    now: Date,
  ) {
    const months = billingInterval === 'yearly' ? 12 : 1;
    const isActivePaid =
      existingSub.plan !== 'free' &&
      existingSub.status === 'active' &&
      Boolean(existingSub.currentPeriodEnd && existingSub.currentPeriodEnd.getTime() > now.getTime());

    if (!isActivePaid) {
      return {
        action: 'subscription_activated' as const,
        periodStart: now,
        periodEnd: addUtcBillingMonths(now, months),
        cycleKey: `cf_ord_${orderId}`,
      };
    }

    if (existingSub.plan === targetPlan) {
      const sameInterval = (existingSub.billingInterval ?? 'monthly') === billingInterval;
      return {
        action: 'subscription_renewed' as const,
        periodStart: sameInterval ? existingSub.currentPeriodStart : now,
        periodEnd: addUtcBillingMonths(existingSub.currentPeriodEnd!, months),
        cycleKey:
          sameInterval && existingSub.billingCycleKey
            ? existingSub.billingCycleKey
            : `cf_ord_${orderId}`,
      };
    }

    return {
      action: 'subscription_upgraded' as const,
      periodStart: now,
      periodEnd: addUtcBillingMonths(now, months),
      cycleKey: `cf_ord_${orderId}`,
    };
  }

  const store: BillingStoreAdapter = {
    async ensureUser(authContext) {
      const existing = usersByClerk.get(authContext.clerkUserId) ?? seedUser(authContext.clerkUserId).user;
      const sub = subsByUser.get(existing._id.toString())!;
      const entitlement = resolveActiveSubscriptionEntitlement(existing, sub, currentNow);
      if (entitlement.isExpired && existing.plan !== 'free') {
        existing.plan = 'free';
        sub.plan = 'free';
        sub.status = 'expired';
        sub.billingInterval = null;
        sub.monthlyWordLimit = 0;
        sub.billingCycleKey = null;
      }
      return {
        userDoc: existing as unknown as UserDocument,
        subscription: sub as unknown as SubscriptionDocument,
      };
    },
    async findUserById(userId) {
      for (const u of usersByClerk.values()) {
        if (u._id.equals(userId)) return u as unknown as UserDocument;
      }
      return null;
    },
    async findUserByClerkId(clerkUserId) {
      return (usersByClerk.get(clerkUserId) ?? null) as unknown as UserDocument | null;
    },
    async findSubscriptionByUserId(userId) {
      return (subsByUser.get(userId.toString()) ?? null) as unknown as SubscriptionDocument | null;
    },
    async findPaymentByOrderId(orderId) {
      return (payments.find((p) => p.cashfreeOrderId === orderId) ??
        null) as unknown as PaymentDocument | null;
    },
    async findPaymentByPaymentId(paymentId) {
      return (payments.find((p) => p.cashfreePaymentId === paymentId) ??
        null) as unknown as PaymentDocument | null;
    },
    async listPaymentsForUser(userId, limit) {
      return payments
        .filter((p) => p.userId.equals(userId))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, limit)
        .map(
          (doc): PaymentHistoryItemDto => ({
            id: doc._id.toString(),
            plan: doc.plan,
            billingInterval: doc.billingInterval,
            billingProvider: doc.billingProvider,
            amountPaise: doc.amountPaise,
            currency: doc.currency,
            status: doc.status,
            signatureVerified: doc.signatureVerified,
            cashfreeOrderId: doc.cashfreeOrderId ?? null,
            cashfreePaymentId: doc.cashfreePaymentId ?? null,
            failureReason: doc.failureReason ?? null,
            refundStatus: doc.refundStatus,
            refundedAmountPaise: doc.refundedAmountPaise,
            paidAt: doc.paidAt ? doc.paidAt.toISOString() : null,
            createdAt: doc.createdAt.toISOString(),
          }),
        );
    },
    async runInTransaction(fn) {
      return fn(undefined);
    },
    async createOrderPayment(entry) {
      const created: IPayment & { _id: Types.ObjectId } = {
        _id: new Types.ObjectId(),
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
        createdAt: new Date(currentNow),
        updatedAt: new Date(currentNow),
      };
      payments.push(created);
      return created as unknown as PaymentDocument;
    },
    async updatePaymentRecord(paymentDocId, updates) {
      const doc = payments.find((p) => p._id.equals(paymentDocId));
      if (!doc) return null;
      Object.assign(doc, updates, { updatedAt: new Date(currentNow) });
      return doc as unknown as PaymentDocument;
    },
    async claimPaymentAndActivateSubscription(params) {
      const payment = payments.find((p) => p._id.equals(params.paymentDocId));
      const sub = Array.from(subsByUser.values()).find((s) => s._id.equals(params.subscriptionDocId));
      const user = Array.from(usersByClerk.values()).find((u) => u._id.equals(params.userId));
      if (!payment || !sub || !user) {
        throw new Error('Missing record in test harness');
      }

      if (payment.activationApplied) {
        return {
          activatedNow: false,
          subscription: {
            plan: sub.plan,
            status: sub.status,
            billingInterval: sub.billingInterval ?? null,
            paymentSource: sub.paymentSource ?? 'free',
            monthlyWordLimit: sub.monthlyWordLimit,
            currentPeriodStart: sub.currentPeriodStart.toISOString(),
            currentPeriodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
            cancelAtCycleEnd: false,
            cancelledAt: sub.cancelledAt ? sub.cancelledAt.toISOString() : null,
            pendingPlan: null,
            lastOrderId: sub.lastOrderId ?? null,
            lastPaymentId: sub.lastPaymentId ?? null,
          },
        };
      }

      payment.activationApplied = true;
      payment.status = 'captured';
      payment.cashfreePaymentId = params.cashfreePaymentId;
      payment.rawGatewayStatus = params.rawGatewayStatus;
      payment.signatureVerified = params.signatureVerified;
      payment.paidAt = params.paidAt;
      payment.failureReason = null;
      if (params.lastWebhookEventId) payment.lastWebhookEventId = params.lastWebhookEventId;

      const cycle = computeCycle(
        sub,
        params.targetPlan,
        params.billingInterval,
        params.cashfreeOrderId,
        params.now,
      );
      const previousPlan = sub.plan;
      const previousPeriodEnd = sub.currentPeriodEnd;

      sub.plan = params.targetPlan;
      sub.status = 'active';
      sub.billingInterval = params.billingInterval;
      sub.paymentSource = 'cashfree';
      sub.monthlyWordLimit = params.wordLimit;
      sub.currentPeriodStart = cycle.periodStart;
      sub.currentPeriodEnd = cycle.periodEnd;
      sub.billingCycleKey = cycle.cycleKey;
      sub.lastOrderId = params.cashfreeOrderId;
      sub.lastPaymentId = params.cashfreePaymentId;
      sub.lastEventAt = params.now;

      user.plan = params.targetPlan;
      payment.billingCycleStart = cycle.periodStart;
      payment.billingCycleEnd = cycle.periodEnd;

      const initialBucket = `${cycle.cycleKey}:m0`;
      if (!usages.has(`${user._id.toString()}:${initialBucket}`)) {
        usages.set(`${user._id.toString()}:${initialBucket}`, {
          _id: new Types.ObjectId(),
          userId: user._id,
          totalWordsUsed: 0,
          requestCount: 0,
          billingPeriod: initialBucket,
          updatedAt: params.now,
        });
      }

      auditLogs.push({
        _id: new Types.ObjectId(),
        action: cycle.action,
        paymentId: payment._id,
        userId: user._id,
        clerkUserId: user.clerkUserId,
        actorClerkUserId: params.actorClerkUserId,
        actorRole: params.actorRole,
        actorEmail: params.actorEmail ?? user.email,
        plan: params.targetPlan,
        billingInterval: params.billingInterval,
        amountPaise: payment.amountPaise,
        cashfreeOrderId: params.cashfreeOrderId,
        cashfreePaymentId: params.cashfreePaymentId,
        webhookEventId: params.lastWebhookEventId ?? null,
        previousPlan,
        previousPeriodEnd,
        newPeriodStart: cycle.periodStart,
        newPeriodEnd: cycle.periodEnd,
        reason: `Cashfree payment verified (${params.actorRole})`,
        createdAt: params.now,
      });

      return {
        activatedNow: true,
        subscription: {
          plan: sub.plan,
          status: sub.status,
          billingInterval: sub.billingInterval ?? null,
          paymentSource: sub.paymentSource ?? 'cashfree',
          monthlyWordLimit: sub.monthlyWordLimit,
          currentPeriodStart: sub.currentPeriodStart.toISOString(),
          currentPeriodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
          cancelAtCycleEnd: false,
          cancelledAt: null,
          pendingPlan: null,
          lastOrderId: sub.lastOrderId ?? null,
          lastPaymentId: sub.lastPaymentId ?? null,
        },
      };
    },
    async revokeSubscriptionForRefund(params) {
      const payment = payments.find((p) => p._id.equals(params.paymentDocId));
      const sub = Array.from(subsByUser.values()).find((s) => s._id.equals(params.subscriptionDocId));
      const user = Array.from(usersByClerk.values()).find((u) => u._id.equals(params.userId));
      const previousPlan = sub?.plan ?? 'free';

      if (payment) {
        if (params.isFullRefund) payment.status = 'refunded';
        payment.refundStatus = params.refundStatus;
        payment.refundId = params.refundId;
        payment.refundedAmountPaise = params.refundedAmountPaise;
        payment.refundedAt = params.refundedAt;
        if (params.webhookEventId) payment.lastWebhookEventId = params.webhookEventId;
      }

      if (
        !params.isFullRefund ||
        !sub ||
        sub.plan === 'free' ||
        (sub.lastOrderId && payment?.cashfreeOrderId !== sub.lastOrderId)
      ) {
        return { subscriptionRevoked: false, previousPlan };
      }

      sub.plan = 'free';
      sub.status = 'cancelled';
      sub.billingInterval = null;
      sub.monthlyWordLimit = 0;
      sub.billingCycleKey = null;
      sub.currentPeriodEnd = params.refundedAt;
      sub.cancelledAt = params.refundedAt;
      if (user) user.plan = 'free';
      return { subscriptionRevoked: true, previousPlan };
    },
    async appendAuditLog(entry) {
      auditLogs.push({
        _id: new Types.ObjectId(),
        ...entry,
        createdAt: new Date(currentNow),
      });
    },
    async claimWebhookEvent(params) {
      if (webhookEvents.has(params.eventKey)) {
        return { claimed: false, existingStatus: webhookEvents.get(params.eventKey)!.status };
      }
      webhookEvents.set(params.eventKey, { status: 'processing', eventId: params.eventId });
      return { claimed: true };
    },
    async finalizeWebhookEvent(eventKey, status) {
      const existing = webhookEvents.get(eventKey);
      if (existing) existing.status = status;
    },
  };

  return {
    store,
    payments,
    auditLogs,
    usages,
    seedUser,
    setNow: (next: Date) => {
      currentNow = new Date(next);
    },
    getNow: () => new Date(currentNow),
  };
}

function createMockCashfreeGateway(config?: {
  cfOrderId?: string;
  paymentSessionId?: string;
  orderAmountMajor?: number;
  orderCurrency?: string;
  orderStatus?: string;
  paymentStatus?: PaymentEntity['payment_status'];
  paymentAmountMajor?: number;
  paymentCurrency?: string;
  cfPaymentId?: string;
  customerIdOverride?: string;
  clerkTagOverride?: string;
  refunds?: RefundEntity[];
  noPayments?: boolean;
}): { gateway: CashfreeGatewayClient; createdRequests: CreateOrderRequest[] } {
  const createdRequests: CreateOrderRequest[] = [];
  const lastCreatedByOrderId = new Map<string, CreateOrderRequest>();

  const gateway: CashfreeGatewayClient = {
    async createOrder(params) {
      createdRequests.push(params);
      const orderId = params.order_id || `cf_ord_${createdRequests.length}`;
      lastCreatedByOrderId.set(orderId, params);
      return {
        cf_order_id: config?.cfOrderId ?? `2000${createdRequests.length}`,
        order_id: orderId,
        order_amount: params.order_amount,
        order_currency: params.order_currency,
        order_status: 'ACTIVE',
        payment_session_id:
          config?.paymentSessionId ?? `session_sandbox_${createdRequests.length}_${orderId}`,
        order_tags: params.order_tags,
      };
    },
    async fetchOrder(orderId) {
      const created = lastCreatedByOrderId.get(orderId);
      const fallbackAmount = created?.order_amount ?? 399;
      const defaultStatus =
        config?.paymentStatus === 'SUCCESS'
          ? 'PAID'
          : config?.orderStatus ?? 'ACTIVE';

      return {
        cf_order_id: config?.cfOrderId ?? '20001',
        order_id: orderId,
        order_amount: config?.orderAmountMajor ?? fallbackAmount,
        order_currency: config?.orderCurrency ?? 'INR',
        order_status: config?.orderStatus ?? defaultStatus,
        customer_details: {
          customer_id:
            config?.customerIdOverride ?? created?.customer_details?.customer_id ?? 'clerk_user',
        },
        order_tags: config?.clerkTagOverride
          ? { clerkUserId: config.clerkTagOverride }
          : created?.order_tags,
      };
    },
    async fetchOrderPayments(orderId) {
      if (config?.noPayments) return [];
      const created = lastCreatedByOrderId.get(orderId);
      const fallbackAmount = created?.order_amount ?? 399;
      const status = config?.paymentStatus ?? 'SUCCESS';
      return [
        {
          cf_payment_id: config?.cfPaymentId ?? `51000${createdRequests.length || 1}`,
          order_id: orderId,
          order_amount: config?.orderAmountMajor ?? fallbackAmount,
          order_currency: config?.orderCurrency ?? 'INR',
          payment_amount: config?.paymentAmountMajor ?? config?.orderAmountMajor ?? fallbackAmount,
          payment_currency: config?.paymentCurrency ?? config?.orderCurrency ?? 'INR',
          payment_status: status,
          is_captured: status === 'SUCCESS',
          payment_message:
            status === 'FAILED'
              ? 'Bank declined sandbox test card'
              : status === 'USER_DROPPED'
                ? 'Customer closed Cashfree checkout'
                : 'Transaction successful',
          payment_time: '2026-12-21T10:01:00Z',
          payment_completion_time: '2026-12-21T10:01:05Z',
        },
      ];
    },
    async fetchOrderRefunds() {
      return config?.refunds ?? [];
    },
  };

  return { gateway, createdRequests };
}

test('Cashfree webhook signature + replay timestamp verification is timing-safe and rejects stale or forged requests', () => {
  const secret = 'cf_webhook_secret_xyz';
  const rawBody = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: 'cf_1' } } });
  const nowMs = Date.UTC(2026, 11, 21, 10, 0, 0);
  const validTs = String(nowMs);
  const validSig = signCashfreeWebhook(rawBody, validTs, secret);

  assert.equal(
    verifyCashfreeWebhookSignature({
      rawBody,
      timestamp: validTs,
      signature: validSig,
      secrets: [secret],
      nowMs,
      toleranceSeconds: 600,
    }).valid,
    true,
  );

  // Supports clientSecret fallback when dedicated webhookSecret omitted
  assert.equal(
    verifyCashfreeWebhookSignature({
      rawBody,
      timestamp: validTs,
      signature: validSig,
      secrets: [undefined, secret],
      nowMs,
    }).valid,
    true,
  );

  // Tampered payload rejected
  assert.equal(
    verifyCashfreeWebhookSignature({
      rawBody: rawBody.replace('cf_1', 'cf_2'),
      timestamp: validTs,
      signature: validSig,
      secrets: [secret],
      nowMs,
    }).valid,
    false,
  );

  // Wrong signature rejected
  assert.equal(
    verifyCashfreeWebhookSignature({
      rawBody,
      timestamp: validTs,
      signature: Buffer.from('forged_signature').toString('base64'),
      secrets: [secret],
      nowMs,
    }).valid,
    false,
  );

  // Replay timestamp outside 10-minute window rejected
  const staleTs = String(nowMs - 15 * 60 * 1000);
  const staleSig = signCashfreeWebhook(rawBody, staleTs, secret);
  assert.equal(
    verifyCashfreeWebhookSignature({
      rawBody,
      timestamp: staleTs,
      signature: staleSig,
      secrets: [secret],
      nowMs,
      toleranceSeconds: 600,
    }).valid,
    false,
  );

  assert.equal(parseAndValidateWebhookTimestamp('not-a-number', nowMs).valid, false);
});

test('server-side pricing, INR major conversion, and input validation reject client tampering', () => {
  const catalog = getBillingPlanCatalog(TEST_BILLING_CONFIG);
  const free = catalog.find((p) => p.id === 'free')!;
  const pro = catalog.find((p) => p.id === 'pro')!;
  const premium = catalog.find((p) => p.id === 'premium')!;

  assert.equal(free.wordLimit, 300);
  assert.equal(free.pricePaise, 0);
  assert.equal(pro.pricePaise, 39_900);
  assert.equal(pro.yearlyPricePaise, 299_900);
  assert.equal(pro.wordLimit, 30_000);
  assert.equal(premium.pricePaise, 69_900);
  assert.equal(premium.yearlyPricePaise, 599_900);
  assert.equal(premium.wordLimit, 100_000);

  assert.deepEqual(validateCheckoutPayload({ plan: 'pro', billingInterval: 'yearly' }), {
    plan: 'pro',
    billingInterval: 'yearly',
  });
  assert.deepEqual(validateVerifyPaymentPayload({ order_id: 'cf_hai_order_123' }), {
    orderId: 'cf_hai_order_123',
  });

  for (const tampered of [
    { plan: 'pro', amount: 1 },
    { plan: 'pro', order_amount: 1 },
    { plan: 'pro', wordLimit: 999999 },
    { plan: 'pro', userId: 'victim_id' },
    { plan: 'free' },
  ]) {
    assert.throws(() => validateCheckoutPayload(tampered), AppError);
  }

  for (const tamperedVerify of [
    { order_id: 'cf_123', payment_status: 'SUCCESS' },
    { order_id: { $ne: '' } },
    {},
  ]) {
    assert.throws(() => validateVerifyPaymentPayload(tamperedVerify), AppError);
  }

  assert.throws(() => validateAdminRevokePayload({ reason: 'bad' }), AppError);
  assert.deepEqual(validateAdminRevokePayload({ reason: 'Refunded by merchant support' }), {
    reason: 'Refunded by merchant support',
  });
});

test('successful payments activate Monthly/Yearly Pro & Premium with Free balance preserved and duplicate processing blocked', async () => {
  const harness = createInMemoryCashfreeBillingHarness(new Date('2026-12-21T08:00:00.000Z'));
  const userMonthlyPro = harness.seedUser('clerk_pro_monthly', 45);
  const userYearlyPro = harness.seedUser('clerk_pro_yearly', 120);
  const userMonthlyPrem = harness.seedUser('clerk_prem_monthly', 15);
  const userYearlyPrem = harness.seedUser('clerk_prem_yearly', 290);

  const mockGw = createMockCashfreeGateway({ paymentStatus: 'SUCCESS' });
  const service = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: harness.store,
    getGateway: () => mockGw.gateway,
    now: () => harness.getNow(),
  });

  // 1. Monthly Pro -> ₹399 (399.00 INR), +1 UTC month, 30,000 words/mo
  const ordProM = await service.createOrderCheckout(
    { clerkUserId: 'clerk_pro_monthly' },
    'pro',
    'monthly',
  );
  assert.equal(ordProM.amountPaise, 39_900);
  assert.equal(mockGw.createdRequests[0]?.order_amount, 399);
  assert.equal(mockGw.createdRequests[0]?.order_currency, 'INR');
  assert.equal(userMonthlyPro.user.plan, 'free'); // still Free prior to server verification

  const verProM = await service.verifyPayment(
    { clerkUserId: 'clerk_pro_monthly' },
    { orderId: ordProM.orderId },
  );
  assert.equal(verProM.verificationStatus, 'active');
  assert.equal(verProM.plan, 'pro');
  assert.equal(userMonthlyPro.user.wordsUsed, 45); // Free lifetime words preserved!
  assert.equal(userMonthlyPro.user.freeWordLimit, 300);
  assert.equal(userMonthlyPro.sub.currentPeriodEnd?.toISOString(), '2027-01-21T08:00:00.000Z');

  // Duplicate verifyPayment call is idempotent and does NOT double-extend expiry
  const dupVer = await service.verifyPayment(
    { clerkUserId: 'clerk_pro_monthly' },
    { orderId: ordProM.orderId },
  );
  assert.equal(dupVer.alreadyProcessed, true);
  assert.equal(userMonthlyPro.sub.currentPeriodEnd?.toISOString(), '2027-01-21T08:00:00.000Z');

  // 2. Yearly Pro -> ₹2,999 (2999.00 INR), +12 UTC months, monthly bucket rotation
  const ordProY = await service.createOrderCheckout(
    { clerkUserId: 'clerk_pro_yearly' },
    'pro',
    'yearly',
  );
  assert.equal(ordProY.amountPaise, 299_900);
  assert.equal(mockGw.createdRequests[1]?.order_amount, 2999);
  await service.verifyPayment({ clerkUserId: 'clerk_pro_yearly' }, { orderId: ordProY.orderId });
  assert.equal(userYearlyPro.user.plan, 'pro');
  assert.equal(userYearlyPro.sub.monthlyWordLimit, 30_000);
  assert.equal(userYearlyPro.sub.currentPeriodEnd?.toISOString(), '2027-12-21T08:00:00.000Z');

  // 3. Monthly Premium -> ₹699 (699.00 INR), +1 UTC month, 100,000 words/mo
  const ordPremM = await service.createOrderCheckout(
    { clerkUserId: 'clerk_prem_monthly' },
    'premium',
    'monthly',
  );
  assert.equal(ordPremM.amountPaise, 69_900);
  assert.equal(mockGw.createdRequests[2]?.order_amount, 699);
  await service.verifyPayment({ clerkUserId: 'clerk_prem_monthly' }, { orderId: ordPremM.orderId });
  assert.equal(userMonthlyPrem.user.plan, 'premium');
  assert.equal(userMonthlyPrem.sub.monthlyWordLimit, 100_000);
  assert.equal(userMonthlyPrem.sub.currentPeriodEnd?.toISOString(), '2027-01-21T08:00:00.000Z');

  // 4. Yearly Premium -> ₹5,999 (5999.00 INR), +12 UTC months, 100,000 words/mo
  const ordPremY = await service.createOrderCheckout(
    { clerkUserId: 'clerk_prem_yearly' },
    'premium',
    'yearly',
  );
  assert.equal(ordPremY.amountPaise, 599_900);
  assert.equal(mockGw.createdRequests[3]?.order_amount, 5999);
  await service.verifyPayment({ clerkUserId: 'clerk_prem_yearly' }, { orderId: ordPremY.orderId });
  assert.equal(userYearlyPrem.user.plan, 'premium');
  assert.equal(userYearlyPrem.sub.monthlyWordLimit, 100_000);
  assert.equal(userYearlyPrem.sub.currentPeriodEnd?.toISOString(), '2027-12-21T08:00:00.000Z');
});

test('failure paths: failed payment, cancelled checkout, pending payment, wrong amount/currency, and customer isolation', async () => {
  const harness = createInMemoryCashfreeBillingHarness();
  const userA = harness.seedUser('clerk_fail_a', 20);
  harness.seedUser('clerk_attacker_b', 0);

  // Failed payment -> 402 PAYMENT_FAILED, stays Free
  const gwFail = createMockCashfreeGateway({ paymentStatus: 'FAILED' });
  const svcFail = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: harness.store,
    getGateway: () => gwFail.gateway,
    now: () => harness.getNow(),
  });
  const oFail = await svcFail.createOrderCheckout({ clerkUserId: 'clerk_fail_a' }, 'pro', 'monthly');
  await assert.rejects(
    () => svcFail.verifyPayment({ clerkUserId: 'clerk_fail_a' }, { orderId: oFail.orderId }),
    (err: unknown) => err instanceof AppError && err.statusCode === 402 && err.code === 'PAYMENT_FAILED',
  );
  assert.equal(userA.user.plan, 'free');

  // Cancelled checkout (USER_DROPPED) -> 402 PAYMENT_CANCELLED, stays Free
  const gwCancel = createMockCashfreeGateway({ paymentStatus: 'USER_DROPPED' });
  const svcCancel = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: harness.store,
    getGateway: () => gwCancel.gateway,
    now: () => harness.getNow(),
  });
  const oCancel = await svcCancel.createOrderCheckout({ clerkUserId: 'clerk_fail_a' }, 'pro', 'monthly');
  await assert.rejects(
    () => svcCancel.verifyPayment({ clerkUserId: 'clerk_fail_a' }, { orderId: oCancel.orderId }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 402 && err.code === 'PAYMENT_CANCELLED',
  );
  assert.equal(userA.user.plan, 'free');

  // Cross-user isolation: Attacker B cannot verify User A's order
  await assert.rejects(
    () => svcCancel.verifyPayment({ clerkUserId: 'clerk_attacker_b' }, { orderId: oCancel.orderId }),
    (err: unknown) => err instanceof AppError && err.code === 'PAYMENT_OWNERSHIP_MISMATCH',
  );

  // Pending payment (no capture yet) -> verificationStatus: 'pending', stays Free
  const gwPending = createMockCashfreeGateway({ paymentStatus: 'PENDING' });
  const svcPending = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: harness.store,
    getGateway: () => gwPending.gateway,
    now: () => harness.getNow(),
  });
  const oPending = await svcPending.createOrderCheckout({ clerkUserId: 'clerk_fail_a' }, 'pro', 'monthly');
  const resPending = await svcPending.verifyPayment(
    { clerkUserId: 'clerk_fail_a' },
    { orderId: oPending.orderId },
  );
  assert.equal(resPending.verificationStatus, 'pending');
  assert.equal(userA.user.plan, 'free');

  // Incorrect amount / currency returned from gateway -> rejected with PAYMENT_AMOUNT_MISMATCH
  const gwBadAmt = createMockCashfreeGateway({
    paymentStatus: 'SUCCESS',
    orderAmountMajor: 10,
    paymentAmountMajor: 10,
  });
  const svcBadAmt = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: harness.store,
    getGateway: () => gwBadAmt.gateway,
    now: () => harness.getNow(),
  });
  const oBadAmt = await svcBadAmt.createOrderCheckout({ clerkUserId: 'clerk_fail_a' }, 'pro', 'monthly');
  await assert.rejects(
    () => svcBadAmt.verifyPayment({ clerkUserId: 'clerk_fail_a' }, { orderId: oBadAmt.orderId }),
    (err: unknown) => err instanceof AppError && err.code === 'PAYMENT_AMOUNT_MISMATCH',
  );
  assert.equal(userA.user.plan, 'free');
});

test('Cashfree webhooks: delayed activation, duplicate idempotency, out-of-order failure ignored, wrong amount rejected, and full refund revocation', async () => {
  const harness = createInMemoryCashfreeBillingHarness(new Date('2026-12-21T10:00:00.000Z'));
  const buyer = harness.seedUser('clerk_webhook_user', 10);

  const gwPending = createMockCashfreeGateway({ paymentStatus: 'PENDING' });
  const service = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: harness.store,
    getGateway: () => gwPending.gateway,
    now: () => harness.getNow(),
  });

  const order = await service.createOrderCheckout(
    { clerkUserId: 'clerk_webhook_user' },
    'premium',
    'monthly',
  );
  const pendingVerify = await service.verifyPayment(
    { clerkUserId: 'clerk_webhook_user' },
    { orderId: order.orderId },
  );
  assert.equal(pendingVerify.verificationStatus, 'pending');
  assert.equal(buyer.user.plan, 'free');

  const tsMs = String(harness.getNow().getTime());

  // Delayed PAYMENT_SUCCESS_WEBHOOK with incorrect amount must NOT activate
  const badAmtBody = JSON.stringify({
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    event_time: '2026-12-21T10:02:00+05:30',
    data: {
      order: { order_id: order.orderId, order_amount: 1.0, order_currency: 'INR' },
      payment: { cf_payment_id: '510999', payment_amount: 1.0, payment_currency: 'INR', payment_status: 'SUCCESS' },
    },
  });
  await service.processWebhook({
    rawBody: badAmtBody,
    timestamp: tsMs,
    signature: signCashfreeWebhook(badAmtBody, tsMs, TEST_BILLING_CONFIG.webhookSecret!),
    idempotencyKeyHeader: 'cf_evt_bad_amt',
  });
  assert.equal(buyer.user.plan, 'free');

  // Re-create clean order for valid delayed webhook settlement
  const order2 = await service.createOrderCheckout(
    { clerkUserId: 'clerk_webhook_user' },
    'premium',
    'monthly',
  );
  const successBody = JSON.stringify({
    type: 'PAYMENT_SUCCESS_WEBHOOK',
    event_time: '2026-12-21T10:03:00+05:30',
    data: {
      order: { order_id: order2.orderId, cf_order_id: '20002', order_amount: 699, order_currency: 'INR' },
      payment: {
        cf_payment_id: '520001',
        payment_amount: 699,
        payment_currency: 'INR',
        payment_status: 'SUCCESS',
        payment_time: '2026-12-21T10:03:00Z',
      },
    },
  });
  const successSig = signCashfreeWebhook(successBody, tsMs, TEST_BILLING_CONFIG.webhookSecret!);

  const whSuccess = await service.processWebhook({
    rawBody: successBody,
    timestamp: tsMs,
    signature: successSig,
    idempotencyKeyHeader: 'cf_evt_success_1',
  });
  assert.equal(whSuccess.status, 'processed');
  assert.equal(buyer.user.plan, 'premium');
  assert.equal(buyer.sub.lastPaymentId, '520001');

  // Duplicate webhook replay must deduplicate cleanly
  const whDup = await service.processWebhook({
    rawBody: successBody,
    timestamp: tsMs,
    signature: successSig,
    idempotencyKeyHeader: 'cf_evt_success_1',
  });
  assert.equal(whDup.deduplicated, true);
  assert.equal(whDup.status, 'deduplicated');

  // Out-of-order delayed PAYMENT_FAILED_WEBHOOK for same already-captured order must be ignored
  const lateFailBody = JSON.stringify({
    type: 'PAYMENT_FAILED_WEBHOOK',
    event_time: '2026-12-21T10:04:00+05:30',
    data: {
      order: { order_id: order2.orderId, order_amount: 699, order_currency: 'INR' },
      payment: { cf_payment_id: '520001', payment_status: 'FAILED' },
    },
  });
  const whLateFail = await service.processWebhook({
    rawBody: lateFailBody,
    timestamp: tsMs,
    signature: signCashfreeWebhook(lateFailBody, tsMs, TEST_BILLING_CONFIG.webhookSecret!),
    idempotencyKeyHeader: 'cf_evt_late_fail',
  });
  assert.equal(whLateFail.status, 'ignored');
  assert.equal(buyer.user.plan, 'premium');

  // Full refund webhook revokes Premium back to Free with history/Free allowance preserved
  const refundBody = JSON.stringify({
    type: 'REFUND_STATUS_WEBHOOK',
    event_time: '2026-12-21T11:00:00+05:30',
    data: {
      refund: {
        cf_refund_id: 'ref_9001',
        cf_payment_id: '520001',
        order_id: order2.orderId,
        refund_amount: 699,
        refund_currency: 'INR',
        refund_status: 'SUCCESS',
      },
    },
  });
  const whRefund = await service.processWebhook({
    rawBody: refundBody,
    timestamp: tsMs,
    signature: signCashfreeWebhook(refundBody, tsMs, TEST_BILLING_CONFIG.webhookSecret!),
    idempotencyKeyHeader: 'cf_evt_refund_1',
  });
  assert.equal(whRefund.status, 'processed');
  assert.equal(buyer.user.plan, 'free');
  assert.equal(buyer.sub.status, 'cancelled');
  assert.equal(buyer.user.wordsUsed, 10);
});

test('renewals, Pro-to-Premium upgrade, yearly monthly usage resets, and automatic expiry fallback to Free', async (t) => {
  const harness = createInMemoryCashfreeBillingHarness(new Date('2026-12-21T08:00:00.000Z'));
  const buyer = harness.seedUser('clerk_lifecycle_cf', 50);

  const mockGw = createMockCashfreeGateway({ paymentStatus: 'SUCCESS' });
  const service = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: harness.store,
    getGateway: () => mockGw.gateway,
    now: () => harness.getNow(),
  });

  // 1. Activate Monthly Pro -> 2027-01-21
  const o1 = await service.createOrderCheckout({ clerkUserId: 'clerk_lifecycle_cf' }, 'pro', 'monthly');
  await service.verifyPayment({ clerkUserId: 'clerk_lifecycle_cf' }, { orderId: o1.orderId });
  assert.equal(buyer.sub.currentPeriodEnd?.toISOString(), '2027-01-21T08:00:00.000Z');

  // 2. Renewal extends from existing expiry -> 2027-02-21
  const o2 = await service.createOrderCheckout({ clerkUserId: 'clerk_lifecycle_cf' }, 'pro', 'monthly');
  await service.verifyPayment({ clerkUserId: 'clerk_lifecycle_cf' }, { orderId: o2.orderId });
  assert.equal(buyer.sub.currentPeriodEnd?.toISOString(), '2027-02-21T08:00:00.000Z');

  // 3. Upgrade Pro -> Yearly Premium
  harness.setNow(new Date('2026-12-25T08:00:00.000Z'));
  const o3 = await service.createOrderCheckout(
    { clerkUserId: 'clerk_lifecycle_cf' },
    'premium',
    'yearly',
  );
  await service.verifyPayment({ clerkUserId: 'clerk_lifecycle_cf' }, { orderId: o3.orderId });
  assert.equal(buyer.user.plan, 'premium');
  assert.equal(buyer.sub.monthlyWordLimit, 100_000);
  assert.equal(buyer.sub.currentPeriodEnd?.toISOString(), '2027-12-25T08:00:00.000Z');

  // Cannot downgrade Premium -> Pro mid-cycle
  await assert.rejects(
    () => service.createOrderCheckout({ clerkUserId: 'clerk_lifecycle_cf' }, 'pro', 'monthly'),
    (err: unknown) => err instanceof AppError && err.code === 'PLAN_DOWNGRADE_NOT_ALLOWED_MID_CYCLE',
  );

  // Yearly monthly quota bucket rotation
  const month0 = resolveActiveSubscriptionEntitlement(
    buyer.user,
    buyer.sub,
    new Date('2026-12-28T08:00:00.000Z'),
  );
  const month2 = resolveActiveSubscriptionEntitlement(
    buyer.user,
    buyer.sub,
    new Date('2027-02-26T08:00:00.000Z'),
  );
  assert.equal(month0.billingPeriod, `cf_ord_${o3.orderId}:m0`);
  assert.equal(month2.billingPeriod, `cf_ord_${o3.orderId}:m2`);
  assert.notEqual(month0.billingPeriod, month2.billingPeriod);
  assert.equal(month2.hasActivePaidAccess, true);

  // Immediate paid access cutoff at expiry + request-time fallback to Free
  const expiredView = resolveActiveSubscriptionEntitlement(
    buyer.user,
    buyer.sub,
    new Date('2027-12-26T08:00:00.000Z'),
  );
  assert.equal(expiredView.isExpired, true);
  assert.equal(expiredView.hasActivePaidAccess, false);

  harness.setNow(new Date('2027-12-26T08:05:00.000Z'));
  const revertedAccount = await harness.store.ensureUser({ clerkUserId: 'clerk_lifecycle_cf' });
  assert.equal(revertedAccount.userDoc.plan, 'free');
  assert.equal(revertedAccount.userDoc.wordsUsed, 50);
  assert.equal(revertedAccount.userDoc.freeWordLimit, SUBSCRIPTION_PLANS.free.wordLimit);

  // Background expiry sweep idempotency
  let sweepUpdates = 0;
  const subFindOneMock = mock.method(SubscriptionModel, 'findOneAndUpdate', async () => {
    sweepUpdates += 1;
    return sweepUpdates === 1
      ? { ...buyer.sub, plan: 'free', status: 'expired', monthlyWordLimit: 0 }
      : null;
  });
  const subFindMock = mock.method(SubscriptionModel, 'find', async () => [
    buyer.sub as unknown as SubscriptionDocument,
  ]);
  const userFindByIdMock = mock.method(UserModel, 'findById', async () => buyer.user);
  const userUpdateMock = mock.method(UserModel, 'updateOne', async () => ({ modifiedCount: 1 }));
  const auditCreateMock = mock.method(PaymentAuditLogModel, 'create', async () => ({}));
  t.after(() => {
    subFindOneMock.mock.restore();
    subFindMock.mock.restore();
    userFindByIdMock.mock.restore();
    userUpdateMock.mock.restore();
    auditCreateMock.mock.restore();
  });

  const firstExpire = await expirePaidSubscriptionAtomically({
    subscription: buyer.sub as unknown as SubscriptionDocument,
    userDoc: buyer.user as unknown as UserDocument,
  });
  assert.equal(firstExpire.transitioned, true);

  const secondSweep = await expireDueSubscriptionsSweep(new Date('2027-12-26T09:00:00.000Z'));
  assert.equal(secondSweep.scannedCount, 1);
  assert.equal(secondSweep.expiredCount, 0);
});

test('admin authorization, overview (with Pro/Premium counts), transaction reconciliation, customer history, revoke, and HTTP endpoint guards', async (t) => {
  assert.equal(
    await isAuthorizedAdmin(
      { clerkUserId: 'usr_customer', sessionId: 's1', emailFromClaims: 'cust@example.com' },
      { adminConfig: { userIds: ['usr_admin_1'], email: 'admin@example.com', configured: true } },
    ),
    false,
  );
  assert.equal(
    await isAuthorizedAdmin(
      { clerkUserId: 'usr_admin_1', sessionId: 's2', emailFromClaims: 'admin@example.com' },
      { adminConfig: { userIds: ['usr_admin_1'], email: 'admin@example.com', configured: true } },
    ),
    true,
  );

  const restrictedAdminService = createAdminPaymentService({
    checkIsAdmin: async (ctx) => ctx.clerkUserId === 'usr_admin_1',
    identityResolver: async (ctx) => ({ email: `${ctx.clerkUserId}@example.com`, name: 'User' }),
  });

  await assert.rejects(
    () => restrictedAdminService.getOverview({ clerkUserId: 'usr_customer' }),
    (err: unknown) => err instanceof AppError && err.code === 'ADMIN_ACCESS_REQUIRED',
  );
  await assert.rejects(
    () => restrictedAdminService.listTransactions({ clerkUserId: 'usr_customer' }, { status: 'all', search: '', page: 1, limit: 20 }),
    (err: unknown) => err instanceof AppError && err.code === 'ADMIN_ACCESS_REQUIRED',
  );
  await assert.rejects(
    () => restrictedAdminService.revokeSubscription({ clerkUserId: 'usr_customer' }, new Types.ObjectId().toString(), 'Unauthorized hijack'),
    (err: unknown) => err instanceof AppError && err.code === 'ADMIN_ACCESS_REQUIRED',
  );

  const targetUserId = new Types.ObjectId();
  const targetSubId = new Types.ObjectId();
  const mockSub = {
    _id: targetSubId,
    userId: targetUserId,
    plan: 'pro' as const,
    status: 'active' as const,
    billingInterval: 'monthly' as const,
    paymentSource: 'cashfree' as const,
    monthlyWordLimit: 30_000,
    currentPeriodStart: new Date('2026-12-21T00:00:00.000Z'),
    currentPeriodEnd: new Date('2027-01-21T00:00:00.000Z'),
    lastOrderId: 'cf_hai_ord_1',
    lastPaymentId: 'cf_pay_1',
    lastEventAt: new Date('2026-12-21T00:00:00.000Z'),
    cancelAtCycleEnd: false,
    cancelledAt: null,
  };

  let countCall = 0;
  const payAggMock = mock.method(PaymentModel, 'aggregate', async () => [
    { _id: 'captured', count: 3, totalAmount: 109_800, totalRefunded: 0 },
    { _id: 'failed', count: 1, totalAmount: 39_900, totalRefunded: 0 },
  ]);
  const subCountMock = mock.method(SubscriptionModel, 'countDocuments', async () => {
    countCall += 1;
    // Calls: activePaidCount=3, expiredCount=1, proCount=2, premiumCount=1
    return [3, 1, 2, 1][(countCall - 1) % 4]!;
  });
  const userFindByIdMock = mock.method(UserModel, 'findById', () => ({
    select: () => ({
      lean: async () => ({
        _id: targetUserId,
        clerkUserId: 'clerk_sub_target',
        email: 'customer@example.com',
        name: 'Customer Target',
      }),
    }),
    then: (resolve: (v: unknown) => unknown) =>
      Promise.resolve({
        _id: targetUserId,
        clerkUserId: 'clerk_sub_target',
        email: 'customer@example.com',
        name: 'Customer Target',
        plan: 'pro',
      }).then(resolve),
  }));
  const subFindOneMock = mock.method(SubscriptionModel, 'findOne', () => ({
    lean: async () => mockSub,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(mockSub).then(resolve),
  }));
  const payFindMock = mock.method(PaymentModel, 'find', () => ({
    sort: () => ({
      limit: () => ({
        lean: async () => [
          {
            _id: new Types.ObjectId(),
            userId: targetUserId,
            clerkUserId: 'clerk_sub_target',
            customerEmail: 'customer@example.com',
            plan: 'pro',
            billingInterval: 'monthly',
            billingProvider: 'cashfree',
            mode: 'sandbox',
            cashfreeOrderId: 'cf_hai_ord_1',
            cashfreePaymentId: 'cf_pay_1',
            amountPaise: 39_900,
            currency: 'INR',
            status: 'captured',
            signatureVerified: true,
            activationApplied: true,
            refundStatus: 'none',
            refundedAmountPaise: 0,
            createdAt: new Date('2026-12-21T00:00:00.000Z'),
            updatedAt: new Date('2026-12-21T00:00:00.000Z'),
          },
        ],
      }),
    }),
  }));
  const auditFindMock = mock.method(PaymentAuditLogModel, 'find', () => ({
    sort: () => ({
      limit: () => ({
        lean: async () => [],
      }),
    }),
  }));
  const subFindOneUpdateMock = mock.method(SubscriptionModel, 'findOneAndUpdate', async () => ({
    ...mockSub,
    plan: 'free',
    status: 'cancelled',
    billingInterval: null,
    monthlyWordLimit: 0,
    toObject() {
      return this;
    },
  }));
  const userUpdateMock = mock.method(UserModel, 'updateOne', async () => ({ modifiedCount: 1 }));
  const auditCreateMock = mock.method(PaymentAuditLogModel, 'create', async () => ({}));

  t.after(() => {
    payAggMock.mock.restore();
    subCountMock.mock.restore();
    userFindByIdMock.mock.restore();
    subFindOneMock.mock.restore();
    payFindMock.mock.restore();
    auditFindMock.mock.restore();
    subFindOneUpdateMock.mock.restore();
    userUpdateMock.mock.restore();
    auditCreateMock.mock.restore();
  });

  const adminCtx: AuthenticatedContext = {
    clerkUserId: 'usr_admin_1',
    emailFromClaims: 'admin@example.com',
  };
  const overview = await restrictedAdminService.getOverview(adminCtx);
  assert.equal(overview.totalSuccessfulPayments, 3);
  assert.equal(overview.totalRevenuePaise, 109_800);
  assert.equal(overview.failedTransactions, 1);
  assert.equal(overview.activePaidSubscriptions, 3);
  assert.equal(overview.proCustomerCount, 2);
  assert.equal(overview.premiumCustomerCount, 1);

  const subDetail = await restrictedAdminService.getSubscriptionDetail(
    adminCtx,
    targetUserId.toString(),
  );
  assert.equal(subDetail.subscription.customerEmail, 'customer@example.com');
  assert.equal(subDetail.payments.length, 1);
  assert.equal(subDetail.payments[0]?.cashfreeOrderId, 'cf_hai_ord_1');

  const revoked = await restrictedAdminService.revokeSubscription(
    adminCtx,
    targetUserId.toString(),
    'Manual sandbox revocation audit',
  );
  assert.equal(revoked.subscription.plan, 'free');
  assert.equal(revoked.subscription.status, 'cancelled');

  // Reconcile pending local Cashfree payment where Cashfree reports SUCCESS remotely
  const recHarness = createInMemoryCashfreeBillingHarness(new Date('2026-12-21T10:00:00.000Z'));
  const recUser = recHarness.seedUser('clerk_rec_cf_user', 0);
  const recPaymentId = new Types.ObjectId();
  await recHarness.store.createOrderPayment({
    userId: recUser.user._id,
    clerkUserId: recUser.user.clerkUserId,
    customerEmail: recUser.user.email,
    plan: 'pro',
    billingInterval: 'monthly',
    mode: 'sandbox',
    cashfreeOrderId: 'cf_rec_ord_001',
    amountPaise: 39_900,
    currency: 'INR',
    status: 'created',
    signatureVerified: false,
  });
  recHarness.payments[0]!._id = recPaymentId;

  const payFindByIdMock = mock.method(PaymentModel, 'findById', async () => recHarness.payments[0]);
  t.after(() => {
    payFindByIdMock.mock.restore();
  });

  const recService = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: recHarness.store,
    getGateway: () =>
      createMockCashfreeGateway({
        paymentStatus: 'SUCCESS',
        orderAmountMajor: 399,
        paymentAmountMajor: 399,
        cfPaymentId: 'cf_pay_reconciled_001',
      }).gateway,
    now: () => recHarness.getNow(),
  });

  const recOutcome = await recService.reconcilePaymentById(
    adminCtx,
    'admin@example.com',
    recPaymentId.toString(),
  );
  assert.equal(recOutcome.updatedStatus, 'captured');
  assert.equal(recOutcome.activationApplied, true);
  assert.equal(recUser.user.plan, 'pro');
  assert.equal(recHarness.payments[0]?.cashfreePaymentId, 'cf_pay_reconciled_001');

  // Verify HTTP endpoint security & missing Cashfree webhook header rejection
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  assert.equal((await fetch(`${baseUrl}/api/v1/payments/manual/config`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/v1/billing/orders`, { method: 'POST' })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/v1/admin/overview`)).status, 401);
  assert.equal(
    (
      await fetch(`${baseUrl}/api/v1/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).status,
    401,
  );
});

test('Cashfree Sandbox SDK initialization fails safely without keys and blocks accidental production activation', () => {
  // Missing credentials fail safely without exposing secrets
  assert.throws(
    () =>
      getCashfreeGatewayClient({
        clientId: '',
        clientSecret: '',
        environment: 'sandbox',
      }),
    (err: unknown) => err instanceof AppError && err.statusCode === 503 && err.code === 'PAYMENTS_NOT_CONFIGURED',
  );

  // Valid Sandbox configuration initializes Cashfree client cleanly
  const sandboxClient = getCashfreeGatewayClient({
    clientId: 'sandbox_test_client_id_safe',
    clientSecret: 'sandbox_test_client_secret_safe',
    environment: 'sandbox',
    apiVersion: '2026-01-01',
  });
  assert.equal(typeof sandboxClient.createOrder, 'function');
  assert.equal(typeof sandboxClient.fetchOrder, 'function');
  assert.equal(typeof sandboxClient.fetchOrderPayments, 'function');
  assert.equal(typeof sandboxClient.fetchOrderRefunds, 'function');

  // Accidental production activation is blocked in development/test or without explicit opt-in
  const devProd = validateCashfreeEnvironmentSetting({
    rawEnvironment: 'production',
    nodeEnv: 'development',
    appBaseUrl: 'https://app.humanizeai.example',
    allowProductionOverride: 'true',
  });
  assert.ok(devProd.environmentError);

  const missingOptIn = validateCashfreeEnvironmentSetting({
    rawEnvironment: 'production',
    nodeEnv: 'production',
    appBaseUrl: 'https://app.humanizeai.example',
    allowProductionOverride: undefined,
  });
  assert.ok(missingOptIn.environmentError);

  const localhostProd = validateCashfreeEnvironmentSetting({
    rawEnvironment: 'production',
    nodeEnv: 'production',
    appBaseUrl: 'http://localhost:3000',
    allowProductionOverride: 'true',
  });
  assert.ok(localhostProd.environmentError);

  const validSandbox = validateCashfreeEnvironmentSetting({
    rawEnvironment: 'sandbox',
    nodeEnv: 'development',
    appBaseUrl: 'http://localhost:3000',
  });
  assert.equal(validSandbox.environment, 'sandbox');
  assert.equal(validSandbox.environmentError, undefined);
});

test('Nullable unique indexes on PaymentModel and WebhookEventModel use partialFilterExpression rather than sparse', () => {
  const paymentIndexes = PaymentModel.schema.indexes();
  for (const field of ['cashfreeOrderId', 'cashfreePaymentId'] as const) {
    const match = paymentIndexes.find(([keys]) => keys[field] === 1);
    assert.ok(match, `Missing index on PaymentModel.${field}`);
    const [, options] = match;
    assert.equal(options.unique, true);
    assert.notEqual(options.sparse, true);
    assert.deepEqual(options.partialFilterExpression, { [field]: { $type: 'string' } });
  }

  const webhookIndexes = WebhookEventModel.schema.indexes();
  const eventIdIndex = webhookIndexes.find(([keys]) => keys.eventId === 1);
  assert.ok(eventIdIndex, 'Missing index on WebhookEventModel.eventId');
  assert.equal(eventIdIndex[1].unique, true);
  assert.notEqual(eventIdIndex[1].sparse, true);
  assert.deepEqual(eventIdIndex[1].partialFilterExpression, { eventId: { $type: 'string' } });
});

test('verifyPayment never reports terminal failure when Cashfree order_status is PAID during payment-list lag', async () => {
  const harness = createInMemoryCashfreeBillingHarness();
  harness.seedUser('clerk_paid_race', 0);

  let returnSuccessNow = false;
  const gwLag = createMockCashfreeGateway({ orderStatus: 'PAID', paymentStatus: 'FAILED' });
  const laggingGateway: CashfreeGatewayClient = {
    createOrder: gwLag.gateway.createOrder,
    fetchOrder: async (orderId) => {
      const ord = await gwLag.gateway.fetchOrder(orderId);
      return { ...ord, order_status: 'PAID' };
    },
    fetchOrderPayments: async (orderId) => {
      const payments = await gwLag.gateway.fetchOrderPayments(orderId);
      return payments.map((p) => ({
        ...p,
        payment_status: returnSuccessNow ? 'SUCCESS' : 'FAILED',
      }));
    },
    fetchOrderRefunds: gwLag.gateway.fetchOrderRefunds,
  };

  const svc = createBillingService({
    config: TEST_BILLING_CONFIG,
    store: harness.store,
    getGateway: () => laggingGateway,
    now: () => harness.getNow(),
  });

  const checkout = await svc.createOrderCheckout({ clerkUserId: 'clerk_paid_race' }, 'pro', 'monthly');

  // Even while payment attempt list temporarily shows FAILED under a PAID order, must return pending (never 402 PAYMENT_FAILED)
  const pendingResult = await svc.verifyPayment({ clerkUserId: 'clerk_paid_race' }, { orderId: checkout.orderId });
  assert.equal(pendingResult.verificationStatus, 'pending');
  assert.equal(
    harness.payments.find((p) => p.cashfreeOrderId === checkout.orderId)?.status,
    'pending',
  );

  // Next poll once Cashfree finishes indexing SUCCESS activates immediately
  returnSuccessNow = true;
  const activeResult = await svc.verifyPayment({ clerkUserId: 'clerk_paid_race' }, { orderId: checkout.orderId });
  assert.equal(activeResult.verificationStatus, 'active');
  assert.equal(activeResult.plan, 'pro');
  assert.equal(
    harness.payments.find((p) => p.cashfreeOrderId === checkout.orderId)?.status,
    'captured',
  );
});

test('Production Cashfree guardrails prevent Sandbox/Production credential mixing and fail safely', async () => {
  // Reject Sandbox secrets or TEST-prefixed client IDs when CASHFREE_ENVIRONMENT=production
  const mixedSandboxSecretInProd = validateCashfreeEnvironmentSetting({
    rawEnvironment: 'production',
    nodeEnv: 'production',
    appBaseUrl: 'https://app.humanizeai.example',
    allowProductionOverride: 'true',
    clientId: '1234567890abcdef1234567890abcdef',
    clientSecret: 'cfsk_ma_test_dummy_sandbox_secret',
  });
  assert.equal(mixedSandboxSecretInProd.environment, 'production');
  assert.match(mixedSandboxSecretInProd.environmentError ?? '', /Sandbox Cashfree credentials/i);

  const mixedSandboxClientIdInProd = validateCashfreeEnvironmentSetting({
    rawEnvironment: 'production',
    nodeEnv: 'production',
    appBaseUrl: 'https://app.humanizeai.example',
    allowProductionOverride: 'true',
    clientId: 'TEST10000001',
    clientSecret: 'cfsk_ma_prod_dummy_production_secret',
  });
  assert.match(mixedSandboxClientIdInProd.environmentError ?? '', /Sandbox Cashfree credentials/i);

  // Reject Production secrets when CASHFREE_ENVIRONMENT=sandbox
  const mixedProdSecretInSandbox = validateCashfreeEnvironmentSetting({
    rawEnvironment: 'sandbox',
    nodeEnv: 'development',
    appBaseUrl: 'http://localhost:3000',
    clientId: 'TEST10000001',
    clientSecret: 'cfsk_ma_prod_dummy_production_secret',
  });
  assert.equal(mixedProdSecretInSandbox.environment, 'sandbox');
  assert.match(mixedProdSecretInSandbox.environmentError ?? '', /Production Cashfree credentials/i);

  // Direct credential helper blocks production secret in sandbox and test secret in production
  assert.match(
    validateCashfreeCredentialsForEnvironment('sandbox', {
      webhookSecret: 'cfsk_ma_prod_dummy_webhook_secret',
    }) ?? '',
    /Production Cashfree credentials/i,
  );

  // Valid production configuration passes environment checks cleanly
  const validProd = validateCashfreeEnvironmentSetting({
    rawEnvironment: 'production',
    nodeEnv: 'production',
    appBaseUrl: 'https://app.humanizeai.example',
    allowProductionOverride: 'true',
    clientId: '1234567890abcdef1234567890abcdef',
    clientSecret: 'cfsk_ma_prod_dummy_production_secret',
  });
  assert.equal(validProd.environment, 'production');
  assert.equal(validProd.environmentError, undefined);

  // getCashfreeGatewayClient refuses production secrets in sandbox mode
  assert.throws(
    () =>
      getCashfreeGatewayClient({
        clientId: 'TEST10000001',
        clientSecret: 'cfsk_ma_prod_dummy_production_secret',
        environment: 'sandbox',
        apiVersion: '2026-01-01',
      }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 500 && err.code === 'CASHFREE_ENVIRONMENT_INVALID',
  );

  // Webhook processing fails safely if environment validation error is set
  const harness = createInMemoryCashfreeBillingHarness();
  const brokenProdSvc = createBillingService({
    config: {
      ...TEST_BILLING_CONFIG,
      environment: 'production',
      environmentError: 'CASHFREE_ENVIRONMENT=production is blocked',
    },
    store: harness.store,
  });
  await assert.rejects(
    () =>
      brokenProdSvc.processWebhook({
        rawBody: '{}',
        timestamp: String(Math.floor(harness.getNow().getTime() / 1000)),
        signature: 'invalid',
      }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 500 && err.code === 'CASHFREE_ENVIRONMENT_INVALID',
  );

  // Webhook HMAC signature verification works cleanly under valid production config
  const prodSvc = createBillingService({
    config: {
      ...TEST_BILLING_CONFIG,
      environment: 'production',
      clientId: '1234567890abcdef1234567890abcdef',
      clientSecret: 'cfsk_ma_prod_dummy_production_secret',
      webhookSecret: undefined,
      appBaseUrl: 'https://app.humanizeai.example',
      environmentError: undefined,
    },
    store: harness.store,
    now: () => harness.getNow(),
  });
  const ts = String(harness.getNow().getTime());
  const rawBody = JSON.stringify({
    type: 'PAYMENT_FAILED_WEBHOOK',
    data: { order: { order_id: 'nonexistent_order' } },
  });
  const validSig = signCashfreeWebhook(rawBody, ts, 'cfsk_ma_prod_dummy_production_secret');
  const webhookResult = await prodSvc.processWebhook({
    rawBody,
    timestamp: ts,
    signature: validSig,
    idempotencyKeyHeader: 'evt_prod_compat_1',
  });
  assert.equal(webhookResult.received, true);
  assert.equal(webhookResult.status, 'ignored');
});
