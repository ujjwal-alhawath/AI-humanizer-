"use client";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

interface FaqItem {
  readonly id: string;
  readonly question: string;
  readonly answer: string;
}

const FAQ_ITEMS: readonly FaqItem[] = [
  {
    id: "meaning-preservation",
    question: "How does Humanize AI preserve original meaning and factual details?",
    answer:
      "The rewriting pipeline is designed around strict semantic preservation: numbers, entities, dates, and technical statements remain anchored while sentence structure, rhythm, and overly stiff phrasing are refined for readability.",
  },
  {
    id: "word-allowances",
    question: "How do word allowances work across Free, Pro, and Premium?",
    answer:
      "Free accounts receive 300 lifetime words to evaluate output quality. Pro accounts receive 30,000 words per month, and Premium accounts receive 100,000 words per month.",
  },
  {
    id: "live-ai-billing",
    question: "How do subscriptions and saved history work?",
    answer:
      "Signed-in accounts can rewrite text immediately and review past revisions in their dashboard. Paid monthly and yearly subscriptions activate once live checkout is enabled for your workspace.",
  },
  {
    id: "tones-available",
    question: "Which writing tones are supported in the editor?",
    answer:
      "You can choose between Natural, Professional, Academic, and Friendly tones alongside Concise, Balanced, or Expanded output length.",
  },
];

export function FaqSection() {
  return (
    <section id="faq" className="scroll-mt-16 border-t border-border bg-background py-14 sm:py-16">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <h2 className="text-center font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Frequently asked questions
        </h2>

        <div className="mt-8 rounded-lg border border-border bg-card px-5 py-1">
          <Accordion multiple={false}>
            {FAQ_ITEMS.map((item) => (
              <AccordionItem key={item.id} value={item.id}>
                <AccordionTrigger className="py-4 text-sm font-medium text-foreground sm:text-base">
                  {item.question}
                </AccordionTrigger>
                <AccordionContent className="text-sm leading-relaxed text-muted-foreground">
                  {item.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </div>
    </section>
  );
}
