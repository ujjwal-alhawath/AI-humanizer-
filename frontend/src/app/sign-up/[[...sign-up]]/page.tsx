import { Suspense } from "react";
import type { Metadata } from "next";
import { SignUp } from "@clerk/nextjs";
import { ClerkSetupNotice } from "@/components/auth/clerk-setup-notice";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Sign Up",
  description: "Create a Humanize AI account with 300 free lifetime words.",
};

export default function SignUpPage() {
  const clerkConfigured = isClerkPublishableKeyConfigured();

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-14 sm:px-6">
      {clerkConfigured ? (
        <Suspense
          fallback={
            <div className="h-[520px] w-full max-w-md animate-pulse rounded-xl border border-border/80 bg-muted/40" />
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
