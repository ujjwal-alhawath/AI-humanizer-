import { Suspense } from "react";
import type { Metadata } from "next";
import { Check, Info, Loader2, Minus } from "lucide-react";
import { PricingCheckoutSection } from "@/components/pricing/pricing-checkout-section";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";
import { COMMERCIAL_PLANS, FREE_PLAN, PREMIUM_PLAN, PRO_PLAN } from "@/lib/plans";

export const metadata: Metadata = {
  title: "Pricing",
  description: `Compare Humanize AI ${FREE_PLAN.name} (${FREE_PLAN.quotaLabel}), ${PRO_PLAN.name} (${PRO_PLAN.displayPrice} or ${PRO_PLAN.yearlyDisplayPrice}, ${PRO_PLAN.quotaLabel}), and ${PREMIUM_PLAN.name} (${PREMIUM_PLAN.displayPrice} or ${PREMIUM_PLAN.yearlyDisplayPrice}, ${PREMIUM_PLAN.quotaLabel}).`,
};

interface ComparisonRow {
  readonly label: string;
  readonly free: string | boolean;
  readonly pro: string | boolean;
  readonly premium: string | boolean;
}

const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    label: "Monthly pricing",
    free: `${FREE_PLAN.displayPrice} (Free forever)`,
    pro: PRO_PLAN.displayPrice,
    premium: PREMIUM_PLAN.displayPrice,
  },
  {
    label: "Yearly pricing",
    free: FREE_PLAN.yearlyDisplayPrice,
    pro: PRO_PLAN.yearlyDisplayPrice,
    premium: PREMIUM_PLAN.yearlyDisplayPrice,
  },
  {
    label: "Word allowance",
    free: FREE_PLAN.quotaLabel,
    pro: PRO_PLAN.quotaLabel,
    premium: PREMIUM_PLAN.quotaLabel,
  },
  {
    label: "Billing options",
    free: "One-time starter grant",
    pro: "Monthly or yearly cycle",
    premium: "Monthly or yearly cycle",
  },
  {
    label: "Writing tones (Natural, Professional, Academic, Friendly)",
    free: true,
    pro: true,
    premium: true,
  },
  {
    label: "Output length calibration (Concise, Balanced, Expanded)",
    free: true,
    pro: true,
    premium: true,
  },
  {
    label: "Saved rewrite history",
    free: true,
    pro: true,
    premium: true,
  },
  {
    label: "Cycle expiry & renewal",
    free: "N/A",
    pro: "One-time term; renew anytime",
    premium: "One-time term; renew anytime",
  },
];

function CellValue({ value }: { readonly value: string | boolean }) {
  if (typeof value === "boolean") {
    return value ? (
      <span className="inline-flex items-center justify-center text-primary">
        <Check className="size-4" aria-label="Included" />
      </span>
    ) : (
      <span className="inline-flex items-center justify-center text-muted-foreground/60">
        <Minus className="size-4" aria-label="Not included" />
      </span>
    );
  }
  return <span>{value}</span>;
}

export default function PricingPage() {
  const clerkConfigured = isClerkPublishableKeyConfigured();

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="font-serif text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
          Simple, predictable pricing
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">
          Start free with 300 lifetime words, or upgrade to Pro (30,000 words/month) and
          Premium (100,000 words/month).
        </p>
      </div>

      <section aria-label="Plan cards" className="mt-10">
        <Suspense
          fallback={
            <div className="flex min-h-[240px] items-center justify-center">
              <Loader2 className="size-5 animate-spin text-primary" />
            </div>
          }
        >
          <PricingCheckoutSection clerkConfigured={clerkConfigured} />
        </Suspense>
      </section>

      <section aria-labelledby="comparison-heading" className="mt-14">
        <div className="mb-5">
          <h2 id="comparison-heading" className="text-lg font-semibold tracking-tight">
            Plan comparison
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Word allowances and billing rules apply per account.
          </p>
        </div>

        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[600px] text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="px-4 py-3 font-medium text-foreground">Capability</th>
                {COMMERCIAL_PLANS.map((plan) => (
                  <th key={plan.id} className="px-4 py-3 font-medium text-foreground">
                    {plan.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.label} className="hover:bg-muted/20">
                  <td className="px-4 py-3 font-medium text-foreground">{row.label}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    <CellValue value={row.free} />
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    <CellValue value={row.pro} />
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    <CellValue value={row.premium} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-5 flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          <p>
            Paid subscriptions activate upon verified payment confirmation, and unused monthly
            words do not roll over between billing cycles.
          </p>
        </div>
      </section>
    </main>
  );
}
