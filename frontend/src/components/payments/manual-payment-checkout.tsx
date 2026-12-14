"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileImage,
  Loader2,
  QrCode,
  ShieldCheck,
  Upload,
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
  BackendApiError,
  fetchManualPaymentConfig,
  fetchManualQrImageBlob,
  fetchOwnManualPaymentRequests,
  fetchPaymentScreenshotBlob,
  submitManualPaymentRequest,
} from "@/lib/api-client";
import {
  COMMERCIAL_PLANS,
  formatRupeesAmountOnly,
  PREMIUM_PLAN,
  PRO_PLAN,
  type BillingInterval,
} from "@/lib/plans";
import { cn } from "@/lib/utils";
import type {
  ManualPaymentConfigDto,
  ManualPaymentRequestDto,
  PaidPlanId,
} from "@/types/api";

const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function parseInitialPlan(raw: string | null): PaidPlanId {
  return raw === "premium" ? "premium" : "pro";
}

function parseInitialInterval(raw: string | null): BillingInterval {
  return raw === "yearly" ? "yearly" : "monthly";
}

function getTodayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatReadableDate(isoString: string | null): string {
  if (!isoString) return "—";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function statusBadgeProps(status: ManualPaymentRequestDto["status"]): {
  label: string;
  className: string;
} {
  if (status === "approved") {
    return {
      label: "Approved & Active",
      className: "border-emerald-600/30 bg-emerald-50 text-emerald-900",
    };
  }
  if (status === "rejected") {
    return {
      label: "Rejected",
      className: "border-destructive/30 bg-destructive/10 text-destructive",
    };
  }
  return {
    label: "Pending Verification",
    className: "border-amber-500/40 bg-amber-50 text-amber-950",
  };
}

export function ManualPaymentCheckout() {
  const searchParams = useSearchParams();
  const { isLoaded, isSignedIn, getToken } = useAuth();

  const [selectedPlan, setSelectedPlan] = useState<PaidPlanId>(() =>
    parseInitialPlan(searchParams.get("plan")),
  );
  const [selectedInterval, setSelectedInterval] = useState<BillingInterval>(() =>
    parseInitialInterval(searchParams.get("interval")),
  );

  const [config, setConfig] = useState<ManualPaymentConfigDto | null>(null);
  const [requests, setRequests] = useState<ManualPaymentRequestDto[]>([]);
  const [qrObjectUrl, setQrObjectUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [pageLoading, setPageLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [transactionId, setTransactionId] = useState("");
  const [paymentDate, setPaymentDate] = useState<string>(() => getTodayDateString());
  const [customerNote, setCustomerNote] = useState("");
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreviewUrl, setScreenshotPreviewUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<ManualPaymentRequestDto | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [modalScreenshotUrl, setModalScreenshotUrl] = useState<string | null>(null);
  const [modalTitle, setModalTitle] = useState<string>("");
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (qrObjectUrl) URL.revokeObjectURL(qrObjectUrl);
    };
  }, [qrObjectUrl]);

  useEffect(() => {
    return () => {
      if (screenshotPreviewUrl) URL.revokeObjectURL(screenshotPreviewUrl);
    };
  }, [screenshotPreviewUrl]);

  useEffect(() => {
    return () => {
      if (modalScreenshotUrl) URL.revokeObjectURL(modalScreenshotUrl);
    };
  }, [modalScreenshotUrl]);

  const loadPaymentData = useCallback(
    async (signal?: AbortSignal) => {
      if (!isLoaded || !isSignedIn) return;

      try {
        const token = await getToken();
        if (signal?.aborted) return;

        if (!token) {
          setPageError("Authentication session could not be verified. Please sign in again.");
          setPageLoading(false);
          return;
        }

        const [cfgRes, reqRes] = await Promise.all([
          fetchManualPaymentConfig(token, signal),
          fetchOwnManualPaymentRequests(token, signal),
        ]);
        if (signal?.aborted) return;

        setPageError(null);
        setConfig(cfgRes);
        setRequests(reqRes.requests);

        if (cfgRes.qrImageAvailable) {
          setQrLoading(true);
          try {
            const qrBlob = await fetchManualQrImageBlob(token, signal);
            if (!signal?.aborted) {
              const url = URL.createObjectURL(qrBlob);
              setQrObjectUrl((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return url;
              });
            }
          } catch {
            if (!signal?.aborted) {
              setQrObjectUrl((prev) => {
                if (prev) URL.revokeObjectURL(prev);
                return null;
              });
            }
          } finally {
            if (!signal?.aborted) {
              setQrLoading(false);
            }
          }
        } else {
          setQrObjectUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return null;
          });
        }
      } catch (error) {
        if (signal?.aborted) return;
        const message =
          error instanceof BackendApiError
            ? error.message
            : "Unable to load payment instructions from the server.";
        setPageError(message);
      } finally {
        if (!signal?.aborted) {
          setPageLoading(false);
        }
      }
    },
    [getToken, isLoaded, isSignedIn],
  );

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    const controller = new AbortController();

    async function syncPaymentData() {
      await loadPaymentData(controller.signal);
    }

    void syncPaymentData();
    return () => controller.abort();
  }, [isLoaded, isSignedIn, loadPaymentData]);

  const remotePlanOption = config?.plans.find((p) => p.id === selectedPlan);
  const fallbackPlan =
    COMMERCIAL_PLANS.find((p) => p.id === selectedPlan) ??
    (selectedPlan === "premium" ? PREMIUM_PLAN : PRO_PLAN);

  const exactAmountPaise = remotePlanOption
    ? selectedInterval === "yearly"
      ? (remotePlanOption.yearlyPricePaise ?? fallbackPlan.yearlyPricePaise)
      : remotePlanOption.pricePaise
    : selectedInterval === "yearly"
      ? fallbackPlan.yearlyPricePaise
      : fallbackPlan.pricePaise;

  const exactAmountText = formatRupeesAmountOnly(exactAmountPaise, "INR");
  const wordAllowance = remotePlanOption?.wordLimit ?? fallbackPlan.wordLimit;
  const durationLabel = selectedInterval === "yearly" ? "Yearly (12 months)" : "Monthly (1 month)";

  const existingPending = requests.find((item) => item.status === "pending") ?? null;

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      setTimeout(() => setCopiedField((cur) => (cur === label ? null : cur)), 2000);
    } catch {
      // Ignore clipboard permission errors cleanly
    }
  }

  function handleScreenshotChange(file: File | null) {
    setSubmitError(null);
    if (!file) {
      setScreenshotFile(null);
      setScreenshotPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setSubmitError("Please upload a valid PNG, JPEG, or WebP payment screenshot.");
      return;
    }

    if (file.size <= 0 || file.size > MAX_SCREENSHOT_BYTES) {
      setSubmitError("Screenshot file size must be 5 MB or smaller.");
      return;
    }

    const preview = URL.createObjectURL(file);
    setScreenshotFile(file);
    setScreenshotPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return preview;
    });
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    setSubmitError(null);
    setSubmittedRequest(null);

    const trimmedTxn = transactionId.trim();
    if (trimmedTxn.length < 6) {
      setSubmitError("Please enter a valid UPI Transaction / Reference ID (at least 6 characters).");
      return;
    }
    if (!paymentDate) {
      setSubmitError("Please select the date you completed the payment.");
      return;
    }
    if (!screenshotFile) {
      setSubmitError("Please upload your payment screenshot before submitting.");
      return;
    }

    setIsSubmitting(true);
    try {
      const token = await getToken();
      if (!token) {
        setSubmitError("Your session could not be verified. Please sign in again.");
        return;
      }

      const result = await submitManualPaymentRequest(token, {
        plan: selectedPlan,
        billingInterval: selectedInterval,
        transactionId: trimmedTxn,
        paymentDate,
        customerNote: customerNote.trim() || undefined,
        screenshot: screenshotFile,
      });

      setSubmittedRequest(result.request);
      setRequests((prev) => [
        result.request,
        ...prev.filter((item) => item.id !== result.request.id),
      ]);
      setTransactionId("");
      setCustomerNote("");
      handleScreenshotChange(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    } catch (error) {
      const message =
        error instanceof BackendApiError
          ? error.message
          : "Unable to submit your payment request. Please verify your details and try again.";
      setSubmitError(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function openPrivateScreenshotModal(request: ManualPaymentRequestDto) {
    setModalTitle(`${request.plan.toUpperCase()} (${request.transactionId})`);
    setModalLoading(true);
    setModalError(null);
    setModalScreenshotUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    try {
      const token = await getToken();
      if (!token) {
        setModalError("Sign in again to view private screenshots.");
        setModalLoading(false);
        return;
      }
      const blob = await fetchPaymentScreenshotBlob(token, request.id, false);
      const url = URL.createObjectURL(blob);
      setModalScreenshotUrl(url);
    } catch (error) {
      setModalError(
        error instanceof BackendApiError ? error.message : "Could not load payment screenshot.",
      );
    } finally {
      setModalLoading(false);
    }
  }

  if (!isLoaded || (isSignedIn && pageLoading)) {
    return (
      <div className="flex min-h-[320px] items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-primary" />
          Loading manual checkout details...
        </div>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle>Sign in to continue payment</CardTitle>
          <CardDescription>
            Sign in with your Humanize AI account so your subscription activates directly under
            your registered email address.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Link
            href={`/sign-in?redirect_url=${encodeURIComponent(
              `/payment?plan=${selectedPlan}&interval=${selectedInterval}`,
            )}`}
            className={buttonVariants({ size: "sm" })}
          >
            Sign In to Continue
          </Link>
          <Link
            href="/pricing"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Back to Pricing
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-5">
        <div>
          <Link
            href="/pricing"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" />
            Back to Plans
          </Link>
          <h1 className="mt-2 font-serif text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
            Complete Subscription Payment
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Pay via UPI or bank transfer and submit your transaction reference + screenshot for
            verification.
          </p>
        </div>
        <div className="rounded-lg border border-primary/25 bg-primary/5 px-4 py-2.5 text-right">
          <p className="text-xs font-medium text-muted-foreground">Exact Payable Amount</p>
          <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
            {exactAmountText}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {selectedPlan === "premium" ? "Premium" : "Pro"} &middot; {durationLabel}
          </p>
        </div>
      </div>

      {pageError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/5 px-4 py-3 text-sm"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div>
              <p className="font-medium text-foreground">Payment configuration unavailable</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{pageError}</p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setPageLoading(true);
              setPageError(null);
              void loadPaymentData();
            }}
          >
            Retry
          </Button>
        </div>
      )}

      {(submittedRequest || existingPending) && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-lg border border-amber-500/35 bg-amber-50/70 px-4 py-3.5 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <Clock className="mt-0.5 size-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">
                Pending Verification &mdash; Payment Request Received
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-amber-900">
                Reference{" "}
                <strong className="font-mono">
                  {(submittedRequest ?? existingPending)?.transactionId}
                </strong>{" "}
                for{" "}
                <strong className="capitalize">
                  {(submittedRequest ?? existingPending)?.plan} (
                  {(submittedRequest ?? existingPending)?.billingInterval})
                </strong>{" "}
                is awaiting admin verification against our bank/UPI statement. Your paid word
                allowance activates automatically upon approval and you will receive an email
                confirmation.
              </p>
            </div>
          </div>
          <Link
            href="/dashboard"
            className={buttonVariants({ variant: "outline", size: "sm", className: "shrink-0 bg-background" })}
          >
            View Dashboard
          </Link>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left column: Plan summary & UPI QR / Bank Transfer Instructions */}
        <div className="space-y-6 lg:col-span-5">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Selected Subscription</CardTitle>
              <CardDescription>
                Server verifies final amount and word allowance upon submission.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted-foreground">Choose Plan</p>
                <div className="grid grid-cols-2 gap-2">
                  {(["pro", "premium"] as const).map((planId) => {
                    const active = selectedPlan === planId;
                    const label = planId === "pro" ? "Pro" : "Premium";
                    const quota = planId === "pro" ? "30,000 words/mo" : "100,000 words/mo";
                    return (
                      <button
                        key={planId}
                        type="button"
                        onClick={() => setSelectedPlan(planId)}
                        className={cn(
                          "rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "border-primary bg-primary/8 text-foreground"
                            : "border-border bg-background text-muted-foreground hover:border-border/80 hover:text-foreground",
                        )}
                      >
                        <p className="text-sm font-semibold text-foreground">{label}</p>
                        <p className="text-[11px]">{quota}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-medium text-muted-foreground">Billing Period</p>
                <div className="grid grid-cols-2 gap-2">
                  {(["monthly", "yearly"] as const).map((interval) => {
                    const active = selectedInterval === interval;
                    const pricePaise = remotePlanOption
                      ? interval === "yearly"
                        ? (remotePlanOption.yearlyPricePaise ?? fallbackPlan.yearlyPricePaise)
                        : remotePlanOption.pricePaise
                      : interval === "yearly"
                        ? fallbackPlan.yearlyPricePaise
                        : fallbackPlan.pricePaise;
                    return (
                      <button
                        key={interval}
                        type="button"
                        onClick={() => setSelectedInterval(interval)}
                        className={cn(
                          "rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          active
                            ? "border-primary bg-primary/8 text-foreground"
                            : "border-border bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <p className="text-xs font-medium capitalize text-foreground">
                          {interval}
                        </p>
                        <p className="text-sm font-semibold text-foreground tabular-nums">
                          {formatRupeesAmountOnly(pricePaise, "INR")}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-md border border-border bg-muted/30 p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Account Email</span>
                  <span className="font-medium text-foreground">
                    {config?.customerEmail ?? "Verified via Clerk"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Monthly Word Allowance</span>
                  <span className="font-medium text-foreground tabular-nums">
                    {wordAllowance.toLocaleString("en-IN")} words / month
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-border/70 pt-1.5">
                  <span className="font-medium text-foreground">Total Payable (INR)</span>
                  <span className="text-base font-semibold text-primary tabular-nums">
                    {exactAmountText}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <QrCode className="size-4 text-primary" />
                UPI QR &amp; Bank Payment Details
              </CardTitle>
              <CardDescription>
                Transfer the exact amount {exactAmountText}, then submit your UTR/Transaction ID
                and payment screenshot.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* UPI QR Code display */}
              <div className="flex flex-col items-center justify-center rounded-lg border border-border bg-muted/20 p-4 text-center">
                {qrLoading ? (
                  <div className="flex h-44 w-44 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="size-5 animate-spin text-primary" />
                    Loading UPI QR...
                  </div>
                ) : qrObjectUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={qrObjectUrl}
                    alt="Humanize AI UPI Payment QR Code"
                    className="h-52 w-52 rounded-md border border-border bg-white object-contain p-1.5 shadow-xs"
                  />
                ) : (
                  <div className="flex max-w-xs flex-col items-center gap-1.5 py-6 text-xs text-muted-foreground">
                    <QrCode className="size-8 text-muted-foreground/60" />
                    <p className="font-medium text-foreground">UPI QR image not configured</p>
                    <p>
                      Use the UPI ID or bank transfer details below, or configure{" "}
                      <code>MANUAL_UPI_QR_IMAGE_PATH</code> on the backend.
                    </p>
                  </div>
                )}
              </div>

              {/* UPI ID row */}
              {config?.upiId ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2.5 text-xs">
                  <div>
                    <p className="text-[11px] text-muted-foreground">Official UPI ID</p>
                    <p className="font-mono text-sm font-semibold text-foreground">
                      {config.upiId}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyText("upi", config.upiId!)}
                    className="h-7 gap-1 text-xs"
                  >
                    {copiedField === "upi" ? (
                      <>
                        <Check className="size-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="size-3" />
                        Copy UPI
                      </>
                    )}
                  </Button>
                </div>
              ) : (
                <div className="rounded-md border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
                  UPI ID is not yet configured on the server (<code>MANUAL_UPI_ID</code>).
                </div>
              )}

              {/* Bank transfer details */}
              {config?.bankDetailsConfigured && config.bankDetails && (
                <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3 text-xs">
                  <p className="flex items-center gap-1.5 font-medium text-foreground">
                    <Building2 className="size-3.5 text-primary" />
                    Bank Transfer (IMPS / NEFT)
                  </p>
                  <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {config.bankDetails.accountName && (
                      <div>
                        <dt className="text-[11px] text-muted-foreground">Account Name</dt>
                        <dd className="font-medium text-foreground">
                          {config.bankDetails.accountName}
                        </dd>
                      </div>
                    )}
                    {config.bankDetails.bankName && (
                      <div>
                        <dt className="text-[11px] text-muted-foreground">Bank</dt>
                        <dd className="font-medium text-foreground">
                          {config.bankDetails.bankName}
                        </dd>
                      </div>
                    )}
                    {config.bankDetails.accountNumber && (
                      <div>
                        <dt className="text-[11px] text-muted-foreground">Account Number</dt>
                        <dd className="flex items-center gap-1.5 font-mono font-medium text-foreground">
                          <span>{config.bankDetails.accountNumber}</span>
                          <button
                            type="button"
                            onClick={() =>
                              void copyText("acct", config.bankDetails!.accountNumber!)
                            }
                            aria-label="Copy bank account number"
                            className="text-muted-foreground hover:text-foreground"
                          >
                            {copiedField === "acct" ? (
                              <Check className="size-3 text-emerald-600" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                          </button>
                        </dd>
                      </div>
                    )}
                    {config.bankDetails.ifsc && (
                      <div>
                        <dt className="text-[11px] text-muted-foreground">IFSC Code</dt>
                        <dd className="flex items-center gap-1.5 font-mono font-medium text-foreground">
                          <span>{config.bankDetails.ifsc}</span>
                          <button
                            type="button"
                            onClick={() => void copyText("ifsc", config.bankDetails!.ifsc!)}
                            aria-label="Copy IFSC code"
                            className="text-muted-foreground hover:text-foreground"
                          >
                            {copiedField === "ifsc" ? (
                              <Check className="size-3 text-emerald-600" />
                            ) : (
                              <Copy className="size-3" />
                            )}
                          </button>
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right column: Submission Form + Request History */}
        <div className="space-y-6 lg:col-span-7">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="size-4 text-primary" />
                Submit Payment Proof
              </CardTitle>
              <CardDescription>
                After paying {exactAmountText}, enter your UPI/bank transaction ID and upload
                the confirmation screenshot. Duplicate transaction IDs are rejected automatically.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
                {submitError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-lg border border-destructive/35 bg-destructive/5 px-3.5 py-2.5 text-xs text-foreground"
                  >
                    <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                    <span>{submitError}</span>
                  </div>
                )}

                {submittedRequest && (
                  <div
                    role="status"
                    className="flex items-start gap-2.5 rounded-lg border border-emerald-500/30 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950"
                  >
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-700" />
                    <div>
                      <p className="font-semibold">
                        Payment request submitted ({submittedRequest.transactionId})
                      </p>
                      <p className="mt-0.5 text-emerald-900">
                        Status is <strong>Pending Verification</strong>. An administrator will verify
                        your transfer before activating your {submittedRequest.plan} quota.
                      </p>
                    </div>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="registered-email"
                      className="block text-xs font-medium text-foreground"
                    >
                      Registered Account Email
                    </label>
                    <input
                      id="registered-email"
                      type="email"
                      readOnly
                      value={config?.customerEmail ?? ""}
                      placeholder="Verified from your account"
                      className="h-9 w-full rounded-md border border-border bg-muted/40 px-3 text-sm text-muted-foreground focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="payment-date"
                      className="block text-xs font-medium text-foreground"
                    >
                      Payment Date <span className="text-destructive">*</span>
                    </label>
                    <div className="relative">
                      <Calendar className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
                      <input
                        id="payment-date"
                        type="date"
                        required
                        max={getTodayDateString()}
                        value={paymentDate}
                        onChange={(e) => setPaymentDate(e.target.value)}
                        className="h-9 w-full rounded-md border border-border bg-background pr-3 pl-9 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="transaction-id"
                    className="block text-xs font-medium text-foreground"
                  >
                    UPI Transaction / UTR Reference ID <span className="text-destructive">*</span>
                  </label>
                  <input
                    id="transaction-id"
                    type="text"
                    required
                    minLength={6}
                    maxLength={80}
                    autoComplete="off"
                    value={transactionId}
                    onChange={(e) => setTransactionId(e.target.value)}
                    placeholder="e.g. 434912859012 or UPI/434912859012"
                    className="h-9 w-full rounded-md border border-border bg-background px-3 font-mono text-sm text-foreground placeholder:font-sans placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Copy the exact 12-digit UTR / UPI Reference ID from GPay, PhonePe, Paytm, or
                    your bank SMS.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="payment-screenshot"
                    className="block text-xs font-medium text-foreground"
                  >
                    Payment Confirmation Screenshot <span className="text-destructive">*</span>
                  </label>
                  <div className="rounded-lg border border-dashed border-border bg-muted/15 p-4">
                    <input
                      ref={fileInputRef}
                      id="payment-screenshot"
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => handleScreenshotChange(e.target.files?.[0] ?? null)}
                      className="sr-only"
                    />
                    {!screenshotFile ? (
                      <div className="flex flex-col items-center gap-2 py-2 text-center">
                        <Upload className="size-6 text-muted-foreground" />
                        <p className="text-xs text-muted-foreground">
                          Upload PNG, JPEG, or WebP screenshot (max 5 MB). Stored in private
                          verification storage.
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          Choose Screenshot
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3">
                          {screenshotPreviewUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={screenshotPreviewUrl}
                              alt="Selected payment proof preview"
                              className="h-14 w-14 rounded border border-border object-cover"
                            />
                          ) : (
                            <FileImage className="size-8 text-primary" />
                          )}
                          <div className="text-xs">
                            <p className="font-medium text-foreground">{screenshotFile.name}</p>
                            <p className="text-muted-foreground">
                              {(screenshotFile.size / 1024).toFixed(1)} KB
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            Replace
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              handleScreenshotChange(null);
                              if (fileInputRef.current) fileInputRef.current.value = "";
                            }}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="customer-note"
                    className="block text-xs font-medium text-foreground"
                  >
                    Note (Optional)
                  </label>
                  <textarea
                    id="customer-note"
                    rows={2}
                    maxLength={400}
                    value={customerNote}
                    onChange={(e) => setCustomerNote(e.target.value)}
                    placeholder="Optional sender bank name or note for the verifier"
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>

                <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[11px] text-muted-foreground">
                    A payment screenshot alone does not activate your plan; every request is verified
                    against actual transaction settlement.
                  </p>
                  <Button
                    type="submit"
                    disabled={isSubmitting || Boolean(existingPending)}
                    className="shrink-0"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Submitting Proof...
                      </>
                    ) : existingPending ? (
                      "Pending Verification"
                    ) : (
                      "Submit Payment Request"
                    )}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          {/* Customer's submitted manual payment requests */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Your Payment Requests</CardTitle>
              <CardDescription>
                Track verification status, activation window, and rejection reasons.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {requests.length === 0 ? (
                <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
                  No manual payment requests submitted yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {requests.map((req) => {
                    const statusBadge = statusBadgeProps(req.status);
                    return (
                      <div
                        key={req.id}
                        className="flex flex-col gap-3 rounded-lg border border-border bg-muted/15 p-3.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold capitalize text-foreground">
                              {req.plan} ({req.billingInterval})
                            </span>
                            <span className="font-semibold text-foreground tabular-nums">
                              {formatRupeesAmountOnly(req.expectedAmountPaise, req.currency)}
                            </span>
                            <Badge variant="outline" className={statusBadge.className}>
                              {statusBadge.label}
                            </Badge>
                          </div>
                          <p className="text-muted-foreground">
                            TXN ID: <span className="font-mono text-foreground">{req.transactionId}</span>{" "}
                            &middot; Paid {formatReadableDate(req.paymentDate)}
                          </p>
                          {req.status === "approved" && req.activatedExpiresAt && (
                            <p className="text-emerald-800">
                              Active: {formatReadableDate(req.activatedStartAt)} &rarr;{" "}
                              Expires: {formatReadableDate(req.activatedExpiresAt)}
                            </p>
                          )}
                          {req.status === "rejected" && req.rejectionReason && (
                            <p className="flex items-start gap-1 text-destructive">
                              <XCircle className="mt-0.5 size-3.5 shrink-0" />
                              <span>Reason: {req.rejectionReason}</span>
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void openPrivateScreenshotModal(req)}
                            className="h-7 gap-1 text-xs"
                          >
                            <Eye className="size-3.5" />
                            Screenshot
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Private Screenshot Preview Modal */}
      {(modalLoading || modalScreenshotUrl || modalError) && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Payment screenshot for ${modalTitle}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <div className="w-full max-w-xl rounded-xl border border-border bg-background p-4 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
              <p className="text-sm font-semibold text-foreground">{modalTitle}</p>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close screenshot preview"
                onClick={() => {
                  setModalLoading(false);
                  setModalError(null);
                  setModalScreenshotUrl((prev) => {
                    if (prev) URL.revokeObjectURL(prev);
                    return null;
                  });
                }}
              >
                <X className="size-4" />
              </Button>
            </div>
            <div className="mt-4 flex min-h-[220px] items-center justify-center rounded-md bg-muted/30 p-3">
              {modalLoading ? (
                <Loader2 className="size-5 animate-spin text-primary" />
              ) : modalError ? (
                <p className="text-xs text-destructive">{modalError}</p>
              ) : modalScreenshotUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={modalScreenshotUrl}
                  alt={`Payment proof screenshot for ${modalTitle}`}
                  className="max-h-[70vh] rounded object-contain"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
