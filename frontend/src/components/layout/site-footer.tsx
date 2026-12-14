import Link from "next/link";
import { BrandLogo } from "@/components/brand/brand-mark";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border bg-secondary/45">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <div className="flex flex-col gap-2">
            <Link href="/" aria-label="Humanize AI Home" className="w-fit rounded-md py-0.5">
              <BrandLogo size="sm" showTagline />
            </Link>
            <p className="text-xs text-muted-foreground">
              Clear, meaning-preserving writing refinement.
            </p>
          </div>

          <nav
            aria-label="Footer Navigation"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground"
          >
            <Link href="/humanizer" className="transition-colors hover:text-foreground">
              Humanizer
            </Link>
            <Link href="/pricing" className="transition-colors hover:text-foreground">
              Pricing
            </Link>
            <Link href="/dashboard" className="transition-colors hover:text-foreground">
              Dashboard
            </Link>
            <Link href="/privacy" className="transition-colors hover:text-foreground">
              Privacy Policy
            </Link>
            <Link href="/terms" className="transition-colors hover:text-foreground">
              Terms of Service
            </Link>
          </nav>
        </div>

        <div className="mt-6 flex flex-col items-start justify-between gap-2 border-t border-border pt-5 text-xs text-muted-foreground sm:flex-row sm:items-center">
          <p>&copy; 2026 Humanize AI</p>
          <p>Free accounts include 300 lifetime words.</p>
        </div>
      </div>
    </footer>
  );
}
