export type PlanId = 'free' | 'pro' | 'premium';
export type PaidPlanId = Exclude<PlanId, 'free'>;

export type QuotaWindow = 'lifetime' | 'monthly';
export type BillingInterval = 'monthly' | 'yearly';

export interface PlanDefinition {
  readonly id: PlanId;
  readonly name: string;
  readonly wordLimit: number;
  readonly quotaWindow: QuotaWindow;
  readonly billingProviderRequired: boolean;
  readonly defaultPricePaise: number;
  readonly defaultYearlyPricePaise: number;
}

/**
 * Canonical subscription plan baseline definitions for Humanize AI.
 * Runtime paid pricing, currency, and word limits are overridden from
 * environment configuration via the Cashfree billing plan catalog.
 */
export const SUBSCRIPTION_PLANS: Readonly<Record<PlanId, PlanDefinition>> = {
  free: {
    id: 'free',
    name: 'Free',
    wordLimit: 300,
    quotaWindow: 'lifetime',
    billingProviderRequired: false,
    defaultPricePaise: 0,
    defaultYearlyPricePaise: 0,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    wordLimit: 30_000,
    quotaWindow: 'monthly',
    billingProviderRequired: true,
    defaultPricePaise: 39_900,
    defaultYearlyPricePaise: 299_900,
  },
  premium: {
    id: 'premium',
    name: 'Premium',
    wordLimit: 100_000,
    quotaWindow: 'monthly',
    billingProviderRequired: true,
    defaultPricePaise: 69_900,
    defaultYearlyPricePaise: 599_900,
  },
};

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === 'pro' || value === 'premium';
}

export function isBillingInterval(value: unknown): value is BillingInterval {
  return value === 'monthly' || value === 'yearly';
}
