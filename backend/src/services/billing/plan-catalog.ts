import { env } from '../../config/env.js';
import {
  SUBSCRIPTION_PLANS,
  isPaidPlanId,
  type BillingInterval,
  type PaidPlanId,
  type PlanId,
  type QuotaWindow,
} from '../../config/plans.js';
import { AppError } from '../../utils/app-error.js';

export interface RazorpayRuntimeEnvConfig {
  readonly currency: string;
  readonly plans: {
    readonly pro: {
      readonly planId: string | undefined;
      readonly yearlyPlanId?: string | undefined;
      readonly pricePaise: number;
      readonly yearlyPricePaise?: number;
      readonly wordLimit: number;
    };
    readonly premium: {
      readonly planId: string | undefined;
      readonly yearlyPlanId?: string | undefined;
      readonly pricePaise: number;
      readonly yearlyPricePaise?: number;
      readonly wordLimit: number;
    };
  };
  readonly configured: boolean;
}

export interface BillingPlanCatalogEntry {
  readonly id: PlanId;
  readonly name: string;
  readonly wordLimit: number;
  readonly quotaWindow: QuotaWindow;
  readonly pricePaise: number;
  readonly yearlyPricePaise: number;
  readonly currency: string;
  readonly displayPrice: string;
  readonly yearlyDisplayPrice: string;
  readonly checkoutAvailable: boolean;
  readonly yearlyCheckoutAvailable: boolean;
}

export interface ResolvedPaidPlanConfig {
  readonly id: PaidPlanId;
  readonly name: string;
  readonly billingInterval: BillingInterval;
  readonly wordLimit: number;
  readonly pricePaise: number;
  readonly currency: string;
  readonly razorpayPlanId: string | undefined;
  readonly checkoutAvailable: boolean;
}

export function formatPlanPrice(
  pricePaise: number,
  currency: string,
  interval: BillingInterval = 'monthly',
): string {
  if (pricePaise <= 0) {
    return '₹0';
  }
  const major = pricePaise / 100;
  const formattedMajor = Number.isInteger(major)
    ? major.toLocaleString('en-IN')
    : major.toFixed(2);
  const suffix = interval === 'yearly' ? '/year' : '/month';
  if (currency.toUpperCase() === 'INR') {
    return `₹${formattedMajor}${suffix}`;
  }
  return `${currency.toUpperCase()} ${formattedMajor}${suffix}`;
}

export function formatMonthlyPrice(pricePaise: number, currency: string): string {
  if (pricePaise <= 0) {
    return 'Free';
  }
  return formatPlanPrice(pricePaise, currency, 'monthly');
}

export function resolveConfiguredPaidPlan(
  planId: PlanId,
  razorpayConfig: RazorpayRuntimeEnvConfig = env.razorpay,
  billingInterval: BillingInterval = 'monthly',
): ResolvedPaidPlanConfig {
  if (!isPaidPlanId(planId)) {
    throw new AppError('Only paid plans (pro, premium) support Razorpay checkout', 400, 'INVALID_PLAN');
  }

  const base = SUBSCRIPTION_PLANS[planId];
  const override = razorpayConfig.plans[planId];
  const resolvedPlanId =
    billingInterval === 'yearly' ? override.yearlyPlanId : override.planId;
  const resolvedPricePaise =
    billingInterval === 'yearly'
      ? (override.yearlyPricePaise ?? base.defaultYearlyPricePaise)
      : (override.pricePaise || base.defaultPricePaise);

  return {
    id: planId,
    name: base.name,
    billingInterval,
    wordLimit: override.wordLimit || base.wordLimit,
    pricePaise: resolvedPricePaise,
    currency: razorpayConfig.currency || 'INR',
    razorpayPlanId: resolvedPlanId,
    checkoutAvailable: Boolean(razorpayConfig.configured && resolvedPlanId),
  };
}

export function resolvePaidPlanByRazorpayPlanId(
  razorpayPlanId: string | undefined | null,
  razorpayConfig: RazorpayRuntimeEnvConfig = env.razorpay,
): ResolvedPaidPlanConfig | null {
  if (!razorpayPlanId || typeof razorpayPlanId !== 'string') {
    return null;
  }

  const trimmed = razorpayPlanId.trim();
  if (!trimmed) {
    return null;
  }

  for (const planId of ['pro', 'premium'] as const) {
    for (const interval of ['monthly', 'yearly'] as const) {
      const resolved = resolveConfiguredPaidPlan(planId, razorpayConfig, interval);
      if (resolved.razorpayPlanId && resolved.razorpayPlanId === trimmed) {
        return resolved;
      }
    }
  }

  return null;
}

export function getBillingPlanCatalog(
  razorpayConfig: RazorpayRuntimeEnvConfig = env.razorpay,
): BillingPlanCatalogEntry[] {
  const proMonthly = resolveConfiguredPaidPlan('pro', razorpayConfig, 'monthly');
  const proYearly = resolveConfiguredPaidPlan('pro', razorpayConfig, 'yearly');
  const premiumMonthly = resolveConfiguredPaidPlan('premium', razorpayConfig, 'monthly');
  const premiumYearly = resolveConfiguredPaidPlan('premium', razorpayConfig, 'yearly');

  return [
    {
      id: 'free',
      name: SUBSCRIPTION_PLANS.free.name,
      wordLimit: SUBSCRIPTION_PLANS.free.wordLimit,
      quotaWindow: SUBSCRIPTION_PLANS.free.quotaWindow,
      pricePaise: 0,
      yearlyPricePaise: 0,
      currency: razorpayConfig.currency || 'INR',
      displayPrice: '₹0',
      yearlyDisplayPrice: '₹0',
      checkoutAvailable: false,
      yearlyCheckoutAvailable: false,
    },
    {
      id: proMonthly.id,
      name: proMonthly.name,
      wordLimit: proMonthly.wordLimit,
      quotaWindow: 'monthly',
      pricePaise: proMonthly.pricePaise,
      yearlyPricePaise: proYearly.pricePaise,
      currency: proMonthly.currency,
      displayPrice: formatPlanPrice(proMonthly.pricePaise, proMonthly.currency, 'monthly'),
      yearlyDisplayPrice: formatPlanPrice(proYearly.pricePaise, proYearly.currency, 'yearly'),
      checkoutAvailable: proMonthly.checkoutAvailable,
      yearlyCheckoutAvailable: proYearly.checkoutAvailable,
    },
    {
      id: premiumMonthly.id,
      name: premiumMonthly.name,
      wordLimit: premiumMonthly.wordLimit,
      quotaWindow: 'monthly',
      pricePaise: premiumMonthly.pricePaise,
      yearlyPricePaise: premiumYearly.pricePaise,
      currency: premiumMonthly.currency,
      displayPrice: formatPlanPrice(premiumMonthly.pricePaise, premiumMonthly.currency, 'monthly'),
      yearlyDisplayPrice: formatPlanPrice(
        premiumYearly.pricePaise,
        premiumYearly.currency,
        'yearly',
      ),
      checkoutAvailable: premiumMonthly.checkoutAvailable,
      yearlyCheckoutAvailable: premiumYearly.checkoutAvailable,
    },
  ];
}
