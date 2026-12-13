import Link from "next/link";
import { Sparkles } from "lucide-react";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border/80 bg-muted/30">
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-3 sm:col-span-2 lg:col-span-2">
            <Link href="/" className="flex w-fit items-center gap-2">
              <span className="flex size-7 items-center justify-center rounded-md bg-gradient-to-br from-slate-900 to-indigo-700 text-white">
                <Sparkles className="size-3.5" />
              </span>
              <span className="text-sm font-semibold tracking-tight">Humanize AI</span>
            </Link>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              Meaning-preserving AI writing assistant engineered to turn stiff, overly formal,
              or generic drafts into natural, clear, and engaging human writing.
            </p>
          </div>

          <div className="flex flex-col gap-2.5 text-sm">
            <span className="font-semibold text-foreground">Product</span>
            <Link
              href="/humanizer"
              className="w-fit text-muted-foreground transition-colors hover:text-foreground"
            >
              Humanizer Editor
            </Link>
            <Link
              href="/pricing"
              className="w-fit text-muted-foreground transition-colors hover:text-foreground"
            >
              Pricing & Plans
            </Link>
            <Link
              href="/dashboard"
              className="w-fit text-muted-foreground transition-colors hover:text-foreground"
            >
              Workspace Dashboard
            </Link>
          </div>

          <div className="flex flex-col gap-2.5 text-sm">
            <span className="font-semibold text-foreground">Legal</span>
            <Link
              href="/privacy"
              className="w-fit text-muted-foreground transition-colors hover:text-foreground"
            >
              Privacy Policy
            </Link>
            <Link
              href="/terms"
              className="w-fit text-muted-foreground transition-colors hover:text-foreground"
            >
              Terms of Service
            </Link>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-border/70 pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center">
          <p>&copy; 2026 Humanize AI. Built for accurate, natural communication.</p>
          <p>Meaning-preserving AI rewriting · Verified accounts &amp; usage tracking</p>
        </div>
      </div>
    </footer>
  );
}
