"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  CreditCard,
  Loader2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { BackendApiError, cancelActiveSubscription } from "@/lib/api-client";
import { formatRupeesFromPaise, PAID_PLANS } from "@/lib/plans";
import type { PaymentHistoryItemDto, SubscriptionSummaryDto } from "@/types/api";

interface SubscriptionManagementCardProps {
  readonly subscription: SubscriptionSummaryDto | null;
  readonly payments: readonly PaymentHistoryItemDto[];
  readonly paymentsConfigured: boolean;
}

function formatDateLabel(isoString: string | null): string {
  if (!isoString) return "Not scheduled";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function SubscriptionManagementCard({
  subscription,
  payments,
  paymentsConfigured,
}: SubscriptionManagementCardProps) {
  const router = useRouter();
  const { getToken } = useAuth();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [actionMessage, setActionMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  async function handleConfirmCancel() {
    setIsCancelling(true);
    setActionMessage(null);

    try {
      const token = await getToken();
      if (!token) {
        setActionMessage({
          kind: "error",
          text: "Your authentication session could not be verified. Sign in again to manage billing.",
        });
        return;
      }

      const result = await cancelActiveSubscription(token, true);
      setConfirmingCancel(false);
      setActionMessage({
        kind: "success",
        text: result.subscription.currentPeriodEnd
          ? `Auto-renewal cancelled. Your ${result.subscription.plan} word allowance stays active until ${formatDateLabel(result.subscription.currentPeriodEnd)}.`
          : "Subscription cancelled successfully.",
      });
      router.refresh();
    } catch (error) {
      const message =
        error instanceof BackendApiError
          ? error.message
          : "Unable to cancel subscription right now. Please try again.";
      setActionMessage({ kind: "error", text: message });
    } finally {
      setIsCancelling(false);
    }
  }

  const isPaidPlan = Boolean(subscription && subscription.plan !== "free");
  const canCancel = Boolean(
    subscription?.hasActiveRazorpaySubscription && subscription.status === "active",
  );

  return (
    <Card className="border-border/80 shadow-xs">
      <CardHeader className="border-b pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="size-4 text-indigo-600" />
              Subscription &amp; Billing
            </CardTitle>
            <CardDescription>Razorpay recurring monthly plans</CardDescription>
          </div>
          <Badge variant={paymentsConfigured ? "secondary" : "outline"}>
            {paymentsConfigured ? "Razorpay Ready" : "Config Pending"}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-3.5 pt-4">
        {actionMessage && (
          <div
            role={actionMessage.kind === "error" ? "alert" : "status"}
            className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
              actionMessage.kind === "success"
                ? "border-emerald-500/30 bg-emerald-50/70 text-emerald-950"
                : "border-destructive/35 bg-destructive/5 text-foreground"
            }`}
          >
            {actionMessage.kind === "success" ? (
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            )}
            <span>{actionMessage.text}</span>
          </div>
        )}

        {subscription && isPaidPlan && (
          <div className="flex flex-col gap-2 rounded-lg border border-indigo-500/25 bg-indigo-50/40 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold capitalize text-foreground">
                {subscription.plan} Plan ({subscription.monthlyWordLimit.toLocaleString()} words/mo)
              </span>
              <Badge variant="outline" className="capitalize">
                {subscription.cancelAtCycleEnd ? "Cancels at cycle end" : subscription.status}
              </Badge>
            </div>
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <Calendar className="size-3.5" />
              <span>
                {subscription.cancelAtCycleEnd ? "Access ends:" : "Next billing date:"}{" "}
                <strong className="text-foreground">
                  {formatDateLabel(subscription.currentPeriodEnd)}
                </strong>
              </span>
            </p>

            {canCancel && (
              <div className="pt-1">
                {!confirmingCancel ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setConfirmingCancel(true)}
                    className="h-7 text-xs"
                  >
                    Cancel Auto-Renewal
                  </Button>
                ) : (
                  <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-2.5">
                    <p className="text-[11px] text-muted-foreground">
                      Cancel Razorpay auto-renewal? You keep your remaining monthly words until{" "}
                      {formatDateLabel(subscription.currentPeriodEnd)}.
                    </p>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        disabled={isCancelling}
                        onClick={() => void handleConfirmCancel()}
                        className="h-7 text-xs"
                      >
                        {isCancelling ? (
                          <>
                            <Loader2 className="size-3 animate-spin" />
                            Cancelling...
                          </>
                        ) : (
                          "Confirm Cancel"
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isCancelling}
                        onClick={() => setConfirmingCancel(false)}
                        className="h-7 text-xs"
                      >
                        Keep Plan
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {PAID_PLANS.filter((p) => !isPaidPlan || p.id !== subscription?.plan).map((plan) => (
            <div
              key={plan.id}
              className="flex flex-col gap-1.5 rounded-lg border border-border/80 bg-muted/25 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">
                  {plan.name} · {plan.displayPrice}
                </span>
                <Badge variant="outline">{plan.quotaLabel}</Badge>
              </div>
              <p className="text-xs text-muted-foreground">{plan.summary}</p>
            </div>
        ))}

        {payments.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-xs font-medium text-muted-foreground">Recent Payment Activity</p>
            <div className="space-y-1.5">
              {payments.slice(0, 3).map((payment) => (
                <div
                  key={payment.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border/70 px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium capitalize text-foreground">{payment.plan}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {formatRupeesFromPaise(payment.amountPaise, payment.currency).replace(
                        "/month",
                        "",
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px] capitalize">
                      {payment.status}
                    </Badge>
                    <span className="text-[11px] text-muted-foreground">
                      {formatDateLabel(payment.createdAt)}
                    </span>
                  </div>
                </div>
            ))}
            </div>
          </div>
        )}

        <div className="pt-1">
          <Link
            href="/pricing"
            className={buttonVariants({
              variant: isPaidPlan ? "outline" : "default",
              className: "h-auto min-h-8 w-full gap-1.5 whitespace-normal py-1.5 text-center",
            })}
          >
            {isPaidPlan ? "Change or Compare Plans" : "Upgrade Plan via Razorpay"}
            <ArrowUpRight className="size-3.5" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
