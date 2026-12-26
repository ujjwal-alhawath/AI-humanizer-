import { env, type CashfreeEnvironmentMode } from '../../config/env.js';
import {
  SUBSCRIPTION_PLANS,
  isPaidPlanId,
  type BillingInterval,
  type PaidPlanId,
  type PlanId,
  type QuotaWindow,
} from '../../config/plans.js';
import { AppError } from '../../utils/app-error.js';

export interface CashfreeRuntimeEnvConfig {
  readonly environment?: CashfreeEnvironmentMode;
  readonly currency: string;
  readonly plans: {
    readonly pro: {
      readonly pricePaise: number;
      readonly yearlyPricePaise?: number;
      readonly wordLimit: number;
    };
    readonly premium: {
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
  readonly orderAmountMajor: number;
  readonly currency: string;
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

export function paiseToMajorAmount(pricePaise: number): number {
  return Number((pricePaise / 100).toFixed(2));
}

export function majorAmountToPaise(majorAmount: number): number {
  return Math.round(majorAmount * 100);
}

export function resolveConfiguredPaidPlan(
  planId: PlanId,
  cashfreeConfig: CashfreeRuntimeEnvConfig = env.cashfree,
  billingInterval: BillingInterval = 'monthly',
): ResolvedPaidPlanConfig {
  if (!isPaidPlanId(planId)) {
    throw new AppError(
      'Only paid plans (pro, premium) support Cashfree checkout',
      400,
      'INVALID_PLAN',
    );
  }

  const base = SUBSCRIPTION_PLANS[planId];
  const override = cashfreeConfig.plans[planId];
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
    orderAmountMajor: paiseToMajorAmount(resolvedPricePaise),
    currency: cashfreeConfig.currency || 'INR',
    checkoutAvailable: Boolean(cashfreeConfig.configured),
  };
}

export function getBillingPlanCatalog(
  cashfreeConfig: CashfreeRuntimeEnvConfig = env.cashfree,
): BillingPlanCatalogEntry[] {
  const proMonthly = resolveConfiguredPaidPlan('pro', cashfreeConfig, 'monthly');
  const proYearly = resolveConfiguredPaidPlan('pro', cashfreeConfig, 'yearly');
  const premiumMonthly = resolveConfiguredPaidPlan('premium', cashfreeConfig, 'monthly');
  const premiumYearly = resolveConfiguredPaidPlan('premium', cashfreeConfig, 'yearly');

  return [
    {
      id: 'free',
      name: SUBSCRIPTION_PLANS.free.name,
      wordLimit: SUBSCRIPTION_PLANS.free.wordLimit,
      quotaWindow: SUBSCRIPTION_PLANS.free.quotaWindow,
      pricePaise: 0,
      yearlyPricePaise: 0,
      currency: cashfreeConfig.currency || 'INR',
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
