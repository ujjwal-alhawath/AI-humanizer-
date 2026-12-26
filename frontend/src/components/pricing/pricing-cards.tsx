"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Loader2 } from "lucide-react";
import { BillingIntervalToggle } from "@/components/pricing/billing-interval-toggle";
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
import {
  COMMERCIAL_PLANS,
  getPlanPricingForInterval,
  type BillingInterval,
  type CommercialPlanSummary,
  type PlanId,
} from "@/lib/plans";
import { cn } from "@/lib/utils";
import type { PaidPlanId } from "@/types/api";

interface PricingCardsProps {
  readonly plans?: readonly CommercialPlanSummary[];
  readonly compact?: boolean;
  readonly billingInterval?: BillingInterval;
  readonly onBillingIntervalChange?: (interval: BillingInterval) => void;
  readonly showIntervalToggle?: boolean;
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
  billingInterval,
  onBillingIntervalChange,
  showIntervalToggle = true,
  onSelectPaidPlan,
  activeCheckoutPlan = null,
  checkoutAvailability,
  currentUserPlan = null,
  hasActivePaidSubscription = false,
  plansLoaded = false,
}: PricingCardsProps) {
  const [internalInterval, setInternalInterval] = useState<BillingInterval>("monthly");
  const activeInterval = billingInterval ?? internalInterval;

  function handleIntervalChange(nextInterval: BillingInterval) {
    if (onBillingIntervalChange) {
      onBillingIntervalChange(nextInterval);
    } else {
      setInternalInterval(nextInterval);
    }
  }

  return (
    <div>
      {showIntervalToggle && (
        <BillingIntervalToggle
          value={activeInterval}
          onChange={handleIntervalChange}
          disabled={activeCheckoutPlan !== null}
        />
      )}

      <div className="grid gap-6 md:grid-cols-3">
        {plans.map((plan) => {
          const isCurrentPlan =
            currentUserPlan === plan.id && (plan.id === "free" || hasActivePaidSubscription);
          const isPaid = plan.id === "pro" || plan.id === "premium";
          const isProcessing = activeCheckoutPlan === plan.id;
          const paidId = plan.id as PaidPlanId;
          const checkoutEnabled = Boolean(
            isPaid && plansLoaded && (checkoutAvailability?.[paidId] ?? false),
          );
          const pricing = getPlanPricingForInterval(plan, activeInterval);

          const isDowngradeBlocked = Boolean(
            isPaid &&
              hasActivePaidSubscription &&
              currentUserPlan === "premium" &&
              paidId === "pro",
          );
          const isRenewal = Boolean(
            isPaid && hasActivePaidSubscription && currentUserPlan === paidId,
          );
          const isUpgrade = Boolean(
            isPaid &&
              hasActivePaidSubscription &&
              currentUserPlan === "pro" &&
              paidId === "premium",
          );

          const paidActionLabel = isRenewal
            ? `Renew ${plan.name}`
            : isUpgrade
              ? "Upgrade to Premium"
              : paidId === "pro"
                ? "Buy Pro"
                : "Buy Premium";

          return (
            <Card
              key={plan.id}
              className={cn(
                "relative flex flex-col justify-between bg-card transition-colors",
                plan.highlighted && "border-primary/45",
              )}
            >
              <CardHeader className="gap-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="text-base font-semibold">{plan.name}</CardTitle>
                  {isCurrentPlan ? (
                    <Badge variant="secondary">Current Plan</Badge>
                  ) : plan.badgeText ? (
                    <Badge variant="secondary" className="text-primary">
                      {plan.badgeText}
                    </Badge>
                  ) : null}
                </div>
                <div className="pt-1">
                  <div className="flex flex-wrap items-baseline gap-1">
                    <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums sm:text-3xl">
                      {pricing.amountText}
                    </p>
                    {pricing.periodSuffix && (
                      <span className="text-sm text-muted-foreground">
                        {pricing.periodSuffix}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm font-medium text-primary">{plan.quotaLabel}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{pricing.billingLabel}</p>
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
                        <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              )}

              <CardFooter className="mt-auto border-t border-border bg-muted/20 pt-4">
                {!isPaid ? (
                  <Link
                    href={plan.ctaHref}
                    className={buttonVariants({
                      variant: "outline",
                      className: "h-auto min-h-8 w-full whitespace-normal py-1.5 text-center",
                    })}
                  >
                    {plan.ctaLabel}
                  </Link>
                ) : !onSelectPaidPlan ? (
                  <Link
                    href={`/pricing?plan=${paidId}&interval=${activeInterval}`}
                    className={buttonVariants({
                      variant: plan.highlighted ? "default" : "outline",
                      className: "h-auto min-h-8 w-full whitespace-normal py-1.5 text-center",
                    })}
                  >
                    {paidId === "pro" ? "Buy Pro" : "Buy Premium"}
                  </Link>
                ) : isDowngradeBlocked ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled
                    className="h-auto min-h-8 w-full whitespace-normal py-1.5 text-center"
                  >
                    Included in Premium
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant={plan.highlighted || isRenewal || isUpgrade ? "default" : "outline"}
                    disabled={activeCheckoutPlan !== null || !plansLoaded || !checkoutEnabled}
                    onClick={() => onSelectPaidPlan(paidId)}
                    className="h-auto min-h-8 w-full whitespace-normal py-1.5 text-center"
                  >
                    {isProcessing ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Opening Checkout...
                      </>
                    ) : !plansLoaded ? (
                      "Checking Availability..."
                    ) : !checkoutEnabled ? (
                      "Cashfree Not Configured"
                    ) : (
                      paidActionLabel
                    )}
                  </Button>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
