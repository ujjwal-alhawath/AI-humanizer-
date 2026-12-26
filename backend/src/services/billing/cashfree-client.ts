import crypto from 'node:crypto';
import {
  Cashfree,
  CFEnvironment,
  type CreateOrderRequest,
  type OrderEntity,
  type PaymentEntity,
  type RefundEntity,
} from 'cashfree-pg';
import {
  env,
  validateCashfreeCredentialsForEnvironment,
  type CashfreeEnvironmentMode,
} from '../../config/env.js';
import { AppError } from '../../utils/app-error.js';

export interface CashfreeGatewayClient {
  createOrder(params: CreateOrderRequest): Promise<OrderEntity>;
  fetchOrder(orderId: string): Promise<OrderEntity>;
  fetchOrderPayments(orderId: string): Promise<PaymentEntity[]>;
  fetchOrderRefunds(orderId: string): Promise<RefundEntity[]>;
}

let cachedCashfreeClient: {
  clientId: string;
  environment: CashfreeEnvironmentMode;
  apiVersion: string;
  client: CashfreeGatewayClient;
} | null = null;

export function getCashfreeGatewayClient(credentials?: {
  clientId?: string;
  clientSecret?: string;
  environment?: CashfreeEnvironmentMode;
  apiVersion?: string;
}): CashfreeGatewayClient {
  const clientId = credentials?.clientId ?? env.cashfree.clientId;
  const clientSecret = credentials?.clientSecret ?? env.cashfree.clientSecret;
  const environment = credentials?.environment ?? env.cashfree.environment;
  const apiVersion = credentials?.apiVersion ?? env.cashfree.apiVersion;

  if (!clientId || !clientSecret) {
    throw new AppError(
      'Cashfree payment gateway credentials are not configured on the server.',
      503,
      'PAYMENTS_NOT_CONFIGURED',
    );
  }

  if (env.cashfree.environmentError) {
    throw new AppError(env.cashfree.environmentError, 500, 'CASHFREE_ENVIRONMENT_INVALID');
  }

  if (
    environment === 'production' &&
    (env.nodeEnv !== 'production' || process.env.ALLOW_CASHFREE_PRODUCTION?.trim().toLowerCase() !== 'true')
  ) {
    throw new AppError(
      'CASHFREE_ENVIRONMENT=production cannot be activated in non-production environments or without ALLOW_CASHFREE_PRODUCTION=true.',
      500,
      'CASHFREE_ENVIRONMENT_INVALID',
    );
  }

  const credentialMismatchError = validateCashfreeCredentialsForEnvironment(environment, {
    clientId,
    clientSecret,
  });
  if (credentialMismatchError) {
    throw new AppError(credentialMismatchError, 500, 'CASHFREE_ENVIRONMENT_INVALID');
  }

  if (
    cachedCashfreeClient &&
    cachedCashfreeClient.clientId === clientId &&
    cachedCashfreeClient.environment === environment &&
    cachedCashfreeClient.apiVersion === apiVersion
  ) {
    return cachedCashfreeClient.client;
  }

  const cfEnv =
    environment === 'production' ? CFEnvironment.PRODUCTION : CFEnvironment.SANDBOX;

  // Disable automatic third-party SDK Sentry telemetry initialization
  const sdk = new Cashfree(
    cfEnv,
    clientId,
    clientSecret,
    undefined,
    undefined,
    undefined,
    false,
  );
  sdk.XApiVersion = apiVersion;

  const gateway: CashfreeGatewayClient = {
    async createOrder(params) {
      const response = await sdk.PGCreateOrder(params);
      return response.data;
    },
    async fetchOrder(orderId) {
      const response = await sdk.PGFetchOrder(orderId);
      return response.data;
    },
    async fetchOrderPayments(orderId) {
      const response = await sdk.PGOrderFetchPayments(orderId);
      return Array.isArray(response.data) ? response.data : [];
    },
    async fetchOrderRefunds(orderId) {
      const response = await sdk.PGOrderFetchRefunds(orderId);
      return Array.isArray(response.data) ? response.data : [];
    },
  };

  cachedCashfreeClient = { clientId, environment, apiVersion, client: gateway };
  return gateway;
}

/**
 * Constant-time Base64 comparison for webhook HMAC digests.
 */
export function timingSafeEqualBase64(expectedBase64: string, providedBase64: string): boolean {
  const normalizedExpected = expectedBase64.trim();
  const normalizedProvided = providedBase64.trim();

  if (!normalizedExpected || !normalizedProvided) {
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
 * Parses Cashfree's `x-webhook-timestamp` header (epoch ms or epoch seconds) and validates
 * freshness within the allowed replay tolerance window.
 */
export function parseAndValidateWebhookTimestamp(
  rawTimestamp: string,
  nowMs: number = Date.now(),
  toleranceSeconds: number = env.cashfree.webhookToleranceSeconds,
): { valid: boolean; timestampMs: number | null; reason?: string } {
  const trimmed = rawTimestamp.trim();
  if (!/^\d{10,16}$/.test(trimmed)) {
    return { valid: false, timestampMs: null, reason: 'Invalid webhook timestamp format' };
  }

  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return { valid: false, timestampMs: null, reason: 'Invalid webhook timestamp value' };
  }

  // Cashfree v2025-01-01+ sends epoch milliseconds (13 digits); support 10-digit seconds safely
  const timestampMs = trimmed.length <= 10 ? numeric * 1000 : numeric;
  const maxDriftMs = toleranceSeconds * 1000;
  if (Math.abs(nowMs - timestampMs) > maxDriftMs) {
    return {
      valid: false,
      timestampMs,
      reason: 'Webhook timestamp is outside the acceptable replay window',
    };
  }

  return { valid: true, timestampMs };
}

/**
 * Verifies Cashfree Webhook signature using exact unparsed raw request body and
 * `x-webhook-timestamp` header:
 * Base64(HMAC-SHA256(x-webhook-timestamp + rawBody, secret)).
 *
 * Cashfree signs webhooks using your Client Secret by default, or an explicit
 * webhook secret when configured separately. Both configured candidate secrets are checked
 * safely in constant time.
 */
export function verifyCashfreeWebhookSignature(params: {
  rawBody: Buffer | string;
  timestamp: string;
  signature: string;
  secrets: readonly (string | undefined)[];
  nowMs?: number;
  toleranceSeconds?: number;
}): { valid: boolean; reason?: string } {
  if (!params.timestamp || !params.signature) {
    return { valid: false, reason: 'Missing Cashfree webhook timestamp or signature header' };
  }

  const tsCheck = parseAndValidateWebhookTimestamp(
    params.timestamp,
    params.nowMs,
    params.toleranceSeconds,
  );
  if (!tsCheck.valid) {
    return { valid: false, reason: tsCheck.reason };
  }

  const candidateSecrets = [
    ...new Set(
      params.secrets
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim()),
    ),
  ];

  if (candidateSecrets.length === 0) {
    return { valid: false, reason: 'Cashfree webhook verification secret is not configured' };
  }

  const rawBodyStr = Buffer.isBuffer(params.rawBody)
    ? params.rawBody.toString('utf8')
    : params.rawBody;
  const signedPayload = `${params.timestamp.trim()}${rawBodyStr}`;

  for (const secret of candidateSecrets) {
    const expectedBase64 = crypto
      .createHmac('sha256', secret)
      .update(signedPayload, 'utf8')
      .digest('base64');
    if (timingSafeEqualBase64(expectedBase64, params.signature)) {
      return { valid: true };
    }
  }

  return { valid: false, reason: 'Invalid Cashfree webhook signature' };
}
