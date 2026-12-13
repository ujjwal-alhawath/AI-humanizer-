"use client";

import Link from "next/link";
import { Check, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { COMMERCIAL_PLANS, type CommercialPlanSummary, type PlanId } from "@/lib/plans";
import { cn } from "@/lib/utils";
import type { PaidPlanId } from "@/types/api";

interface PricingCardsProps {
  readonly plans?: readonly CommercialPlanSummary[];
  readonly compact?: boolean;
  readonly onSelectPaidPlan?: (planId: PaidPlanId) => void;
  readonly activeCheckoutPlan?: PaidPlanId | null;
  readonly checkoutAvailability?: Readonly<Record<PaidPlanId, boolean>>;
  readonly currentUserPlan?: PlanId | null;
  readonly hasActivePaidSubscription?: boolean;
  readonly plansLoaded?: boolean;
}

export function PricingCards({
  plans = COMMERCIAL_PLANS,
  compact = false,
  onSelectPaidPlan,
  activeCheckoutPlan = null,
  checkoutAvailability,
  currentUserPlan = null,
  hasActivePaidSubscription = false,
  plansLoaded = false,
}: PricingCardsProps) {
  return (
    <div className="grid gap-6 md:grid-cols-3">
      {plans.map((plan) => {
        const isCurrentPlan =
          currentUserPlan === plan.id && (plan.id === "free" || hasActivePaidSubscription);
        const isPaid = plan.id === "pro" || plan.id === "premium";
        const isProcessing = activeCheckoutPlan === plan.id;
        const paidId = plan.id as PaidPlanId;
        const checkoutEnabled =
          isPaid && (!plansLoaded || (checkoutAvailability?.[paidId] ?? false));

        return (
          <Card
            key={plan.id}
            className={cn(
              "relative flex flex-col justify-between border-border/80 bg-card shadow-xs transition-shadow hover:shadow-md",
              plan.highlighted &&
                "border-indigo-500/40 bg-gradient-to-b from-indigo-50/40 via-card to-card ring-1 ring-indigo-500/20",
            )}
          >
            <CardHeader className="gap-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-lg font-semibold">{plan.name}</CardTitle>
                {isCurrentPlan ? (
                  <Badge variant="secondary">Current Plan</Badge>
                ) : plan.badgeText ? (
                  <Badge className="bg-indigo-600 text-white hover:bg-indigo-600">
                    {plan.badgeText}
                  </Badge>
                ) : (
                  <Badge variant="outline">
                    {plan.quotaWindow === "lifetime" ? "Starter" : "Scale"}
                  </Badge>
                )}
              </div>
              <div className="pt-1">
                <p className="text-2xl font-semibold tracking-tight text-foreground">
                  {plan.displayPrice}
                </p>
                <p className="mt-1 text-sm font-medium text-indigo-700">{plan.quotaLabel}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{plan.billingLabel}</p>
              </div>
              <CardDescription className="pt-1 leading-relaxed">
                {plan.summary}
              </CardDescription>
            </CardHeader>

            {!compact && (
              <CardContent className="flex-1">
                <ul className="space-y-2.5 text-sm text-muted-foreground">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 size-4 shrink-0 text-indigo-600" />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            )}

            <CardFooter className="mt-auto border-t bg-muted/30 pt-4">
              {!isPaid || !onSelectPaidPlan ? (
                <Link
                  href={plan.ctaHref}
                  className={buttonVariants({
                    variant: isPaid && plan.highlighted ? "default" : "outline",
                    className: "h-auto min-h-8 w-full whitespace-normal py-1.5 text-center",
                  })}
                >
                  {plan.ctaLabel}
                </Link>
              ) : isCurrentPlan ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled
                  className="h-auto min-h-8 w-full whitespace-normal py-1.5 text-center"
                >
                  Current Active Plan
                </Button>
              ) : (
                <Button
                  type="button"
                  variant={plan.highlighted ? "default" : "outline"}
                  disabled={activeCheckoutPlan !== null || !checkoutEnabled}
                  onClick={() => onSelectPaidPlan(paidId)}
                  className="h-auto min-h-8 w-full whitespace-normal py-1.5 text-center"
                >
                  {isProcessing ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      Processing...
                    </>
                  ) : !checkoutEnabled ? (
                    "Razorpay Setup Pending"
                  ) : (
                    `Subscribe (${plan.displayPrice})`
                  )}
                </Button>
              )}
            </CardFooter>
          </Card>
        );
      })}
    </div>
  );
}
