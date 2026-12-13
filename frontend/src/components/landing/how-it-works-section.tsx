import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";

interface StepItem {
  readonly step: string;
  readonly title: string;
  readonly description: string;
}

const STEPS: readonly StepItem[] = [
  {
    step: "01",
    title: "Paste or draft your text",
    description:
      "Drop in an email, essay, report, or AI-assisted draft. Live word and character counts update immediately as you type.",
  },
  {
    step: "02",
    title: "Select tone and target length",
    description:
      "Choose Natural, Professional, Academic, or Friendly tone and pick Concise, Balanced, or Expanded length.",
  },
  {
    step: "03",
    title: "Compare and copy with confidence",
    description:
      "Review original and rewritten passages side by side to confirm every factual detail remained intact before copying.",
  },
];

export function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      className="border-y border-border/70 bg-muted/30 py-16 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
          <div className="max-w-xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
              How It Works
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              From rigid draft to natural read in three steps
            </h2>
          </div>
          <Link
            href="/humanizer"
            className={buttonVariants({ variant: "outline", className: "gap-2" })}
          >
            Try the Editor Workspace
            <ArrowRight className="size-4" />
          </Link>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {STEPS.map((item) => (
            <div
              key={item.step}
              className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-6 shadow-xs"
            >
              <span className="font-mono text-xs font-semibold text-indigo-600">
                STEP {item.step}
              </span>
              <h3 className="text-base font-semibold text-foreground">{item.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
