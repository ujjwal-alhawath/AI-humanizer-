import { BackendApiError } from "@/lib/api-client";
import type { PlanId } from "@/lib/plans";

export interface HumanizerErrorFeedback {
  readonly title: string;
  readonly message: string;
  readonly code: string;
  readonly retryable: boolean;
  readonly action: "none" | "sign-in" | "upgrade";
}

interface QuotaExceededDetails {
  plan?: PlanId;
  limit?: number;
  wordsUsed?: number;
  remainingWords?: number;
  requestedWords?: number;
}

function asQuotaDetails(details: unknown): QuotaExceededDetails | null {
  if (!details || typeof details !== "object" || Array.isArray(details)) {
    return null;
  }
  return details as QuotaExceededDetails;
}

/**
 * Translates backend API, network, authentication, and quota errors into clear,
 * user-safe UI messages without exposing internal diagnostics or credentials.
 */
export function mapHumanizerError(
  error: unknown,
  fallbackPlan?: PlanId,
): HumanizerErrorFeedback {
  if (!(error instanceof BackendApiError)) {
    return {
      title: "Unable to complete rewrite",
      message:
        "An unexpected issue prevented rewriting your text. Your original draft is intact and no credits were deducted.",
      code: "UNEXPECTED_ERROR",
      retryable: true,
      action: "none",
    };
  }

  if (
    error.status === 401 ||
    error.code === "AUTHENTICATION_REQUIRED" ||
    error.code === "INVALID_TOKEN" ||
    error.code === "TOKEN_EXPIRED" ||
    error.code === "AUTH_NOT_CONFIGURED"
  ) {
    return {
      title: "Sign in required",
      message:
        "Please sign in to rewrite text with AI, track your word credits, and save humanization history.",
      code: error.code,
      retryable: false,
      action: "sign-in",
    };
  }

  if (error.code === "WORD_LIMIT_EXCEEDED") {
    const details = asQuotaDetails(error.details);
    const plan = details?.plan ?? fallbackPlan ?? "free";
    const remaining =
      typeof details?.remainingWords === "number" ? details.remainingWords : null;
    const requested =
      typeof details?.requestedWords === "number" ? details.requestedWords : null;

    const usageSuffix =
      remaining !== null && requested !== null
        ? ` You have ${remaining.toLocaleString()} words remaining, while this draft requires ${requested.toLocaleString()} words.`
        : "";

    if (plan === "free") {
      return {
        title: "Free word limit exhausted",
        message: `You have reached your 300 lifetime Free word allowance.${usageSuffix} Upgrade to Pro or Premium, or shorten your draft to fit remaining credits.`,
        code: error.code,
        retryable: false,
        action: "upgrade",
      };
    }

    const planLabel = plan === "premium" ? "Premium" : "Pro";
    const monthlyLabel = plan === "premium" ? "100,000" : "30,000";
    return {
      title: `${planLabel} monthly quota exhausted`,
      message: `Your ${planLabel} allowance (${monthlyLabel} words/month) is exhausted for this billing period.${usageSuffix}`,
      code: error.code,
      retryable: false,
      action: "upgrade",
    };
  }

  if (error.code === "SUBSCRIPTION_INACTIVE") {
    return {
      title: "Subscription inactive",
      message:
        "Your paid subscription is currently inactive. Check your plan details or contact support to reactivate word credits.",
      code: error.code,
      retryable: false,
      action: "upgrade",
    };
  }

  if (
    error.status === 429 ||
    error.code === "AI_RATE_LIMITED" ||
    error.code === "RATE_LIMIT_EXCEEDED"
  ) {
    return {
      title: "Too many requests",
      message:
        "Rate limit reached on the AI service or account. Wait a moment and retry—your original draft is preserved and no credits were deducted.",
      code: error.code,
      retryable: true,
      action: "none",
    };
  }

  if (
    error.status === 504 ||
    error.code === "AI_TIMEOUT" ||
    error.code === "CLIENT_TIMEOUT"
  ) {
    return {
      title: "Request timed out",
      message:
        "The AI provider took too long to finish rewriting. Your draft is safe and no word credits were deducted.",
      code: error.code,
      retryable: true,
      action: "none",
    };
  }

  if (
    error.status === 503 ||
    error.code === "AI_PROVIDER_UNAVAILABLE" ||
    error.code === "AI_NOT_CONFIGURED" ||
    error.code === "AI_MODEL_UNAVAILABLE" ||
    error.code === "AI_PROVIDER_NOT_IMPLEMENTED" ||
    error.code === "DATABASE_UNAVAILABLE"
  ) {
    return {
      title: "AI service temporarily unavailable",
      message:
        "The rewriting service is temporarily unavailable or out of upstream provider capacity. Your original text is preserved and no credits were deducted.",
      code: error.code,
      retryable: true,
      action: "none",
    };
  }

  if (
    error.status === 502 ||
    error.code === "AI_EMPTY_OUTPUT" ||
    error.code === "AI_INVALID_RESPONSE" ||
    error.code === "AI_OUTPUT_INCOMPLETE"
  ) {
    return {
      title: "Incomplete AI response",
      message:
        "The AI service returned an empty or truncated output. Your credits were automatically refunded—please retry or try a shorter passage.",
      code: error.code,
      retryable: true,
      action: "none",
    };
  }

  if (error.code === "MAX_INPUT_WORDS_EXCEEDED") {
    return {
      title: "Draft exceeds per-request word cap",
      message: error.message,
      code: error.code,
      retryable: false,
      action: "none",
    };
  }

  if (error.status === 422 || error.code === "AI_CONTENT_REJECTED") {
    return {
      title: "Content could not be processed",
      message:
        "This text could not be rewritten due to content safety policies. Adjust the passage and try again; no credits were charged.",
      code: error.code,
      retryable: false,
      action: "none",
    };
  }

  if (
    error.status === 400 ||
    error.code === "VALIDATION_ERROR" ||
    error.code === "INVALID_INPUT" ||
    error.code === "EMPTY_TEXT" ||
    error.code === "AI_BAD_REQUEST"
  ) {
    return {
      title: "Invalid input",
      message: error.message,
      code: error.code,
      retryable: false,
      action: "none",
    };
  }

  if (error.status === 0 || error.code === "NETWORK_ERROR") {
    return {
      title: "Network connection failed",
      message:
        "Could not connect to the Humanize AI backend API. Check your connection or ensure the backend server is running, then retry.",
      code: error.code,
      retryable: true,
      action: "none",
    };
  }

  return {
    title: "Rewrite request failed",
    message:
      "We could not complete your rewrite right now. Your text was preserved and any reserved credits were refunded.",
    code: error.code,
    retryable: true,
    action: "none",
  };
}
