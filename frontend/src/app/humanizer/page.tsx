import type { Metadata } from "next";
import { BrandSymbol } from "@/components/brand/brand-mark";
import { HumanizerWorkspace } from "@/components/humanizer/humanizer-workspace";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Humanizer Editor",
  description:
    "Transform robotic drafts into natural, readable writing with live AI rewriting, credit tracking, and side-by-side comparison.",
};

export default function HumanizerPage() {
  const clerkConfigured = isClerkPublishableKeyConfigured();

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-6 sm:py-9">
      <div className="mb-5 flex items-center gap-3">
        <BrandSymbol className="size-8" />
        <div>
          <h1 className="font-serif text-2xl font-semibold tracking-tight text-foreground">
            Humanizer
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Refine stiff or robotic text into natural writing while keeping your facts intact.
          </p>
        </div>
      </div>

      <HumanizerWorkspace clerkConfigured={clerkConfigured} />
    </main>
  );
}
