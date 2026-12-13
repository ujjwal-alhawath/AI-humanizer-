import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PricingCards } from "@/components/pricing/pricing-cards";
import { buttonVariants } from "@/components/ui/button";

export function PricingPreviewSection() {
  return (
    <section id="pricing-preview" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
          Simple Word Allowances
        </p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Start free, scale when your publishing volume grows
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
          Predictable lifetime and monthly word tiers. Paid monthly subscriptions integrate
          with Razorpay checkout with server-side signature verification.
        </p>
      </div>

      <div className="mt-10">
        <PricingCards />
      </div>

      <div className="mt-8 flex justify-center">
        <Link
          href="/pricing"
          className={buttonVariants({ variant: "ghost", className: "gap-1.5" })}
        >
          See full plan comparison
          <ArrowRight className="size-4" />
        </Link>
      </div>
    </section>
  );
}
