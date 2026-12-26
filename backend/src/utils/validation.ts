import type { NextFunction, Request, Response } from 'express';
import {
  HUMANIZE_LENGTHS,
  HUMANIZE_TONES,
  type HumanizeLength,
  type HumanizeTone,
} from '../services/ai/humanizer.interface.js';
import { AppError } from './app-error.js';
import { countWords } from './word-count.js';

export interface PaginationParams {
  readonly page: number;
  readonly limit: number;
}

/**
 * Validates and normalizes integer pagination query parameters.
 */
export function parsePaginationParams(
  query: Record<string, unknown>,
  defaultLimit = 10,
  maxLimit = 50,
): PaginationParams {
  const rawPage = query.page;
  const rawLimit = query.limit;

  let page = 1;
  if (rawPage !== undefined) {
    const parsedPage = Number(rawPage);
    if (!Number.isInteger(parsedPage) || parsedPage < 1 || parsedPage > 10_000) {
      throw new AppError('Query parameter "page" must be a positive integer', 400, 'VALIDATION_ERROR');
    }
    page = parsedPage;
  }

  let limit = defaultLimit;
  if (rawLimit !== undefined) {
    const parsedLimit = Number(rawLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > maxLimit) {
      throw new AppError(
        `Query parameter "limit" must be an integer between 1 and ${maxLimit}`,
        400,
        'VALIDATION_ERROR',
      );
    }
    limit = parsedLimit;
  }

  return { page, limit };
}

const FORBIDDEN_IDENTITY_FIELDS = ['userId', 'clerkUserId'] as const;
const FORBIDDEN_USAGE_FIELDS = [
  'wordsUsed',
  'totalWordsUsed',
  'freeWordLimit',
  'wordCount',
  'remainingWords',
  'requestCount',
  'originalWordCount',
  'outputWordCount',
  'plan',
] as const;

const FORBIDDEN_USAGE_COUNTER_FIELDS = [
  'wordsUsed',
  'totalWordsUsed',
  'freeWordLimit',
  'wordCount',
  'remainingWords',
  'requestCount',
  'originalWordCount',
  'outputWordCount',
] as const;

function hasForbiddenKeys(payload: unknown, forbiddenKeys: readonly string[]): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  for (const key of forbiddenKeys) {
    if (key in record) {
      return key;
    }
  }
  return null;
}

/**
 * Rejects requests attempting to spoof identity fields in JSON payloads.
 * Backend controllers always derive identity strictly from the verified Clerk JWT.
 */
export function rejectClientSuppliedUserId(body: unknown): void {
  const match = hasForbiddenKeys(body, FORBIDDEN_IDENTITY_FIELDS);
  if (match) {
    throw new AppError(
      'Client-supplied user identifiers are not permitted; identity is verified from token',
      400,
      'VALIDATION_ERROR',
    );
  }
}

export function rejectClientSuppliedUsageFields(body: unknown): void {
  const match = hasForbiddenKeys(body, FORBIDDEN_USAGE_FIELDS);
  if (match) {
    throw new AppError(
      `Client-supplied usage field "${match}" is not permitted; usage is calculated strictly on the server`,
      400,
      'VALIDATION_ERROR',
    );
  }
}

export function rejectClientSuppliedUsageCounters(body: unknown): void {
  const match = hasForbiddenKeys(body, FORBIDDEN_USAGE_COUNTER_FIELDS);
  if (match) {
    throw new AppError(
      `Client-supplied usage field "${match}" is not permitted; usage is calculated strictly on the server`,
      400,
      'VALIDATION_ERROR',
    );
  }
}

export function validateNoSpoofedIdentity(req: Request, _res: Response, next: NextFunction): void {
  rejectClientSuppliedUserId(req.body);
  rejectClientSuppliedUserId(req.query);
  next();
}

export function validateTextQuotaInput(body: unknown): string {
  rejectClientSuppliedUserId(body);
  rejectClientSuppliedUsageFields(body);

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must be a JSON object with a "text" string', 400, 'VALIDATION_ERROR');
  }

  const text = (body as Record<string, unknown>).text;
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new AppError('Field "text" must be a non-empty string', 400, 'VALIDATION_ERROR');
  }

  if (text.length > 100_000) {
    throw new AppError('Input text exceeds maximum allowed character length (100,000)', 400, 'VALIDATION_ERROR');
  }

  return text;
}

export interface ValidatedHumanizePayload {
  readonly text: string;
  readonly tone: HumanizeTone;
  readonly length: HumanizeLength;
  readonly originalWordCount: number;
}

/**
 * Validates `POST /api/v1/humanize` inputs strictly on the server, rejecting
 * spoofed identity/usage/plan fields, empty text, invalid enums, and over-limit inputs.
 */
export function validateHumanizeRequest(
  body: unknown,
  maxInputWords: number,
): ValidatedHumanizePayload {
  const text = validateTextQuotaInput(body);
  const record = body as Record<string, unknown>;

  const rawTone = record.tone;
  if (
    typeof rawTone !== 'string' ||
    !(HUMANIZE_TONES as readonly string[]).includes(rawTone)
  ) {
    throw new AppError(
      `Field "tone" must be one of: ${HUMANIZE_TONES.join(', ')}`,
      400,
      'VALIDATION_ERROR',
    );
  }

  const rawLength = record.length;
  if (
    typeof rawLength !== 'string' ||
    !(HUMANIZE_LENGTHS as readonly string[]).includes(rawLength)
  ) {
    throw new AppError(
      `Field "length" must be one of: ${HUMANIZE_LENGTHS.join(', ')}`,
      400,
      'VALIDATION_ERROR',
    );
  }

  const trimmedText = text.trim();
  const originalWordCount = countWords(trimmedText);
  if (originalWordCount === 0) {
    throw new AppError('Field "text" must contain at least one word', 400, 'VALIDATION_ERROR');
  }

  if (originalWordCount > maxInputWords) {
    throw new AppError(
      `Input text exceeds maximum allowed limit of ${maxInputWords} words per request`,
      400,
      'MAX_INPUT_WORDS_EXCEEDED',
    );
  }

  return {
    text: trimmedText,
    tone: rawTone as HumanizeTone,
    length: rawLength as HumanizeLength,
    originalWordCount,
  };
}

const FORBIDDEN_BILLING_FIELDS = [
  'amount',
  'amountPaise',
  'order_amount',
  'orderAmount',
  'price',
  'pricePaise',
  'currency',
  'order_currency',
  'monthlyWordLimit',
  'wordLimit',
  'status',
  'paymentStatus',
  'payment_status',
  'order_status',
] as const;

export function rejectClientSuppliedBillingFields(body: unknown): void {
  const match = hasForbiddenKeys(body, FORBIDDEN_BILLING_FIELDS);
  if (match) {
    throw new AppError(
      `Client-supplied billing field "${match}" is not permitted; pricing and entitlements are enforced on the server`,
      400,
      'VALIDATION_ERROR',
    );
  }
}

export function validateCheckoutPayload(body: unknown): {
  readonly plan: 'pro' | 'premium';
  readonly billingInterval: 'monthly' | 'yearly';
} {
  rejectClientSuppliedUserId(body);
  rejectClientSuppliedUsageCounters(body);
  rejectClientSuppliedBillingFields(body);

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must be a JSON object with a "plan" field', 400, 'VALIDATION_ERROR');
  }

  const record = body as Record<string, unknown>;
  const rawPlan = record.plan;
  if (rawPlan !== 'pro' && rawPlan !== 'premium') {
    throw new AppError('Field "plan" must be one of: pro, premium', 400, 'VALIDATION_ERROR');
  }

  const rawInterval = record.billingInterval;
  let billingInterval: 'monthly' | 'yearly' = 'monthly';
  if (rawInterval !== undefined) {
    if (rawInterval !== 'monthly' && rawInterval !== 'yearly') {
      throw new AppError(
        'Field "billingInterval" must be one of: monthly, yearly',
        400,
        'VALIDATION_ERROR',
      );
    }
    billingInterval = rawInterval;
  }

  return { plan: rawPlan, billingInterval };
}

export function validateVerifyPaymentPayload(body: unknown): {
  readonly orderId: string;
} {
  rejectClientSuppliedUserId(body);
  rejectClientSuppliedUsageFields(body);
  rejectClientSuppliedBillingFields(body);

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must be a JSON object', 400, 'VALIDATION_ERROR');
  }

  const record = body as Record<string, unknown>;
  const rawOrderId = record.order_id ?? record.orderId;

  if (typeof rawOrderId !== 'string') {
    throw new AppError('Field "order_id" is required', 400, 'VALIDATION_ERROR');
  }

  const orderId = rawOrderId.trim();
  if (!/^[a-zA-Z0-9_-]{6,64}$/.test(orderId)) {
    throw new AppError('Field "order_id" has an invalid format', 400, 'VALIDATION_ERROR');
  }

  return { orderId };
}

export function validateCancelSubscriptionPayload(body: unknown): {
  readonly cancelAtCycleEnd: boolean;
} {
  rejectClientSuppliedUserId(body);
  rejectClientSuppliedBillingFields(body);

  if (body === undefined || body === null) {
    return { cancelAtCycleEnd: true };
  }

  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must be a JSON object', 400, 'VALIDATION_ERROR');
  }

  const rawFlag = (body as Record<string, unknown>).cancelAtCycleEnd;
  if (rawFlag === undefined) {
    return { cancelAtCycleEnd: true };
  }
  if (typeof rawFlag !== 'boolean') {
    throw new AppError('Field "cancelAtCycleEnd" must be a boolean', 400, 'VALIDATION_ERROR');
  }

  return { cancelAtCycleEnd: rawFlag };
}

function parseSearchParam(rawSearch: unknown): string {
  if (rawSearch === undefined) {
    return '';
  }
  if (typeof rawSearch !== 'string') {
    throw new AppError('Query parameter "search" must be a string', 400, 'VALIDATION_ERROR');
  }
  return rawSearch.trim().slice(0, 80);
}

export function validateAdminTransactionListQuery(query: Record<string, unknown>): {
  readonly status: 'all' | 'created' | 'pending' | 'captured' | 'failed' | 'refunded';
  readonly search: string;
  readonly page: number;
  readonly limit: number;
} {
  const { page, limit } = parsePaginationParams(query, 20, 100);
  const rawStatus = query.status;
  let status: 'all' | 'created' | 'pending' | 'captured' | 'failed' | 'refunded' = 'all';
  if (rawStatus !== undefined) {
    if (
      rawStatus !== 'all' &&
      rawStatus !== 'created' &&
      rawStatus !== 'pending' &&
      rawStatus !== 'captured' &&
      rawStatus !== 'failed' &&
      rawStatus !== 'refunded'
    ) {
      throw new AppError(
        'Query parameter "status" must be one of: all, created, pending, captured, failed, refunded',
        400,
        'VALIDATION_ERROR',
      );
    }
    status = rawStatus;
  }

  return { status, search: parseSearchParam(query.search), page, limit };
}

export function validateAdminSubscriptionListQuery(query: Record<string, unknown>): {
  readonly status: 'all' | 'active' | 'expired' | 'cancelled' | 'free' | 'paid';
  readonly search: string;
  readonly page: number;
  readonly limit: number;
} {
  const { page, limit } = parsePaginationParams(query, 20, 100);
  const rawStatus = query.status;
  let status: 'all' | 'active' | 'expired' | 'cancelled' | 'free' | 'paid' = 'all';
  if (rawStatus !== undefined) {
    if (
      rawStatus !== 'all' &&
      rawStatus !== 'active' &&
      rawStatus !== 'expired' &&
      rawStatus !== 'cancelled' &&
      rawStatus !== 'free' &&
      rawStatus !== 'paid'
    ) {
      throw new AppError(
        'Query parameter "status" must be one of: all, active, expired, cancelled, free, paid',
        400,
        'VALIDATION_ERROR',
      );
    }
    status = rawStatus;
  }

  return { status, search: parseSearchParam(query.search), page, limit };
}

export function validateAdminRevokePayload(body: unknown): { readonly reason: string } {
  rejectClientSuppliedUserId(body);

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must contain a revocation "reason"', 400, 'VALIDATION_ERROR');
  }

  const rawReason = (body as Record<string, unknown>).reason;
  if (typeof rawReason !== 'string' || rawReason.trim().length < 5) {
    throw new AppError(
      'Revocation reason must be at least 5 characters',
      400,
      'VALIDATION_ERROR',
    );
  }

  const reason = rawReason.trim();
  if (reason.length > 500) {
    throw new AppError(
      'Revocation reason must not exceed 500 characters',
      400,
      'VALIDATION_ERROR',
    );
  }

  return { reason };
}
