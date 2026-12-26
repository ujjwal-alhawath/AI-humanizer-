import type { Metadata } from "next";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "Operational privacy, AI provider processing, data retention, and account deletion disclosures for Humanize AI.",
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
      <p className="text-xs font-medium text-muted-foreground">
        Draft operational policy &middot; Pending formal legal review
      </p>
      <h1 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-foreground">
        Privacy Policy
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
        Humanize AI collects and processes only the account details and submitted text
        required to authenticate sessions, enforce word quotas, generate AI rewrites, and
        display your account history. Before full public launch, legal counsel should review
        these disclosures against all jurisdictions where users reside.
      </p>

      <div className="mt-8 space-y-6 border-t border-border pt-6 text-sm leading-relaxed text-muted-foreground">
        <section>
          <h2 className="text-base font-semibold text-foreground">
            1. Authentication &amp; Account Records
          </h2>
          <p className="mt-1.5">
            Authentication, session tokens, and sign-in credentials are managed by Clerk.
            Upon your first authenticated backend request, Humanize AI stores your Clerk user
            identifier, email address, display name, subscription tier, and word allowance
            counters in MongoDB Atlas.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-foreground">
            2. AI Provider Processing Disclosure
          </h2>
          <p className="mt-1.5">
            When you submit text to humanize, the server sends only your submitted passage and
            selected tone/length parameters to the configured external AI model provider
            (currently Google Gemini API, with OpenAI supported as an alternate backend
            provider). Avoid submitting regulated, confidential, or sensitive personal data
            unless your organization permits processing by external LLM APIs.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-foreground">
            3. Text Storage, Logs &amp; Isolation
          </h2>
          <p className="mt-1.5">
            Successful humanizations store your original text, rewritten text, tone, word
            count, and timestamp in MongoDB Atlas scoped strictly to your authenticated user
            ID. Application operational logs record request status codes, word counts, and token
            usage telemetry without logging submitted text or API secrets.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-foreground">
            4. Data Retention &amp; Account Deletion Behavior
          </h2>
          <p className="mt-1.5">
            Account profiles, usage counters, payment verification logs, and humanization
            history are retained in MongoDB Atlas while your account exists. Deleting your
            Clerk login removes Clerk session access, but the current staging release does not
            yet include an automated self-service database purge button or Clerk deletion
            webhook; full database erasure requires an administrative deletion request prior
            to general public launch.
          </p>
        </section>

        <section>
          <h2 className="text-base font-semibold text-foreground">
            5. Payment Data Handling
          </h2>
          <p className="mt-1.5">
            Subscription payments are processed with Cashfree Payment Gateway. Humanize AI verifies
            Cashfree order status, payment settlement, and webhook signatures server-side, storing
            only Cashfree order, payment, and plan identifiers alongside payment status—never raw
            card, UPI PIN, or banking credentials.
          </p>
        </section>
      </div>

      <div className="mt-10 flex flex-wrap gap-3">
        <Link href="/" className={buttonVariants({ variant: "outline", size: "sm" })}>
          Back to Home
        </Link>
        <Link href="/terms" className={buttonVariants({ variant: "ghost", size: "sm" })}>
          Read Terms of Service
        </Link>
      </div>
    </main>
  );
}
