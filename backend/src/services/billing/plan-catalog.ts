import { env } from '../../config/env.js';
import {
  SUBSCRIPTION_PLANS,
  isPaidPlanId,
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
      readonly pricePaise: number;
      readonly wordLimit: number;
    };
    readonly premium: {
      readonly planId: string | undefined;
      readonly pricePaise: number;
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
  readonly currency: string;
  readonly displayPrice: string;
  readonly checkoutAvailable: boolean;
}

export interface ResolvedPaidPlanConfig {
  readonly id: PaidPlanId;
  readonly name: string;
  readonly wordLimit: number;
  readonly pricePaise: number;
  readonly currency: string;
  readonly razorpayPlanId: string | undefined;
  readonly checkoutAvailable: boolean;
}

export function formatMonthlyPrice(pricePaise: number, currency: string): string {
  if (pricePaise <= 0) {
    return 'Free';
  }
  const major = pricePaise / 100;
  const formattedMajor = Number.isInteger(major)
    ? major.toLocaleString('en-IN')
    : major.toFixed(2);
  if (currency.toUpperCase() === 'INR') {
    return `₹${formattedMajor}/month`;
  }
  return `${currency.toUpperCase()} ${formattedMajor}/month`;
}

export function resolveConfiguredPaidPlan(
  planId: PlanId,
  razorpayConfig: RazorpayRuntimeEnvConfig = env.razorpay,
): ResolvedPaidPlanConfig {
  if (!isPaidPlanId(planId)) {
    throw new AppError('Only paid plans (pro, premium) support Razorpay checkout', 400, 'INVALID_PLAN');
  }

  const base = SUBSCRIPTION_PLANS[planId];
  const override = razorpayConfig.plans[planId];

  return {
    id: planId,
    name: base.name,
    wordLimit: override.wordLimit || base.wordLimit,
    pricePaise: override.pricePaise || base.defaultPricePaise,
    currency: razorpayConfig.currency || 'INR',
    razorpayPlanId: override.planId,
    checkoutAvailable: Boolean(razorpayConfig.configured && override.planId),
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
    const resolved = resolveConfiguredPaidPlan(planId, razorpayConfig);
    if (resolved.razorpayPlanId && resolved.razorpayPlanId === trimmed) {
      return resolved;
    }
  }

  return null;
}

export function getBillingPlanCatalog(
  razorpayConfig: RazorpayRuntimeEnvConfig = env.razorpay,
): BillingPlanCatalogEntry[] {
  const pro = resolveConfiguredPaidPlan('pro', razorpayConfig);
  const premium = resolveConfiguredPaidPlan('premium', razorpayConfig);

  return [
    {
      id: 'free',
      name: SUBSCRIPTION_PLANS.free.name,
      wordLimit: SUBSCRIPTION_PLANS.free.wordLimit,
      quotaWindow: SUBSCRIPTION_PLANS.free.quotaWindow,
      pricePaise: 0,
      currency: razorpayConfig.currency || 'INR',
      displayPrice: '₹0',
      checkoutAvailable: false,
    },
    {
      id: pro.id,
      name: pro.name,
      wordLimit: pro.wordLimit,
      quotaWindow: 'monthly',
      pricePaise: pro.pricePaise,
      currency: pro.currency,
      displayPrice: formatMonthlyPrice(pro.pricePaise, pro.currency),
      checkoutAvailable: pro.checkoutAvailable,
    },
    {
      id: premium.id,
      name: premium.name,
      wordLimit: premium.wordLimit,
      quotaWindow: 'monthly',
      pricePaise: premium.pricePaise,
      currency: premium.currency,
      displayPrice: formatMonthlyPrice(premium.pricePaise, premium.currency),
      checkoutAvailable: premium.checkoutAvailable,
    },
  ];
}
