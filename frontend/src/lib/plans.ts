export type PlanId = "free" | "pro" | "premium";

export type QuotaWindow = "lifetime" | "monthly";

export interface CommercialPlanSummary {
  readonly id: PlanId;
  readonly name: string;
  readonly wordLimit: number;
  readonly quotaWindow: QuotaWindow;
  readonly quotaLabel: string;
  readonly pricePaise: number;
  readonly displayPrice: string;
  readonly billingLabel: string;
  readonly badgeText?: string;
  readonly highlighted?: boolean;
  readonly summary: string;
  readonly features: readonly string[];
  readonly ctaLabel: string;
  readonly ctaHref: string;
  readonly billingPending: boolean;
}

export function formatRupeesFromPaise(pricePaise: number, currency = "INR"): string {
  if (pricePaise <= 0) return "₹0";
  const major = pricePaise / 100;
  const formatted = Number.isInteger(major)
    ? major.toLocaleString("en-IN")
    : major.toFixed(2);
  return currency.toUpperCase() === "INR" ? `₹${formatted}/month` : `${currency} ${formatted}/month`;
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
    displayPrice: "₹0",
    billingLabel: "No payment required",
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
    pricePaise: 19_900,
    displayPrice: "₹199/month",
    billingLabel: "Billed monthly via Razorpay",
    badgeText: "Most Popular",
    highlighted: true,
    summary: "Built for individual writers, founders, and content professionals.",
    features: [
      "30,000 monthly word allowance",
      "Tone and output length customization",
      "Saved humanization history & usage tracking",
      "Cancel anytime with cycle-end access",
    ],
    ctaLabel: "Subscribe to Pro",
    ctaHref: "/pricing",
    billingPending: true,
  },
  {
    id: "premium",
    name: "Premium",
    wordLimit: 100_000,
    quotaWindow: "monthly",
    quotaLabel: "100,000 words / month",
    pricePaise: 39_900,
    displayPrice: "₹399/month",
    billingLabel: "Billed monthly via Razorpay",
    summary: "High-volume monthly allowance for editorial teams and agencies.",
    features: [
      "100,000 monthly word allowance",
      "Extended long-form document workflows",
      "Full humanization history & audit receipts",
      "Priority capacity & cycle-end cancellation",
    ],
    ctaLabel: "Subscribe to Premium",
    ctaHref: "/pricing",
    billingPending: true,
  },
];

export const FREE_PLAN = COMMERCIAL_PLANS[0]!;
export const PAID_PLANS = COMMERCIAL_PLANS.filter((plan) => plan.billingPending);
