import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, currentUser } from "@clerk/nextjs/server";
import { AlertTriangle, Feather } from "lucide-react";
import { BrandSymbol } from "@/components/brand/brand-mark";
import { DashboardAccountActions } from "@/components/dashboard/dashboard-account-actions";
import { SubscriptionManagementCard } from "@/components/dashboard/subscription-management-card";
import { HistoryBrowser } from "@/components/history/history-browser";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  BackendApiError,
  fetchAuthenticatedDashboard,
  fetchBillingStatus,
} from "@/lib/api-client";
import { isClerkServerConfigured } from "@/lib/clerk-config";
import { COMMERCIAL_PLANS, FREE_PLAN } from "@/lib/plans";
import type { BillingStatusDto, DashboardDataDto } from "@/types/api";

function resolvePlanSummary(planId: string) {
  return COMMERCIAL_PLANS.find((plan) => plan.id === planId) ?? FREE_PLAN;
}

function formatUtcDateShort(isoString: string | null | undefined): string {
  if (!isoString) return "—";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return "Unavailable";
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export async function AuthenticatedDashboard() {
  if (!isClerkServerConfigured()) {
    redirect("/sign-in?redirect_url=/dashboard");
  }

  const authState = await auth();
  if (!authState.userId) {
    redirect("/sign-in?redirect_url=/dashboard");
  }

  const clerkUser = await currentUser();
  if (!clerkUser) {
    redirect("/sign-in?redirect_url=/dashboard");
  }

  const clerkEmail =
    clerkUser.emailAddresses.find(
      (entry) => entry.id === clerkUser.primaryEmailAddressId,
    )?.emailAddress ??
    clerkUser.emailAddresses[0]?.emailAddress ??
    "No email on file";

  const clerkName =
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ").trim() ||
    clerkUser.username ||
    "Humanize AI User";

  let dashboardData: DashboardDataDto | null = null;
  let billingStatus: BillingStatusDto | null = null;
  let backendSyncError: string | null = null;

  try {
    const token = await authState.getToken();
    if (!token) {
      backendSyncError = "Unable to acquire a valid session token for account verification.";
    } else {
      const [dash, billing] = await Promise.all([
        fetchAuthenticatedDashboard(token),
        fetchBillingStatus(token).catch(() => null),
      ]);
      dashboardData = dash;
      billingStatus = billing;
    }
  } catch (error) {
    if (error instanceof BackendApiError) {
      backendSyncError = `${error.message} (${error.code})`;
    } else {
      backendSyncError = "Unable to connect to the backend account service.";
    }
  }

  const displayName = dashboardData?.user.name ?? clerkName;
  const displayEmail = dashboardData?.user.email ?? clerkEmail;
  const activePlan = resolvePlanSummary(dashboardData?.user.plan ?? "free");
  const activeSub = billingStatus?.subscription ?? dashboardData?.subscription ?? null;
  const latestPayment = billingStatus?.payments[0] ?? null;

  const wordAllowanceLimit =
    dashboardData?.user.wordLimit ??
    (dashboardData?.user.plan === "free"
      ? dashboardData.user.freeWordLimit
      : activeSub?.monthlyWordLimit || activePlan.wordLimit);

  const remainingWords = dashboardData?.user.remainingWords ?? null;
  const wordsUsed = dashboardData?.user.wordsUsed ?? dashboardData?.usage.totalWordsUsed ?? 0;
  const usagePercent =
    dashboardData?.user.usagePercentage ??
    (dashboardData && wordAllowanceLimit > 0
      ? Math.min(100, Math.round((wordsUsed / wordAllowanceLimit) * 100))
      : 0);

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-border pb-5 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <BrandSymbol className="size-8" />
          <div>
            <h1 className="font-serif text-2xl font-semibold tracking-tight text-foreground">
              {displayName}
            </h1>
            <p className="mt-0.5 text-sm text-muted-foreground">{displayEmail}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <DashboardAccountActions />
          <Link
            href="/humanizer"
            className={buttonVariants({ size: "sm", className: "gap-1.5" })}
          >
            <Feather className="size-3.5" />
            Open Humanizer
          </Link>
        </div>
      </div>

      {/* Sync Banner when DB/API Unavailable */}
      {backendSyncError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-50/70 px-4 py-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" />
          <div>
            <p className="font-medium text-amber-950">Account Sync Unavailable</p>
            <p className="mt-0.5 text-xs text-amber-900">
              {backendSyncError}. Please try refreshing in a moment.
            </p>
          </div>
        </div>
      )}

      {/* Account Overview Metrics */}
      <div className="grid gap-5 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardDescription>Current Plan</CardDescription>
            <CardTitle className="text-xl">{activePlan.name}</CardTitle>
            <CardAction>
              <Badge variant="secondary" className="capitalize">
                {activeSub?.status ?? "Active"}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            <p>
              Allowance:{" "}
              <strong className="font-medium text-foreground">{activePlan.quotaLabel}</strong>
            </p>
            <p>
              Payment Status:{" "}
              <strong className="font-medium capitalize text-foreground">
                {latestPayment ? latestPayment.status : activePlan.id === "free" ? "No charge" : "Verified"}
              </strong>
              {latestPayment && (
                <>
                  {" "}
                  &middot; Last Payment:{" "}
                  <strong className="font-medium text-foreground">
                    {formatUtcDateShort(latestPayment.paidAt ?? latestPayment.createdAt)}
                  </strong>
                </>
              )}
            </p>
            {activePlan.id !== "free" && activeSub ? (
              <p>
                Started:{" "}
                <strong className="font-medium text-foreground">
                  {formatUtcDateShort(activeSub.currentPeriodStart)}
                </strong>{" "}
                &middot; Expires:{" "}
                <strong className="font-medium text-foreground">
                  {formatUtcDateShort(activeSub.currentPeriodEnd)}
                </strong>
              </p>
            ) : (
              <p>{activePlan.billingLabel}</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardDescription>Word Balance</CardDescription>
            <CardTitle className="text-xl tabular-nums">
              {remainingWords !== null
                ? `${remainingWords.toLocaleString()} words remaining`
                : "Unavailable"}
            </CardTitle>
            <CardAction>
              {dashboardData && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {usagePercent}% used
                </span>
              )}
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Progress value={usagePercent} aria-label="Word allowance usage percentage" />
            <p className="text-xs text-muted-foreground tabular-nums">
              {dashboardData
                ? `${wordsUsed.toLocaleString()} / ${wordAllowanceLimit.toLocaleString()} words used · ${dashboardData.usage.requestCount} requests`
                : "Unavailable until account sync finishes"}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* History & Subscription */}
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <HistoryBrowser
            title="Recent Rewrites"
            description="Click any entry to compare original and rewritten text."
            items={dashboardData?.history ?? []}
            emptyDescription="Your saved rewrites will appear here once you rewrite text in the Humanizer."
            emptyAction={
              <Link
                href="/humanizer"
                className={buttonVariants({
                  variant: "outline",
                  size: "sm",
                })}
              >
                Open Humanizer
              </Link>
            }
          />
        </div>

        <div className="lg:col-span-2">
          <SubscriptionManagementCard
            subscription={activeSub}
            payments={billingStatus?.payments ?? []}
            paymentsConfigured={billingStatus?.paymentsConfigured ?? false}
            cashfreeEnvironment={billingStatus?.cashfreeEnvironment ?? "sandbox"}
            isAdmin={Boolean(dashboardData?.user.isAdmin)}
          />
        </div>
      </div>
    </div>
  );
}
