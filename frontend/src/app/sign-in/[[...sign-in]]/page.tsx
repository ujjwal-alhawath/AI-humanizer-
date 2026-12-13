import { Suspense } from "react";
import type { Metadata } from "next";
import { SignIn } from "@clerk/nextjs";
import { ClerkSetupNotice } from "@/components/auth/clerk-setup-notice";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Sign In",
  description: "Sign in to your Humanize AI workspace.",
};

export default function SignInPage() {
  const clerkConfigured = isClerkPublishableKeyConfigured();

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-14 sm:px-6">
      {clerkConfigured ? (
        <Suspense
          fallback={
            <div className="h-[460px] w-full max-w-md animate-pulse rounded-xl border border-border/80 bg-muted/40" />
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
