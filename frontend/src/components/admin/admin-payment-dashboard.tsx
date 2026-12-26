"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  FileClock,
  IndianRupee,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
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
  fetchAdminAuditLogs,
  fetchAdminOverview,
  fetchAdminSubscriptionDetail,
  fetchAdminSubscriptions,
  fetchAdminTransactionDetail,
  fetchAdminTransactions,
  reconcileAdminTransaction,
  revokeAdminSubscription,
  triggerAdminExpirySweep,
} from "@/lib/api-client";
import { formatRupeesAmountOnly } from "@/lib/plans";
import { cn } from "@/lib/utils";
import type {
  AdminPaymentOverviewDto,
  AdminSubscriptionDetailDto,
  AdminSubscriptionItemDto,
  AdminSubscriptionListDto,
  AdminTransactionDetailDto,
  AdminTransactionItemDto,
  AdminTransactionListDto,
  PaymentAuditLogDto,
  PaymentRecordStatus,
} from "@/types/api";

type AdminTab = "transactions" | "subscriptions" | "audit";
type TxFilter = "all" | PaymentRecordStatus;
type SubFilter = "all" | "paid" | "active" | "expired" | "cancelled" | "free";

function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return `${parsed.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

function statusTone(status: PaymentRecordStatus): string {
  if (status === "captured") {
    return "border-emerald-600/30 bg-emerald-50 text-emerald-900";
  }
  if (status === "failed") {
    return "border-destructive/35 bg-destructive/10 text-destructive";
  }
  if (status === "refunded") {
    return "border-slate-500/35 bg-slate-100 text-slate-900";
  }
  return "border-amber-500/40 bg-amber-50 text-amber-950";
}

function subStatusTone(status: string): string {
  if (status === "active") {
    return "border-emerald-600/30 bg-emerald-50 text-emerald-900";
  }
  if (status === "expired" || status === "cancelled") {
    return "border-destructive/35 bg-destructive/10 text-destructive";
  }
  return "border-amber-500/40 bg-amber-50 text-amber-950";
}

export function AdminPaymentDashboard() {
  const { isLoaded, isSignedIn, getToken } = useAuth();

  const [activeTab, setActiveTab] = useState<AdminTab>("transactions");
  const [txFilter, setTxFilter] = useState<TxFilter>("all");
  const [txSearchInput, setTxSearchInput] = useState("");
  const [txAppliedSearch, setTxAppliedSearch] = useState("");
  const [txPage, setTxPage] = useState(1);

  const [subFilter, setSubFilter] = useState<SubFilter>("paid");
  const [subSearchInput, setSubSearchInput] = useState("");
  const [subAppliedSearch, setSubAppliedSearch] = useState("");
  const [subPage, setSubPage] = useState(1);

  const [auditPage, setAuditPage] = useState(1);

  const [overview, setOverview] = useState<AdminPaymentOverviewDto | null>(null);
  const [txList, setTxList] = useState<AdminTransactionListDto | null>(null);
  const [subList, setSubList] = useState<AdminSubscriptionListDto | null>(null);
  const [auditLogs, setAuditLogs] = useState<PaymentAuditLogDto[]>([]);
  const [auditTotalPages, setAuditTotalPages] = useState(1);

  const [loading, setLoading] = useState(true);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const [detailModal, setDetailModal] = useState<AdminTransactionDetailDto | null>(null);
  const [subDetailModal, setSubDetailModal] = useState<AdminSubscriptionDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [revokeUserId, setRevokeUserId] = useState<string | null>(null);
  const [revokeEmailLabel, setRevokeEmailLabel] = useState("");
  const [revokeReason, setRevokeReason] = useState("");
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const loadAdminData = useCallback(
    async (signal?: AbortSignal) => {
      if (!isLoaded || !isSignedIn) return;

      try {
        const token = await getToken();
        if (signal?.aborted) return;

        if (!token) {
          setForbiddenMessage("Please sign in again to verify administrator privileges.");
          setLoading(false);
          return;
        }

        const [ovRes, txRes, subRes, logRes] = await Promise.all([
          fetchAdminOverview(token, signal),
          fetchAdminTransactions(
            token,
            {
              status: txFilter,
              search: txAppliedSearch,
              page: txPage,
              limit: 20,
            },
            signal,
          ),
          fetchAdminSubscriptions(
            token,
            {
              status: subFilter,
              search: subAppliedSearch,
              page: subPage,
              limit: 20,
            },
            signal,
          ),
          fetchAdminAuditLogs(token, auditPage, 25, signal),
        ]);
        if (signal?.aborted) return;

        setErrorBanner(null);
        setForbiddenMessage(null);
        setOverview(ovRes);
        setTxList(txRes);
        setSubList(subRes);
        setAuditLogs(logRes.items);
        setAuditTotalPages(logRes.pagination.totalPages);
      } catch (error) {
        if (signal?.aborted) return;
        if (error instanceof BackendApiError && (error.status === 403 || error.status === 401)) {
          setForbiddenMessage(error.message);
        } else {
          setErrorBanner(
            error instanceof BackendApiError
              ? error.message
              : "Unable to load payment administration data.",
          );
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [
      auditPage,
      getToken,
      isLoaded,
      isSignedIn,
      subAppliedSearch,
      subFilter,
      subPage,
      txAppliedSearch,
      txFilter,
      txPage,
    ],
  );

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const controller = new AbortController();

    async function syncAdminDashboard() {
      await loadAdminData(controller.signal);
    }

    void syncAdminDashboard();
    return () => controller.abort();
  }, [isLoaded, isSignedIn, loadAdminData]);

  async function handleInspectTransaction(tx: AdminTransactionItemDto) {
    setDetailLoading(true);
    setErrorBanner(null);
    try {
      const token = await getToken();
      if (!token) return;
      const detail = await fetchAdminTransactionDetail(token, tx.id);
      setDetailModal(detail);
    } catch (error) {
      setErrorBanner(
        error instanceof BackendApiError ? error.message : "Failed to load transaction details.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleInspectSubscription(sub: AdminSubscriptionItemDto) {
    setDetailLoading(true);
    setErrorBanner(null);
    try {
      const token = await getToken();
      if (!token) return;
      const detail = await fetchAdminSubscriptionDetail(token, sub.userId);
      setSubDetailModal(detail);
    } catch (error) {
      setErrorBanner(
        error instanceof BackendApiError ? error.message : "Failed to load subscription details.",
      );
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleReconcile(transactionId: string) {
    if (busyActionId) return;
    setBusyActionId(transactionId);
    setErrorBanner(null);
    setSuccessBanner(null);

    try {
      const token = await getToken();
      if (!token) {
        setErrorBanner("Session expired. Sign in again.");
        return;
      }

      const result = await reconcileAdminTransaction(token, transactionId);
      setSuccessBanner(
        `Reconciled transaction against Cashfree (${result.reconciliation.gatewayStatus ?? "checked"}): status is ${result.reconciliation.updatedStatus}.`,
      );
      if (detailModal?.transaction.id === transactionId) {
        setDetailModal(result);
      }
      await loadAdminData();
    } catch (error) {
      setErrorBanner(
        error instanceof BackendApiError
          ? error.message
          : "Unable to reconcile transaction with Cashfree.",
      );
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleConfirmRevoke() {
    if (!revokeUserId || busyActionId) return;
    if (revokeReason.trim().length < 5) {
      setErrorBanner("Please enter a revocation reason of at least 5 characters.");
      return;
    }

    setBusyActionId(revokeUserId);
    setErrorBanner(null);
    setSuccessBanner(null);

    try {
      const token = await getToken();
      if (!token) {
        setErrorBanner("Session expired. Sign in again.");
        return;
      }

      const res = await revokeAdminSubscription(token, revokeUserId, revokeReason);
      setSuccessBanner(
        `Revoked paid subscription for ${res.subscription.customerEmail}; reverted to Free tier and logged in audit history.`,
      );
      setRevokeUserId(null);
      setRevokeReason("");
      if (subDetailModal?.subscription.userId === revokeUserId) {
        setSubDetailModal(null);
      }
      await loadAdminData();
    } catch (error) {
      setErrorBanner(
        error instanceof BackendApiError ? error.message : "Failed to revoke subscription.",
      );
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleExpirySweep() {
    if (busyActionId) return;
    setBusyActionId("sweep");
    setErrorBanner(null);
    setSuccessBanner(null);

    try {
      const token = await getToken();
      if (!token) return;
      const res = await triggerAdminExpirySweep(token);
      setSuccessBanner(
        `Expiry check completed: scanned ${res.scannedCount} due subscriptions, transitioned ${res.expiredCount} to Free.`,
      );
      await loadAdminData();
    } catch (error) {
      setErrorBanner(
        error instanceof BackendApiError ? error.message : "Failed to run expiry check.",
      );
    } finally {
      setBusyActionId(null);
    }
  }

  if (!isLoaded || (isSignedIn && loading && !overview && !forbiddenMessage)) {
    return (
      <div className="flex min-h-[320px] items-center justify-center">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-primary" />
          Verifying administrator access...
        </div>
      </div>
    );
  }

  if (!isSignedIn || forbiddenMessage) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="size-4 text-destructive" />
            Administrator Access Required
          </CardTitle>
          <CardDescription>
            {forbiddenMessage ??
              "Sign in with an allowlisted administrator account to inspect Cashfree payments and subscriptions."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          {!isSignedIn ? (
            <Link href="/sign-in?redirect_url=/admin" className={buttonVariants({ size: "sm" })}>
              Sign In
            </Link>
          ) : null}
          <Link href="/dashboard" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Return to Dashboard
          </Link>
        </CardContent>
      </Card>
    );
  }

  const txItems = txList?.items ?? [];
  const txCounts = txList?.counts ?? { all: 0, captured: 0, pending: 0, failed: 0, refunded: 0 };
  const subItems = subList?.items ?? [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <ShieldCheck className="size-5 text-primary" />
            <h1 className="font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Cashfree Payment Administration
            </h1>
            <Badge variant="outline" className="uppercase">
              {overview?.cashfreeEnvironment === "production" ? "Production Mode" : "Sandbox Mode"}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Monitor verified orders, webhook payment settlements, active subscriptions, and audit
            trails. Paid access only activates through verified Cashfree payment confirmation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyActionId !== null}
            onClick={() => void handleExpirySweep()}
            className="gap-1.5"
          >
            <Clock className="size-3.5" />
            Run Expiry Check
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoading(true);
              setErrorBanner(null);
              void loadAdminData();
            }}
            disabled={loading}
            className="gap-1.5"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Link href="/dashboard" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Customer View
          </Link>
        </div>
      </div>

      {/* Banners */}
      {successBanner && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-emerald-500/35 bg-emerald-50/75 px-4 py-3 text-xs text-emerald-950"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-700" />
          <span>{successBanner}</span>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/35 bg-destructive/5 px-4 py-3 text-xs text-foreground"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* Overview Metric Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Total Revenue</span>
              <IndianRupee className="size-4 text-primary" />
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {formatRupeesAmountOnly(overview?.totalRevenuePaise ?? 0, "INR")}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            Net {formatRupeesAmountOnly(overview?.netRevenuePaise ?? 0, "INR")} &middot; Refunded{" "}
            {formatRupeesAmountOnly(overview?.totalRefundedPaise ?? 0, "INR")}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Successful Payments</span>
              <CreditCard className="size-4 text-emerald-700" />
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview?.totalSuccessfulPayments ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            {overview?.successfulTransactions ?? 0} captured &middot;{" "}
            {overview?.refundedTransactions ?? 0} refunded
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Failed &amp; Pending</span>
              <AlertCircle className="size-4 text-amber-700" />
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {(overview?.failedTransactions ?? 0) + (overview?.pendingTransactions ?? 0)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            {overview?.failedTransactions ?? 0} failed &middot;{" "}
            {overview?.pendingTransactions ?? 0} pending/created
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center justify-between">
              <span>Paid Subscriptions</span>
              <Users className="size-4 text-primary" />
            </CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview?.activePaidSubscriptions ?? 0} Active
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            {overview?.proCustomerCount ?? 0} Pro &middot;{" "}
            {overview?.premiumCustomerCount ?? 0} Premium &middot;{" "}
            {overview?.expiredSubscriptions ?? 0} expired
          </CardContent>
        </Card>
      </div>

      {/* Main Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("transactions")}
            className={cn(
              "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === "transactions"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Transactions ({txCounts.all})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("subscriptions")}
            className={cn(
              "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === "subscriptions"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Subscriptions
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === "audit"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <FileClock className="size-3.5" />
            Audit History
          </button>
        </div>

        {activeTab === "transactions" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setTxPage(1);
              setTxAppliedSearch(txSearchInput.trim());
            }}
            className="flex w-full max-w-sm items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
              <input
                type="search"
                value={txSearchInput}
                onChange={(e) => setTxSearchInput(e.target.value)}
                placeholder="Search email, cf_hai order_id, payment_id..."
                className="h-8 w-full rounded-md border border-border bg-background pr-3 pl-8 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <Button type="submit" variant="outline" size="sm" className="h-8 text-xs">
              Search
            </Button>
          </form>
        )}

        {activeTab === "subscriptions" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSubPage(1);
              setSubAppliedSearch(subSearchInput.trim());
            }}
            className="flex w-full max-w-sm items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
              <input
                type="search"
                value={subSearchInput}
                onChange={(e) => setSubSearchInput(e.target.value)}
                placeholder="Search customer email or payment ref..."
                className="h-8 w-full rounded-md border border-border bg-background pr-3 pl-8 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <Button type="submit" variant="outline" size="sm" className="h-8 text-xs">
              Search
            </Button>
          </form>
        )}
      </div>

      {/* TRANSACTIONS TAB */}
      {activeTab === "transactions" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "all", label: `All (${txCounts.all})` },
                { id: "captured", label: `Captured (${txCounts.captured})` },
                { id: "pending", label: `Pending (${txCounts.pending})` },
                { id: "failed", label: `Failed (${txCounts.failed})` },
                { id: "refunded", label: `Refunded (${txCounts.refunded})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setTxFilter(pill.id);
                  setTxPage(1);
                }}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  txFilter === pill.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <Card>
            <CardContent className="pt-4">
              {txItems.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No payment transactions found for the current filter.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Customer</th>
                        <th className="py-2 pr-3 font-medium">Plan</th>
                        <th className="py-2 pr-3 font-medium">Amount</th>
                        <th className="py-2 pr-3 font-medium">Cashfree Order / Payment ID</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 pr-3 font-medium">Timestamp (UTC)</th>
                        <th className="py-2 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {txItems.map((tx) => (
                        <tr key={tx.id} className="hover:bg-muted/20">
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-foreground">{tx.customerEmail}</p>
                            <p className="text-[11px] text-muted-foreground">{tx.customerName}</p>
                          </td>
                          <td className="py-2.5 pr-3 capitalize">
                            <span className="font-medium text-foreground">{tx.plan}</span>{" "}
                            <span className="text-muted-foreground">({tx.billingInterval})</span>
                          </td>
                          <td className="py-2.5 pr-3 font-semibold tabular-nums text-foreground">
                            {formatRupeesAmountOnly(tx.amountPaise, tx.currency)}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px]">
                            <p className="text-foreground">{tx.cashfreeOrderId ?? "—"}</p>
                            <p className="text-muted-foreground">{tx.cashfreePaymentId ?? "—"}</p>
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="flex flex-col items-start gap-1">
                              <Badge
                                variant="outline"
                                className={cn("text-[10px] capitalize", statusTone(tx.status))}
                              >
                                {tx.status}
                              </Badge>
                              {tx.refundStatus !== "none" && (
                                <span className="text-[10px] capitalize text-muted-foreground">
                                  Refund: {tx.refundStatus}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground tabular-nums">
                            {formatUtcTimestamp(tx.paidAt ?? tx.createdAt)}
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={detailLoading}
                                onClick={() => void handleInspectTransaction(tx)}
                                className="h-7 gap-1 px-2 text-[11px]"
                              >
                                <Eye className="size-3" />
                                View
                              </Button>
                              {tx.cashfreeOrderId && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={busyActionId === tx.id}
                                  onClick={() => void handleReconcile(tx.id)}
                                  className="h-7 gap-1 px-2 text-[11px]"
                                >
                                  <RefreshCw
                                    className={cn(
                                      "size-3",
                                      busyActionId === tx.id && "animate-spin",
                                    )}
                                  />
                                  Reconcile
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {txList && txList.pagination.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                  <span>
                    Page {txList.pagination.page} of {txList.pagination.totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={txPage <= 1}
                      onClick={() => setTxPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={txPage >= txList.pagination.totalPages}
                      onClick={() => setTxPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* SUBSCRIPTIONS TAB */}
      {activeTab === "subscriptions" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "paid", label: "Paid Plans" },
                { id: "active", label: "Active" },
                { id: "expired", label: "Expired" },
                { id: "cancelled", label: "Cancelled" },
                { id: "free", label: "Free" },
                { id: "all", label: "All Accounts" },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setSubFilter(pill.id);
                  setSubPage(1);
                }}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  subFilter === pill.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <Card>
            <CardContent className="pt-4">
              {subItems.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No subscriptions found for the current filter.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Customer</th>
                        <th className="py-2 pr-3 font-medium">Plan &amp; Interval</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 pr-3 font-medium">Start &rarr; Expiry (UTC)</th>
                        <th className="py-2 pr-3 font-medium">Cashfree Ref</th>
                        <th className="py-2 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {subItems.map((sub) => (
                        <tr key={sub.id} className="hover:bg-muted/20">
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-foreground">{sub.customerEmail}</p>
                            <p className="text-[11px] text-muted-foreground">{sub.customerName}</p>
                          </td>
                          <td className="py-2.5 pr-3 capitalize">
                            <p className="font-medium text-foreground">
                              {sub.plan}
                              {sub.billingInterval ? ` (${sub.billingInterval})` : ""}
                            </p>
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              {sub.plan === "free"
                                ? "300 lifetime words"
                                : `${sub.monthlyWordLimit.toLocaleString()} words/mo`}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge
                              variant="outline"
                              className={cn("text-[10px] capitalize", subStatusTone(sub.status))}
                            >
                              {sub.status}
                            </Badge>
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] text-muted-foreground tabular-nums">
                            <p>Start: {formatUtcTimestamp(sub.currentPeriodStart)}</p>
                            <p>Expiry: {formatUtcTimestamp(sub.currentPeriodEnd)}</p>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px]">
                            <p className="text-foreground">{sub.lastPaymentId ?? "—"}</p>
                            <p className="text-muted-foreground">{sub.lastOrderId ?? "—"}</p>
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={detailLoading}
                                onClick={() => void handleInspectSubscription(sub)}
                                className="h-7 gap-1 px-2 text-[11px]"
                              >
                                <Eye className="size-3" />
                                History
                              </Button>
                              {sub.plan !== "free" ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setRevokeUserId(sub.userId);
                                    setRevokeEmailLabel(sub.customerEmail);
                                    setRevokeReason("");
                                  }}
                                  className="h-7 gap-1 border-destructive/40 px-2 text-[11px] text-destructive hover:bg-destructive/10"
                                >
                                  <Ban className="size-3" />
                                  Revoke Plan
                                </Button>
                              ) : (
                                <span className="px-1 text-[11px] text-muted-foreground">
                                  Free
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {subList && subList.pagination.totalPages > 1 && (
                <div className="mt-4 flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                  <span>
                    Page {subList.pagination.page} of {subList.pagination.totalPages}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={subPage <= 1}
                      onClick={() => setSubPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={subPage >= subList.pagination.totalPages}
                      onClick={() => setSubPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* AUDIT TAB */}
      {activeTab === "audit" && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Subscription &amp; Payment Audit Log</CardTitle>
            <CardDescription>
              Immutable trail of orders created, gateway verifications, webhook events, refunds,
              renewals, expirations, and admin actions.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {auditLogs.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                No payment audit logs recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Timestamp (UTC)</th>
                      <th className="py-2 pr-3 font-medium">Action</th>
                      <th className="py-2 pr-3 font-medium">Actor</th>
                      <th className="py-2 pr-3 font-medium">Plan &amp; Amount</th>
                      <th className="py-2 pr-3 font-medium">Order / Payment ID</th>
                      <th className="py-2 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatUtcTimestamp(log.createdAt)}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge variant="outline" className="text-[10px] capitalize">
                            {log.action.replace(/_/g, " ")}
                          </Badge>
                        </td>
                        <td className="py-2 pr-3">
                          <span className="font-medium text-foreground">
                            {log.actorEmail ?? log.actorClerkUserId}
                          </span>{" "}
                          <span className="text-muted-foreground">({log.actorRole})</span>
                        </td>
                        <td className="py-2 pr-3 capitalize tabular-nums">
                          {log.plan}
                          {log.billingInterval ? ` (${log.billingInterval})` : ""}
                          {log.amountPaise > 0
                            ? ` · ${formatRupeesAmountOnly(log.amountPaise, "INR")}`
                            : ""}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-muted-foreground">
                          {log.cashfreePaymentId ?? log.cashfreeOrderId ?? "—"}
                        </td>
                        <td className="py-2 text-muted-foreground">{log.reason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {auditTotalPages > 1 && (
              <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
                <span>
                  Page {auditPage} of {auditTotalPages}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={auditPage >= auditTotalPages}
                    onClick={() => setAuditPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Transaction Detail Modal */}
      {detailModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Transaction details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-background p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <p className="text-sm font-semibold text-foreground">
                  Transaction Detail &middot; {detailModal.transaction.customerEmail}
                </p>
                <p className="font-mono text-xs text-muted-foreground">
                  {detailModal.transaction.cashfreeOrderId ?? detailModal.transaction.id}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close transaction detail modal"
                onClick={() => setDetailModal(null)}
              >
                <X className="size-4" />
              </Button>
            </div>

            <div className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
              <div className="space-y-1 rounded-md border border-border p-3">
                <p className="font-medium text-foreground">Cashfree Metadata</p>
                <p>Status: <strong className="capitalize">{detailModal.transaction.status}</strong></p>
                <p>Gateway Status: {detailModal.transaction.rawGatewayStatus ?? "—"}</p>
                <p>Order ID: <span className="font-mono">{detailModal.transaction.cashfreeOrderId ?? "—"}</span></p>
                <p>CF Order ID: <span className="font-mono">{detailModal.transaction.cashfreeCfOrderId ?? "—"}</span></p>
                <p>Payment ID: <span className="font-mono">{detailModal.transaction.cashfreePaymentId ?? "—"}</span></p>
                <p>Verified: {detailModal.transaction.signatureVerified ? "Yes" : "No"}</p>
                <p>Applied: {detailModal.transaction.activationApplied ? "Yes" : "No"}</p>
              </div>

              <div className="space-y-1 rounded-md border border-border p-3">
                <p className="font-medium text-foreground">Plan &amp; Refund State</p>
                <p className="capitalize">
                  Plan: <strong>{detailModal.transaction.plan}</strong> (
                  {detailModal.transaction.billingInterval})
                </p>
                <p>
                  Amount:{" "}
                  <strong>
                    {formatRupeesAmountOnly(
                      detailModal.transaction.amountPaise,
                      detailModal.transaction.currency,
                    )}
                  </strong>
                </p>
                <p>Refund Status: <span className="capitalize">{detailModal.transaction.refundStatus}</span></p>
                <p>
                  Refunded:{" "}
                  {formatRupeesAmountOnly(
                    detailModal.transaction.refundedAmountPaise,
                    detailModal.transaction.currency,
                  )}
                </p>
                <p>Paid At: {formatUtcTimestamp(detailModal.transaction.paidAt)}</p>
                {detailModal.transaction.failureReason && (
                  <p className="text-destructive">Failure: {detailModal.transaction.failureReason}</p>
                )}
              </div>
            </div>

            {detailModal.auditLogs.length > 0 && (
              <div className="mt-4 space-y-2">
                <p className="text-xs font-medium text-foreground">Linked Audit Events</p>
                <div className="space-y-1.5">
                  {detailModal.auditLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-medium capitalize">
                        {entry.action.replace(/_/g, " ")} ({entry.actorRole})
                      </span>
                      <span className="text-muted-foreground">{entry.reason ?? "—"}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {formatUtcTimestamp(entry.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2 border-t pt-3">
              {detailModal.transaction.cashfreeOrderId && (
                <Button
                  type="button"
                  size="sm"
                  disabled={busyActionId === detailModal.transaction.id}
                  onClick={() => void handleReconcile(detailModal.transaction.id)}
                  className="gap-1.5"
                >
                  <RefreshCw
                    className={cn(
                      "size-3.5",
                      busyActionId === detailModal.transaction.id && "animate-spin",
                    )}
                  />
                  Reconcile with Cashfree
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => setDetailModal(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Subscription & Payment History Modal */}
      {subDetailModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Customer subscription and payment history"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <div className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-background p-5 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
              <div>
                <p className="text-sm font-semibold text-foreground">
                  Subscription &amp; History &middot; {subDetailModal.subscription.customerEmail}
                </p>
                <p className="text-xs capitalize text-muted-foreground">
                  Plan: {subDetailModal.subscription.plan} ({subDetailModal.subscription.status})
                  {subDetailModal.subscription.currentPeriodEnd
                    ? ` · Expires ${formatUtcTimestamp(subDetailModal.subscription.currentPeriodEnd)}`
                    : ""}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close subscription detail modal"
                onClick={() => setSubDetailModal(null)}
              >
                <X className="size-4" />
              </Button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              <div>
                <p className="mb-2 font-medium text-foreground">Customer Payments</p>
                {subDetailModal.payments.length === 0 ? (
                  <p className="rounded border border-border/70 px-3 py-2 text-muted-foreground">
                    No payments recorded for this customer.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {subDetailModal.payments.map((tx) => (
                      <div
                        key={tx.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 px-3 py-2"
                      >
                        <div>
                          <p className="font-medium capitalize text-foreground">
                            {tx.plan} ({tx.billingInterval}) &middot;{" "}
                            {formatRupeesAmountOnly(tx.amountPaise, tx.currency)}
                          </p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {tx.cashfreeOrderId ?? "—"} &middot; {tx.cashfreePaymentId ?? "—"}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge
                            variant="outline"
                            className={cn("text-[10px] capitalize", statusTone(tx.status))}
                          >
                            {tx.status}
                          </Badge>
                          <span className="text-muted-foreground tabular-nums">
                            {formatUtcTimestamp(tx.paidAt ?? tx.createdAt)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {subDetailModal.auditLogs.length > 0 && (
                <div>
                  <p className="mb-2 font-medium text-foreground">Subscription Lifecycle Audit</p>
                  <div className="space-y-1.5">
                    {subDetailModal.auditLogs.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="font-medium capitalize">
                          {entry.action.replace(/_/g, " ")} ({entry.actorRole})
                        </span>
                        <span className="text-muted-foreground">{entry.reason ?? "—"}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {formatUtcTimestamp(entry.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2 border-t pt-3">
              {subDetailModal.subscription.plan !== "free" && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => {
                    setRevokeUserId(subDetailModal.subscription.userId);
                    setRevokeEmailLabel(subDetailModal.subscription.customerEmail);
                    setRevokeReason("");
                  }}
                >
                  Revoke Subscription
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSubDetailModal(null)}
              >
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Revoke Subscription Modal */}
      {revokeUserId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Revoke paid subscription"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-border bg-background p-5 shadow-xl">
            <h2 className="text-sm font-semibold text-foreground">
              Revoke Paid Subscription
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              This will immediately revert <strong>{revokeEmailLabel}</strong> back to the Free
              plan and record an immutable audit entry.
            </p>
            <div className="mt-3 space-y-1.5">
              <label htmlFor="revoke-reason" className="block text-xs font-medium text-foreground">
                Audit Reason (required)
              </label>
              <textarea
                id="revoke-reason"
                rows={3}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                placeholder="e.g. Manual refund processed or abuse chargeback"
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busyActionId === revokeUserId}
                onClick={() => {
                  setRevokeUserId(null);
                  setRevokeReason("");
                }}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busyActionId === revokeUserId}
                onClick={() => void handleConfirmRevoke()}
              >
                {busyActionId === revokeUserId ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Revoking...
                  </>
                ) : (
                  "Confirm Revoke"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
