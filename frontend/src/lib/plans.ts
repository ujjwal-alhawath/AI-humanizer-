export type PlanId = "free" | "pro" | "premium";

export type QuotaWindow = "lifetime" | "monthly";
export type BillingInterval = "monthly" | "yearly";

export interface CommercialPlanSummary {
  readonly id: PlanId;
  readonly name: string;
  readonly wordLimit: number;
  readonly quotaWindow: QuotaWindow;
  readonly quotaLabel: string;
  readonly pricePaise: number;
  readonly yearlyPricePaise: number;
  readonly currency: string;
  readonly displayPrice: string;
  readonly yearlyDisplayPrice: string;
  readonly billingLabel: string;
  readonly yearlyBillingLabel: string;
  readonly badgeText?: string;
  readonly highlighted?: boolean;
  readonly summary: string;
  readonly features: readonly string[];
  readonly ctaLabel: string;
  readonly ctaHref: string;
  readonly billingPending: boolean;
}

export function formatRupeesAmountOnly(pricePaise: number, currency = "INR"): string {
  if (pricePaise <= 0) return "₹0";
  const major = pricePaise / 100;
  const formatted = Number.isInteger(major)
    ? major.toLocaleString("en-IN")
    : major.toFixed(2);
  return currency.toUpperCase() === "INR" ? `₹${formatted}` : `${currency} ${formatted}`;
}

export function formatRupeesFromPaise(
  pricePaise: number,
  currency = "INR",
  interval: BillingInterval = "monthly",
): string {
  if (pricePaise <= 0) return "₹0";
  const base = formatRupeesAmountOnly(pricePaise, currency);
  return `${base}${interval === "yearly" ? "/year" : "/month"}`;
}

export interface IntervalPlanPricing {
  readonly pricePaise: number;
  readonly amountText: string;
  readonly periodSuffix: string | null;
  readonly displayPrice: string;
  readonly billingLabel: string;
}

export function getPlanPricingForInterval(
  plan: CommercialPlanSummary,
  interval: BillingInterval,
): IntervalPlanPricing {
  if (plan.id === "free") {
    return {
      pricePaise: 0,
      amountText: "₹0",
      periodSuffix: null,
      displayPrice: "₹0",
      billingLabel: plan.billingLabel,
    };
  }

  const pricePaise = interval === "yearly" ? plan.yearlyPricePaise : plan.pricePaise;
  const displayPrice = interval === "yearly" ? plan.yearlyDisplayPrice : plan.displayPrice;
  const billingLabel = interval === "yearly" ? plan.yearlyBillingLabel : plan.billingLabel;

  return {
    pricePaise,
    amountText: formatRupeesAmountOnly(pricePaise, plan.currency),
    periodSuffix: interval === "yearly" ? "/year" : "/month",
    displayPrice,
    billingLabel,
  };
}

/**
 * Default UI plan catalog aligned with backend/src/config/plans.ts.
 * Live paid prices, currency, word limits, and checkout availability are synced
 * dynamically from GET /api/v1/billing/plans when rendering Pricing.
 */
export const COMMERCIAL_PLANS: readonly CommercialPlanSummary[] = [
  {
    id: "free",
    name: "Free",
    wordLimit: 300,
    quotaWindow: "lifetime",
    quotaLabel: "300 lifetime words",
    pricePaise: 0,
    yearlyPricePaise: 0,
    currency: "INR",
    displayPrice: "₹0",
    yearlyDisplayPrice: "₹0",
    billingLabel: "No payment required",
    yearlyBillingLabel: "No payment required",
    summary: "Evaluate natural rewriting quality while preserving facts and intent.",
    features: [
      "300 lifetime word allowance",
      "All 4 writing tones (Natural, Professional, Academic, Friendly)",
      "Side-by-side original and output comparison",
      "Saved rewrite history & word counter",
    ],
    ctaLabel: "Open Humanizer",
    ctaHref: "/humanizer",
    billingPending: false,
  },
  {
    id: "pro",
    name: "Pro",
    wordLimit: 30_000,
    quotaWindow: "monthly",
    quotaLabel: "30,000 words / month",
    pricePaise: 39_900,
    yearlyPricePaise: 299_900,
    currency: "INR",
    displayPrice: "₹399/month",
    yearlyDisplayPrice: "₹2,999/year",
    billingLabel: "Billed monthly",
    yearlyBillingLabel: "Billed yearly",
    badgeText: "Most Popular",
    highlighted: true,
    summary: "Built for individual writers, founders, and content professionals.",
    features: [
      "30,000 monthly word allowance",
      "Tone and output length customization",
      "Saved humanization history & usage tracking",
      "Fixed 1-month or 12-month term with manual renewal",
    ],
    ctaLabel: "Buy Pro",
    ctaHref: "/pricing?plan=pro&interval=monthly",
    billingPending: true,
  },
  {
    id: "premium",
    name: "Premium",
    wordLimit: 100_000,
    quotaWindow: "monthly",
    quotaLabel: "100,000 words / month",
    pricePaise: 69_900,
    yearlyPricePaise: 599_900,
    currency: "INR",
    displayPrice: "₹699/month",
    yearlyDisplayPrice: "₹5,999/year",
    billingLabel: "Billed monthly",
    yearlyBillingLabel: "Billed yearly",
    summary: "High-volume monthly allowance for editorial teams and agencies.",
    features: [
      "100,000 monthly word allowance",
      "Extended long-form document workflows",
      "Full humanization history & audit receipts",
      "Fixed 1-month or 12-month term with manual renewal",
    ],
    ctaLabel: "Buy Premium",
    ctaHref: "/pricing?plan=premium&interval=monthly",
    billingPending: true,
  },
];

export const FREE_PLAN = COMMERCIAL_PLANS[0]!;
export const PRO_PLAN = COMMERCIAL_PLANS[1]!;
export const PREMIUM_PLAN = COMMERCIAL_PLANS[2]!;
export const PAID_PLANS = COMMERCIAL_PLANS.filter((plan) => plan.billingPending);
