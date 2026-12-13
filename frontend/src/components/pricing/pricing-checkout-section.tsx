"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { AlertCircle, CheckCircle2, Clock, CreditCard, Loader2 } from "lucide-react";
import { PricingCards } from "@/components/pricing/pricing-cards";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  BackendApiError,
  createBillingCheckout,
  fetchBillingPlans,
  fetchBillingStatus,
  verifyBillingPayment,
} from "@/lib/api-client";
import {
  COMMERCIAL_PLANS,
  formatRupeesFromPaise,
  type CommercialPlanSummary,
  type PlanId,
} from "@/lib/plans";
import { loadRazorpayCheckoutScript } from "@/lib/razorpay-checkout";
import type { BillingPlanDto, BillingStatusDto, PaidPlanId } from "@/types/api";

interface AuthBridgeState {
  readonly clerkConfigured: boolean;
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly getToken: () => Promise<string | null>;
}

type CheckoutBannerState =
  | { kind: "success"; title: string; message: string }
  | { kind: "pending"; title: string; message: string }
  | { kind: "error"; title: string; message: string };

function mergeCatalogPlans(
  remotePlans: readonly BillingPlanDto[] | null,
): CommercialPlanSummary[] {
  if (!remotePlans || remotePlans.length === 0) {
    return [...COMMERCIAL_PLANS];
  }

  return COMMERCIAL_PLANS.map((basePlan) => {
    const match = remotePlans.find((remote) => remote.id === basePlan.id);
    if (!match) return basePlan;

    const quotaLabel =
      match.quotaWindow === "lifetime"
        ? `${match.wordLimit.toLocaleString()} lifetime words`
        : `${match.wordLimit.toLocaleString()} words / month`;

    return {
      ...basePlan,
      name: match.name,
      wordLimit: match.wordLimit,
      quotaWindow: match.quotaWindow,
      quotaLabel,
      pricePaise: match.pricePaise,
      displayPrice:
        match.pricePaise > 0
          ? formatRupeesFromPaise(match.pricePaise, match.currency)
          : "₹0",
    };
  });
}

function ClerkPricingCheckoutBridge() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  return (
    <PricingCheckoutInner
      authState={{
        clerkConfigured: true,
        isLoaded,
        isSignedIn: Boolean(isSignedIn),
        getToken: () => getToken(),
      }}
    />
  );
}

export function PricingCheckoutSection({
  clerkConfigured = true,
}: {
  readonly clerkConfigured?: boolean;
}) {
  if (!clerkConfigured) {
    return (
      <PricingCheckoutInner
        authState={{
          clerkConfigured: false,
          isLoaded: true,
          isSignedIn: false,
          getToken: async () => null,
        }}
      />
    );
  }

  return <ClerkPricingCheckoutBridge />;
}

function PricingCheckoutInner({
  authState,
}: {
  readonly authState: AuthBridgeState;
}) {
  const router = useRouter();
  const [remotePlans, setRemotePlans] = useState<BillingPlanDto[] | null>(null);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [plansFetchError, setPlansFetchError] = useState(false);
  const [billingStatus, setBillingStatus] = useState<BillingStatusDto | null>(null);
  const [activePlanCheckout, setActivePlanCheckout] = useState<PaidPlanId | null>(null);
  const [verifyingMessage, setVerifyingMessage] = useState<string | null>(null);
  const [banner, setBanner] = useState<CheckoutBannerState | null>(null);

  const { clerkConfigured, isLoaded, isSignedIn, getToken } = authState;
  const getTokenRef = useRef(getToken);
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  const refreshBillingState = useCallback(
    async (signal?: AbortSignal) => {
      const plansPromise = fetchBillingPlans(signal)
        .then((res) => ({ ok: true as const, data: res }))
        .catch(() => ({ ok: false as const, data: null }));

      const statusPromise =
        isLoaded && isSignedIn
          ? getTokenRef.current()
              .then((token) =>
                token ? fetchBillingStatus(token, signal).catch(() => null) : null,
              )
              .catch(() => null)
          : Promise.resolve(null);

      const [plansOutcome, statusRes] = await Promise.all([plansPromise, statusPromise]);
      if (signal?.aborted) return;

      if (plansOutcome.ok && plansOutcome.data) {
        setRemotePlans(plansOutcome.data.plans);
        setPlansFetchError(false);
      } else {
        setPlansFetchError(true);
      }
      setPlansLoaded(true);

      if (statusRes) {
        setBillingStatus(statusRes);
      }
    },
    [isLoaded, isSignedIn],
  );

  useEffect(() => {
    const controller = new AbortController();

    async function loadInitialPricing() {
      await refreshBillingState(controller.signal);
    }

    void loadInitialPricing();
    return () => controller.abort();
  }, [refreshBillingState]);

  const mergedPlans = mergeCatalogPlans(remotePlans);
  const proRemote = remotePlans?.find((p) => p.id === "pro");
  const premiumRemote = remotePlans?.find((p) => p.id === "premium");
  const checkoutAvailability: Record<PaidPlanId, boolean> = {
    pro: Boolean(proRemote?.checkoutAvailable),
    premium: Boolean(premiumRemote?.checkoutAvailable),
  };
  const anyCheckoutAvailable = checkoutAvailability.pro || checkoutAvailability.premium;

  async function handleSelectPaidPlan(planId: PaidPlanId) {
    setBanner(null);

    if (!clerkConfigured || (isLoaded && !isSignedIn)) {
      router.push("/sign-in?redirect_url=/pricing");
      return;
    }

    setActivePlanCheckout(planId);
    setVerifyingMessage(null);

    try {
      const token = await getToken();
      if (!token) {
        router.push("/sign-in?redirect_url=/pricing");
        return;
      }

      const [checkout] = await Promise.all([
        createBillingCheckout(token, planId),
        loadRazorpayCheckoutScript(),
      ]);

      if (!window.Razorpay) {
        throw new Error("Razorpay Checkout failed to initialize in the browser.");
      }

      const rzp = new window.Razorpay({
        key: checkout.keyId,
        subscription_id: checkout.subscriptionId,
        name: "Humanize AI",
        description: `${checkout.planName} Plan — ${checkout.wordLimit.toLocaleString()} words/month`,
        prefill: checkout.customerPrefill,
        theme: { color: "#4f46e5" },
        handler: async (gatewayResponse) => {
          setVerifyingMessage("Verifying payment signature with server...");
          try {
            const verification = await verifyBillingPayment(token, gatewayResponse);
            await refreshBillingState();
            router.refresh();

            if (verification.verificationStatus === "active") {
              setBanner({
                kind: "success",
                title: `${checkout.planName} Subscription Active`,
                message: verification.message,
              });
            } else if (verification.verificationStatus === "pending") {
              setBanner({
                kind: "pending",
                title: "Payment Verification Pending",
                message: verification.message,
              });
            } else {
              setBanner({
                kind: "error",
                title: "Payment Not Confirmed",
                message: verification.message,
              });
            }
          } catch (verifyErr) {
            const msg =
              verifyErr instanceof BackendApiError
                ? verifyErr.message
                : "Server verification of your Razorpay payment failed. No plan changes were applied.";
            setBanner({
              kind: "error",
              title: "Payment Verification Failed",
              message: msg,
            });
          } finally {
            setVerifyingMessage(null);
            setActivePlanCheckout(null);
          }
        },
        modal: {
          escape: true,
          ondismiss: () => {
            setActivePlanCheckout(null);
            setVerifyingMessage(null);
            setBanner({
              kind: "pending",
              title: "Checkout Cancelled",
              message:
                "You closed Razorpay Checkout before completing payment. Your existing plan remains unchanged.",
            });
          },
        },
      });

      rzp.on("payment.failed", (failureEvent) => {
        setActivePlanCheckout(null);
        setVerifyingMessage(null);
        setBanner({
          kind: "error",
          title: "Payment Failed",
          message:
            failureEvent.error?.description ||
            "Razorpay reported that your payment did not complete. No subscription credits were granted.",
        });
      });

      rzp.open();
    } catch (error) {
      setActivePlanCheckout(null);
      setVerifyingMessage(null);
      const message =
        error instanceof BackendApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Unable to initiate Razorpay checkout.";
      setBanner({
        kind: "error",
        title: "Checkout Unavailable",
        message,
      });
    }
  }

  const currentUserPlan: PlanId | null = billingStatus?.subscription.plan ?? null;
  const hasActivePaidSubscription = Boolean(
    billingStatus &&
      billingStatus.subscription.plan !== "free" &&
      (billingStatus.subscription.status === "active" ||
        (billingStatus.subscription.status === "cancelled" &&
          billingStatus.subscription.cancelAtCycleEnd)),
  );

  return (
    <div className="space-y-6">
      {plansLoaded && !anyCheckoutAvailable && (
        <div className="mx-auto max-w-4xl">
          <Card className="border-amber-500/30 bg-amber-50/70 shadow-none">
            <CardContent className="flex flex-col gap-3 py-1 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5 text-sm text-amber-950">
                <CreditCard className="mt-0.5 size-4 shrink-0 text-amber-700" />
                <p className="leading-relaxed">
                  {plansFetchError ? (
                    <>
                      <strong>Billing Service Temporarily Unreachable:</strong> Live plan
                      availability could not be verified right now. Refresh in a moment or
                      continue using your starter allowance in the Humanizer Editor.
                    </>
                  ) : (
                    <>
                      <strong>Razorpay Checkout Setup Pending:</strong> Subscription
                      verification and monthly quotas are integrated on the backend, while
                      online Razorpay checkout awaits live merchant activation.
                    </>
                  )}
                </p>
              </div>
              <Link
                href="/humanizer"
                className={buttonVariants({
                  variant: "outline",
                  size: "sm",
                  className: "shrink-0",
                })}
              >
                Open Free Editor
              </Link>
            </CardContent>
          </Card>
        </div>
      )}

      {verifyingMessage && (
        <div
          role="status"
          className="mx-auto flex max-w-4xl items-center gap-2.5 rounded-xl border border-indigo-500/25 bg-indigo-50/60 px-4 py-3 text-sm text-foreground"
        >
          <Loader2 className="size-4 shrink-0 animate-spin text-indigo-600" />
          <span>{verifyingMessage}</span>
        </div>
      )}

      {banner && (
        <div
          role={banner.kind === "error" ? "alert" : "status"}
          className={`mx-auto flex max-w-4xl flex-col gap-3 rounded-xl border px-4 py-3.5 text-sm sm:flex-row sm:items-center sm:justify-between ${
            banner.kind === "success"
              ? "border-emerald-500/30 bg-emerald-50/70 text-emerald-950"
              : banner.kind === "pending"
                ? "border-amber-500/30 bg-amber-50/70 text-amber-950"
                : "border-destructive/35 bg-destructive/5 text-foreground"
          }`}
        >
          <div className="flex items-start gap-2.5">
            {banner.kind === "success" ? (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" />
            ) : banner.kind === "pending" ? (
              <Clock className="mt-0.5 size-4 shrink-0 text-amber-700" />
            ) : (
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            )}
            <div>
              <p className="font-semibold">{banner.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed opacity-90">{banner.message}</p>
            </div>
          </div>

          {banner.kind === "success" && (
            <div className="flex shrink-0 items-center gap-2">
              <Link
                href="/humanizer"
                className={buttonVariants({ size: "sm" })}
              >
                Open Humanizer
              </Link>
              <Link
                href="/dashboard"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                View Dashboard
              </Link>
            </div>
          )}
        </div>
      )}

      <PricingCards
        plans={mergedPlans}
        onSelectPaidPlan={(planId) => void handleSelectPaidPlan(planId)}
        activeCheckoutPlan={activePlanCheckout}
        checkoutAvailability={checkoutAvailability}
        currentUserPlan={currentUserPlan}
        hasActivePaidSubscription={hasActivePaidSubscription}
        plansLoaded={plansLoaded}
      />
    </div>
  );
}
