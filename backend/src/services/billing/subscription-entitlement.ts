import { env } from '../../config/env.js';
import { SUBSCRIPTION_PLANS, type PlanId, type QuotaWindow } from '../../config/plans.js';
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
 * Authoritative entitlement resolver enforcing Free lifetime limits and paid
 * Razorpay billing-cycle windows, including grace-until-cycle-end cancellations.
 */
export function resolveActiveSubscriptionEntitlement(
  user: Pick<IUser, 'plan' | 'freeWordLimit'>,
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
      ? env.razorpay.plans.pro.wordLimit
      : env.razorpay.plans.premium.wordLimit;
  const wordLimit =
    subscription.monthlyWordLimit > 0
      ? subscription.monthlyWordLimit
      : configuredWordLimit || SUBSCRIPTION_PLANS[subscription.plan].wordLimit;

  const periodEndMs = subscription.currentPeriodEnd
    ? new Date(subscription.currentPeriodEnd).getTime()
    : null;
  const isPeriodExpired = periodEndMs !== null && periodEndMs <= now.getTime();

  const billingPeriod =
    subscription.billingCycleKey && subscription.billingCycleKey.trim().length > 0
      ? subscription.billingCycleKey.trim()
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
