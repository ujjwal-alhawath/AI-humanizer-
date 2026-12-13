export type PlanId = 'free' | 'pro' | 'premium';
export type PaidPlanId = Exclude<PlanId, 'free'>;

export type QuotaWindow = 'lifetime' | 'monthly';

export interface PlanDefinition {
  readonly id: PlanId;
  readonly name: string;
  readonly wordLimit: number;
  readonly quotaWindow: QuotaWindow;
  readonly billingProviderRequired: boolean;
  readonly defaultPricePaise: number;
}

/**
 * Canonical subscription plan baseline definitions for Humanize AI.
 * Runtime paid pricing, currency, and Razorpay plan IDs are overridden from
 * environment configuration via the billing plan catalog.
 */
export const SUBSCRIPTION_PLANS: Readonly<Record<PlanId, PlanDefinition>> = {
  free: {
    id: 'free',
    name: 'Free',
    wordLimit: 300,
    quotaWindow: 'lifetime',
    billingProviderRequired: false,
    defaultPricePaise: 0,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    wordLimit: 30_000,
    quotaWindow: 'monthly',
    billingProviderRequired: true,
    defaultPricePaise: 19_900,
  },
  premium: {
    id: 'premium',
    name: 'Premium',
    wordLimit: 100_000,
    quotaWindow: 'monthly',
    billingProviderRequired: true,
    defaultPricePaise: 39_900,
  },
};

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === 'pro' || value === 'premium';
}
