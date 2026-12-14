import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

const KEY_BENEFITS: readonly { readonly title: string; readonly detail: string }[] = [
  {
    title: "Natural and readable writing",
    detail: "Replace stiff or repetitive phrasing with smooth, human-sounding expression.",
  },
  {
    title: "Improved sentence structure",
    detail: "Untangle long, awkward clauses so complex ideas read effortlessly.",
  },
  {
    title: "Better paragraph flow",
    detail: "Strengthen transitions and rhythm across essays, chapters, and reports.",
  },
  {
    title: "Academic and professional writing styles",
    detail: "Switch cleanly between Natural, Professional, Academic, and Friendly tones.",
  },
  {
    title: "Original meaning and factual information preserved",
    detail: "Keep citations, dates, technical terms, numbers, and arguments intact.",
  },
  {
    title: "Easy-to-use writing workspace",
    detail: "Side-by-side comparison editor with live word counts and one-click copy.",
  },
  {
    title: "Saved writing history and usage tracking",
    detail: "Review past revisions and track word balances anytime in your dashboard.",
  },
];

export function FeaturesSection() {
  return (
    <section
      id="features"
      className="scroll-mt-16 mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20"
    >
      <div className="grid gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
        <div className="lg:col-span-5">
          <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Write with greater clarity and confidence
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
            Improve your writing quality across research papers, assignments, and workplace
            reports. Make complex writing easier to read without altering your facts or core
            ideas.
          </p>
          <div className="mt-6">
            <Link
              href="/humanizer"
              className={buttonVariants({ variant: "outline", className: "gap-2" })}
            >
              Start Writing
              <ArrowRight className="size-4" />
            </Link>
          </div>
        </div>

        <div className="lg:col-span-7">
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {KEY_BENEFITS.map((benefit) => (
              <li key={benefit.title} className="flex items-start gap-3 px-5 py-3.5">
                <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                <div>
                  <p className="text-sm font-medium text-foreground">{benefit.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                    {benefit.detail}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
