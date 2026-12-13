import {
  FileCheck2,
  Gauge,
  Layers,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface FeatureItem {
  readonly title: string;
  readonly description: string;
  readonly icon: typeof Sparkles;
}

const FEATURES: readonly FeatureItem[] = [
  {
    icon: FileCheck2,
    title: "Fact & Meaning Preservation",
    description:
      "Improves cadence, clarity, and phrasing while keeping dates, figures, citations, and technical claims strictly intact.",
  },
  {
    icon: SlidersHorizontal,
    title: "Four Calibrated Writing Tones",
    description:
      "Switch cleanly between Natural, Professional, Academic, and Friendly voices tailored to your audience.",
  },
  {
    icon: Gauge,
    title: "Length & Pacing Control",
    description:
      "Adjust output length between concise summaries, balanced rewrites, and expanded explanations without fluff.",
  },
  {
    icon: SplitSquareHorizontal,
    title: "Side-by-Side Diff Workspace",
    description:
      "Inspect your original text alongside rewritten output so you stay in control of every edit before publishing.",
  },
  {
    icon: Layers,
    title: "Modular AI Engine Roadmap",
    description:
      "Starts with proven LLM APIs and transitions cleanly to our upcoming QLoRA fine-tuned model without workflow disruption.",
  },
  {
    icon: Sparkles,
    title: "Transparent Word Metering",
    description:
      "Real-time word counting inside the editor with straightforward lifetime and monthly credit allowances.",
  },
];

export function FeaturesSection() {
  return (
    <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
          Capabilities
        </p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Built for writers who care about clarity and accuracy
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
          Every workflow is designed to strip away stiff phrasing without introducing
          hallucinations or altering what you meant to say.
        </p>
      </div>

      <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((feature) => {
          const Icon = feature.icon;
          return (
            <Card
              key={feature.title}
              className="border-border/80 bg-card shadow-xs transition-shadow hover:shadow-sm"
            >
              <CardHeader className="gap-3">
                <div className="flex size-10 items-center justify-center rounded-lg border border-indigo-500/20 bg-indigo-50 text-indigo-700">
                  <Icon className="size-5" />
                </div>
                <CardTitle className="text-base font-semibold">{feature.title}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {feature.description}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
