"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  ShieldCheck,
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
import {
  BackendApiError,
  cancelActiveSubscription,
  fetchOwnManualPaymentRequests,
} from "@/lib/api-client";
import {
  formatRupeesAmountOnly,
  FREE_PLAN,
  PREMIUM_PLAN,
  PRO_PLAN,
} from "@/lib/plans";
import type {
  ManualPaymentRequestDto,
  PaymentHistoryItemDto,
  SubscriptionSummaryDto,
} from "@/types/api";

interface SubscriptionManagementCardProps {
  readonly subscription: SubscriptionSummaryDto | null;
  readonly payments: readonly PaymentHistoryItemDto[];
  readonly paymentsConfigured: boolean;
  readonly isAdmin?: boolean;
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
  isAdmin = false,
}: SubscriptionManagementCardProps) {
  const router = useRouter();
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [manualRequests, setManualRequests] = useState<ManualPaymentRequestDto[]>([]);
  const [actionMessage, setActionMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const controller = new AbortController();

    async function loadManualRequests() {
      try {
        const token = await getToken();
        if (!token) return;
        const result = await fetchOwnManualPaymentRequests(token, controller.signal);
        if (!controller.signal.aborted) {
          setManualRequests(result.requests);
        }
      } catch {
        // Non-fatal on overview card
      }
    }

    void loadManualRequests();
    return () => controller.abort();
  }, [getToken, isLoaded, isSignedIn]);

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
    <Card>
      <CardHeader className="border-b border-border pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <CreditCard className="size-4 text-primary" />
          Subscription
        </CardTitle>
        <CardDescription>Plan status and recurring billing</CardDescription>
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

        {subscription && isPaidPlan ? (
          <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/25 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold capitalize text-foreground">
                {subscription.plan} Plan ({subscription.monthlyWordLimit.toLocaleString()} words/mo)
              </span>
              <Badge variant="outline" className="capitalize">
                {subscription.cancelAtCycleEnd ? "Cancels at cycle end" : subscription.status}
              </Badge>
            </div>
            {(subscription.billingInterval || subscription.paymentSource) && (
              <p className="text-[11px] text-muted-foreground capitalize">
                Cycle: {subscription.billingInterval ?? "monthly"} &middot; Method:{" "}
                {subscription.paymentSource === "manual"
                  ? "Manual UPI / Bank Transfer"
                  : subscription.paymentSource ?? "Manual"}
              </p>
            )}
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <Calendar className="size-3.5" />
              <span>
                Started:{" "}
                <strong className="font-medium text-foreground">
                  {formatDateLabel(subscription.currentPeriodStart)}
                </strong>{" "}
                &middot; {subscription.cancelAtCycleEnd ? "Access ends:" : "Expires:"}{" "}
                <strong className="font-medium text-foreground">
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
        ) : (
          <div className="flex flex-col gap-1 rounded-md border border-border bg-muted/20 p-3.5 text-xs">
            <p className="font-medium text-foreground">Free Starter Plan</p>
            <p className="text-muted-foreground">
              {FREE_PLAN.quotaLabel} included. {PRO_PLAN.name} ({PRO_PLAN.quotaLabel}) starts at{" "}
              {PRO_PLAN.displayPrice} or {PRO_PLAN.yearlyDisplayPrice}; {PREMIUM_PLAN.name} (
              {PREMIUM_PLAN.quotaLabel}) starts at {PREMIUM_PLAN.displayPrice} or{" "}
              {PREMIUM_PLAN.yearlyDisplayPrice}.
            </p>
            {!paymentsConfigured && (
              <p className="pt-1 text-[11px] text-muted-foreground">
                Automated Razorpay card checkout is disabled; direct UPI &amp; bank transfer
                verification is available on the Payment page.
              </p>
            )}
          </div>
        )}

        {manualRequests.length > 0 && (
          <div className="space-y-2 border-t pt-3">
            <p className="text-xs font-medium text-muted-foreground">
              Manual Payment Requests
            </p>
            <div className="space-y-1.5">
              {manualRequests.slice(0, 3).map((req) => (
                <div
                  key={req.id}
                  className="flex flex-col gap-1 rounded-md border border-border/70 px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium capitalize text-foreground">
                      {req.plan} ({req.billingInterval}) &middot;{" "}
                      {formatRupeesAmountOnly(req.expectedAmountPaise, req.currency)}
                    </span>
                    <Badge
                      variant="outline"
                      className={
                        req.status === "pending"
                          ? "border-amber-500/40 bg-amber-50 text-[10px] text-amber-950"
                          : req.status === "approved"
                            ? "border-emerald-600/30 bg-emerald-50 text-[10px] text-emerald-900"
                            : "border-destructive/30 bg-destructive/10 text-[10px] text-destructive"
                      }
                    >
                      {req.status === "pending" ? (
                        <span className="inline-flex items-center gap-1">
                          <Clock className="size-2.5" />
                          Pending Verification
                        </span>
                      ) : (
                        req.status
                      )}
                    </Badge>
                  </div>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    TXN: {req.transactionId}
                  </p>
                  {req.status === "rejected" && req.rejectionReason && (
                    <p className="text-[11px] text-destructive">Reason: {req.rejectionReason}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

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
                      {formatRupeesAmountOnly(payment.amountPaise, payment.currency)}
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

        <div className="flex flex-col gap-2 pt-1">
          <Link
            href="/pricing"
            className={buttonVariants({
              variant: "outline",
              className: "h-auto min-h-8 w-full gap-1.5 whitespace-normal py-1.5 text-center",
            })}
          >
            {isPaidPlan ? "Change or Compare Plans" : "View Paid Plans"}
            <ArrowUpRight className="size-3.5" />
          </Link>
          <Link
            href="/payment?plan=pro&interval=monthly"
            className={buttonVariants({
              variant: "default",
              className: "h-auto min-h-8 w-full gap-1.5 whitespace-normal py-1.5 text-center",
            })}
          >
            Pay via UPI / Bank Transfer
            <ArrowUpRight className="size-3.5" />
          </Link>
          {isAdmin && (
            <Link
              href="/admin"
              className={buttonVariants({
                variant: "secondary",
                className: "h-auto min-h-8 w-full gap-1.5 whitespace-normal py-1.5 text-center",
              })}
            >
              <ShieldCheck className="size-3.5 text-primary" />
              Open Admin Verification Console
            </Link>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
