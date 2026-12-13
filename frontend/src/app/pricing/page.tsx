import type { Metadata } from "next";
import { Check, Info, Minus } from "lucide-react";
import { PricingCheckoutSection } from "@/components/pricing/pricing-checkout-section";
import { Badge } from "@/components/ui/badge";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";
import { COMMERCIAL_PLANS } from "@/lib/plans";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Compare Humanize AI Free (300 lifetime words), Pro (₹199/month, 30,000 words/month), and Premium (₹399/month, 100,000 words/month).",
};

interface ComparisonRow {
  readonly label: string;
  readonly free: string | boolean;
  readonly pro: string | boolean;
  readonly premium: string | boolean;
}

const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    label: "Monthly / starter pricing",
    free: "₹0 (Free forever)",
    pro: "₹199 / month",
    premium: "₹399 / month",
  },
  {
    label: "Word allowance",
    free: "300 lifetime words",
    pro: "30,000 words / month",
    premium: "100,000 words / month",
  },
  {
    label: "Quota reset schedule",
    free: "One-time starter grant",
    pro: "Verified Razorpay monthly cycle",
    premium: "Verified Razorpay monthly cycle",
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
    label: "Cancellation policy",
    free: "N/A",
    pro: "Keep access until cycle end",
    premium: "Keep access until cycle end",
  },
];

function CellValue({ value }: { readonly value: string | boolean }) {
  if (typeof value === "boolean") {
    return value ? (
      <span className="inline-flex items-center justify-center text-indigo-600">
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
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-12 sm:px-6 sm:py-16">
      <div className="mx-auto max-w-2xl text-center">
        <Badge variant="secondary" className="mb-4">
          Transparent Word Allowances
        </Badge>
        <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
          Choose the word volume that fits your writing
        </h1>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">
          Start free with 300 lifetime words, or upgrade to Pro (30,000 words/month) and
          Premium (100,000 words/month) via secure Razorpay subscriptions.
        </p>
      </div>

      <section aria-label="Plan cards" className="mt-10">
        <PricingCheckoutSection clerkConfigured={clerkConfigured} />
      </section>

      <section aria-labelledby="comparison-heading" className="mt-16">
        <div className="mb-6 flex flex-col gap-1">
          <h2 id="comparison-heading" className="text-xl font-semibold tracking-tight">
            Detailed Plan Comparison
          </h2>
          <p className="text-sm text-muted-foreground">
            Allowance and billing limits are enforced authoritatively on the backend.
          </p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-border/80 bg-card shadow-xs">
          <table className="w-full min-w-[600px] text-left text-sm">
            <thead>
              <tr className="border-b bg-muted/40">
                <th className="px-4 py-3.5 font-semibold text-foreground">Capability</th>
                {COMMERCIAL_PLANS.map((plan) => (
                  <th key={plan.id} className="px-4 py-3.5 font-semibold text-foreground">
                    {plan.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.label} className="hover:bg-muted/20">
                  <td className="px-4 py-3.5 font-medium text-foreground">{row.label}</td>
                  <td className="px-4 py-3.5 text-muted-foreground">
                    <CellValue value={row.free} />
                  </td>
                  <td className="px-4 py-3.5 text-muted-foreground">
                    <CellValue value={row.pro} />
                  </td>
                  <td className="px-4 py-3.5 text-muted-foreground">
                    <CellValue value={row.premium} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          <p>
            Paid plan entitlements activate only after cryptographic HMAC verification and
            Razorpay subscription confirmation.
          </p>
        </div>
      </section>
    </main>
  );
}
