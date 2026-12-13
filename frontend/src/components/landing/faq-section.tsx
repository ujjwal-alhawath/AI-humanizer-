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
    question: "How do live AI rewriting, saved history, and subscriptions work right now?",
    answer:
      "Authenticated accounts can rewrite text immediately using our live AI pipeline, track verified word allowances, and review saved humanization history in MongoDB. Monthly Pro and Premium Razorpay subscription code is integrated and activates automatically once live merchant billing credentials are enabled.",
  },
  {
    id: "tones-available",
    question: "Which writing tones are supported in the editor?",
    answer:
      "You can select between Natural, Professional, Academic, and Friendly tones alongside length calibration (Concise, Balanced, or Expanded).",
  },
];

export function FaqSection() {
  return (
    <section id="faq" className="border-t border-border/70 bg-muted/20 py-16 sm:py-20">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <div className="text-center">
          <p className="text-xs font-semibold uppercase tracking-wider text-indigo-600">
            FAQ
          </p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Frequently asked questions
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Clear answers about allowances, tone modes, and platform roadmap.
          </p>
        </div>

        <div className="mt-8 rounded-xl border border-border/80 bg-card px-5 py-2 shadow-xs">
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
