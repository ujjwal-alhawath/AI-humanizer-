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
  'price',
  'pricePaise',
  'currency',
  'monthlyWordLimit',
  'wordLimit',
  'status',
  'paymentStatus',
  'razorpayPlanId',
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
  readonly razorpayPaymentId: string;
  readonly razorpaySubscriptionId: string;
  readonly razorpaySignature: string;
} {
  rejectClientSuppliedUserId(body);
  rejectClientSuppliedUsageFields(body);
  rejectClientSuppliedBillingFields(body);

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must be a JSON object', 400, 'VALIDATION_ERROR');
  }

  const record = body as Record<string, unknown>;
  const paymentId = record.razorpay_payment_id;
  const subscriptionId = record.razorpay_subscription_id;
  const signature = record.razorpay_signature;

  if (typeof paymentId !== 'string' || paymentId.trim().length < 6) {
    throw new AppError('Field "razorpay_payment_id" is required', 400, 'VALIDATION_ERROR');
  }

  if (typeof subscriptionId !== 'string' || subscriptionId.trim().length < 6) {
    throw new AppError('Field "razorpay_subscription_id" is required', 400, 'VALIDATION_ERROR');
  }

  if (typeof signature !== 'string' || signature.trim().length < 16) {
    throw new AppError('Field "razorpay_signature" is required', 400, 'VALIDATION_ERROR');
  }

  return {
    razorpayPaymentId: paymentId.trim(),
    razorpaySubscriptionId: subscriptionId.trim(),
    razorpaySignature: signature.trim(),
  };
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

const FORBIDDEN_MANUAL_PAYMENT_FIELDS = [
  'expectedAmountPaise',
  'expectedAmountInr',
  'monthlyWordAllowance',
  'normalizedTransactionId',
  'billingCycleKey',
  'reviewedByAdminId',
  'reviewedByAdminEmail',
  'reviewedAt',
  'activatedStartAt',
  'activatedExpiresAt',
  'rejectionReason',
  'adminNotes',
  'approvedAt',
  'approvedByAdminId',
  'isAdmin',
  'role',
] as const;

export function normalizeTransactionReference(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

export function validateManualPaymentSubmitPayload(body: unknown): {
  readonly plan: 'pro' | 'premium';
  readonly billingInterval: 'monthly' | 'yearly';
  readonly transactionId: string;
  readonly normalizedTransactionId: string;
  readonly paymentDate: Date;
  readonly customerNote: string | null;
} {
  rejectClientSuppliedUserId(body);
  rejectClientSuppliedUsageCounters(body);
  rejectClientSuppliedBillingFields(body);

  const forbiddenManual = hasForbiddenKeys(body, FORBIDDEN_MANUAL_PAYMENT_FIELDS);
  if (forbiddenManual) {
    throw new AppError(
      `Client-supplied field "${forbiddenManual}" is not permitted; pricing, status, and approval dates are controlled by the server`,
      400,
      'VALIDATION_ERROR',
    );
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Payment request payload must be a valid form/JSON object', 400, 'VALIDATION_ERROR');
  }

  const record = body as Record<string, unknown>;
  const rawPlan = record.plan;
  if (rawPlan !== 'pro' && rawPlan !== 'premium') {
    throw new AppError('Field "plan" must be one of: pro, premium', 400, 'VALIDATION_ERROR');
  }

  const rawInterval = record.billingInterval;
  if (rawInterval !== 'monthly' && rawInterval !== 'yearly') {
    throw new AppError('Field "billingInterval" must be one of: monthly, yearly', 400, 'VALIDATION_ERROR');
  }

  const rawTxn = record.transactionId;
  if (typeof rawTxn !== 'string' || rawTxn.trim().length < 6) {
    throw new AppError(
      'UPI transaction / reference ID must be at least 6 characters',
      400,
      'VALIDATION_ERROR',
    );
  }
  const transactionId = rawTxn.trim();
  const normalizedTransactionId = normalizeTransactionReference(transactionId);
  if (
    normalizedTransactionId.length < 6 ||
    normalizedTransactionId.length > 100 ||
    !/^[A-Z0-9._/-]+$/.test(normalizedTransactionId)
  ) {
    throw new AppError(
      'UPI transaction / reference ID must be 6-100 alphanumeric characters (., _, /, - allowed)',
      400,
      'VALIDATION_ERROR',
    );
  }

  const rawDate = record.paymentDate;
  if (typeof rawDate !== 'string' || rawDate.trim().length === 0) {
    throw new AppError('Payment date is required', 400, 'VALIDATION_ERROR');
  }
  const parsedDate = new Date(rawDate.trim());
  if (Number.isNaN(parsedDate.getTime())) {
    throw new AppError('Payment date must be a valid date (YYYY-MM-DD)', 400, 'VALIDATION_ERROR');
  }

  const nowMs = Date.now();
  const maxFutureMs = nowMs + 36 * 60 * 60 * 1000;
  const minPastMs = nowMs - 90 * 24 * 60 * 60 * 1000;
  if (parsedDate.getTime() > maxFutureMs || parsedDate.getTime() < minPastMs) {
    throw new AppError(
      'Payment date must be within the last 90 days and not in the future',
      400,
      'VALIDATION_ERROR',
    );
  }

  let customerNote: string | null = null;
  if (record.customerNote !== undefined && record.customerNote !== null) {
    if (typeof record.customerNote !== 'string') {
      throw new AppError('Field "customerNote" must be a string', 400, 'VALIDATION_ERROR');
    }
    const trimmed = record.customerNote.trim();
    if (trimmed.length > 500) {
      throw new AppError('Customer note must not exceed 500 characters', 400, 'VALIDATION_ERROR');
    }
    customerNote = trimmed.length > 0 ? trimmed : null;
  }

  return {
    plan: rawPlan,
    billingInterval: rawInterval,
    transactionId,
    normalizedTransactionId,
    paymentDate: parsedDate,
    customerNote,
  };
}

export function validateAdminApprovalPayload(body: unknown): { readonly adminNotes: string | null } {
  rejectClientSuppliedUserId(body);

  if (body === undefined || body === null) {
    return { adminNotes: null };
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must be a JSON object', 400, 'VALIDATION_ERROR');
  }
  const rawNotes = (body as Record<string, unknown>).adminNotes;
  if (rawNotes === undefined || rawNotes === null) {
    return { adminNotes: null };
  }
  if (typeof rawNotes !== 'string') {
    throw new AppError('Field "adminNotes" must be a string', 400, 'VALIDATION_ERROR');
  }
  const trimmed = rawNotes.trim();
  if (trimmed.length > 500) {
    throw new AppError('Field "adminNotes" must not exceed 500 characters', 400, 'VALIDATION_ERROR');
  }
  return { adminNotes: trimmed.length > 0 ? trimmed : null };
}

export function validateAdminRejectionPayload(body: unknown): {
  readonly reason: string;
  readonly adminNotes: string | null;
} {
  rejectClientSuppliedUserId(body);

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must contain a rejection "reason"', 400, 'VALIDATION_ERROR');
  }
  const record = body as Record<string, unknown>;
  if (typeof record.reason !== 'string' || record.reason.trim().length < 3) {
    throw new AppError('Field "reason" must be at least 3 characters', 400, 'VALIDATION_ERROR');
  }
  const reason = record.reason.trim();
  if (reason.length > 500) {
    throw new AppError('Field "reason" must not exceed 500 characters', 400, 'VALIDATION_ERROR');
  }

  const { adminNotes } = validateAdminApprovalPayload({ adminNotes: record.adminNotes });
  return { reason, adminNotes };
}

export function validateAdminPaymentListQuery(query: Record<string, unknown>): {
  readonly status: 'all' | 'pending' | 'approved' | 'rejected';
  readonly search: string;
  readonly page: number;
  readonly limit: number;
} {
  const { page, limit } = parsePaginationParams(query, 20, 100);
  const rawStatus = query.status;
  let status: 'all' | 'pending' | 'approved' | 'rejected' = 'all';
  if (rawStatus !== undefined) {
    if (
      rawStatus !== 'all' &&
      rawStatus !== 'pending' &&
      rawStatus !== 'approved' &&
      rawStatus !== 'rejected'
    ) {
      throw new AppError(
        'Query parameter "status" must be one of: all, pending, approved, rejected',
        400,
        'VALIDATION_ERROR',
      );
    }
    status = rawStatus;
  }

  const rawSearch = query.search;
  let search = '';
  if (rawSearch !== undefined) {
    if (typeof rawSearch !== 'string') {
      throw new AppError('Query parameter "search" must be a string', 400, 'VALIDATION_ERROR');
    }
    search = rawSearch.trim().slice(0, 80);
  }

  return { status, search, page, limit };
}
