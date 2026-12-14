import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { SignIn } from "@clerk/nextjs";
import { ClerkSetupNotice } from "@/components/auth/clerk-setup-notice";
import { BrandLogo } from "@/components/brand/brand-mark";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Sign In",
  description: "Sign in to your Humanize AI workspace.",
};

export default function SignInPage() {
  const clerkConfigured = isClerkPublishableKeyConfigured();

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-12 sm:px-6">
      <Link href="/" aria-label="Humanize AI Home" className="rounded-md py-1">
        <BrandLogo size="md" showTagline />
      </Link>
      {clerkConfigured ? (
        <Suspense
          fallback={
            <div className="h-[460px] w-full max-w-md animate-pulse rounded-lg border border-border bg-muted/40" />
          }
        >
          <SignIn
            routing="path"
            path="/sign-in"
            signUpUrl="/sign-up"
            fallbackRedirectUrl="/dashboard"
          />
        </Suspense>
      ) : (
        <ClerkSetupNotice mode="sign-in" />
      )}
    </main>
  );
}
