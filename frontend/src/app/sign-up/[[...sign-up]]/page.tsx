import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { SignUp } from "@clerk/nextjs";
import { ClerkSetupNotice } from "@/components/auth/clerk-setup-notice";
import { BrandLogo } from "@/components/brand/brand-mark";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Sign Up",
  description: "Create a Humanize AI account with 300 free lifetime words.",
};

export default function SignUpPage() {
  const clerkConfigured = isClerkPublishableKeyConfigured();

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-12 sm:px-6">
      <Link href="/" aria-label="Humanize AI Home" className="rounded-md py-1">
        <BrandLogo size="md" showTagline />
      </Link>
      {clerkConfigured ? (
        <Suspense
          fallback={
            <div className="h-[520px] w-full max-w-md animate-pulse rounded-lg border border-border bg-muted/40" />
          }
        >
          <SignUp
            routing="path"
            path="/sign-up"
            signInUrl="/sign-in"
            fallbackRedirectUrl="/dashboard"
          />
        </Suspense>
      ) : (
        <ClerkSetupNotice mode="sign-up" />
      )}
    </main>
  );
}
