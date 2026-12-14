import { BookOpen, FileText, GraduationCap, NotebookPen } from "lucide-react";

interface UseCaseItem {
  readonly title: string;
  readonly description: string;
  readonly icon: typeof BookOpen;
}

const USE_CASES: readonly UseCaseItem[] = [
  {
    icon: BookOpen,
    title: "Research Papers",
    description:
      "Improve sentence structure, academic readability, clarity, and consistency in research writing.",
  },
  {
    icon: GraduationCap,
    title: "College Assignments",
    description:
      "Make assignment explanations clearer, improve paragraph flow, and refine written submissions.",
  },
  {
    icon: NotebookPen,
    title: "School Work",
    description:
      "Improve grammar, readability, vocabulary, and sentence construction for educational documents.",
  },
  {
    icon: FileText,
    title: "Reports & Documentation",
    description:
      "Refine project reports, technical documentation, essays, presentations, and professional content.",
  },
];

export function UseCasesSection() {
  return (
    <section
      id="use-cases"
      className="scroll-mt-16 mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20"
    >
      <div className="max-w-2xl">
        <h2 className="font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          One Writing Tool. Multiple Use Cases.
        </h2>
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground sm:text-base">
          Refine academic and professional documents, make complex writing easier to read, and
          preserve your original ideas while improving expression.
        </p>
      </div>

      <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {USE_CASES.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="flex flex-col gap-3 rounded-lg border border-border bg-card p-5"
            >
              <div className="flex size-9 items-center justify-center rounded-md border border-border bg-[var(--brand-ivory)] text-primary">
                <Icon className="size-4" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">{item.title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {item.description}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
