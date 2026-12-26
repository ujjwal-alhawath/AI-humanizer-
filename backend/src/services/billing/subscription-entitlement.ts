import { env } from '../../config/env.js';
import {
  SUBSCRIPTION_PLANS,
  type BillingInterval,
  type PlanId,
  type QuotaWindow,
} from '../../config/plans.js';
import type { ISubscription, IUser, SubscriptionStatus } from '../../models/index.js';

export interface EffectiveEntitlement {
  readonly effectivePlan: PlanId;
  readonly quotaWindow: QuotaWindow;
  readonly billingPeriod: string;
  readonly wordLimit: number;
  readonly hasActivePaidAccess: boolean;
  readonly isExpired: boolean;
  readonly effectiveStatus: SubscriptionStatus;
}

/**
 * Adds calendar months in UTC without day-of-month rollover bugs
 * (e.g. 14 Dec 2026 + 1 month -> 14 Jan 2027; + 12 months -> 14 Dec 2027;
 * 31 Jan + 1 month -> 28/29 Feb).
 */
export function addUtcBillingMonths(startDate: Date, months: number): Date {
  const startYear = startDate.getUTCFullYear();
  const startMonth = startDate.getUTCMonth();
  const startDay = startDate.getUTCDate();

  const totalMonths = startYear * 12 + startMonth + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = totalMonths % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(startDay, lastDayOfTargetMonth);

  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      clampedDay,
      startDate.getUTCHours(),
      startDate.getUTCMinutes(),
      startDate.getUTCSeconds(),
      startDate.getUTCMilliseconds(),
    ),
  );
}

/**
 * Counts elapsed full UTC calendar months since subscription start so yearly plans
 * automatically rotate into a fresh monthly word-allowance bucket every billing month.
 */
export function countElapsedUtcBillingMonths(startDate: Date, now: Date): number {
  const nowMs = now.getTime();
  if (nowMs <= startDate.getTime()) {
    return 0;
  }

  let elapsed = 0;
  while (elapsed < 120) {
    const nextBoundary = addUtcBillingMonths(startDate, elapsed + 1);
    if (nextBoundary.getTime() <= nowMs) {
      elapsed += 1;
    } else {
      break;
    }
  }
  return elapsed;
}

function resolveCycleBucketKey(
  rawCycleKey: string,
  billingInterval: BillingInterval | null | undefined,
  periodStart: Date,
  now: Date,
): string {
  const baseKey = rawCycleKey.trim().replace(/:m\d+$/i, '');
  if (billingInterval === 'yearly') {
    const monthOffset = Math.min(11, countElapsedUtcBillingMonths(new Date(periodStart), now));
    return `${baseKey}:m${monthOffset}`;
  }
  return `${baseKey}:m0`;
}

/**
 * Authoritative entitlement resolver enforcing Free lifetime limits and paid
 * billing-cycle windows (Cashfree Orders or legacy records), including immediate UTC expiry checks.
 */
export function resolveActiveSubscriptionEntitlement(
  user: Pick<IUser, 'plan' | 'freeWordLimit'>,
  subscription: Pick<
    ISubscription,
    | 'plan'
    | 'status'
    | 'billingInterval'
    | 'paymentSource'
    | 'monthlyWordLimit'
    | 'currentPeriodStart'
    | 'currentPeriodEnd'
    | 'cancelAtCycleEnd'
    | 'billingCycleKey'
  > | null,
  now: Date = new Date(),
): EffectiveEntitlement {
  const userPlan = user.plan;
  if (userPlan === 'free' || !subscription || subscription.plan === 'free') {
    return {
      effectivePlan: 'free',
      quotaWindow: 'lifetime',
      billingPeriod: 'lifetime',
      wordLimit: user.freeWordLimit || SUBSCRIPTION_PLANS.free.wordLimit,
      hasActivePaidAccess: false,
      isExpired: false,
      effectiveStatus: 'active',
    };
  }

  const configuredWordLimit =
    subscription.plan === 'pro'
      ? env.cashfree.plans.pro.wordLimit
      : env.cashfree.plans.premium.wordLimit;
  const wordLimit =
    subscription.monthlyWordLimit > 0
      ? subscription.monthlyWordLimit
      : configuredWordLimit || SUBSCRIPTION_PLANS[subscription.plan].wordLimit;

  const periodEndMs = subscription.currentPeriodEnd
    ? new Date(subscription.currentPeriodEnd).getTime()
    : null;
  const isPeriodExpired = periodEndMs !== null && periodEndMs <= now.getTime();

  const rawKey =
    subscription.billingCycleKey && subscription.billingCycleKey.trim().length > 0
      ? subscription.billingCycleKey.trim()
      : null;

  const billingPeriod = rawKey
    ? subscription.paymentSource === 'manual' ||
      rawKey.startsWith('manual_') ||
      rawKey.startsWith('cf_ord_') ||
      rawKey.startsWith('rzp_ord_')
      ? resolveCycleBucketKey(
          rawKey,
          subscription.billingInterval,
          subscription.currentPeriodStart,
          now,
        )
      : rawKey
    : now.toISOString().slice(0, 7);

  if (isPeriodExpired || subscription.status === 'expired') {
    return {
      effectivePlan: subscription.plan,
      quotaWindow: 'monthly',
      billingPeriod,
      wordLimit,
      hasActivePaidAccess: false,
      isExpired: true,
      effectiveStatus: 'expired',
    };
  }

  const cancelledWithRemainingCycle =
    subscription.status === 'cancelled' &&
    Boolean(subscription.cancelAtCycleEnd) &&
    periodEndMs !== null &&
    periodEndMs > now.getTime();

  const hasActivePaidAccess =
    subscription.status === 'active' || cancelledWithRemainingCycle;

  return {
    effectivePlan: subscription.plan,
    quotaWindow: 'monthly',
    billingPeriod,
    wordLimit,
    hasActivePaidAccess,
    isExpired: false,
    effectiveStatus: subscription.status,
  };
}
