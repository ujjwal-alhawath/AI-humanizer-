import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import type { Payments } from 'razorpay/dist/types/payments.js';
import type { Plans } from 'razorpay/dist/types/plans.js';
import type { Subscriptions } from 'razorpay/dist/types/subscriptions.js';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/app-error.js';

export interface RazorpayGatewayClient {
  plans: {
    fetch(planId: string): Promise<Pick<Plans.RazorPayPlans, 'id' | 'period' | 'interval' | 'item'>>;
  };
  subscriptions: {
    create(
      params: Subscriptions.RazorpaySubscriptionCreateRequestBody,
    ): Promise<Subscriptions.RazorpaySubscription>;
    fetch(subscriptionId: string): Promise<Subscriptions.RazorpaySubscription>;
    cancel(
      subscriptionId: string,
      cancelAtCycleEnd?: boolean,
    ): Promise<Subscriptions.RazorpaySubscription>;
  };
  payments: {
    fetch(paymentId: string): Promise<Payments.RazorpayPayment>;
  };
}

let cachedRazorpayClient: { keyId: string; client: RazorpayGatewayClient } | null = null;

export function getRazorpayGatewayClient(credentials?: {
  keyId?: string;
  keySecret?: string;
}): RazorpayGatewayClient {
  const keyId = credentials?.keyId ?? env.razorpay.keyId;
  const keySecret = credentials?.keySecret ?? env.razorpay.keySecret;

  if (!keyId || !keySecret) {
    throw new AppError(
      'Razorpay payment gateway credentials are not configured on the server.',
      503,
      'PAYMENTS_NOT_CONFIGURED',
    );
  }

  if (cachedRazorpayClient && cachedRazorpayClient.keyId === keyId) {
    return cachedRazorpayClient.client;
  }

  const sdk = new Razorpay({
    key_id: keyId,
    key_secret: keySecret,
  });

  const gateway: RazorpayGatewayClient = {
    plans: {
      fetch: (planId) => sdk.plans.fetch(planId),
    },
    subscriptions: {
      create: (params) => sdk.subscriptions.create(params),
      fetch: (subscriptionId) => sdk.subscriptions.fetch(subscriptionId),
      cancel: (subscriptionId, cancelAtCycleEnd) =>
        sdk.subscriptions.cancel(subscriptionId, cancelAtCycleEnd),
    },
    payments: {
      fetch: (paymentId) => sdk.payments.fetch(paymentId),
    },
  };

  cachedRazorpayClient = { keyId, client: gateway };
  return gateway;
}

/**
 * Constant-time comparison between expected hex HMAC digest and incoming signature.
 */
export function timingSafeEqualHex(expectedHex: string, providedSignature: string): boolean {
  const normalizedProvided = providedSignature.trim().toLowerCase();
  const normalizedExpected = expectedHex.trim().toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(normalizedProvided) || !/^[a-f0-9]{64}$/.test(normalizedExpected)) {
    return false;
  }

  const expectedBuf = Buffer.from(normalizedExpected, 'utf8');
  const providedBuf = Buffer.from(normalizedProvided, 'utf8');

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Verifies Razorpay Checkout Subscription signature:
 * HMAC-SHA256(razorpay_payment_id + '|' + razorpay_subscription_id, key_secret).
 */
export function verifyRazorpayPaymentSignature(params: {
  paymentId: string;
  subscriptionId: string;
  signature: string;
  keySecret: string;
}): boolean {
  if (!params.paymentId || !params.subscriptionId || !params.signature || !params.keySecret) {
    return false;
  }

  const payload = `${params.paymentId.trim()}|${params.subscriptionId.trim()}`;
  const expected = crypto
    .createHmac('sha256', params.keySecret)
    .update(payload)
    .digest('hex');

  return timingSafeEqualHex(expected, params.signature);
}

/**
 * Verifies Razorpay Webhook signature using exact unparsed raw request bytes:
 * HMAC-SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET).
 */
export function verifyRazorpayWebhookSignature(params: {
  rawBody: Buffer | string;
  signature: string;
  webhookSecret: string;
}): boolean {
  if (!params.signature || !params.webhookSecret) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', params.webhookSecret)
    .update(params.rawBody)
    .digest('hex');

  return timingSafeEqualHex(expected, params.signature);
}
