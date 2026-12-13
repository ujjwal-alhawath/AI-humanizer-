import Link from "next/link";
import { ArrowRight, CheckCircle2, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function HeroSection() {
  return (
    <section className="relative overflow-hidden border-b border-border/70 bg-gradient-to-b from-indigo-50/50 via-background to-background">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 -top-24 mx-auto h-72 max-w-4xl rounded-full bg-indigo-500/10 blur-3xl"
      />

      <div className="relative mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-22">
        <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
          <Badge variant="secondary" className="mb-5 gap-1.5 px-3 py-1">
            <Sparkles className="size-3.5 text-indigo-600" />
            Meaning-Preserving AI Writing Assistant
          </Badge>

          <h1 className="text-4xl font-semibold tracking-tight text-foreground sm:text-5xl lg:text-[3.25rem] lg:leading-[1.1]">
            Turn stiff, robotic drafts into natural human prose.
          </h1>

          <p className="mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
            Humanize AI refines overly formal, repetitive, or generic text into crisp,
            engaging language—without altering your facts, numbers, or original intent.
          </p>

          <div className="mt-8 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
            <Link
              href="/humanizer"
              className={buttonVariants({
                size: "lg",
                className: "w-full gap-2 px-6 shadow-sm sm:w-auto",
              })}
            >
              Open Humanizer Editor
              <ArrowRight className="size-4" />
            </Link>
            <Link
              href="/pricing"
              className={buttonVariants({
                variant: "outline",
                size: "lg",
                className: "w-full px-6 sm:w-auto",
              })}
            >
              Explore Pricing Plans
            </Link>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-indigo-600" />
              Preserves facts &amp; core meaning
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="size-3.5 text-indigo-600" />
              300 free lifetime starter words
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="size-3.5 text-indigo-600" />
              4 adaptive writing tones
            </span>
          </div>
        </div>

        <div className="mx-auto mt-14 max-w-4xl">
          <div className="mb-3 flex items-center justify-between px-1 text-xs text-muted-foreground">
            <span className="font-medium uppercase tracking-wider">
              Illustrative Transformation Preview
            </span>
            <span>Side-by-side comparison workspace</span>
          </div>

          <div className="grid gap-4 rounded-2xl border border-border/80 bg-card/90 p-4 shadow-sm md:grid-cols-2 md:p-5">
            <Card className="border-border/70 bg-muted/35 shadow-none">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    Original Draft (Robotic)
                  </CardTitle>
                  <Badge variant="outline">32 words</Badge>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  &ldquo;In the contemporary digital landscape, organizations must leverage
                  synergistic workflows in order to maximize productivity outcomes and achieve
                  quarterly revenue targets of 18% growth across core segments.&rdquo;
                </p>
              </CardContent>
            </Card>

            <Card className="border-indigo-500/25 bg-gradient-to-br from-indigo-50/50 to-card shadow-none">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-xs font-medium uppercase tracking-wider text-indigo-700">
                    Natural Rewrite (Facts Preserved)
                  </CardTitle>
                  <Badge className="bg-indigo-600 text-white hover:bg-indigo-600">
                    Natural Tone
                  </Badge>
                </div>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-foreground">
                  &ldquo;Today&apos;s teams work best when their tools actually fit together.
                  Streamlining daily workflows helps organizations stay productive and hit
                  their 18% quarterly revenue growth targets across core segments.&rdquo;
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </section>
  );
}
