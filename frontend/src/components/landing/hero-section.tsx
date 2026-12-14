import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { BrandSymbol } from "@/components/brand/brand-mark";
import { buttonVariants } from "@/components/ui/button";

export function HeroSection() {
  return (
    <section className="border-b border-border bg-[var(--brand-ivory)]">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
          <div className="mb-4 inline-flex items-center gap-2 text-xs font-medium tracking-[0.16em] text-muted-foreground uppercase">
            <BrandSymbol className="size-5" />
            <span>Make AI Text Sound Human</span>
          </div>

          <h1 className="font-serif text-3xl font-semibold tracking-tight text-foreground sm:text-5xl sm:leading-[1.12]">
            Make Your Writing Sound More Human.
          </h1>

          <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            Improve clarity, readability, and natural flow in your writing. Humanize AI helps
            students, researchers, and professionals refine research papers, assignments, reports,
            and academic documents while preserving their original meaning.
          </p>

          <div className="mt-7 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
            <Link
              href="/humanizer"
              className={buttonVariants({
                size: "lg",
                className: "w-full gap-2 px-6 sm:w-auto",
              })}
            >
              Start Writing
              <ArrowRight className="size-4" />
            </Link>
            <Link
              href="#features"
              className={buttonVariants({
                variant: "outline",
                size: "lg",
                className: "w-full px-6 sm:w-auto",
              })}
            >
              Explore Features
            </Link>
          </div>

          <p className="mt-4 text-xs text-muted-foreground">
            Built for better writing, clearer communication, and more natural expression.
          </p>
        </div>

        <div className="mx-auto mt-12 max-w-4xl">
          <div className="grid overflow-hidden rounded-lg border border-border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.03)] divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
            <div className="bg-muted/25 p-5 sm:p-6">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Original draft</span>
                <span>Sample excerpt</span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                &ldquo;In contemporary academic investigations, empirical research methodologies
                necessitate rigorous analytical structures so that an 18.4% reduction in measured
                variance can be effectively documented within the final coursework report.&rdquo;
              </p>
            </div>

            <div className="bg-card p-5 sm:p-6">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-primary">Refined &middot; Academic</span>
                <span className="text-muted-foreground">Original meaning preserved</span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-foreground">
                &ldquo;Empirical academic studies rely on rigorous analytical methods to document
                clear findings—such as an 18.4% reduction in measured variance—in the final
                coursework report.&rdquo;
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
