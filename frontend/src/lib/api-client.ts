import type {
  ApiErrorResponse,
  ApiSuccessResponse,
  BillingCheckoutDto,
  BillingPlanDto,
  BillingStatusDto,
  BillingVerificationResultDto,
  BillingVerifyPayload,
  DashboardDataDto,
  HealthCheckData,
  HumanizeRequestPayload,
  HumanizeResponseDto,
  PaidPlanId,
  PaginatedHistoryDto,
  SubscriptionSummaryDto,
  UserProfileDto,
} from "@/types/api";

const DEFAULT_DEV_API_BASE_URL = "http://localhost:5000/api/v1";
const DEFAULT_HUMANIZE_TIMEOUT_MS = 65_000;

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, "");
  }
  if (process.env.NODE_ENV === "production") {
    return "";
  }
  return DEFAULT_DEV_API_BASE_URL;
}

export function isApiBaseUrlConfigured(): boolean {
  return getApiBaseUrl().length > 0;
}

export class BackendApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, code: string, details?: unknown) {
    super(message);
    this.name = "BackendApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseApiResponse<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as
    | ApiSuccessResponse<T>
    | ApiErrorResponse
    | null;

  if (!response.ok || !body || !body.success) {
    const errorCode =
      body && !body.success && body.error?.code ? body.error.code : `HTTP_${response.status}`;
    const errorMessage =
      body && !body.success && body.error?.message
        ? body.error.message
        : `Request failed with HTTP ${response.status}`;
    const errorDetails = body && !body.success ? body.error?.details : undefined;
    throw new BackendApiError(errorMessage, response.status, errorCode, errorDetails);
  }

  return body.data;
}

async function apiFetch<T>(
  path: string,
  options: {
    method: "GET" | "POST";
    bearerToken?: string;
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timer =
    options.timeoutMs && options.timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, options.timeoutMs)
      : null;

  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (options.bearerToken) {
    headers.Authorization = `Bearer ${options.bearerToken}`;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  try {
    const apiBaseUrl = getApiBaseUrl();
    if (!apiBaseUrl) {
      throw new BackendApiError(
        "Backend API endpoint (NEXT_PUBLIC_API_URL) is not configured for this environment.",
        500,
        "API_URL_NOT_CONFIGURED",
      );
    }

    const response = await fetch(`${apiBaseUrl}${path}`, {
      method: options.method,
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      cache: "no-store",
      signal: controller.signal,
    });

    return await parseApiResponse<T>(response);
  } catch (error) {
    if (error instanceof BackendApiError) {
      throw error;
    }
    if (timedOut) {
      throw new BackendApiError(
        "The request timed out before completion. No credits were deducted.",
        504,
        "CLIENT_TIMEOUT",
      );
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    throw new BackendApiError(
      "Unable to reach the Humanize AI backend API server.",
      0,
      "NETWORK_ERROR",
    );
  } finally {
    if (timer) clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function fetchBackendHealth(signal?: AbortSignal): Promise<HealthCheckData> {
  return apiFetch<HealthCheckData>("/health", { method: "GET", signal });
}

export async function initializeAuthenticatedUser(
  bearerToken: string,
): Promise<{ user: UserProfileDto; created: boolean }> {
  return apiFetch<{ user: UserProfileDto; created: boolean }>("/users/init", {
    method: "POST",
    bearerToken,
    body: {},
  });
}

export interface VerifiedSessionInfo {
  verified: true;
  clerkUserId: string;
  sessionId: string | null;
  databaseStatus: string;
}

export async function fetchVerifiedSession(
  bearerToken: string,
): Promise<VerifiedSessionInfo> {
  return apiFetch<VerifiedSessionInfo>("/users/session", {
    method: "GET",
    bearerToken,
  });
}

export async function fetchAuthenticatedDashboard(
  bearerToken: string,
  historyLimit = 10,
  signal?: AbortSignal,
): Promise<DashboardDataDto> {
  const params = new URLSearchParams({ limit: String(historyLimit) });
  return apiFetch<DashboardDataDto>(`/dashboard?${params.toString()}`, {
    method: "GET",
    bearerToken,
    signal,
  });
}

export async function fetchUserHistory(
  bearerToken: string,
  page = 1,
  limit = 10,
  signal?: AbortSignal,
): Promise<PaginatedHistoryDto> {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  return apiFetch<PaginatedHistoryDto>(`/history?${params.toString()}`, {
    method: "GET",
    bearerToken,
    signal,
  });
}

export async function humanizeTextRequest(
  bearerToken: string,
  payload: HumanizeRequestPayload,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_HUMANIZE_TIMEOUT_MS,
): Promise<HumanizeResponseDto> {
  return apiFetch<HumanizeResponseDto>("/humanize", {
    method: "POST",
    bearerToken,
    body: payload,
    signal,
    timeoutMs,
  });
}

export async function fetchBillingPlans(signal?: AbortSignal): Promise<{ plans: BillingPlanDto[] }> {
  return apiFetch<{ plans: BillingPlanDto[] }>("/billing/plans", {
    method: "GET",
    signal,
  });
}

export async function fetchBillingStatus(
  bearerToken: string,
  signal?: AbortSignal,
): Promise<BillingStatusDto> {
  return apiFetch<BillingStatusDto>("/billing/status", {
    method: "GET",
    bearerToken,
    signal,
  });
}

export async function createBillingCheckout(
  bearerToken: string,
  plan: PaidPlanId,
  signal?: AbortSignal,
): Promise<BillingCheckoutDto> {
  return apiFetch<BillingCheckoutDto>("/billing/checkout", {
    method: "POST",
    bearerToken,
    body: { plan },
    signal,
  });
}

export async function verifyBillingPayment(
  bearerToken: string,
  payload: BillingVerifyPayload,
  signal?: AbortSignal,
): Promise<BillingVerificationResultDto> {
  return apiFetch<BillingVerificationResultDto>("/billing/verify", {
    method: "POST",
    bearerToken,
    body: payload,
    signal,
  });
}

export async function cancelActiveSubscription(
  bearerToken: string,
  cancelAtCycleEnd = true,
  signal?: AbortSignal,
): Promise<{ subscription: SubscriptionSummaryDto }> {
  return apiFetch<{ subscription: SubscriptionSummaryDto }>("/billing/cancel", {
    method: "POST",
    bearerToken,
    body: { cancelAtCycleEnd },
    signal,
  });
}
