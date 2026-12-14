"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  FileClock,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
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
  approveAdminPaymentRequest,
  BackendApiError,
  fetchAdminAuditLogs,
  fetchAdminPaymentRequests,
  fetchPaymentScreenshotBlob,
  rejectAdminPaymentRequest,
  retryAdminPaymentEmails,
} from "@/lib/api-client";
import { formatRupeesAmountOnly } from "@/lib/plans";
import { cn } from "@/lib/utils";
import type {
  AdminPaymentListDto,
  EmailDeliverySummaryDto,
  ManualPaymentRequestDto,
  ManualPaymentRequestStatus,
  PaymentAuditLogDto,
} from "@/types/api";

type StatusFilter = "all" | ManualPaymentRequestStatus;
type AdminTab = "requests" | "audit";

function formatUtcTimestamp(iso: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return `${parsed.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

function formatDateOnly(iso: string | null): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toISOString().slice(0, 10);
}

function emailPillTone(state: EmailDeliverySummaryDto): string {
  if (state.status === "sent") {
    return "border-emerald-600/30 bg-emerald-50 text-emerald-900";
  }
  if (state.status === "failed") {
    return "border-destructive/35 bg-destructive/10 text-destructive";
  }
  if (state.status === "skipped") {
    return "border-amber-500/40 bg-amber-50 text-amber-900";
  }
  return "border-border bg-muted text-muted-foreground";
}

export function AdminPaymentDashboard() {
  const searchParams = useSearchParams();
  const { isLoaded, isSignedIn, getToken } = useAuth();

  const initialRequestParam = searchParams.get("requestId") ?? searchParams.get("request") ?? "";
  const [activeTab, setActiveTab] = useState<AdminTab>("requests");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(
    initialRequestParam ? "all" : "pending",
  );
  const [searchInput, setSearchInput] = useState<string>(initialRequestParam);
  const [appliedSearch, setAppliedSearch] = useState<string>(initialRequestParam);
  const [page, setPage] = useState(1);

  const [listData, setListData] = useState<AdminPaymentListDto | null>(null);
  const [auditLogs, setAuditLogs] = useState<PaymentAuditLogDto[]>([]);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);

  const [loading, setLoading] = useState(true);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const [actioningId, setActioningId] = useState<string | null>(null);
  const [approveConfirmId, setApproveConfirmId] = useState<string | null>(null);
  const [approveNotes, setApproveNotes] = useState("");
  const [rejectFormId, setRejectFormId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectNotes, setRejectNotes] = useState("");

  const [screenshotModalUrl, setScreenshotModalUrl] = useState<string | null>(null);
  const [screenshotModalLabel, setScreenshotModalLabel] = useState("");
  const [screenshotModalLoading, setScreenshotModalLoading] = useState(false);
  const [screenshotModalError, setScreenshotModalError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (screenshotModalUrl) URL.revokeObjectURL(screenshotModalUrl);
    };
  }, [screenshotModalUrl]);

  const loadRequests = useCallback(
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

        const [requestsRes, auditRes] = await Promise.all([
          fetchAdminPaymentRequests(
            token,
            {
              status: statusFilter,
              search: appliedSearch,
              page,
              limit: 20,
            },
            signal,
          ),
          fetchAdminAuditLogs(token, auditPage, 25, signal),
        ]);
        if (signal?.aborted) return;

        setErrorBanner(null);
        setForbiddenMessage(null);
        setListData(requestsRes);
        setAuditLogs(auditRes.items);
        setAuditTotalPages(auditRes.pagination.totalPages);
      } catch (error) {
        if (signal?.aborted) return;
        if (error instanceof BackendApiError && (error.status === 403 || error.status === 401)) {
          setForbiddenMessage(error.message);
        } else {
          setErrorBanner(
            error instanceof BackendApiError
              ? error.message
              : "Unable to load admin payment records.",
          );
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [appliedSearch, auditPage, getToken, isLoaded, isSignedIn, page, statusFilter],
  );

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const controller = new AbortController();

    async function syncRequests() {
      await loadRequests(controller.signal);
    }

    void syncRequests();
    return () => controller.abort();
  }, [isLoaded, isSignedIn, loadRequests]);

  async function handleViewScreenshot(req: ManualPaymentRequestDto) {
    setScreenshotModalLabel(`${req.customerEmail} · ${req.transactionId}`);
    setScreenshotModalLoading(true);
    setScreenshotModalError(null);
    setScreenshotModalUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    try {
      const token = await getToken();
      if (!token) {
        setScreenshotModalError("Session expired. Please sign in again.");
        setScreenshotModalLoading(false);
        return;
      }
      const blob = await fetchPaymentScreenshotBlob(token, req.id, true);
      setScreenshotModalUrl(URL.createObjectURL(blob));
    } catch (error) {
      setScreenshotModalError(
        error instanceof BackendApiError ? error.message : "Failed to load screenshot.",
      );
    } finally {
      setScreenshotModalLoading(false);
    }
  }

  async function handleApprove(requestId: string) {
    if (actioningId) return;
    setActioningId(requestId);
    setErrorBanner(null);
    setSuccessBanner(null);

    try {
      const token = await getToken();
      if (!token) {
        setErrorBanner("Session could not be verified. Sign in again.");
        return;
      }

      const result = await approveAdminPaymentRequest(token, requestId, approveNotes);
      setApproveConfirmId(null);
      setApproveNotes("");
      setSuccessBanner(
        `Approved ${result.request.customerEmail} (${result.request.plan.toUpperCase()} ${result.request.billingInterval}). Subscription expires ${formatUtcTimestamp(result.request.activatedExpiresAt)}.`,
      );
      await loadRequests();
    } catch (error) {
      setErrorBanner(
        error instanceof BackendApiError ? error.message : "Could not approve payment request.",
      );
    } finally {
      setActioningId(null);
    }
  }

  async function handleReject(requestId: string) {
    if (actioningId) return;
    if (rejectReason.trim().length < 5) {
      setErrorBanner("Please provide a rejection reason of at least 5 characters.");
      return;
    }

    setActioningId(requestId);
    setErrorBanner(null);
    setSuccessBanner(null);

    try {
      const token = await getToken();
      if (!token) {
        setErrorBanner("Session could not be verified. Sign in again.");
        return;
      }

      const result = await rejectAdminPaymentRequest(token, requestId, {
        reason: rejectReason,
        adminNotes: rejectNotes,
      });
      setRejectFormId(null);
      setRejectReason("");
      setRejectNotes("");
      setSuccessBanner(
        `Rejected payment request ${result.request.transactionId} (${result.request.customerEmail}).`,
      );
      await loadRequests();
    } catch (error) {
      setErrorBanner(
        error instanceof BackendApiError ? error.message : "Could not reject payment request.",
      );
    } finally {
      setActioningId(null);
    }
  }

  async function handleRetryEmails(requestId: string) {
    if (actioningId) return;
    setActioningId(requestId);
    setErrorBanner(null);
    setSuccessBanner(null);

    try {
      const token = await getToken();
      if (!token) {
        setErrorBanner("Session could not be verified.");
        return;
      }
      const res = await retryAdminPaymentEmails(token, requestId);
      setSuccessBanner(`Re-checked email notifications for ${res.request.transactionId}.`);
      await loadRequests();
    } catch (error) {
      setErrorBanner(
        error instanceof BackendApiError ? error.message : "Failed to retry email notifications.",
      );
    } finally {
      setActioningId(null);
    }
  }

  if (!isLoaded || (isSignedIn && loading && !listData && !forbiddenMessage)) {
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
              "Sign in with an authorized administrator account to review manual payment requests."}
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

  const counts = listData?.counts ?? { all: 0, pending: 0, approved: 0, rejected: 0 };
  const items = listData?.items ?? [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-5 text-primary" />
            <h1 className="font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              Admin Payment Verification
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Verify each transaction against your actual bank or UPI settlement before activating
            paid word allowances.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLoading(true);
              setErrorBanner(null);
              void loadRequests();
            }}
            disabled={loading}
            className="gap-1.5"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <Link href="/dashboard" className={buttonVariants({ variant: "outline", size: "sm" })}>
            User Dashboard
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

      {/* Primary View Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1">
          <button
            type="button"
            onClick={() => setActiveTab("requests")}
            className={cn(
              "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              activeTab === "requests"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Payment Requests ({counts.all})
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
            Approval Audit History
          </button>
        </div>

        {activeTab === "requests" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setAppliedSearch(searchInput.trim());
            }}
            className="flex w-full max-w-sm items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search email, TXN ID, or request ID..."
                className="h-8 w-full rounded-md border border-border bg-background pr-3 pl-8 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <Button type="submit" variant="outline" size="sm" className="h-8 text-xs">
              Search
            </Button>
          </form>
        )}
      </div>

      {activeTab === "requests" ? (
        <div className="space-y-4">
          {/* Status filter pills */}
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: "pending", label: `Pending (${counts.pending})` },
                { id: "approved", label: `Approved (${counts.approved})` },
                { id: "rejected", label: `Rejected (${counts.rejected})` },
                { id: "all", label: `All (${counts.all})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setStatusFilter(pill.id);
                  setPage(1);
                }}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  statusFilter === pill.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {items.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No payment requests match the current filter.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {items.map((req) => {
                const isPending = req.status === "pending";
                const isBusy = actioningId === req.id;
                const needsEmailRetry =
                  req.emailNotifications.adminAlert.status === "failed" ||
                  req.emailNotifications.customerAcknowledgement.status === "failed" ||
                  req.emailNotifications.decisionEmail.status === "failed";

                return (
                  <Card key={req.id}>
                    <CardContent className="space-y-4 pt-5">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {req.customerEmail}
                            </span>
                            <Badge variant="secondary" className="capitalize">
                              {req.plan} &middot; {req.billingInterval}
                            </Badge>
                            <span className="text-sm font-semibold text-primary tabular-nums">
                              {formatRupeesAmountOnly(req.expectedAmountPaise, req.currency)}
                            </span>
                            <Badge
                              variant="outline"
                              className={
                                req.status === "approved"
                                  ? "border-emerald-600/30 bg-emerald-50 text-emerald-900"
                                  : req.status === "rejected"
                                    ? "border-destructive/30 bg-destructive/10 text-destructive"
                                    : "border-amber-500/40 bg-amber-50 text-amber-950"
                              }
                            >
                              {req.status === "approved"
                                ? "Approved"
                                : req.status === "rejected"
                                  ? "Rejected"
                                  : "Pending"}
                            </Badge>
                          </div>

                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <span>
                              Customer: <strong className="text-foreground">{req.customerName}</strong>
                            </span>
                            <span>
                              TXN ID:{" "}
                              <strong className="font-mono text-foreground">{req.transactionId}</strong>
                            </span>
                            <span>
                              Paid: <strong className="text-foreground">{formatDateOnly(req.paymentDate)}</strong>
                            </span>
                            <span>
                              Submitted: <strong className="text-foreground">{formatUtcTimestamp(req.createdAt)}</strong>
                            </span>
                          </div>

                          {req.customerNote && (
                            <p className="text-xs text-muted-foreground">
                              Customer note: <span className="text-foreground">{req.customerNote}</span>
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleViewScreenshot(req)}
                            className="h-8 gap-1.5 text-xs"
                          >
                            <Eye className="size-3.5" />
                            View Screenshot
                          </Button>
                          {needsEmailRetry && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleRetryEmails(req.id)}
                              className="h-8 gap-1.5 text-xs"
                            >
                              <Mail className="size-3.5" />
                              Retry Emails
                            </Button>
                          )}
                        </div>
                      </div>

                      {/* Email status pills & Subscription dates */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3 text-[11px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-muted-foreground">Emails:</span>
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px]",
                              emailPillTone(req.emailNotifications.adminAlert),
                            )}
                          >
                            Admin: {req.emailNotifications.adminAlert.status}
                          </Badge>
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px]",
                              emailPillTone(req.emailNotifications.customerAcknowledgement),
                            )}
                          >
                            Customer Ack: {req.emailNotifications.customerAcknowledgement.status}
                          </Badge>
                          {req.status !== "pending" && (
                            <Badge
                              variant="outline"
                              className={cn(
                                "text-[10px]",
                                emailPillTone(req.emailNotifications.decisionEmail),
                              )}
                            >
                              Decision: {req.emailNotifications.decisionEmail.status}
                            </Badge>
                          )}
                        </div>

                        {req.status === "approved" && (
                          <div className="flex flex-wrap items-center gap-3 text-emerald-900">
                            <span>
                              Start: <strong>{formatUtcTimestamp(req.activatedStartAt)}</strong>
                            </span>
                            <span>
                              Expiry: <strong>{formatUtcTimestamp(req.activatedExpiresAt)}</strong>
                            </span>
                            {req.reviewedByAdminEmail && (
                              <span className="text-muted-foreground">
                                By {req.reviewedByAdminEmail}
                              </span>
                            )}
                          </div>
                        )}

                        {req.status === "rejected" && (
                          <div className="text-destructive">
                            Rejected ({formatUtcTimestamp(req.reviewedAt)}):{" "}
                            <strong>{req.rejectionReason}</strong>
                          </div>
                        )}
                      </div>

                      {/* Approve / Reject controls for pending requests */}
                      {isPending && (
                        <div className="rounded-md border border-border bg-muted/20 p-3 space-y-3">
                          {approveConfirmId === req.id ? (
                            <div className="space-y-2.5">
                              <p className="text-xs font-medium text-foreground">
                                Confirm you verified TXN{" "}
                                <span className="font-mono">{req.transactionId}</span> (
                                {formatRupeesAmountOnly(req.expectedAmountPaise, req.currency)}) in your
                                actual bank/UPI statement. Approving starts the{" "}
                                {req.billingInterval} cycle immediately from now (UTC).
                              </p>
                              <input
                                type="text"
                                value={approveNotes}
                                onChange={(e) => setApproveNotes(e.target.value)}
                                placeholder="Optional internal verification note"
                                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleApprove(req.id)}
                                  className="h-8 gap-1.5 text-xs"
                                >
                                  {isBusy ? (
                                    <Loader2 className="size-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="size-3.5" />
                                  )}
                                  Confirm Approve &amp; Activate
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setApproveConfirmId(null);
                                    setApproveNotes("");
                                  }}
                                  className="h-8 text-xs"
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          ) : rejectFormId === req.id ? (
                            <div className="space-y-2.5">
                              <p className="text-xs font-medium text-foreground">
                                Enter rejection reason (sent to {req.customerEmail}):
                              </p>
                              <input
                                type="text"
                                required
                                value={rejectReason}
                                onChange={(e) => setRejectReason(e.target.value)}
                                placeholder="e.g. Transaction ID not found in bank statement or amount mismatch"
                                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                              />
                              <input
                                type="text"
                                value={rejectNotes}
                                onChange={(e) => setRejectNotes(e.target.value)}
                                placeholder="Optional internal admin note"
                                className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  type="button"
                                  variant="destructive"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleReject(req.id)}
                                  className="h-8 gap-1.5 text-xs"
                                >
                                  {isBusy ? (
                                    <Loader2 className="size-3.5 animate-spin" />
                                  ) : (
                                    <XCircle className="size-3.5" />
                                  )}
                                  Confirm Reject
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRejectFormId(null);
                                    setRejectReason("");
                                    setRejectNotes("");
                                  }}
                                  className="h-8 text-xs"
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                <Clock className="size-3.5 text-amber-700" />
                                Screenshot alone is not proof — verify UTR in bank/UPI app first.
                              </span>
                              <div className="flex items-center gap-2">
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRejectFormId(null);
                                    setApproveConfirmId(req.id);
                                  }}
                                  className="h-8 gap-1 text-xs"
                                >
                                  <CheckCircle2 className="size-3.5" />
                                  Approve
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setApproveConfirmId(null);
                                    setRejectFormId(req.id);
                                  }}
                                  className="h-8 gap-1 border-destructive/40 text-xs text-destructive hover:bg-destructive/10"
                                >
                                  <XCircle className="size-3.5" />
                                  Reject
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}

          {listData && listData.pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-muted-foreground">
              <span>
                Page {listData.pagination.page} of {listData.pagination.totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page >= listData.pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Audit Log Tab */
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Payment &amp; Approval Audit Log</CardTitle>
            <CardDescription>
              Immutable record of submissions, approvals, rejections, email retries, and automatic
              subscription expirations.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {auditLogs.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted-foreground">
                No audit log events recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Timestamp (UTC)</th>
                      <th className="py-2 pr-3 font-medium">Action</th>
                      <th className="py-2 pr-3 font-medium">Actor</th>
                      <th className="py-2 pr-3 font-medium">Plan</th>
                      <th className="py-2 font-medium">Notes</th>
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
                        <td className="py-2 pr-3 capitalize">
                          {log.plan}
                          {log.billingInterval ? ` (${log.billingInterval})` : ""}
                          {log.amountPaise
                            ? ` · ${formatRupeesAmountOnly(log.amountPaise, "INR")}`
                            : ""}
                        </td>
                        <td className="py-2 text-muted-foreground">
                          {log.transactionId ? `TXN ${log.transactionId}` : ""}
                          {log.transactionId && log.reason ? " · " : ""}
                          {log.reason ?? (log.transactionId ? "" : "—")}
                        </td>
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

      {/* Private Admin Screenshot Preview Modal */}
      {(screenshotModalLoading || screenshotModalUrl || screenshotModalError) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Screenshot inspection for ${screenshotModalLabel}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <div className="w-full max-w-2xl rounded-xl border border-border bg-background p-4 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
              <p className="text-sm font-semibold text-foreground">{screenshotModalLabel}</p>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close screenshot modal"
                onClick={() => {
                  setScreenshotModalLoading(false);
                  setScreenshotModalError(null);
                  setScreenshotModalUrl((prev) => {
                    if (prev) URL.revokeObjectURL(prev);
                    return null;
                  });
                }}
              >
                <X className="size-4" />
              </Button>
            </div>
            <div className="mt-4 flex min-h-[260px] items-center justify-center rounded-md bg-muted/30 p-3">
              {screenshotModalLoading ? (
                <Loader2 className="size-6 animate-spin text-primary" />
              ) : screenshotModalError ? (
                <p className="text-xs text-destructive">{screenshotModalError}</p>
              ) : screenshotModalUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={screenshotModalUrl}
                  alt={`Uploaded payment proof for ${screenshotModalLabel}`}
                  className="max-h-[75vh] rounded object-contain"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
