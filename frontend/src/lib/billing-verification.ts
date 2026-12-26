import { BackendApiError, verifyBillingPayment } from "@/lib/api-client";
import type { BillingVerificationResultDto } from "@/types/api";

export type FreshTokenGetter = (options?: {
  readonly skipCache?: boolean;
}) => Promise<string | null>;

export interface VerifyBillingWithFreshTokenOptions {
  readonly orderId: string;
  readonly initialToken?: string | null;
  readonly getToken: FreshTokenGetter;
  readonly verifyFn?: typeof verifyBillingPayment;
  readonly pollForPending?: boolean;
  readonly maxPendingPolls?: number;
  readonly pollIntervalMs?: number;
  readonly signal?: AbortSignal;
}

const DEFAULT_MAX_PENDING_POLLS = 2;
const DEFAULT_POLL_INTERVAL_MS = 1500;

function isAuthError(error: unknown): error is BackendApiError {
  if (!(error instanceof BackendApiError)) return false;
  return (
    error.status === 401 ||
    error.code === "TOKEN_EXPIRED" ||
    error.code === "INVALID_TOKEN" ||
    error.code === "AUTHENTICATION_REQUIRED"
  );
}

async function resolveFreshToken(
  getToken: FreshTokenGetter,
  fallbackToken?: string | null,
): Promise<string | null> {
  try {
    const fresh = await getToken({ skipCache: true });
    if (fresh) return fresh;
  } catch {
    // Fall back to default token acquisition below
  }

  try {
    const standard = await getToken();
    if (standard) return standard;
  } catch {
    // Ignore and evaluate fallbackToken below
  }

  return fallbackToken ?? null;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal?.aborted);
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Verifies a Cashfree order with the backend using a freshly minted session JWT so
 * long customer checkouts (>60s Clerk JWT lifetime) never fail post-payment verification.
 * Automatically retries once on 401 TOKEN_EXPIRED and polls briefly for async settlement.
 */
export async function verifyBillingPaymentWithFreshToken(
  options: VerifyBillingWithFreshTokenOptions,
): Promise<BillingVerificationResultDto> {
  const {
    orderId,
    initialToken = null,
    getToken,
    verifyFn = verifyBillingPayment,
    pollForPending = true,
    maxPendingPolls = DEFAULT_MAX_PENDING_POLLS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    signal,
  } = options;

  async function verifyOnceWithRefresh(): Promise<BillingVerificationResultDto> {
    const token = await resolveFreshToken(getToken, initialToken);
    if (!token) {
      throw new BackendApiError(
        "Your session expired while returning from checkout. Sign in again to confirm your payment status.",
        401,
        "AUTHENTICATION_REQUIRED",
      );
    }

    try {
      return await verifyFn(token, { order_id: orderId });
    } catch (err) {
      if (!isAuthError(err)) {
        throw err;
      }

      const refreshedToken = await resolveFreshToken(getToken, null);
      if (!refreshedToken || refreshedToken === token) {
        throw err;
      }

      return await verifyFn(refreshedToken, { order_id: orderId });
    }
  }

  let result = await verifyOnceWithRefresh();

  if (pollForPending && result.verificationStatus === "pending") {
    for (let attempt = 0; attempt < maxPendingPolls; attempt += 1) {
      const canContinue = await sleepWithAbort(pollIntervalMs, signal);
      if (!canContinue) break;

      const nextResult = await verifyOnceWithRefresh();
      result = nextResult;
      if (result.verificationStatus !== "pending") {
        break;
      }
    }
  }

  return result;
}
