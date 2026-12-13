import type { Metadata } from "next";
import { HumanizerWorkspace } from "@/components/humanizer/humanizer-workspace";
import { Badge } from "@/components/ui/badge";
import { isClerkPublishableKeyConfigured } from "@/lib/clerk-config";

export const metadata: Metadata = {
  title: "Humanizer Editor",
  description:
    "Transform robotic drafts into natural, readable writing with live AI rewriting, credit tracking, and side-by-side comparison.",
};

export default function HumanizerPage() {
  const clerkConfigured = isClerkPublishableKeyConfigured();

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
      <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <Badge variant="outline" className="mb-3">
            AI Writing Workspace
          </Badge>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Humanizer Editor
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Refine robotic drafts with natural tone and length controls, server-verified word
            credits, saved revision history, and side-by-side comparison.
          </p>
        </div>
      </div>

      <HumanizerWorkspace clerkConfigured={clerkConfigured} />
    </main>
  );
}
