import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, currentUser } from "@clerk/nextjs/server";
import {
  AlertTriangle,
  FileText,
  Gauge,
  Mail,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { DashboardAccountActions } from "@/components/dashboard/dashboard-account-actions";
import { SubscriptionManagementCard } from "@/components/dashboard/subscription-management-card";
import { HistoryBrowser } from "@/components/history/history-browser";
import { BackendStatusCard } from "@/components/status/backend-status-card";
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
  fetchVerifiedSession,
} from "@/lib/api-client";
import { isClerkServerConfigured } from "@/lib/clerk-config";
import { COMMERCIAL_PLANS, FREE_PLAN } from "@/lib/plans";
import type { BillingStatusDto, DashboardDataDto } from "@/types/api";

function resolvePlanSummary(planId: string) {
  return COMMERCIAL_PLANS.find((plan) => plan.id === planId) ?? FREE_PLAN;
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
  let jwtVerified = false;
  let backendSyncError: string | null = null;

  try {
    const token = await authState.getToken();
    if (!token) {
      backendSyncError = "Unable to acquire a valid session token for backend verification.";
    } else {
      try {
        const [dash, billing] = await Promise.all([
          fetchAuthenticatedDashboard(token),
          fetchBillingStatus(token).catch(() => null),
        ]);
        dashboardData = dash;
        billingStatus = billing;
        jwtVerified = true;
      } catch (dashboardError) {
        if (
          dashboardError instanceof BackendApiError &&
          dashboardError.code === "DATABASE_UNAVAILABLE"
        ) {
          const sessionInfo = await fetchVerifiedSession(token).catch(() => null);
          jwtVerified = Boolean(sessionInfo?.verified);
        }
        throw dashboardError;
      }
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

  const wordAllowanceLimit =
    dashboardData?.user.wordLimit ??
    (dashboardData?.user.plan === "free"
      ? dashboardData.user.freeWordLimit
      : dashboardData?.subscription.monthlyWordLimit || activePlan.wordLimit);

  const remainingWords = dashboardData?.user.remainingWords ?? null;
  const wordsUsed = dashboardData?.user.wordsUsed ?? dashboardData?.usage.totalWordsUsed ?? 0;
  const usagePercent =
    dashboardData?.user.usagePercentage ??
    (dashboardData && wordAllowanceLimit > 0
      ? Math.min(100, Math.round((wordsUsed / wordAllowanceLimit) * 100))
      : 0);

  return (
    <div className="flex flex-col gap-6">
      {/* Top Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <Badge variant="outline">Protected Workspace</Badge>
            {jwtVerified && (
              <Badge variant="secondary">Backend JWT Verified</Badge>
            )}
            {dashboardData && (
              <Badge variant="secondary">Database Account Sync: Connected</Badge>
            )}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Welcome back, {displayName}
          </h1>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Mail className="size-3.5" />
            <span>{displayEmail}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <DashboardAccountActions />
          <Link
            href="/humanizer"
            className={buttonVariants({ className: "gap-2" })}
          >
            <Sparkles className="size-4" />
            Open Humanizer
          </Link>
        </div>
      </div>

      {/* Honest Backend / MongoDB Sync Banner if DB/API Unavailable */}
      {backendSyncError && (
        <Card className="border-amber-500/30 bg-amber-50/70 shadow-none">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-amber-950">
              <AlertTriangle className="size-4 text-amber-700" />
              Database Account Sync Unavailable
            </CardTitle>
            <CardDescription className="text-amber-900">
              {backendSyncError}. Verify MongoDB Atlas connectivity and backend Clerk keys to
              load persistent credit balances and history.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {/* Account Overview Metrics */}
      <div className="grid gap-5 md:grid-cols-3">
        <Card className="border-border/80 shadow-xs">
          <CardHeader>
            <CardDescription>Current Subscription Plan</CardDescription>
            <CardTitle className="text-xl">{activePlan.name}</CardTitle>
            <CardAction>
              <Badge variant="secondary" className="capitalize">
                {dashboardData?.subscription.status ?? "Active"}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            <p className="flex items-center gap-1.5">
              <UserCheck className="size-3.5 text-indigo-600" />
              <span>
                Allowance:{" "}
                <strong className="text-foreground">{activePlan.quotaLabel}</strong>
              </span>
            </p>
            {dashboardData?.subscription.currentPeriodEnd ? (
              <p>
                {dashboardData.subscription.cancelAtCycleEnd
                  ? "Access ends:"
                  : "Next billing date:"}{" "}
                <strong className="text-foreground">
                  {new Date(dashboardData.subscription.currentPeriodEnd).toLocaleDateString()}
                </strong>
              </p>
            ) : (
              <p>{activePlan.billingLabel}</p>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader>
            <CardDescription>Remaining Word Allowance</CardDescription>
            <CardTitle className="text-xl tabular-nums">
              {remainingWords !== null
                ? `${remainingWords.toLocaleString()} words`
                : "Unavailable"}
            </CardTitle>
            <CardAction>
              <Badge variant="outline" className="tabular-nums">
                {dashboardData ? `${usagePercent}% used` : <Gauge className="size-4 text-muted-foreground" />}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-2.5">
            <Progress value={usagePercent} aria-label="Word allowance usage percentage" />
            <p className="text-xs text-muted-foreground tabular-nums">
              {dashboardData
                ? `${wordsUsed.toLocaleString()} / ${wordAllowanceLimit.toLocaleString()} words used (${usagePercent}%)`
                : "Connect MongoDB Atlas to sync live credit balance"}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader>
            <CardDescription>Account &amp; Usage Summary</CardDescription>
            <CardTitle className="text-xl tabular-nums">
              {dashboardData
                ? `${wordsUsed.toLocaleString()} words used`
                : "Unavailable"}
            </CardTitle>
            <CardAction>
              <FileText className="size-4 text-muted-foreground" />
            </CardAction>
          </CardHeader>
          <CardContent className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            {dashboardData ? (
              <>
                <p>
                  Requests:{" "}
                  <strong className="text-foreground tabular-nums">
                    {dashboardData.usage.requestCount}
                  </strong>{" "}
                  · Window:{" "}
                  <strong className="capitalize text-foreground">
                    {dashboardData.usage.billingPeriod}
                  </strong>
                </p>
                <p>
                  Account created:{" "}
                  <span className="text-foreground">
                    {new Date(dashboardData.user.createdAt).toLocaleDateString()}
                  </span>
                </p>
              </>
            ) : (
              <p>Usage metrics will populate once the backend database is connected.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* History & Upgrade Section */}
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <HistoryBrowser
            title="Recent Humanization History"
            description="Persisted revisions scoped to your authenticated account — click Inspect to compare original and rewritten text"
            items={dashboardData?.history ?? []}
            emptyDescription="Your saved rewrites will appear here once you rewrite your first passage in the Humanizer Editor."
            emptyAction={
              <Link
                href="/humanizer"
                className={buttonVariants({
                  variant: "outline",
                  size: "sm",
                })}
              >
                Open Humanizer Editor
              </Link>
            }
          />
        </div>

        <div className="lg:col-span-2">
          <SubscriptionManagementCard
            subscription={billingStatus?.subscription ?? dashboardData?.subscription ?? null}
            payments={billingStatus?.payments ?? []}
            paymentsConfigured={billingStatus?.paymentsConfigured ?? false}
          />
        </div>
      </div>

      {/* Preserved Phase 1 Backend Connectivity Monitor */}
      <section aria-labelledby="system-health-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="system-health-heading" className="text-sm font-medium text-muted-foreground">
            Platform &amp; Backend API Status
          </h2>
        </div>
        <BackendStatusCard />
      </section>
    </div>
  );
}
