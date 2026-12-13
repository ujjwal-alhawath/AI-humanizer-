"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@clerk/nextjs";
import {
  AlertCircle,
  Check,
  ClipboardPaste,
  Copy,
  FileText,
  Gauge,
  Info,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { HistoryBrowser } from "@/components/history/history-browser";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  fetchAuthenticatedDashboard,
  fetchUserHistory,
  humanizeTextRequest,
} from "@/lib/api-client";
import {
  mapHumanizerError,
  type HumanizerErrorFeedback,
} from "@/lib/humanizer-errors";
import { COMMERCIAL_PLANS, FREE_PLAN, type PlanId } from "@/lib/plans";
import { computeTextMetrics } from "@/lib/text-metrics";
import type {
  DashboardDataDto,
  HumanizationHistoryItemDto,
  HumanizeLength,
  HumanizeResponseDto,
  HumanizeTone,
  PaginatedHistoryDto,
} from "@/types/api";

type WritingToneLabel = "Natural" | "Professional" | "Academic" | "Friendly";
type WritingLengthLabel = "Concise" | "Balanced" | "Expanded";

interface OptionDetail<TLabel extends string, TEnum extends string> {
  readonly label: TLabel;
  readonly apiValue: TEnum;
  readonly description: string;
}

const MAX_WORDS_PER_REQUEST = 3000;

const TONE_OPTIONS: readonly OptionDetail<WritingToneLabel, HumanizeTone>[] = [
  {
    label: "Natural",
    apiValue: "natural",
    description: "Everyday conversational flow with zero robotic phrasing",
  },
  {
    label: "Professional",
    apiValue: "professional",
    description: "Polished, clear business prose suitable for stakeholders",
  },
  {
    label: "Academic",
    apiValue: "academic",
    description: "Structured, objective phrasing preserving scholarly precision",
  },
  {
    label: "Friendly",
    apiValue: "friendly",
    description: "Warm, approachable tone ideal for outreach and blogs",
  },
];

const LENGTH_OPTIONS: readonly OptionDetail<WritingLengthLabel, HumanizeLength>[] = [
  {
    label: "Concise",
    apiValue: "concise",
    description: "Tighten wordy sentences while preserving every key fact",
  },
  {
    label: "Balanced",
    apiValue: "balanced",
    description: "Keep roughly the same word count as the original text",
  },
  {
    label: "Expanded",
    apiValue: "expanded",
    description: "Add smooth transitions and clarity for complex points",
  },
];

const SAMPLE_DRAFT =
  "In order to optimize cross-functional collaboration metrics, our engineering division must prioritize the systematic implementation of modular documentation protocols across Q3 deliverables, thereby ensuring a 24% reduction in onboarding friction.";

interface AuthBridgeState {
  readonly clerkConfigured: boolean;
  readonly isLoaded: boolean;
  readonly isSignedIn: boolean;
  readonly getToken: () => Promise<string | null>;
}

interface QuotaBannerState {
  readonly plan: PlanId;
  readonly planName: string;
  readonly quotaLabel: string;
  readonly billingPeriod: string;
  readonly wordsUsed: number;
  readonly wordLimit: number;
  readonly remainingWords: number;
  readonly usagePercentage: number;
}

function buildQuotaStateFromDashboard(data: DashboardDataDto): QuotaBannerState {
  const planMeta = COMMERCIAL_PLANS.find((plan) => plan.id === data.user.plan) ?? FREE_PLAN;
  const wordLimit =
    data.user.wordLimit ||
    (data.user.plan === "free"
      ? data.user.freeWordLimit
      : data.subscription.monthlyWordLimit || planMeta.wordLimit);
  const wordsUsed = data.user.wordsUsed;
  const remainingWords = Math.max(0, data.user.remainingWords);
  const usagePercentage =
    wordLimit > 0
      ? Math.min(100, Math.round((wordsUsed / wordLimit) * 100))
      : data.user.usagePercentage;

  return {
    plan: data.user.plan,
    planName: planMeta.name,
    quotaLabel: planMeta.quotaLabel,
    billingPeriod: data.usage.billingPeriod,
    wordsUsed,
    wordLimit,
    remainingWords,
    usagePercentage,
  };
}

function buildQuotaStateFromResponse(
  response: HumanizeResponseDto,
): QuotaBannerState {
  const planMeta =
    COMMERCIAL_PLANS.find((plan) => plan.id === response.quota.plan) ?? FREE_PLAN;
  const wordLimit = response.quota.wordLimit || planMeta.wordLimit;
  const wordsUsed = response.quota.wordsUsed;
  const remainingWords = Math.max(0, response.quota.remainingWords);
  const usagePercentage =
    wordLimit > 0 ? Math.min(100, Math.round((wordsUsed / wordLimit) * 100)) : 0;

  return {
    plan: response.quota.plan,
    planName: planMeta.name,
    quotaLabel: planMeta.quotaLabel,
    billingPeriod: response.quota.billingPeriod,
    wordsUsed,
    wordLimit,
    remainingWords,
    usagePercentage,
  };
}

function ClerkHumanizerBridge() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  return (
    <HumanizerEditorView
      authState={{
        clerkConfigured: true,
        isLoaded,
        isSignedIn: Boolean(isSignedIn),
        getToken: () => getToken(),
      }}
    />
  );
}

export function HumanizerWorkspace({
  clerkConfigured = true,
}: {
  readonly clerkConfigured?: boolean;
}) {
  if (!clerkConfigured) {
    return (
      <HumanizerEditorView
        authState={{
          clerkConfigured: false,
          isLoaded: true,
          isSignedIn: false,
          getToken: async () => null,
        }}
      />
    );
  }

  return <ClerkHumanizerBridge />;
}

function HumanizerEditorView({
  authState,
}: {
  readonly authState: AuthBridgeState;
}) {
  const [sourceText, setSourceText] = useState("");
  const [tone, setTone] = useState<WritingToneLabel>("Natural");
  const [length, setLength] = useState<WritingLengthLabel>("Balanced");
  const [copiedTarget, setCopiedTarget] = useState<"source" | "output" | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const activeAbortRef = useRef<AbortController | null>(null);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorSectionRef = useRef<HTMLDivElement | null>(null);

  const [rewriteResult, setRewriteResult] = useState<HumanizeResponseDto | null>(null);
  const [errorFeedback, setErrorFeedback] = useState<HumanizerErrorFeedback | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  const [quota, setQuota] = useState<QuotaBannerState | null>(null);
  const quotaPlanRef = useRef<PlanId | undefined>(undefined);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [quotaError, setQuotaError] = useState<string | null>(null);

  useEffect(() => {
    quotaPlanRef.current = quota?.plan;
  }, [quota?.plan]);

  const [historyData, setHistoryData] = useState<PaginatedHistoryDto | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyPage, setHistoryPage] = useState(1);

  const { isLoaded, isSignedIn, getToken, clerkConfigured } = authState;
  const getTokenRef = useRef(getToken);
  useEffect(() => {
    getTokenRef.current = getToken;
  }, [getToken]);

  const fetchAccountSnapshot = useCallback(
    async (page: number, signal?: AbortSignal) => {
      const token = await getTokenRef.current();
      if (!token) {
        return null;
      }
      const [dashboardResult, paginatedHistory] = await Promise.all([
        fetchAuthenticatedDashboard(token, 10, signal),
        fetchUserHistory(token, page, 6, signal),
      ]);
      return { dashboardResult, paginatedHistory };
    },
    [],
  );

  const refreshHistoryList = useCallback(async (page = 1, signal?: AbortSignal) => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const token = await getTokenRef.current();
      if (!token || signal?.aborted) return;
      const next = await fetchUserHistory(token, page, 6, signal);
      if (signal?.aborted) return;
      setHistoryData(next);
      setHistoryPage(next.pagination.page);
    } catch {
      if (!signal?.aborted) {
        setHistoryError("Unable to sync saved history right now.");
      }
    } finally {
      if (!signal?.aborted) {
        setHistoryLoading(false);
      }
    }
  }, []);

  const syncAccountData = useCallback(
    async (page = 1, signal?: AbortSignal) => {
      if (!isLoaded || !isSignedIn) {
        return;
      }

      setQuotaLoading(true);
      setHistoryLoading(true);
      setQuotaError(null);
      setHistoryError(null);

      try {
        const snapshot = await fetchAccountSnapshot(page, signal);
        if (signal?.aborted) return;

        if (!snapshot) {
          setQuotaError("Unable to verify session token. Sign in again to load credits.");
          return;
        }

        setQuota(buildQuotaStateFromDashboard(snapshot.dashboardResult));
        setHistoryData(snapshot.paginatedHistory);
        setHistoryPage(snapshot.paginatedHistory.pagination.page);
      } catch (error) {
        if (signal?.aborted) return;
        const mapped = mapHumanizerError(error, quotaPlanRef.current);
        setQuotaError(mapped.message);
        setHistoryError("Unable to sync saved history right now.");
      } finally {
        if (!signal?.aborted) {
          setQuotaLoading(false);
          setHistoryLoading(false);
        }
      }
    },
    [fetchAccountSnapshot, isLoaded, isSignedIn],
  );

  useEffect(() => {
    if (!isLoaded || !isSignedIn) {
      return;
    }

    const controller = new AbortController();

    async function loadInitialAccountState() {
      setQuotaLoading(true);
      setHistoryLoading(true);
      try {
        const snapshot = await fetchAccountSnapshot(1, controller.signal);
        if (controller.signal.aborted) return;

        if (!snapshot) {
          setQuotaError("Unable to verify session token. Sign in again to load credits.");
          return;
        }

        setQuotaError(null);
        setHistoryError(null);
        setQuota(buildQuotaStateFromDashboard(snapshot.dashboardResult));
        setHistoryData(snapshot.paginatedHistory);
        setHistoryPage(snapshot.paginatedHistory.pagination.page);
      } catch (error) {
        if (controller.signal.aborted) return;
        const mapped = mapHumanizerError(error, quotaPlanRef.current);
        setQuotaError(mapped.message);
        setHistoryError("Unable to sync saved history right now.");
      } finally {
        if (!controller.signal.aborted) {
          setQuotaLoading(false);
          setHistoryLoading(false);
        }
      }
    }

    void loadInitialAccountState();
    return () => {
      controller.abort();
      activeAbortRef.current?.abort();
      if (copyResetTimerRef.current) {
        clearTimeout(copyResetTimerRef.current);
      }
    };
  }, [fetchAccountSnapshot, isLoaded, isSignedIn]);

  async function handleHistoryPageChange(nextPage: number) {
    if (!isSignedIn) return;
    setHistoryLoading(true);
    setHistoryError(null);

    try {
      const token = await getTokenRef.current();
      if (!token) {
        setHistoryError("Sign in again to view saved history.");
        return;
      }
      const next = await fetchUserHistory(token, nextPage, 6);
      setHistoryData(next);
      setHistoryPage(next.pagination.page);
    } catch {
      setHistoryError("Unable to load the requested history page.");
    } finally {
      setHistoryLoading(false);
    }
  }

  const metrics = computeTextMetrics(sourceText);
  const rewrittenText = rewriteResult?.humanizedText ?? "";
  const outputMetrics = computeTextMetrics(rewrittenText);

  const selectedToneMeta =
    TONE_OPTIONS.find((option) => option.label === tone) ?? TONE_OPTIONS[0]!;
  const selectedLengthMeta =
    LENGTH_OPTIONS.find((option) => option.label === length) ?? LENGTH_OPTIONS[1]!;

  const exceedsRequestCap = metrics.words > MAX_WORDS_PER_REQUEST;
  const exceedsVisibleCredits =
    quota !== null && metrics.words > 0 && metrics.words > quota.remainingWords;

  async function handlePaste() {
    if (!navigator.clipboard?.readText) {
      setInfoNotice(
        "Clipboard read is unavailable in this browser. Paste directly with Ctrl+V / Cmd+V.",
      );
      return;
    }

    try {
      const clipboardText = await navigator.clipboard.readText();
      if (!clipboardText) {
        setInfoNotice("Your clipboard is currently empty.");
        return;
      }
      setSourceText(clipboardText);
      setErrorFeedback(null);
      setInfoNotice(null);
    } catch {
      setInfoNotice(
        "Clipboard permission was denied. Paste directly into the editor using Ctrl+V / Cmd+V.",
      );
    }
  }

  function handleClear() {
    if (isSubmittingRef.current) return;
    setSourceText("");
    setRewriteResult(null);
    setErrorFeedback(null);
    setInfoNotice(null);
    setCopiedTarget(null);
  }

  function handleInsertSample() {
    if (isSubmittingRef.current) return;
    setSourceText(SAMPLE_DRAFT);
    setErrorFeedback(null);
    setInfoNotice(null);
  }

  async function handleCopy(text: string, target: "source" | "output") {
    if (!text.trim() || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      if (copyResetTimerRef.current) {
        clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = setTimeout(() => {
        setCopiedTarget((current) => (current === target ? null : current));
      }, 2000);
    } catch {
      setInfoNotice("Unable to write to clipboard. Select and copy the text manually.");
    }
  }

  function handleLoadHistoryItem(item: HumanizationHistoryItemDto) {
    if (isSubmittingRef.current) return;
    setSourceText(item.originalText);
    setTone(item.tone);
    setErrorFeedback(null);
    setInfoNotice("Loaded saved draft and output into the comparison workspace.");
    setRewriteResult({
      historyId: item.id,
      originalText: item.originalText,
      humanizedText: item.rewrittenText,
      tone: item.tone.toLowerCase() as HumanizeTone,
      length: "balanced",
      originalWordCount: item.wordCount,
      outputWordCount: computeTextMetrics(item.rewrittenText).words,
      provider: "history",
      model: "saved-record",
      quota: {
        plan: quota?.plan ?? "free",
        billingPeriod: quota?.billingPeriod ?? "lifetime",
        wordsUsed: quota?.wordsUsed ?? 0,
        wordLimit: quota?.wordLimit ?? FREE_PLAN.wordLimit,
        remainingWords: quota?.remainingWords ?? FREE_PLAN.wordLimit,
      },
      createdAt: item.createdAt,
    });
    editorSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function handleHumanize() {
    if (isSubmittingRef.current) {
      return;
    }

    setErrorFeedback(null);
    setInfoNotice(null);

    if (metrics.words === 0) {
      setInfoNotice(
        "Enter or paste text in the Original Text editor before clicking Humanize.",
      );
      return;
    }

    if (exceedsRequestCap) {
      setErrorFeedback({
        title: "Draft exceeds per-request word cap",
        message: `Input text has ${metrics.words.toLocaleString()} words, which exceeds the ${MAX_WORDS_PER_REQUEST.toLocaleString()}-word maximum per request. Shorten or split the passage before submitting.`,
        code: "MAX_INPUT_WORDS_EXCEEDED",
        retryable: false,
        action: "none",
      });
      return;
    }

    if (!clerkConfigured) {
      setErrorFeedback({
        title: "Authentication unavailable",
        message:
          "Clerk authentication is not configured in this frontend environment. Configure Clerk keys to sign in and humanize text.",
        code: "AUTH_NOT_CONFIGURED",
        retryable: false,
        action: "none",
      });
      return;
    }

    if (!isLoaded) {
      setInfoNotice("Checking authentication status—please wait a moment and try again.");
      return;
    }

    if (!isSignedIn) {
      setErrorFeedback({
        title: "Sign in required",
        message:
          "Please sign in to rewrite text with AI, deduct word credits from your allowance, and save your history.",
        code: "AUTHENTICATION_REQUIRED",
        retryable: false,
        action: "sign-in",
      });
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    const controller = new AbortController();
    activeAbortRef.current = controller;

    try {
      const token = await getTokenRef.current();
      if (!token) {
        setErrorFeedback({
          title: "Sign in required",
          message:
            "Your session could not be verified. Please sign in again to continue—your draft has been preserved.",
          code: "AUTHENTICATION_REQUIRED",
          retryable: false,
          action: "sign-in",
        });
        return;
      }

      const result = await humanizeTextRequest(
        token,
        {
          text: sourceText,
          tone: selectedToneMeta.apiValue,
          length: selectedLengthMeta.apiValue,
        },
        controller.signal,
      );

      setRewriteResult(result);
      setQuota(buildQuotaStateFromResponse(result));
      setCopiedTarget(null);

      // Quota is returned directly in the /humanize response; only refresh saved history list
      await refreshHistoryList(1);
    } catch (error) {
      if (controller.signal.aborted && error instanceof Error && error.name === "AbortError") {
        return;
      }

      setErrorFeedback(mapHumanizerError(error, quota?.plan));

      // Re-sync account credits cleanly after failures to reflect any automatic credit refund
      if (isSignedIn) {
        void syncAccountData(historyPage);
      }
    } finally {
      activeAbortRef.current = null;
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Live Credit & Account Status Bar */}
      <Card className="border-border/80 shadow-xs">
        <CardContent className="flex flex-col gap-4 pt-1 md:flex-row md:items-center md:justify-between">
          {!isLoaded ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              Checking authentication status...
            </div>
          ) : !isSignedIn ? (
            <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 size-4 shrink-0 text-indigo-600" />
                <div>
                  <p className="text-sm font-medium text-foreground">
                    Sign in to unlock AI rewriting &amp; credit tracking
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Free accounts start with {FREE_PLAN.quotaLabel}. All deductions and
                    history are verified securely on the server.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Link
                  href="/sign-in?redirect_url=/humanizer"
                  className={buttonVariants({ variant: "outline", size: "sm" })}
                >
                  Sign in
                </Link>
                <Link
                  href="/sign-up?redirect_url=/humanizer"
                  className={buttonVariants({ size: "sm" })}
                >
                  Create Free Account
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">
                    {quota ? `${quota.planName} Plan` : "Loading Plan..."}
                  </Badge>
                  {quota && (
                    <Badge variant="outline" className="font-normal">
                      {quota.quotaLabel}
                    </Badge>
                  )}
                  {quota && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      <strong className="text-foreground">
                        {quota.remainingWords.toLocaleString()}
                      </strong>{" "}
                      words remaining ·{" "}
                      {quota.wordsUsed.toLocaleString()} /{" "}
                      {quota.wordLimit.toLocaleString()} used ({quota.usagePercentage}%)
                    </span>
                  )}
                  {quotaError && (
                    <span className="text-xs text-amber-700">{quotaError}</span>
                  )}
                </div>

                <Progress
                  value={quota?.usagePercentage ?? 0}
                  aria-label="Account word credit usage"
                  className="max-w-xl"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={quotaLoading || isSubmitting}
                  onClick={() => void syncAccountData(historyPage)}
                >
                  <RefreshCw
                    className={`size-3.5 ${quotaLoading ? "animate-spin" : ""}`}
                  />
                  Sync Credits
                </Button>
                <Link
                  href="/dashboard"
                  className={buttonVariants({ variant: "ghost", size: "sm" })}
                >
                  <Gauge className="size-3.5" />
                  Dashboard
                </Link>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Control Toolbar */}
      <Card className="border-border/80 shadow-xs">
        <CardContent className="flex flex-col gap-3 pt-1">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="grid gap-4 sm:grid-cols-2 lg:flex lg:items-end lg:gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="writing-tone-select"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Writing Tone
                </label>
                <Select
                  value={tone}
                  disabled={isSubmitting}
                  onValueChange={(value) => {
                    if (value) setTone(value as WritingToneLabel);
                  }}
                >
                  <SelectTrigger id="writing-tone-select" className="w-full sm:w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TONE_OPTIONS.map((option) => (
                      <SelectItem key={option.label} value={option.label}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="writing-length-select"
                  className="text-xs font-medium text-muted-foreground"
                >
                  Output Length
                </label>
                <Select
                  value={length}
                  disabled={isSubmitting}
                  onValueChange={(value) => {
                    if (value) setLength(value as WritingLengthLabel);
                  }}
                >
                  <SelectTrigger id="writing-length-select" className="w-full sm:w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LENGTH_OPTIONS.map((option) => (
                      <SelectItem key={option.label} value={option.label}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSubmitting}
                onClick={handleInsertSample}
              >
                <FileText className="size-3.5" />
                Insert Sample
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSubmitting}
                onClick={() => void handlePaste()}
              >
                <ClipboardPaste className="size-3.5" />
                Paste
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClear}
                disabled={
                  isSubmitting ||
                  (sourceText.length === 0 &&
                    rewriteResult === null &&
                    errorFeedback === null &&
                    infoNotice === null)
                }
              >
                <Trash2 className="size-3.5" />
                Clear
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={isSubmitting}
                onClick={() => void handleHumanize()}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Humanizing...
                  </>
                ) : (
                  <>
                    <Sparkles className="size-3.5" />
                    Humanize Text
                  </>
                )}
              </Button>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {selectedToneMeta.description} · {selectedLengthMeta.description}
          </p>
        </CardContent>
      </Card>

      {/* Error & Validation Banners */}
      {errorFeedback && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-destructive/35 bg-destructive/5 px-4 py-3.5 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div>
              <p className="font-semibold text-foreground">{errorFeedback.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {errorFeedback.message}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {errorFeedback.action === "sign-in" && (
              <Link
                href="/sign-in?redirect_url=/humanizer"
                className={buttonVariants({ size: "sm" })}
              >
                Sign in
              </Link>
            )}
            {errorFeedback.action === "upgrade" && (
              <Link
                href="/pricing"
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                View Plans
              </Link>
            )}
            {errorFeedback.retryable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSubmitting}
                onClick={() => void handleHumanize()}
              >
                <RotateCcw className="size-3.5" />
                Retry
              </Button>
            )}
          </div>
        </div>
      )}

      {infoNotice && !errorFeedback && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-50/70 px-4 py-3 text-sm text-amber-950"
        >
          <Info className="mt-0.5 size-4 shrink-0 text-amber-700" />
          <p className="leading-relaxed">{infoNotice}</p>
        </div>
      )}

      {/* Side-by-Side Comparison Workspace */}
      <div ref={editorSectionRef} className="grid gap-5 lg:grid-cols-2">
        {/* Original Text Editor */}
        <Card className="flex flex-col border-border/80 shadow-xs">
          <CardHeader className="border-b pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap">
              <div className="min-w-0">
                <CardTitle className="text-base">Original Text</CardTitle>
                <CardDescription>
                  Paste or write the text you want refined
                </CardDescription>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Badge
                  variant={exceedsRequestCap ? "destructive" : "secondary"}
                  className="font-mono tabular-nums"
                >
                  {metrics.words} {metrics.words === 1 ? "word" : "words"}
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={metrics.words === 0}
                  onClick={() => void handleCopy(sourceText, "source")}
                  aria-label="Copy original text"
                >
                  {copiedTarget === "source" ? (
                    <>
                      <Check className="size-3.5 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" />
                      Copy
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col gap-3 pt-4">
            <label htmlFor="source-text-input" className="sr-only">
              Original text to humanize
            </label>
            <Textarea
              id="source-text-input"
              value={sourceText}
              disabled={isSubmitting}
              aria-invalid={exceedsRequestCap}
              aria-describedby="source-text-limit-hint"
              onChange={(event) => {
                setSourceText(event.target.value);
                if (infoNotice) setInfoNotice(null);
              }}
              placeholder="Paste robotic, overly formal, or repetitive text here..."
              className="min-h-[280px] flex-1 resize-y rounded-lg border-border/80 bg-background p-3.5 text-sm leading-relaxed"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
              <div className="flex flex-wrap items-center gap-3 tabular-nums">
                <span>{metrics.characters} characters</span>
                <span>{metrics.sentences} sentences</span>
                <span>
                  {metrics.readingMinutes > 0
                    ? `~${metrics.readingMinutes} min read`
                    : "0 min read"}
                </span>
              </div>
              {exceedsRequestCap ? (
                <span id="source-text-limit-hint" className="font-medium text-destructive">
                  Exceeds {MAX_WORDS_PER_REQUEST.toLocaleString()}-word limit per request
                </span>
              ) : exceedsVisibleCredits ? (
                <span id="source-text-limit-hint" className="font-medium text-amber-700">
                  Exceeds remaining allowance ({quota?.remainingWords.toLocaleString()} words)
                </span>
              ) : (
                <span id="source-text-limit-hint">
                  Max {MAX_WORDS_PER_REQUEST.toLocaleString()} words / request
                </span>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Humanized Output Comparison Pane */}
        <Card className="flex flex-col border-border/80 bg-muted/15 shadow-xs">
          <CardHeader className="border-b pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:flex-nowrap">
              <div className="min-w-0">
                <CardTitle className="text-base">Rewritten Output</CardTitle>
                <CardDescription>
                  Meaning-preserved natural version for comparison
                </CardDescription>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Badge variant="outline" className="font-mono tabular-nums">
                  {outputMetrics.words} {outputMetrics.words === 1 ? "word" : "words"}
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={rewrittenText.length === 0 || isSubmitting}
                  onClick={() => void handleCopy(rewrittenText, "output")}
                  aria-label="Copy rewritten output"
                >
                  {copiedTarget === "output" ? (
                    <>
                      <Check className="size-3.5 text-emerald-600" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" />
                      Copy Output
                    </>
                  )}
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col justify-between gap-3 pt-4">
            {isSubmitting ? (
              <div
                role="status"
                aria-live="polite"
                className="flex min-h-[280px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/80 p-6 text-center"
              >
                <div className="flex size-11 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                  <Loader2 className="size-5 animate-spin" />
                </div>
                <h3 className="mt-4 text-sm font-semibold text-foreground">
                  Rewriting in {tone} tone ({length} length)...
                </h3>
                <p className="mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground">
                  Improving natural readability while keeping your facts, figures, and meaning
                  intact. Do not refresh or double-submit.
                </p>
              </div>
            ) : rewriteResult ? (
              <div className="flex flex-1 flex-col gap-3">
                <label htmlFor="rewritten-text-output" className="sr-only">
                  Rewritten text output
                </label>
                <Textarea
                  id="rewritten-text-output"
                  readOnly
                  value={rewriteResult.humanizedText}
                  className="min-h-[280px] flex-1 resize-y rounded-lg border-border/80 bg-background p-3.5 text-sm leading-relaxed"
                />
              </div>
            ) : (
              <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-background/70 p-6 text-center">
                <div className="flex size-11 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                  <Sparkles className="size-5" />
                </div>
                <h3 className="mt-4 text-sm font-semibold text-foreground">
                  Ready to Humanize
                </h3>
                <p className="mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground">
                  Enter your text on the left, choose a tone and length, and click{" "}
                  <strong>Humanize Text</strong> to generate a natural rewrite.
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <Badge variant="secondary">Tone: {tone}</Badge>
                  <Badge variant="secondary">Length: {length}</Badge>
                  <Badge variant="outline" className="tabular-nums">
                    Input: {metrics.words} words
                  </Badge>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
              {rewriteResult ? (
                <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
                  <span>{outputMetrics.characters} characters</span>
                  <span>
                    {rewriteResult.originalWordCount} -&gt; {rewriteResult.outputWordCount}{" "}
                    words
                  </span>
                  {rewriteResult.provider !== "history" && (
                    <Badge variant="outline" className="text-[11px] font-normal">
                      {rewriteResult.provider} · {rewriteResult.model}
                    </Badge>
                  )}
                </div>
              ) : (
                <span>Strict fact &amp; meaning preservation enabled</span>
              )}
              <Link
                href="/pricing"
                className={buttonVariants({
                  variant: "link",
                  size: "xs",
                  className: "h-auto p-0 text-xs",
                })}
              >
                Compare word plans
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Saved Account Humanization History */}
      {isSignedIn && (
        <HistoryBrowser
          title="Recent Rewrites"
          description="Persisted rewrites synced from MongoDB — inspect original vs. humanized text or load a past draft"
          items={historyData?.items ?? []}
          loading={historyLoading}
          error={historyError}
          pagination={historyData?.pagination ?? null}
          onPageChange={(nextPage) => void handleHistoryPageChange(nextPage)}
          onRefresh={() => void syncAccountData(historyPage)}
          onLoadIntoEditor={handleLoadHistoryItem}
        />
      )}
    </div>
  );
}
