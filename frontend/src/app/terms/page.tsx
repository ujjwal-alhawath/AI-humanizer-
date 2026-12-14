import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Service terms, AI output responsibilities, word quota rules, subscription cancellation, and refund policy draft for Humanize AI.",
};

export default function TermsPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
      <p className="text-xs font-medium text-muted-foreground">
        Draft commercial terms &middot; Pending formal legal review
      </p>
      <h1 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-foreground">
        Terms of Service
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        Humanize AI provides Free (300 lifetime words), Pro (30,000 words/month), and
        Premium (100,000 words/month) accounts enforced by server-side word verification.
        These pre-deployment terms require formal legal review before opening paid public
        checkout.
      </p>

      <div className="mt-8 space-y-6 border-t border-border pt-6 text-sm leading-relaxed text-muted-foreground">
        <section>
          <h2 className="text-base font-semibold text-foreground">
            1. Acceptable Use &amp; Editorial Responsibility
          </h2>
          <p className="mt-1.5">
            You retain responsibility for reviewing all rewritten text before publication to
            verify factual accuracy, domain correctness, and compliance with applicable laws
            and institutional rules. Humanize AI does not guarantee that rewritten text will
            pass or bypass third-party AI detectors or plagiarism checks.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-foreground">
            2. AI Provider Dependency &amp; Failed Request Refunds
          </h2>
          <p className="mt-1.5">
            Word credits are reserved atomically before AI generation and committed only when
            rewriting and history storage succeed. If an AI request times out, fails, or returns
            an invalid response, reserved word credits are refunded automatically to your
            account allowance.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-foreground">
            3. Subscriptions, Upgrades &amp; Cancellations
          </h2>
          <p className="mt-1.5">
            Paid monthly quotas activate only after server-verified Razorpay confirmation and
            apply strictly to the active billing period (unused monthly words do not roll over).
            Cancelling auto-renewal keeps your remaining paid monthly allowance active until the
            end of the current billing period, after which your account returns to the Free
            tier with your original 300-word Free balance ledger preserved.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-foreground">
            4. Monetary Refund Policy (Pending Commercial Counsel)
          </h2>
          <p className="mt-1.5">
            Live paid transactions remain disabled during staging validation. Before activating
            live Razorpay billing, commercial support contact details, statutory cooling-off
            rights, duplicate-charge reversal procedures, and non-refundable partial-cycle
            terms must be finalized with legal counsel.
          </p>
        </section>
      </div>

      <div className="mt-10 flex flex-wrap gap-3">
        <Link href="/" className={buttonVariants({ variant: "outline", size: "sm" })}>
          Back to Home
        </Link>
        <Link href="/privacy" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          Read Privacy Policy
        </Link>
      </div>
    </main>
  );
}
