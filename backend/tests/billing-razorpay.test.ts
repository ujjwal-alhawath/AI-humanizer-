import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Types } from 'mongoose';
import { createApp } from '../src/app.js';
import { createBillingController } from '../src/controllers/billing.controller.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import type {
  IPayment,
  ISubscription,
  IUsage,
  IUser,
  SubscriptionDocument,
  UserDocument,
} from '../src/models/index.js';
import { SUBSCRIPTION_PLANS } from '../src/config/plans.js';
import { getBillingPlanCatalog } from '../src/services/billing/plan-catalog.js';
import {
  createBillingService,
  type BillingRuntimeConfig,
  type BillingStoreAdapter,
} from '../src/services/billing/razorpay-billing.service.js';
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
  type RazorpayGatewayClient,
} from '../src/services/billing/razorpay-client.js';
import { resolveActiveSubscriptionEntitlement } from '../src/services/billing/subscription-entitlement.js';
import type { AuthenticatedContext, PaymentHistoryItemDto } from '../src/types/api.js';
import { AppError } from '../src/utils/app-error.js';
import {
  validateCancelSubscriptionPayload,
  validateCheckoutPayload,
  validateVerifyPaymentPayload,
} from '../src/utils/validation.js';

const TEST_BILLING_CONFIG: BillingRuntimeConfig = {
  keyId: 'rzp_test_unit123456',
  keySecret: 'unit_test_razorpay_secret_key',
  webhookSecret: 'unit_test_webhook_secret_key',
  currency: 'INR',
  totalCount: 120,
  plans: {
    pro: { planId: 'plan_pro_199', pricePaise: 19900, wordLimit: 30000 },
    premium: { planId: 'plan_prem_399', pricePaise: 39900, wordLimit: 100000 },
  },
  configured: true,
  webhookConfigured: true,
};

function signCheckout(paymentId: string, subscriptionId: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');
}

function signWebhook(rawBody: Buffer | string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

function createInMemoryBillingStore() {
  const usersByClerk = new Map<string, IUser & { _id: Types.ObjectId }>();
  const subsByUser = new Map<string, ISubscription & { _id: Types.ObjectId }>();
  const usages = new Map<string, IUsage & { _id: Types.ObjectId }>();
  const payments: Array<IPayment & { _id: Types.ObjectId }> = [];
  const webhookEvents = new Map<string, { status: string }>();

  function seedUser(clerkUserId: string, wordsUsed = 45) {
    const userId = new Types.ObjectId();
    const now = new Date();
    const user: IUser & { _id: Types.ObjectId } = {
      _id: userId,
      clerkUserId,
      email: `${clerkUserId}@example.com`,
      name: 'Test User',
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
      monthlyWordLimit: 0,
      currentPeriodStart: now,
      currentPeriodEnd: null,
      razorpayCustomerId: null,
      razorpaySubscriptionId: null,
      razorpayPlanId: null,
      pendingPlan: null,
      pendingRazorpaySubscriptionId: null,
      cancelAtCycleEnd: false,
      cancelledAt: null,
      lastPaymentId: null,
      lastEventAt: null,
      billingCycleKey: null,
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

  function toSubDto(sub: ISubscription) {
    return {
      plan: sub.plan,
      status: sub.status,
      monthlyWordLimit: sub.monthlyWordLimit,
      currentPeriodStart: sub.currentPeriodStart.toISOString(),
      currentPeriodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
      cancelAtCycleEnd: Boolean(sub.cancelAtCycleEnd),
      cancelledAt: sub.cancelledAt ? sub.cancelledAt.toISOString() : null,
      pendingPlan: sub.pendingPlan ?? null,
      hasActiveRazorpaySubscription: Boolean(sub.razorpaySubscriptionId && sub.plan !== 'free'),
    };
  }

  const store: BillingStoreAdapter = {
    async ensureUser(authContext: AuthenticatedContext) {
      let user = usersByClerk.get(authContext.clerkUserId);
      if (!user) {
        seedUser(authContext.clerkUserId, 0);
        user = usersByClerk.get(authContext.clerkUserId)!;
      }
      const sub = subsByUser.get(user._id.toString())!;
      return {
        userDoc: user as unknown as UserDocument,
        subscription: sub as unknown as SubscriptionDocument,
      };
    },

    async findSubscriptionByUserId(userId) {
      return (subsByUser.get(userId.toString()) ?? null) as unknown as SubscriptionDocument | null;
    },

    async findSubscriptionByRazorpayId(subscriptionId) {
      for (const sub of subsByUser.values()) {
        if (
          sub.razorpaySubscriptionId === subscriptionId ||
          sub.pendingRazorpaySubscriptionId === subscriptionId
        ) {
          return sub as unknown as SubscriptionDocument;
        }
      }
      return null;
    },

    async findUserById(userId) {
      const match = Array.from(usersByClerk.values()).find(
        (u) => u._id.toString() === userId.toString(),
      );
      return (match ?? null) as unknown as UserDocument | null;
    },

    async findUserByClerkId(clerkUserId) {
      return (usersByClerk.get(clerkUserId) ?? null) as unknown as UserDocument | null;
    },

    async findPaymentBySubscriptionAndClerk(clerkUserId, razorpaySubscriptionId) {
      return (
        payments.find(
          (p) =>
            p.clerkUserId === clerkUserId && p.razorpaySubscriptionId === razorpaySubscriptionId,
        ) ?? null
      );
    },

    async listPaymentsForUser(userId, limit): Promise<PaymentHistoryItemDto[]> {
      return payments
        .filter((p) => p.userId.toString() === userId.toString())
        .slice(-limit)
        .reverse()
        .map((p) => ({
          id: p._id.toString(),
          plan: p.plan,
          amountPaise: p.amountPaise,
          currency: p.currency,
          status: p.status,
          signatureVerified: p.signatureVerified,
          failureReason: p.failureReason ?? null,
          createdAt: p.createdAt.toISOString(),
        }));
    },

    async runInTransaction<T>(fn: () => Promise<T>) {
      return fn();
    },

    async recordPayment(entry) {
      const existing = entry.razorpayPaymentId
        ? payments.find((p) => p.razorpayPaymentId === entry.razorpayPaymentId)
        : undefined;
      if (existing) {
        Object.assign(existing, entry, { updatedAt: new Date() });
        return;
      }
      payments.push({
        _id: new Types.ObjectId(),
        ...entry,
        billingProvider: 'razorpay',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    },

    async setPendingCheckout(params) {
      for (const sub of subsByUser.values()) {
        if (sub._id.toString() === params.subscriptionId.toString()) {
          sub.pendingPlan = params.pendingPlan;
          sub.pendingRazorpaySubscriptionId = params.pendingRazorpaySubscriptionId;
        }
      }
    },

    async activateOrRenewCycle(params) {
      const user = Array.from(usersByClerk.values()).find(
        (u) => u._id.toString() === params.userId.toString(),
      )!;
      const sub = subsByUser.get(params.userId.toString())!;

      const isSameActiveCycle =
        sub.razorpaySubscriptionId === params.razorpaySubscriptionId &&
        sub.billingCycleKey === params.billingCycleKey &&
        sub.plan === params.targetPlan &&
        sub.status === 'active';

      const usageKey = `${params.userId.toString()}:${params.billingCycleKey}`;
      if (!usages.has(usageKey)) {
        usages.set(usageKey, {
          _id: new Types.ObjectId(),
          userId: params.userId,
          totalWordsUsed: 0,
          requestCount: 0,
          billingPeriod: params.billingCycleKey,
          updatedAt: new Date(),
        });
      }

      sub.plan = params.targetPlan;
      sub.status = 'active';
      sub.monthlyWordLimit = params.wordLimit;
      sub.razorpaySubscriptionId = params.razorpaySubscriptionId;
      sub.razorpayPlanId = params.razorpayPlanId;
      if (params.razorpayCustomerId) sub.razorpayCustomerId = params.razorpayCustomerId;
      if (!isSameActiveCycle) {
        sub.currentPeriodStart = params.periodStart;
        sub.billingCycleKey = params.billingCycleKey;
      }
      sub.currentPeriodEnd = params.periodEnd;
      sub.cancelAtCycleEnd = false;
      sub.cancelledAt = null;
      sub.pendingPlan = null;
      sub.pendingRazorpaySubscriptionId = null;
      if (params.lastPaymentId) sub.lastPaymentId = params.lastPaymentId;
      user.plan = params.targetPlan;

      return toSubDto(sub);
    },

    async updateSubscriptionLifecycle(params) {
      const user = Array.from(usersByClerk.values()).find(
        (u) => u._id.toString() === params.userId.toString(),
      )!;
      const sub = subsByUser.get(params.userId.toString())!;
      Object.assign(sub, params.updateFields, { lastEventAt: new Date() });
      if (params.revertUserToFree) {
        user.plan = 'free';
      }
      return toSubDto(sub);
    },

    async claimWebhookEvent(params) {
      const existing = webhookEvents.get(params.eventKey);
      if (existing && existing.status !== 'failed') {
        return { claimed: false, existingStatus: existing.status };
      }
      webhookEvents.set(params.eventKey, { status: 'processing' });
      return { claimed: true };
    },

    async finalizeWebhookEvent(eventKey, status) {
      webhookEvents.set(eventKey, { status });
    },
  };

  return { store, seedUser, usersByClerk, subsByUser, usages, payments, webhookEvents };
}

function createMockGateway(overrides?: Partial<{
  planAmount: number;
  planCurrency: string;
  paymentStatus: 'created' | 'authorized' | 'captured' | 'failed';
  paymentAmount: number;
  paymentCurrency: string;
  subscriptionStatus: 'created' | 'authenticated' | 'active' | 'cancelled';
  currentStartUnix: number;
  currentEndUnix: number;
}>): RazorpayGatewayClient {
  const nowSec = Math.floor(Date.now() / 1000);
  const planAmount = overrides?.planAmount ?? 19900;
  const planCurrency = overrides?.planCurrency ?? 'INR';
  const paymentStatus = overrides?.paymentStatus ?? 'captured';
  const paymentAmount = overrides?.paymentAmount ?? 19900;
  const paymentCurrency = overrides?.paymentCurrency ?? 'INR';
  const subStatus = overrides?.subscriptionStatus ?? 'active';
  const currentStart = overrides?.currentStartUnix ?? nowSec;
  const currentEnd = overrides?.currentEndUnix ?? nowSec + 30 * 86400;

  return {
    plans: {
      async fetch(planId) {
        return {
          id: planId,
          period: 'monthly',
          interval: 1,
          item: {
            id: `item_${planId}`,
            active: true,
            name: 'Humanize AI Plan',
            amount: planAmount,
            unit_amount: planAmount,
            currency: planCurrency,
            type: 'plan',
            unit: null,
            tax_inclusive: false,
            hsn_code: null,
            sac_code: null,
            tax_rate: null,
            tax_id: null,
            tax_group_id: null,
            created_at: nowSec,
            description: 'Monthly words',
          },
        };
      },
    },
    subscriptions: {
      async create(params) {
        return {
          id: 'sub_mock_pro_001',
          entity: 'subscription',
          plan_id: params.plan_id,
          total_count: params.total_count,
          status: 'created',
          charge_at: nowSec,
          start_at: nowSec,
          end_at: currentEnd,
          auth_attempts: 0,
          paid_count: 0,
          created_at: nowSec,
          short_url: 'https://rzp.io/i/mock',
          has_scheduled_changes: false,
          source: 'api',
          remaining_count: String(params.total_count),
          customer_id: 'cust_mock_001',
          payment_method: null,
          notes: params.notes,
        };
      },
      async fetch(subscriptionId) {
        return {
          id: subscriptionId,
          entity: 'subscription',
          plan_id: 'plan_pro_199',
          total_count: 120,
          status: subStatus,
          current_start: currentStart,
          current_end: currentEnd,
          charge_at: currentEnd,
          start_at: currentStart,
          end_at: currentEnd,
          auth_attempts: 0,
          paid_count: 1,
          created_at: nowSec,
          short_url: 'https://rzp.io/i/mock',
          has_scheduled_changes: false,
          source: 'api',
          remaining_count: '119',
          customer_id: 'cust_mock_001',
          payment_method: 'card',
        };
      },
      async cancel(subscriptionId, cancelAtCycleEnd) {
        return {
          id: subscriptionId,
          entity: 'subscription',
          plan_id: 'plan_pro_199',
          total_count: 120,
          status: 'cancelled',
          current_start: currentStart,
          current_end: cancelAtCycleEnd ? currentEnd : nowSec,
          ended_at: cancelAtCycleEnd ? null : nowSec,
          charge_at: currentEnd,
          start_at: currentStart,
          end_at: currentEnd,
          auth_attempts: 0,
          paid_count: 1,
          created_at: nowSec,
          short_url: 'https://rzp.io/i/mock',
          has_scheduled_changes: false,
          source: 'api',
          remaining_count: '0',
          customer_id: 'cust_mock_001',
          payment_method: 'card',
        };
      },
    },
    payments: {
      async fetch(paymentId) {
        return {
          id: paymentId,
          entity: 'payment',
          amount: paymentAmount,
          currency: paymentCurrency,
          order_id: 'order_mock_001',
          subscription_id: 'sub_mock_pro_001',
          invoice_id: 'inv_mock_001',
          email: 'user@example.com',
          contact: '+919999999999',
          notes: {},
          customer_id: 'cust_mock_001',
          status: paymentStatus,
          international: false,
          refund_status: 'null',
          captured: paymentStatus === 'captured',
          bank: 'HDFC',
          card_id: null,
          wallet: null,
          created_at: nowSec,
          error_code: null,
          error_description: null,
          error_source: null,
          error_step: null,
          error_reason: null,
          method: 'card',
          fee: 0,
          tax: 0,
        };
      },
    },
  };
}

test('Valid and invalid HMAC-SHA256 payment and webhook signature verification', () => {
  const sig = signCheckout('pay_123456', 'sub_123456', TEST_BILLING_CONFIG.keySecret!);
  assert.equal(
    verifyRazorpayPaymentSignature({
      paymentId: 'pay_123456',
      subscriptionId: 'sub_123456',
      signature: sig,
      keySecret: TEST_BILLING_CONFIG.keySecret!,
    }),
    true,
  );

  // Tampered signature / swapped payment ID / malformed hex
  assert.equal(
    verifyRazorpayPaymentSignature({
      paymentId: 'pay_123456',
      subscriptionId: 'sub_123456',
      signature: `${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`,
      keySecret: TEST_BILLING_CONFIG.keySecret!,
    }),
    false,
  );
  assert.equal(
    verifyRazorpayPaymentSignature({
      paymentId: 'pay_tampered',
      subscriptionId: 'sub_123456',
      signature: sig,
      keySecret: TEST_BILLING_CONFIG.keySecret!,
    }),
    false,
  );
  assert.equal(
    verifyRazorpayPaymentSignature({
      paymentId: 'pay_123456',
      subscriptionId: 'sub_123456',
      signature: 'short',
      keySecret: TEST_BILLING_CONFIG.keySecret!,
    }),
    false,
  );

  const rawBody = Buffer.from('{"event":"subscription.charged","payload":{"id":"sub_1"}}', 'utf8');
  const webhookSig = signWebhook(rawBody, TEST_BILLING_CONFIG.webhookSecret!);
  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody,
      signature: webhookSig,
      webhookSecret: TEST_BILLING_CONFIG.webhookSecret!,
    }),
    true,
  );
  assert.equal(
    verifyRazorpayWebhookSignature({
      rawBody: Buffer.from('{"event":"subscription.charged", "payload":{"id":"sub_1"}}', 'utf8'),
      signature: webhookSig,
      webhookSecret: TEST_BILLING_CONFIG.webhookSecret!,
    }),
    false,
  );
});

test('Validation blocks client amount, plan, currency, limit, and userId tampering', () => {
  assert.throws(
    () => validateCheckoutPayload({ plan: 'pro', amount: 1 }),
    (e: unknown) => e instanceof AppError && e.statusCode === 400 && e.code === 'VALIDATION_ERROR',
  );
  assert.throws(
    () => validateCheckoutPayload({ plan: 'pro', wordLimit: 999999 }),
    (e: unknown) => e instanceof AppError && e.statusCode === 400,
  );
  assert.throws(
    () => validateCheckoutPayload({ plan: 'free' }),
    (e: unknown) => e instanceof AppError && e.statusCode === 400,
  );
  assert.throws(
    () => validateCheckoutPayload({ plan: 'pro', userId: 'spoofed' }),
    (e: unknown) => e instanceof AppError && e.statusCode === 400,
  );
  assert.throws(
    () =>
      validateVerifyPaymentPayload({
        razorpay_payment_id: 'pay_123456',
        razorpay_subscription_id: 'sub_123456',
        razorpay_signature: '0123456789abcdef',
        status: 'active',
      }),
    (e: unknown) => e instanceof AppError && e.statusCode === 400,
  );
  assert.deepEqual(validateCancelSubscriptionPayload(undefined), { cancelAtCycleEnd: true });
  assert.deepEqual(validateCheckoutPayload({ plan: 'premium' }), {
    plan: 'premium',
    billingInterval: 'monthly',
  });
});

test('Successful checkout, verification activation, and Free-user word preservation', async () => {
  const harness = createInMemoryBillingStore();
  const { user, sub } = harness.seedUser('clerk_buyer_1', 120);

  const service = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => createMockGateway(),
    store: harness.store,
  });

  // 1. Checkout creates pending subscription reference without activating paid plan prematurely
  const checkout = await service.createSubscriptionCheckout({ clerkUserId: 'clerk_buyer_1' }, 'pro');
  assert.equal(checkout.subscriptionId, 'sub_mock_pro_001');
  assert.equal(checkout.amountPaise, 19900);
  assert.equal(checkout.wordLimit, 30000);
  assert.equal(user.plan, 'free');
  assert.equal(sub.plan, 'free');
  assert.equal(sub.pendingRazorpaySubscriptionId, 'sub_mock_pro_001');

  // 2. Valid signed verification activates Pro and preserves Free wordsUsed (120)
  const validSig = signCheckout(
    'pay_captured_001',
    'sub_mock_pro_001',
    TEST_BILLING_CONFIG.keySecret!,
  );
  const verified = await service.verifyPayment(
    { clerkUserId: 'clerk_buyer_1' },
    {
      razorpayPaymentId: 'pay_captured_001',
      razorpaySubscriptionId: 'sub_mock_pro_001',
      razorpaySignature: validSig,
    },
  );

  assert.equal(verified.verificationStatus, 'active');
  assert.equal(verified.plan, 'pro');
  assert.equal(verified.wordLimit, 30000);
  assert.equal(user.plan, 'pro');
  assert.equal(user.wordsUsed, 120);
  assert.equal(user.freeWordLimit, 300);
  assert.equal(sub.plan, 'pro');
  assert.equal(sub.status, 'active');
  assert.equal(harness.payments.at(-1)?.status, 'captured');
});

test('Mismatched plan price, mismatched payment amount, failed payment, and user isolation fail safely', async () => {
  const harness = createInMemoryBillingStore();
  const { user: userA } = harness.seedUser('clerk_user_a', 50);
  const { user: userB } = harness.seedUser('clerk_user_b', 10);

  // Price mismatch during checkout
  const mismatchedPlanService = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => createMockGateway({ planAmount: 100 }),
    store: harness.store,
  });
  await assert.rejects(
    () => mismatchedPlanService.createSubscriptionCheckout({ clerkUserId: 'clerk_user_a' }, 'pro'),
    (e: unknown) => e instanceof AppError && e.code === 'PLAN_PRICE_MISMATCH',
  );
  assert.equal(userA.plan, 'free');

  // Valid checkout for User A
  const validCheckoutService = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => createMockGateway(),
    store: harness.store,
  });
  await validCheckoutService.createSubscriptionCheckout({ clerkUserId: 'clerk_user_a' }, 'pro');

  // User B cannot verify User A's subscription even with valid signature
  const validSig = signCheckout('pay_a1', 'sub_mock_pro_001', TEST_BILLING_CONFIG.keySecret!);
  await assert.rejects(
    () =>
      validCheckoutService.verifyPayment(
        { clerkUserId: 'clerk_user_b' },
        {
          razorpayPaymentId: 'pay_a1',
          razorpaySubscriptionId: 'sub_mock_pro_001',
          razorpaySignature: validSig,
        },
      ),
    (e: unknown) =>
      e instanceof AppError && e.statusCode === 403 && e.code === 'SUBSCRIPTION_OWNERSHIP_MISMATCH',
  );
  assert.equal(userB.plan, 'free');

  // Payment amount manipulation during verification
  const tamperedAmountService = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => createMockGateway({ paymentAmount: 100 }),
    store: harness.store,
  });
  await assert.rejects(
    () =>
      tamperedAmountService.verifyPayment(
        { clerkUserId: 'clerk_user_a' },
        {
          razorpayPaymentId: 'pay_tampered',
          razorpaySubscriptionId: 'sub_mock_pro_001',
          razorpaySignature: signCheckout(
            'pay_tampered',
            'sub_mock_pro_001',
            TEST_BILLING_CONFIG.keySecret!,
          ),
        },
      ),
    (e: unknown) =>
      e instanceof AppError && e.statusCode === 400 && e.code === 'PAYMENT_AMOUNT_MISMATCH',
  );
  assert.equal(userA.plan, 'free');

  // Failed payment status at gateway
  const failedPaymentService = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => createMockGateway({ paymentStatus: 'failed' }),
    store: harness.store,
  });
  await assert.rejects(
    () =>
      failedPaymentService.verifyPayment(
        { clerkUserId: 'clerk_user_a' },
        {
          razorpayPaymentId: 'pay_failed_1',
          razorpaySubscriptionId: 'sub_mock_pro_001',
          razorpaySignature: signCheckout(
            'pay_failed_1',
            'sub_mock_pro_001',
            TEST_BILLING_CONFIG.keySecret!,
          ),
        },
      ),
    (e: unknown) => e instanceof AppError && e.statusCode === 402 && e.code === 'PAYMENT_FAILED',
  );
  assert.equal(userA.plan, 'free');
});

test('Webhook idempotency, concurrent webhooks, monthly renewal, halt, cancellation, and expiry', async () => {
  const harness = createInMemoryBillingStore();
  const { user, sub } = harness.seedUser('clerk_webhook_user', 75);

  const cycle1Start = Math.floor(Date.now() / 1000);
  const cycle1End = cycle1Start + 30 * 86400;
  const cycle2Start = cycle1End;
  const cycle2End = cycle2Start + 30 * 86400;

  let activeGatewayStart = cycle1Start;
  let activeGatewayEnd = cycle1End;
  const gateway = createMockGateway({
    currentStartUnix: cycle1Start,
    currentEndUnix: cycle1End,
  });
  gateway.subscriptions.cancel = async (subscriptionId, cancelAtCycleEnd) => ({
    ...(await createMockGateway({
      currentStartUnix: activeGatewayStart,
      currentEndUnix: activeGatewayEnd,
    }).subscriptions.cancel(subscriptionId, cancelAtCycleEnd)),
  });

  const service = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => gateway,
    store: harness.store,
  });

  await service.createSubscriptionCheckout({ clerkUserId: 'clerk_webhook_user' }, 'pro');

  const chargedCycle1Body = JSON.stringify({
    event: 'subscription.charged',
    created_at: cycle1Start,
    payload: {
      subscription: {
        entity: {
          id: 'sub_mock_pro_001',
          plan_id: 'plan_pro_199',
          customer_id: 'cust_1',
          status: 'active',
          current_start: cycle1Start,
          current_end: cycle1End,
        },
      },
      payment: {
        entity: {
          id: 'pay_cycle_1',
          subscription_id: 'sub_mock_pro_001',
          amount: 19900,
          currency: 'INR',
          status: 'captured',
        },
      },
    },
  });
  const sig1 = signWebhook(chargedCycle1Body, TEST_BILLING_CONFIG.webhookSecret!);

  // Send two concurrent duplicate webhooks simultaneously -> only one processes, one deduplicates
  const [resA, resB] = await Promise.all([
    service.processWebhook({
      rawBody: Buffer.from(chargedCycle1Body, 'utf8'),
      signature: sig1,
      eventIdHeader: 'evt_cycle_1',
    }),
    service.processWebhook({
      rawBody: Buffer.from(chargedCycle1Body, 'utf8'),
      signature: sig1,
      eventIdHeader: 'evt_cycle_1',
    }),
  ]);

  assert.equal([resA.deduplicated, resB.deduplicated].filter(Boolean).length, 1);
  assert.equal(user.plan, 'pro');
  assert.equal(sub.monthlyWordLimit, 30000);

  // Simulate consuming 12,000 words in Cycle 1
  const cycle1Key = sub.billingCycleKey!;
  const cycle1Usage = harness.usages.get(`${user._id.toString()}:${cycle1Key}`)!;
  cycle1Usage.totalWordsUsed = 12000;
  cycle1Usage.requestCount = 12;

  // Duplicate event under a different event ID for the SAME Cycle 1 must NOT reset 12,000 words
  const activatedSameCycleBody = JSON.stringify({
    event: 'subscription.activated',
    created_at: cycle1Start + 5,
    payload: {
      subscription: {
        entity: {
          id: 'sub_mock_pro_001',
          plan_id: 'plan_pro_199',
          status: 'active',
          current_start: cycle1Start,
          current_end: cycle1End,
        },
      },
    },
  });
  await service.processWebhook({
    rawBody: activatedSameCycleBody,
    signature: signWebhook(activatedSameCycleBody, TEST_BILLING_CONFIG.webhookSecret!),
    eventIdHeader: 'evt_activated_same_cycle',
  });
  assert.equal(harness.usages.get(`${user._id.toString()}:${cycle1Key}`)?.totalWordsUsed, 12000);

  // Monthly quota renewal: Cycle 2 charge advances current_start -> creates fresh 0 usage cycle
  activeGatewayStart = cycle2Start;
  activeGatewayEnd = cycle2End;
  const chargedCycle2Body = JSON.stringify({
    event: 'subscription.charged',
    created_at: cycle2Start,
    payload: {
      subscription: {
        entity: {
          id: 'sub_mock_pro_001',
          plan_id: 'plan_pro_199',
          status: 'active',
          current_start: cycle2Start,
          current_end: cycle2End,
        },
      },
      payment: {
        entity: {
          id: 'pay_cycle_2',
          subscription_id: 'sub_mock_pro_001',
          amount: 19900,
          currency: 'INR',
          status: 'captured',
        },
      },
    },
  });
  await service.processWebhook({
    rawBody: chargedCycle2Body,
    signature: signWebhook(chargedCycle2Body, TEST_BILLING_CONFIG.webhookSecret!),
    eventIdHeader: 'evt_cycle_2',
  });
  const cycle2Key = sub.billingCycleKey!;
  assert.notEqual(cycle2Key, cycle1Key);
  assert.equal(harness.usages.get(`${user._id.toString()}:${cycle2Key}`)?.totalWordsUsed, 0);
  // Cycle 1 historical usage remains intact
  assert.equal(harness.usages.get(`${user._id.toString()}:${cycle1Key}`)?.totalWordsUsed, 12000);

  // Cancel at cycle end -> stays entitled until currentPeriodEnd
  await service.cancelSubscription({ clerkUserId: 'clerk_webhook_user' }, { cancelAtCycleEnd: true });
  assert.equal(sub.status, 'cancelled');
  assert.equal(sub.cancelAtCycleEnd, true);
  const entBeforeEnd = resolveActiveSubscriptionEntitlement(
    user,
    sub,
    new Date((cycle2Start + 100) * 1000),
  );
  assert.equal(entBeforeEnd.hasActivePaidAccess, true);

  // subscription.halted webhook marks past_due and immediately suspends paid quota access
  const haltedBody = JSON.stringify({
    event: 'subscription.halted',
    created_at: cycle2Start + 200,
    payload: {
      subscription: {
        entity: {
          id: 'sub_mock_pro_001',
          plan_id: 'plan_pro_199',
          status: 'halted',
        },
      },
    },
  });
  await service.processWebhook({
    rawBody: haltedBody,
    signature: signWebhook(haltedBody, TEST_BILLING_CONFIG.webhookSecret!),
    eventIdHeader: 'evt_halted_1',
  });
  assert.equal(sub.status, 'past_due');
  const entHalted = resolveActiveSubscriptionEntitlement(
    user,
    sub,
    new Date((cycle2Start + 300) * 1000),
  );
  assert.equal(entHalted.hasActivePaidAccess, false);

  // Expiry after currentPeriodEnd -> denies paid access & subscription.expired reverts to Free cleanly
  const entAfterEnd = resolveActiveSubscriptionEntitlement(
    user,
    sub,
    new Date((cycle2End + 100) * 1000),
  );
  assert.equal(entAfterEnd.hasActivePaidAccess, false);
  assert.equal(entAfterEnd.isExpired, true);

  const expiredBody = JSON.stringify({
    event: 'subscription.expired',
    created_at: cycle2End + 10,
    payload: {
      subscription: {
        entity: {
          id: 'sub_mock_pro_001',
          plan_id: 'plan_pro_199',
          status: 'expired',
          ended_at: cycle2End,
        },
      },
    },
  });
  await service.processWebhook({
    rawBody: expiredBody,
    signature: signWebhook(expiredBody, TEST_BILLING_CONFIG.webhookSecret!),
    eventIdHeader: 'evt_expired_1',
  });
  assert.equal(user.plan, 'free');
  assert.equal(sub.status, 'expired');
  assert.equal(user.wordsUsed, 75);
  assert.equal(user.freeWordLimit, 300);
});

test('HTTP integration: unauthenticated billing guard and raw-body Express webhook verification', async (t) => {
  // 1. Real createApp() blocks unauthenticated billing endpoints with 401
  const app = createApp();
  const server = app.listen(0);
  t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  for (const endpoint of ['/api/v1/billing/status', '/api/v1/billing/checkout', '/api/v1/billing/verify', '/api/v1/billing/cancel']) {
    const method = endpoint.endsWith('/status') ? 'GET' : 'POST';
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: JSON.stringify({ plan: 'pro' }) } : {}),
    });
    assert.equal(res.status, 401);
  }

  // 2. Test rawBody preservation on Express JSON middleware + webhook signature check
  const harness = createInMemoryBillingStore();
  harness.seedUser('clerk_http_sub', 20);
  const service = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => createMockGateway(),
    store: harness.store,
  });
  const controller = createBillingController(service);

  const webhookApp = express();
  webhookApp.use(
    express.json({
      verify(req, _res, buf) {
        (req as Request).rawBody = buf;
      },
    }),
  );
  webhookApp.post('/webhook', (req: Request, res: Response, next: NextFunction) => {
    controller.handleWebhook(req, res).catch(next);
  });
  webhookApp.use(errorHandler);

  const webhookServer = webhookApp.listen(0);
  t.after(() => webhookServer.close());
  const whUrl = `http://127.0.0.1:${(webhookServer.address() as AddressInfo).port}/webhook`;

  // Whitespace-heavy unformatted JSON whose signature depends on exact raw bytes
  const rawPayload = '{\n  "event":  "subscription.halted",\n  "payload": {\n    "subscription": { "entity": { "id": "sub_unknown" } }\n  }\n}';
  const validWhSig = signWebhook(rawPayload, TEST_BILLING_CONFIG.webhookSecret!);

  const badSigRes = await fetch(whUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': '0'.repeat(64),
    },
    body: rawPayload,
  });
  assert.equal(badSigRes.status, 401);

  const goodSigRes = await fetch(whUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-razorpay-signature': validWhSig,
      'x-razorpay-event-id': 'evt_raw_http_1',
    },
    body: rawPayload,
  });
  assert.equal(goodSigRes.status, 200);
  const goodJson = (await goodSigRes.json()) as {
    success: boolean;
    data: { received: boolean; status: string };
  };
  assert.equal(goodJson.success, true);
  assert.equal(goodJson.data.received, true);
});

test('Pro-to-Premium upgrade cancels superseded Pro subscription safely, blocks concurrent double-active risk, and handles retries/stale webhooks', async () => {
  const harness = createInMemoryBillingStore();
  const { user, sub } = harness.seedUser('clerk_upgrade_user', 85);

  const nowSec = Math.floor(Date.now() / 1000);
  const periodEndSec = nowSec + 30 * 86400;
  const planBySubId = new Map<string, string>([
    ['sub_pro_old', 'plan_pro_199'],
    ['sub_prem_new', 'plan_prem_399'],
  ]);
  const statusBySubId = new Map<string, 'created' | 'active' | 'cancelled'>([
    ['sub_pro_old', 'active'],
    ['sub_prem_new', 'active'],
  ]);
  const cancelCalls: Array<{ id: string; cancelAtCycleEnd: boolean | undefined }> = [];
  let failOldCancel = false;
  let createCounter = 0;

  const gateway: RazorpayGatewayClient = {
    plans: {
      async fetch(planId) {
        const amount = planId === 'plan_prem_399' ? 39900 : 19900;
        return {
          ...((await createMockGateway({ planAmount: amount }).plans.fetch(planId))),
        };
      },
    },
    subscriptions: {
      async create(params) {
        createCounter += 1;
        const id = createCounter === 1 ? 'sub_pro_old' : 'sub_prem_new';
        return {
          ...(await createMockGateway().subscriptions.create(params)),
          id,
        };
      },
      async fetch(subscriptionId) {
        const base = await createMockGateway({
          subscriptionStatus: statusBySubId.get(subscriptionId) ?? 'active',
          currentStartUnix: nowSec,
          currentEndUnix: periodEndSec,
        }).subscriptions.fetch(subscriptionId);
        return {
          ...base,
          id: subscriptionId,
          plan_id: planBySubId.get(subscriptionId) ?? 'plan_pro_199',
          status: statusBySubId.get(subscriptionId) ?? 'active',
          notes: { clerkUserId: 'clerk_upgrade_user' },
        };
      },
      async cancel(subscriptionId, cancelAtCycleEnd) {
        cancelCalls.push({ id: subscriptionId, cancelAtCycleEnd });
        if (failOldCancel && subscriptionId === 'sub_pro_old') {
          throw new Error('Gateway 502 temporarily unavailable');
        }
        statusBySubId.set(subscriptionId, 'cancelled');
        return {
          ...(await createMockGateway({
            currentStartUnix: nowSec,
            currentEndUnix: periodEndSec,
          }).subscriptions.cancel(subscriptionId, cancelAtCycleEnd)),
          id: subscriptionId,
          plan_id: planBySubId.get(subscriptionId) ?? 'plan_pro_199',
          status: 'cancelled',
        };
      },
    },
    payments: {
      async fetch(paymentId) {
        const isPremium = paymentId.includes('prem');
        return {
          ...(await createMockGateway({
            paymentAmount: isPremium ? 39900 : 19900,
            paymentStatus: 'captured',
          }).payments.fetch(paymentId)),
          id: paymentId,
          subscription_id: isPremium ? 'sub_prem_new' : 'sub_pro_old',
        };
      },
    },
  };

  const service = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => gateway,
    store: harness.store,
  });

  // 1. Activate initial Pro subscription (sub_pro_old)
  await service.createSubscriptionCheckout({ clerkUserId: 'clerk_upgrade_user' }, 'pro');
  await service.verifyPayment(
    { clerkUserId: 'clerk_upgrade_user' },
    {
      razorpayPaymentId: 'pay_pro_1',
      razorpaySubscriptionId: 'sub_pro_old',
      razorpaySignature: signCheckout('pay_pro_1', 'sub_pro_old', TEST_BILLING_CONFIG.keySecret!),
    },
  );
  assert.equal(user.plan, 'pro');
  assert.equal(sub.razorpaySubscriptionId, 'sub_pro_old');
  assert.equal(sub.monthlyWordLimit, 30000);

  // 2. Initiate Premium upgrade checkout -> keeps existing Pro active until payment verification
  const premCheckout = await service.createSubscriptionCheckout(
    { clerkUserId: 'clerk_upgrade_user' },
    'premium',
  );
  assert.equal(premCheckout.subscriptionId, 'sub_prem_new');
  assert.equal(premCheckout.amountPaise, 39900);
  assert.equal(user.plan, 'pro');
  assert.equal(sub.razorpaySubscriptionId, 'sub_pro_old');
  assert.equal(sub.pendingRazorpaySubscriptionId, 'sub_prem_new');

  // 3. Simulate external cancel failure -> MUST fail safely and preserve existing active Pro intact
  failOldCancel = true;
  const premSig = signCheckout('pay_prem_1', 'sub_prem_new', TEST_BILLING_CONFIG.keySecret!);
  await assert.rejects(
    () =>
      service.verifyPayment(
        { clerkUserId: 'clerk_upgrade_user' },
        {
          razorpayPaymentId: 'pay_prem_1',
          razorpaySubscriptionId: 'sub_prem_new',
          razorpaySignature: premSig,
        },
      ),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 502 && err.code === 'SUBSCRIPTION_UPGRADE_FAILED',
  );
  assert.equal(user.plan, 'pro');
  assert.equal(sub.plan, 'pro');
  assert.equal(sub.status, 'active');
  assert.equal(sub.razorpaySubscriptionId, 'sub_pro_old');
  assert.equal(sub.monthlyWordLimit, 30000);
  assert.equal(statusBySubId.get('sub_pro_old'), 'active');

  // 4. Retry verifyPayment cleanly -> cancels sub_pro_old immediately on gateway and activates Premium
  failOldCancel = false;
  cancelCalls.length = 0;
  const upgradeResult = await service.verifyPayment(
    { clerkUserId: 'clerk_upgrade_user' },
    {
      razorpayPaymentId: 'pay_prem_1',
      razorpaySubscriptionId: 'sub_prem_new',
      razorpaySignature: premSig,
    },
  );
  assert.equal(upgradeResult.verificationStatus, 'active');
  assert.equal(upgradeResult.plan, 'premium');
  assert.equal(upgradeResult.wordLimit, 100000);
  assert.equal(cancelCalls.length, 1);
  assert.deepEqual(cancelCalls[0], { id: 'sub_pro_old', cancelAtCycleEnd: false });
  assert.equal(statusBySubId.get('sub_pro_old'), 'cancelled');
  assert.equal(user.plan, 'premium');
  assert.equal(user.wordsUsed, 85); // Free lifetime counter preserved untouched
  assert.equal(sub.razorpaySubscriptionId, 'sub_prem_new');
  assert.equal(sub.pendingRazorpaySubscriptionId, null);

  // 5. Idempotent re-verification does not double-cancel or corrupt state
  cancelCalls.length = 0;
  const replayResult = await service.verifyPayment(
    { clerkUserId: 'clerk_upgrade_user' },
    {
      razorpayPaymentId: 'pay_prem_1',
      razorpaySubscriptionId: 'sub_prem_new',
      razorpaySignature: premSig,
    },
  );
  assert.equal(replayResult.plan, 'premium');
  assert.equal(cancelCalls.length, 0);

  // 6. Late subscription.cancelled / expired webhook for superseded sub_pro_old must NOT downgrade active Premium
  const staleCancelPayload = JSON.stringify({
    event: 'subscription.cancelled',
    created_at: nowSec + 30,
    payload: {
      subscription: {
        entity: {
          id: 'sub_pro_old',
          plan_id: 'plan_pro_199',
          status: 'cancelled',
          ended_at: nowSec + 25,
          notes: { clerkUserId: 'clerk_upgrade_user' },
        },
      },
    },
  });
  const staleRes = await service.processWebhook({
    rawBody: staleCancelPayload,
    signature: signWebhook(staleCancelPayload, TEST_BILLING_CONFIG.webhookSecret!),
    eventIdHeader: 'evt_stale_pro_cancel',
  });
  assert.equal(staleRes.status, 'ignored');
  assert.equal(user.plan, 'premium');
  assert.equal(sub.status, 'active');
  assert.equal(sub.razorpaySubscriptionId, 'sub_prem_new');

  // 7. Blocking mid-cycle downgrade from active Premium -> Pro
  await assert.rejects(
    () => service.createSubscriptionCheckout({ clerkUserId: 'clerk_upgrade_user' }, 'pro'),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 409 &&
      err.code === 'PLAN_DOWNGRADE_REQUIRES_CYCLE_END',
  );
});

test('Webhook-driven Pro-to-Premium upgrade preserves Pro on gateway failure and recovers on retry', async () => {
  const harness = createInMemoryBillingStore();
  const { user, sub } = harness.seedUser('clerk_wh_upgrade', 30);
  const nowSec = Math.floor(Date.now() / 1000);
  const endSec = nowSec + 30 * 86400;

  let failCancel = true;
  let oldRemoteStatus: 'active' | 'cancelled' = 'active';
  const gateway: RazorpayGatewayClient = {
    plans: {
      async fetch(planId) {
        return createMockGateway({ planAmount: planId === 'plan_prem_399' ? 39900 : 19900 }).plans.fetch(planId);
      },
    },
    subscriptions: {
      async create(params) {
        return { ...(await createMockGateway().subscriptions.create(params)), id: 'sub_wh_pro' };
      },
      async fetch(subscriptionId) {
        const base = await createMockGateway().subscriptions.fetch(subscriptionId);
        return {
          ...base,
          id: subscriptionId,
          status: subscriptionId === 'sub_wh_pro' ? oldRemoteStatus : 'active',
        };
      },
      async cancel(subscriptionId, cancelAtCycleEnd) {
        if (failCancel) {
          throw new Error('Upstream gateway timeout');
        }
        oldRemoteStatus = 'cancelled';
        return createMockGateway().subscriptions.cancel(subscriptionId, cancelAtCycleEnd);
      },
    },
    payments: {
      async fetch(paymentId) {
        return {
          ...(await createMockGateway().payments.fetch(paymentId)),
          id: paymentId,
          subscription_id: 'sub_wh_pro',
        };
      },
    },
  };

  const service = createBillingService({
    config: TEST_BILLING_CONFIG,
    getGateway: () => gateway,
    store: harness.store,
  });

  // Seed user as currently active Pro subscriber
  await service.createSubscriptionCheckout({ clerkUserId: 'clerk_wh_upgrade' }, 'pro');
  await service.verifyPayment(
    { clerkUserId: 'clerk_wh_upgrade' },
    {
      razorpayPaymentId: 'pay_wh_pro_1',
      razorpaySubscriptionId: 'sub_wh_pro',
      razorpaySignature: signCheckout('pay_wh_pro_1', 'sub_wh_pro', TEST_BILLING_CONFIG.keySecret!),
    },
  );

  const whUpgradePayload = JSON.stringify({
    event: 'subscription.charged',
    created_at: nowSec + 60,
    payload: {
      subscription: {
        entity: {
          id: 'sub_wh_prem_2',
          plan_id: 'plan_prem_399',
          status: 'active',
          current_start: nowSec + 60,
          current_end: endSec,
          notes: { clerkUserId: 'clerk_wh_upgrade' },
        },
      },
      payment: {
        entity: {
          id: 'pay_wh_prem_2',
          subscription_id: 'sub_wh_prem_2',
          amount: 39900,
          currency: 'INR',
          status: 'captured',
        },
      },
    },
  });
  const sig = signWebhook(whUpgradePayload, TEST_BILLING_CONFIG.webhookSecret!);

  // Attempt 1 fails cancelling sub_wh_pro -> Pro remains active cleanly
  await assert.rejects(
    () =>
      service.processWebhook({
        rawBody: whUpgradePayload,
        signature: sig,
        eventIdHeader: 'evt_wh_upgrade_1',
      }),
    (err: unknown) => err instanceof AppError && err.code === 'SUBSCRIPTION_UPGRADE_FAILED',
  );
  assert.equal(user.plan, 'pro');
  assert.equal(sub.razorpaySubscriptionId, 'sub_wh_pro');
  assert.equal(harness.webhookEvents.get('evt_wh_upgrade_1')?.status, 'failed');

  // Attempt 2 recovers -> reclaims failed event, cancels sub_wh_pro, activates Premium cleanly
  failCancel = false;
  const retryResult = await service.processWebhook({
    rawBody: whUpgradePayload,
    signature: sig,
    eventIdHeader: 'evt_wh_upgrade_1',
  });
  assert.equal(retryResult.status, 'processed');
  assert.equal(oldRemoteStatus, 'cancelled');
  assert.equal(user.plan, 'premium');
  assert.equal(sub.razorpaySubscriptionId, 'sub_wh_prem_2');
});

test('Centralized backend catalog reflects updated Monthly & Yearly INR pricing and supports yearly checkout prep cleanly', async () => {
  const defaultCatalog = getBillingPlanCatalog({
    currency: 'INR',
    configured: false,
    plans: {
      pro: {
        planId: undefined,
        yearlyPlanId: undefined,
        pricePaise: SUBSCRIPTION_PLANS.pro.defaultPricePaise,
        yearlyPricePaise: SUBSCRIPTION_PLANS.pro.defaultYearlyPricePaise,
        wordLimit: SUBSCRIPTION_PLANS.pro.wordLimit,
      },
      premium: {
        planId: undefined,
        yearlyPlanId: undefined,
        pricePaise: SUBSCRIPTION_PLANS.premium.defaultPricePaise,
        yearlyPricePaise: SUBSCRIPTION_PLANS.premium.defaultYearlyPricePaise,
        wordLimit: SUBSCRIPTION_PLANS.premium.wordLimit,
      },
    },
  });

  assert.deepEqual(
    defaultCatalog.map((entry) => ({
      id: entry.id,
      wordLimit: entry.wordLimit,
      pricePaise: entry.pricePaise,
      yearlyPricePaise: entry.yearlyPricePaise,
      displayPrice: entry.displayPrice,
      yearlyDisplayPrice: entry.yearlyDisplayPrice,
      checkoutAvailable: entry.checkoutAvailable,
      yearlyCheckoutAvailable: entry.yearlyCheckoutAvailable,
    })),
    [
      {
        id: 'free',
        wordLimit: 300,
        pricePaise: 0,
        yearlyPricePaise: 0,
        displayPrice: '₹0',
        yearlyDisplayPrice: '₹0',
        checkoutAvailable: false,
        yearlyCheckoutAvailable: false,
      },
      {
        id: 'pro',
        wordLimit: 30000,
        pricePaise: 39900,
        yearlyPricePaise: 299900,
        displayPrice: '₹399/month',
        yearlyDisplayPrice: '₹2,999/year',
        checkoutAvailable: false,
        yearlyCheckoutAvailable: false,
      },
      {
        id: 'premium',
        wordLimit: 100000,
        pricePaise: 69900,
        yearlyPricePaise: 599900,
        displayPrice: '₹699/month',
        yearlyDisplayPrice: '₹5,999/year',
        checkoutAvailable: false,
        yearlyCheckoutAvailable: false,
      },
    ],
  );

  assert.deepEqual(validateCheckoutPayload({ plan: 'pro' }), {
    plan: 'pro',
    billingInterval: 'monthly',
  });
  assert.deepEqual(validateCheckoutPayload({ plan: 'premium', billingInterval: 'yearly' }), {
    plan: 'premium',
    billingInterval: 'yearly',
  });
  assert.throws(
    () => validateCheckoutPayload({ plan: 'pro', billingInterval: 'weekly' }),
    (err: unknown) => err instanceof AppError && err.code === 'VALIDATION_ERROR',
  );

  const yearlyConfig: BillingRuntimeConfig = {
    keyId: 'rzp_test_yearly123',
    keySecret: 'unit_test_yearly_secret_key',
    webhookSecret: 'unit_test_yearly_wh_secret',
    currency: 'INR',
    totalCount: 120,
    plans: {
      pro: {
        planId: 'plan_pro_399_m',
        yearlyPlanId: 'plan_pro_2999_y',
        pricePaise: 39900,
        yearlyPricePaise: 299900,
        wordLimit: 30000,
      },
      premium: {
        planId: 'plan_prem_699_m',
        yearlyPlanId: 'plan_prem_5999_y',
        pricePaise: 69900,
        yearlyPricePaise: 599900,
        wordLimit: 100000,
      },
    },
    configured: true,
    webhookConfigured: true,
  };

  const harness = createInMemoryBillingStore();
  harness.seedUser('clerk_yearly_user', 10);
  let capturedPlanId = '';
  const gateway: RazorpayGatewayClient = {
    plans: {
      async fetch(planId) {
        return {
          id: planId,
          item: { amount: 299900, currency: 'INR' },
        };
      },
    },
    subscriptions: {
      async create(payload) {
        capturedPlanId = payload.plan_id;
        return {
          id: 'sub_yearly_pro_1',
          plan_id: payload.plan_id,
          status: 'created',
        };
      },
      async fetch() {
        return {
          id: 'sub_yearly_pro_1',
          plan_id: 'plan_pro_2999_y',
          status: 'active',
          current_start: Math.floor(Date.now() / 1000),
          current_end: Math.floor(Date.now() / 1000) + 365 * 86400,
        };
      },
      async cancel() {
        return { id: 'sub_yearly_pro_1', plan_id: 'plan_pro_2999_y', status: 'cancelled' };
      },
    },
    payments: {
      async fetch() {
        return {
          id: 'pay_yearly_pro_1',
          subscription_id: 'sub_yearly_pro_1',
          amount: 299900,
          currency: 'INR',
          status: 'captured',
        };
      },
    },
  };

  const service = createBillingService({
    config: yearlyConfig,
    getGateway: () => gateway,
    store: harness.store,
  });

  const checkout = await service.createSubscriptionCheckout(
    { clerkUserId: 'clerk_yearly_user' },
    'pro',
    'yearly',
  );
  assert.equal(capturedPlanId, 'plan_pro_2999_y');
  assert.equal(checkout.billingInterval, 'yearly');
  assert.equal(checkout.amountPaise, 299900);

  const verified = await service.verifyPayment(
    { clerkUserId: 'clerk_yearly_user' },
    {
      razorpayPaymentId: 'pay_yearly_pro_1',
      razorpaySubscriptionId: 'sub_yearly_pro_1',
      razorpaySignature: signCheckout(
        'pay_yearly_pro_1',
        'sub_yearly_pro_1',
        yearlyConfig.keySecret!,
      ),
    },
  );
  assert.equal(verified.verificationStatus, 'active');
  assert.equal(verified.plan, 'pro');
  assert.equal(verified.wordLimit, 30000);
});
