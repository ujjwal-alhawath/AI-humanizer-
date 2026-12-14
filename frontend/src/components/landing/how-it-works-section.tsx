interface StepItem {
  readonly step: string;
  readonly title: string;
  readonly description: string;
}

const STEPS: readonly StepItem[] = [
  {
    step: "1",
    title: "Paste your text",
    description: "Add your research paper, assignment, essay, or document.",
  },
  {
    step: "2",
    title: "Choose your writing style",
    description: "Natural, Professional, Academic, or Friendly.",
  },
  {
    step: "3",
    title: "Improve your writing",
    description:
      "Receive a clearer, more natural version while retaining the original meaning.",
  },
];

export function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      className="scroll-mt-16 border-y border-border bg-muted/35 py-14 sm:py-16"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          How it works
        </h2>

        <div className="mt-8 grid gap-8 md:grid-cols-3">
          {STEPS.map((item) => (
            <div key={item.step} className="flex flex-col gap-2">
              <span className="font-mono text-xs font-medium text-primary">
                0{item.step}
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
