"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { PricingCards } from "@/components/pricing/pricing-cards";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  BackendApiError,
  createBillingCheckout,
  fetchBillingPlans,
  fetchBillingStatus,
} from "@/lib/api-client";
import {
  verifyBillingPaymentWithFreshToken,
  type FreshTokenGetter,
} from "@/lib/billing-verification";
import { openCashfreeModalCheckout } from "@/lib/cashfree-checkout";
import {
  COMMERCIAL_PLANS,
  formatRupeesFromPaise,
  type BillingInterval,
  type CommercialPlanSummary,
  type PlanId,
} from "@/lib/plans";
import type { BillingPlanDto, BillingStatusDto, PaidPlanId } from "@/types/api";

interface AuthBridgeState {
  readonly clerkConfigured: boolean;
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly getToken: FreshTokenGetter;
}

interface PendingVerificationContext {
  readonly orderId: string;
  readonly planName?: string;
}

type CheckoutBannerState =
  | { kind: "success"; title: string; message: string }
  | {
      kind: "pending";
      title: string;
      message: string;
      orderId?: string;
      planName?: string;
      signInUrl?: string;
    }
  | {
      kind: "error";
      title: string;
      message: string;
      orderId?: string;
      planName?: string;
    };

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

    const yearlyPricePaise = match.yearlyPricePaise ?? basePlan.yearlyPricePaise;
    const displayPrice =
      match.pricePaise > 0
        ? match.displayPrice || formatRupeesFromPaise(match.pricePaise, match.currency, "monthly")
        : "₹0";
    const yearlyDisplayPrice =
      yearlyPricePaise > 0
        ? match.yearlyDisplayPrice ||
          formatRupeesFromPaise(yearlyPricePaise, match.currency, "yearly")
        : "₹0";

    return {
      ...basePlan,
      name: match.name,
      wordLimit: match.wordLimit,
      quotaWindow: match.quotaWindow,
      quotaLabel,
      pricePaise: match.pricePaise,
      yearlyPricePaise,
      displayPrice,
      yearlyDisplayPrice,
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
        getToken: (options) => getToken(options),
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
  const searchParams = useSearchParams();
  const [billingInterval, setBillingInterval] = useState<BillingInterval>(() =>
    searchParams.get("interval") === "yearly" ? "yearly" : "monthly",
  );
  const [remotePlans, setRemotePlans] = useState<BillingPlanDto[] | null>(null);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [plansFetchError, setPlansFetchError] = useState(false);
  const [billingStatus, setBillingStatus] = useState<BillingStatusDto | null>(null);
  const [activePlanCheckout, setActivePlanCheckout] = useState<PaidPlanId | null>(null);
  const [verifyingMessage, setVerifyingMessage] = useState<string | null>(null);
  const [banner, setBanner] = useState<CheckoutBannerState | null>(null);

  const { clerkConfigured, isLoaded, isSignedIn, getToken } = authState;
  const getTokenRef = useRef(getToken);
  const verifiedReturnOrderRef = useRef<string | null>(null);

  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  const refreshBillingState = useCallback(
    async (signal?: AbortSignal, options?: { readonly skipCache?: boolean }) => {
      const plansPromise = fetchBillingPlans(signal)
        .then((res) => ({ ok: true as const, data: res }))
        .catch(() => ({ ok: false as const, data: null }));

      const statusPromise =
        isLoaded && isSignedIn
          ? getTokenRef
              .current(options?.skipCache ? { skipCache: true } : undefined)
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

  const [retryingOrder, setRetryingOrder] = useState<PendingVerificationContext | null>(null);

  const verifyOrderOnBackend = useCallback(
    async (params: {
      readonly orderId: string;
      readonly initialToken?: string | null;
      readonly fallbackPlanName?: string;
      readonly modalClosedByUser?: boolean;
      readonly signal?: AbortSignal;
    }) => {
      const { orderId, initialToken, fallbackPlanName, modalClosedByUser = false, signal } =
        params;

      setVerifyingMessage("Verifying payment status directly with Cashfree...");
      setRetryingOrder(null);
      try {
        const verification = await verifyBillingPaymentWithFreshToken({
          orderId,
          initialToken,
          getToken: (opts) => getTokenRef.current(opts),
          pollForPending: !modalClosedByUser,
          signal,
        });
        await refreshBillingState(undefined, { skipCache: true });
        router.refresh();

        if (verification.verificationStatus === "active") {
          setBanner({
            kind: "success",
            title: `${fallbackPlanName ?? verification.plan} Plan Active`,
            message: verification.message,
          });
        } else if (verification.verificationStatus === "pending") {
          setBanner({
            kind: "pending",
            title: modalClosedByUser
              ? "Checkout Closed — Confirming Status"
              : "Payment Confirmation Pending",
            message: modalClosedByUser
              ? "If you already completed payment inside Cashfree, click Verify Status below. Otherwise your current plan remains unchanged."
              : verification.message,
            orderId,
            ...(fallbackPlanName ? { planName: fallbackPlanName } : {}),
          });
        } else {
          setBanner({
            kind: "error",
            title: "Payment Not Confirmed",
            message: verification.message,
            orderId,
            ...(fallbackPlanName ? { planName: fallbackPlanName } : {}),
          });
        }
      } catch (verifyErr) {
        if (
          signal?.aborted ||
          (verifyErr instanceof Error && verifyErr.name === "AbortError")
        ) {
          return;
        }
        if (verifyErr instanceof BackendApiError && verifyErr.code === "PAYMENT_CANCELLED") {
          setBanner({
            kind: "pending",
            title: "Checkout Cancelled",
            message: verifyErr.message,
          });
        } else if (
          verifyErr instanceof BackendApiError &&
          (verifyErr.status === 401 ||
            verifyErr.code === "TOKEN_EXPIRED" ||
            verifyErr.code === "INVALID_TOKEN" ||
            verifyErr.code === "AUTHENTICATION_REQUIRED")
        ) {
          const returnTarget = `/pricing?order_id=${encodeURIComponent(orderId)}&interval=${billingInterval}`;
          setBanner({
            kind: "pending",
            title: "Sign In to Confirm Payment",
            message:
              "Your sign-in session expired while returning from checkout. If Cashfree completed your payment, sign in again to activate your plan right away without paying again.",
            orderId,
            ...(fallbackPlanName ? { planName: fallbackPlanName } : {}),
            signInUrl: `/sign-in?redirect_url=${encodeURIComponent(returnTarget)}`,
          });
        } else {
          const msg =
            verifyErr instanceof BackendApiError
              ? verifyErr.message
              : "Could not reach the backend verification service. If you completed payment, click Verify Status below — no duplicate charge will happen.";
          setBanner({
            kind: "error",
            title: "Verification Interrupted",
            message: msg,
            orderId,
            ...(fallbackPlanName ? { planName: fallbackPlanName } : {}),
          });
        }
      } finally {
        setVerifyingMessage(null);
      }
    },
    [billingInterval, refreshBillingState, router],
  );

  // Handle redirect returns from Cashfree Hosted Checkout (`return_url` carries `?order_id=...`)
  const returnOrderId = searchParams.get("order_id");
  useEffect(() => {
    if (!returnOrderId || !isLoaded || !isSignedIn) {
      return;
    }
    if (verifiedReturnOrderRef.current === returnOrderId) {
      return;
    }
    verifiedReturnOrderRef.current = returnOrderId;

    const controller = new AbortController();
    let completed = false;

    async function verifyReturnedOrder() {
      try {
        await verifyOrderOnBackend({
          orderId: returnOrderId!,
          signal: controller.signal,
        });
        completed = true;
        if (controller.signal.aborted) return;
        const nextUrl = `/pricing?interval=${billingInterval}`;
        router.replace(nextUrl, { scroll: false });
      } catch {
        // Handled cleanly inside verifyOrderOnBackend unless aborted on unmount
      }
    }

    void verifyReturnedOrder();
    return () => {
      controller.abort();
      if (!completed && verifiedReturnOrderRef.current === returnOrderId) {
        verifiedReturnOrderRef.current = null;
      }
    };
  }, [billingInterval, isLoaded, isSignedIn, returnOrderId, router, verifyOrderOnBackend]);

  const mergedPlans = mergeCatalogPlans(remotePlans);
  const proRemote = remotePlans?.find((p) => p.id === "pro");
  const premiumRemote = remotePlans?.find((p) => p.id === "premium");
  const checkoutAvailability: Record<PaidPlanId, boolean> = {
    pro: Boolean(
      billingInterval === "yearly"
        ? proRemote?.yearlyCheckoutAvailable
        : proRemote?.checkoutAvailable,
    ),
    premium: Boolean(
      billingInterval === "yearly"
        ? premiumRemote?.yearlyCheckoutAvailable
        : premiumRemote?.checkoutAvailable,
    ),
  };
  const anyCheckoutAvailable = Boolean(
    proRemote?.checkoutAvailable ||
      proRemote?.yearlyCheckoutAvailable ||
      premiumRemote?.checkoutAvailable ||
      premiumRemote?.yearlyCheckoutAvailable,
  );

  async function handleSelectPaidPlan(planId: PaidPlanId) {
    setBanner(null);

    if (!clerkConfigured || (isLoaded && !isSignedIn)) {
      router.push(
        `/sign-in?redirect_url=${encodeURIComponent(`/pricing?interval=${billingInterval}`)}`,
      );
      return;
    }

    setActivePlanCheckout(planId);
    setVerifyingMessage(null);

    try {
      const token =
        (await getToken({ skipCache: true }).catch(() => null)) ?? (await getToken());
      if (!token) {
        router.push(
          `/sign-in?redirect_url=${encodeURIComponent(`/pricing?interval=${billingInterval}`)}`,
        );
        return;
      }

      const checkout = await createBillingCheckout(token, planId, billingInterval);
      const result = await openCashfreeModalCheckout({
        environment: checkout.environment,
        paymentSessionId: checkout.paymentSessionId,
        returnUrl: checkout.returnUrl,
      });

      if (result.redirect) {
        setVerifyingMessage("Redirecting to Cashfree secure payment page...");
        return;
      }

      // Always verify against Cashfree via the backend with a fresh session JWT even if
      // the customer closed the modal after finishing UPI/card/netbanking authorization.
      const errMsg = result.error?.message?.trim() || "";
      const isClosedByUser = Boolean(result.error && /close|cancel|abort|dismiss/i.test(errMsg));

      await verifyOrderOnBackend({
        orderId: checkout.orderId,
        initialToken: token,
        fallbackPlanName: checkout.planName,
        modalClosedByUser: isClosedByUser,
      });
    } catch (error) {
      const message =
        error instanceof BackendApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Unable to initiate Cashfree checkout.";
      setBanner({
        kind: "error",
        title: "Checkout Unavailable",
        message,
      });
    } finally {
      setActivePlanCheckout(null);
      setVerifyingMessage(null);
    }
  }

  const currentUserPlan: PlanId | null = billingStatus?.subscription.plan ?? null;
  const hasActivePaidSubscription = Boolean(
    billingStatus &&
      billingStatus.subscription.plan !== "free" &&
      billingStatus.subscription.status === "active",
  );

  return (
    <div className="space-y-6">
      {plansLoaded && !anyCheckoutAvailable && (
        <div className="mx-auto max-w-4xl">
          <div className="flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-50/60 px-4 py-3 text-amber-950 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5 text-xs leading-relaxed sm:text-sm">
              <CreditCard className="mt-0.5 size-4 shrink-0 text-amber-700" />
              <p>
                {plansFetchError ? (
                  <>
                    <strong>Plan availability unreachable:</strong> Please refresh in a moment or
                    check that the backend server is reachable.
                  </>
                ) : (
                  <>
                    <strong>Cashfree Checkout Pending Configuration:</strong> Configure{" "}
                    <code>CASHFREE_CLIENT_ID</code> and <code>CASHFREE_CLIENT_SECRET</code> (Sandbox
                    Mode) on the backend server to activate paid checkout. Free 300-word plans work
                    now.
                  </>
                )}
              </p>
            </div>
            <Link
              href="/humanizer"
              className={buttonVariants({
                variant: "outline",
                size: "sm",
                className: "shrink-0 bg-background",
              })}
            >
              Use Free Editor
            </Link>
          </div>
        </div>
      )}

      {plansLoaded && anyCheckoutAvailable && (
        <div className="mx-auto max-w-4xl">
          <div className="flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary/5 px-4 py-2.5 text-xs leading-relaxed text-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
            <p>
              <strong>
                {billingStatus?.cashfreeEnvironment === "production"
                  ? "Cashfree Secure Checkout"
                  : "Cashfree Sandbox Mode Active"}
                :
              </strong>{" "}
              One-time checkout activates Pro or Premium for 1 calendar month (Monthly) or 12
              calendar months (Yearly) upon server-verified payment settlement, with automatic expiry
              and no automatic recurring charge.
            </p>
          </div>
        </div>
      )}

      {verifyingMessage && (
        <div
          role="status"
          className="mx-auto flex max-w-4xl items-center gap-2.5 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-foreground"
        >
          <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
          <span>{verifyingMessage}</span>
        </div>
      )}

      {banner && (
        <div
          role={banner.kind === "error" ? "alert" : "status"}
          className={`mx-auto flex max-w-4xl flex-col gap-3 rounded-lg border px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between ${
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
              <Link href="/humanizer" className={buttonVariants({ size: "sm" })}>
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

          {banner.kind === "pending" && banner.signInUrl && (
            <div className="flex shrink-0 items-center gap-2">
              <Link href={banner.signInUrl} className={buttonVariants({ size: "sm" })}>
                Sign In to Confirm
              </Link>
            </div>
          )}

          {(banner.kind === "pending" || banner.kind === "error") &&
            !("signInUrl" in banner && banner.signInUrl) &&
            banner.orderId && (
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={retryingOrder !== null || verifyingMessage !== null}
                  onClick={() => {
                    const orderId = banner.orderId!;
                    const planName = banner.planName;
                    setRetryingOrder({ orderId, ...(planName ? { planName } : {}) });
                    void verifyOrderOnBackend({
                      orderId,
                      ...(planName ? { fallbackPlanName: planName } : {}),
                    }).finally(() => setRetryingOrder(null));
                  }}
                  className="gap-1.5 bg-background"
                >
                  <RefreshCw
                    className={`size-3.5 ${retryingOrder ? "animate-spin" : ""}`}
                  />
                  Verify Status
                </Button>
              </div>
            )}
        </div>
      )}

      <PricingCards
        plans={mergedPlans}
        billingInterval={billingInterval}
        onBillingIntervalChange={(next) => {
          setBillingInterval(next);
          setBanner(null);
        }}
        onSelectPaidPlan={handleSelectPaidPlan}
        activeCheckoutPlan={activePlanCheckout}
        checkoutAvailability={checkoutAvailability}
        currentUserPlan={currentUserPlan}
        hasActivePaidSubscription={hasActivePaidSubscription}
        plansLoaded={plansLoaded}
      />
    </div>
  );
}
