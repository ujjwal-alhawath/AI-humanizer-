import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PricingCards } from "@/components/pricing/pricing-cards";
import { buttonVariants } from "@/components/ui/button";

export function PricingPreviewSection() {
  return (
    <section
      id="pricing-preview"
      className="scroll-mt-16 border-t border-border bg-[var(--brand-ivory)]/75 py-16 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="mx-auto max-w-xl text-center">
          <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Simple word allowances
          </h2>
          <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:text-base">
            Start with 300 lifetime words for free. Upgrade for higher monthly volume.
          </p>
        </div>

        <div className="mt-10">
          <PricingCards compact />
        </div>

        <div className="mt-7 flex justify-center">
          <Link
            href="/pricing"
            className={buttonVariants({
              variant: "ghost",
              size: "sm",
              className: "gap-1.5 text-muted-foreground",
            })}
          >
            Compare plan details
            <ArrowRight className="size-3.5" />
          </Link>
        </div>
      </div>
    </section>
  );
}
