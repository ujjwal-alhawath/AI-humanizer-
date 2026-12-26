"use client";

import Link from "next/link";
import { ArrowUpRight, Calendar, CreditCard, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  formatRupeesAmountOnly,
  FREE_PLAN,
  PREMIUM_PLAN,
  PRO_PLAN,
} from "@/lib/plans";
import type { PaymentHistoryItemDto, SubscriptionSummaryDto } from "@/types/api";

interface SubscriptionManagementCardProps {
  readonly subscription: SubscriptionSummaryDto | null;
  readonly payments: readonly PaymentHistoryItemDto[];
  readonly paymentsConfigured: boolean;
  readonly cashfreeEnvironment?: "sandbox" | "production";
  readonly isAdmin?: boolean;
}

function formatDateLabel(isoString: string | null | undefined): string {
  if (!isoString) return "Not scheduled";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function paymentStatusBadgeClass(status: PaymentHistoryItemDto["status"]): string {
  if (status === "captured") {
    return "border-emerald-600/30 bg-emerald-50 text-emerald-900";
  }
  if (status === "failed") {
    return "border-destructive/35 bg-destructive/10 text-destructive";
  }
  if (status === "refunded") {
    return "border-slate-500/35 bg-slate-100 text-slate-800";
  }
  return "border-amber-500/40 bg-amber-50 text-amber-950";
}

export function SubscriptionManagementCard({
  subscription,
  payments,
  paymentsConfigured,
  cashfreeEnvironment = "sandbox",
  isAdmin = false,
}: SubscriptionManagementCardProps) {
  const isPaidPlan = Boolean(subscription && subscription.plan !== "free");
  const latestPayment = payments[0] ?? null;

  return (
    <Card>
      <CardHeader className="border-b border-border pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <CreditCard className="size-4 text-primary" />
            Subscription &amp; Billing
          </span>
          {paymentsConfigured && (
            <Badge variant="outline" className="text-[10px] uppercase">
              Cashfree {cashfreeEnvironment}
            </Badge>
          )}
        </CardTitle>
        <CardDescription>Plan dates, Cashfree status, and payment history</CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-3.5 pt-4">
        {subscription && isPaidPlan ? (
          <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/25 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold capitalize text-foreground">
                {subscription.plan} Plan ({subscription.monthlyWordLimit.toLocaleString()} words/mo)
              </span>
              <Badge variant="outline" className="capitalize">
                {subscription.status}
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground capitalize">
              Cycle: {subscription.billingInterval ?? "monthly"} &middot; One-time Cashfree payment
              (manual renewal)
            </p>
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <Calendar className="size-3.5 shrink-0" />
              <span>
                Start:{" "}
                <strong className="font-medium text-foreground">
                  {formatDateLabel(subscription.currentPeriodStart)}
                </strong>{" "}
                &middot; Expiry:{" "}
                <strong className="font-medium text-foreground">
                  {formatDateLabel(subscription.currentPeriodEnd)}
                </strong>
              </span>
            </p>
            {subscription.lastPaymentId && (
              <p className="truncate font-mono text-[11px] text-muted-foreground">
                Payment Ref: {subscription.lastPaymentId}
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/20 p-3.5 text-xs">
            <p className="font-medium text-foreground">Free Starter Plan</p>
            <p className="text-muted-foreground">
              {FREE_PLAN.quotaLabel} included. {PRO_PLAN.name} ({PRO_PLAN.quotaLabel}) starts at{" "}
              {PRO_PLAN.displayPrice} or {PRO_PLAN.yearlyDisplayPrice}; {PREMIUM_PLAN.name} (
              {PREMIUM_PLAN.quotaLabel}) starts at {PREMIUM_PLAN.displayPrice} or{" "}
              {PREMIUM_PLAN.yearlyDisplayPrice}.
            </p>
            {subscription?.status === "expired" && subscription.currentPeriodEnd && (
              <p className="text-[11px] text-amber-800">
                Previous paid cycle expired on {formatDateLabel(subscription.currentPeriodEnd)}.
              </p>
            )}
            {!paymentsConfigured && (
              <p className="pt-0.5 text-[11px] text-muted-foreground">
                Cashfree Sandbox credentials are not configured on the backend yet.
              </p>
            )}
          </div>
        )}

        {latestPayment && (
          <div className="flex items-center justify-between rounded-md border border-border/70 bg-background px-3 py-2 text-xs">
            <span className="text-muted-foreground">Last Payment</span>
            <div className="flex items-center gap-2">
              <Badge
                variant="outline"
                className={`text-[10px] capitalize ${paymentStatusBadgeClass(latestPayment.status)}`}
              >
                {latestPayment.status}
              </Badge>
              <span className="font-medium text-foreground">
                {formatDateLabel(latestPayment.paidAt ?? latestPayment.createdAt)}
              </span>
            </div>
          </div>
        )}

        {payments.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-xs font-medium text-muted-foreground">Payment History</p>
            <div className="space-y-1.5">
              {payments.slice(0, 5).map((payment) => (
                <div
                  key={payment.id}
                  className="flex flex-col gap-1 rounded-md border border-border/70 px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium capitalize text-foreground">
                        {payment.plan} ({payment.billingInterval})
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {formatRupeesAmountOnly(payment.amountPaise, payment.currency)}
                      </span>
                    </div>
                    <Badge
                      variant="outline"
                      className={`text-[10px] capitalize ${paymentStatusBadgeClass(payment.status)}`}
                    >
                      {payment.status}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate font-mono">
                      {payment.cashfreePaymentId ?? payment.cashfreeOrderId ?? "—"}
                    </span>
                    <span className="shrink-0">
                      {formatDateLabel(payment.paidAt ?? payment.createdAt)}
                    </span>
                  </div>
                  {payment.refundStatus !== "none" && (
                    <p className="text-[11px] capitalize text-muted-foreground">
                      Refund: {payment.refundStatus} (
                      {formatRupeesAmountOnly(payment.refundedAmountPaise, payment.currency)})
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          <Link
            href="/pricing"
            className={buttonVariants({
              variant: "default",
              className: "h-auto min-h-8 w-full gap-1.5 whitespace-normal py-1.5 text-center",
            })}
          >
            {isPaidPlan ? "Renew or Upgrade Plan" : "Upgrade Plan with Cashfree"}
            <ArrowUpRight className="size-3.5" />
          </Link>
          {isAdmin && (
            <Link
              href="/admin"
              className={buttonVariants({
                variant: "outline",
                className: "h-auto min-h-8 w-full gap-1.5 whitespace-normal py-1.5 text-center",
              })}
            >
              <ShieldCheck className="size-3.5 text-primary" />
              Open Admin Console
            </Link>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
