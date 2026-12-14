import assert from "node:assert/strict";
import test from "node:test";
import {
  BackendApiError,
  cancelActiveSubscription,
  createBillingCheckout,
  fetchBillingPlans,
  fetchUserHistory,
  getApiBaseUrl,
  humanizeTextRequest,
  isApiBaseUrlConfigured,
  verifyBillingPayment,
} from "../src/lib/api-client";
import { mapHumanizerError } from "../src/lib/humanizer-errors";
import {
  formatRupeesAmountOnly,
  formatRupeesFromPaise,
  FREE_PLAN,
  getPlanPricingForInterval,
  PREMIUM_PLAN,
  PRO_PLAN,
} from "../src/lib/plans";
import { computeTextMetrics } from "../src/lib/text-metrics";

test("humanizeTextRequest sends authenticated POST /humanize and parses response", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let capturedUrl = "";
  let capturedAuth = "";
  let capturedBody = "";

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
    capturedBody = String(init?.body ?? "");

    return new Response(
      JSON.stringify({
        success: true,
        data: {
          historyId: "hist_123",
          originalText: "Original sample text.",
          humanizedText: "Clear natural sample text.",
          tone: "natural",
          length: "balanced",
          originalWordCount: 3,
          outputWordCount: 4,
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          quota: {
            plan: "free",
            billingPeriod: "lifetime",
            wordsUsed: 3,
            wordLimit: 300,
            remainingWords: 297,
          },
          createdAt: "2026-12-07T15:30:00.000Z",
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const result = await humanizeTextRequest("jwt_test_token", {
    text: "Original sample text.",
    tone: "natural",
    length: "balanced",
  });

  assert.match(capturedUrl, /\/api\/v1\/humanize$/);
  assert.equal(capturedAuth, "Bearer jwt_test_token");
  assert.deepEqual(JSON.parse(capturedBody), {
    text: "Original sample text.",
    tone: "natural",
    length: "balanced",
  });
  assert.equal(result.humanizedText, "Clear natural sample text.");
  assert.equal(result.quota.remainingWords, 297);
});

test("humanizeTextRequest translates network errors and client timeouts safely", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;

  await assert.rejects(
    () =>
      humanizeTextRequest("jwt_test_token", {
        text: "Sample",
        tone: "professional",
        length: "concise",
      }),
    (err: unknown) =>
      err instanceof BackendApiError && err.status === 0 && err.code === "NETWORK_ERROR",
  );

  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const abortErr = new Error("Aborted");
        abortErr.name = "AbortError";
        reject(abortErr);
      });
    })) as typeof fetch;

  await assert.rejects(
    () =>
      humanizeTextRequest(
        "jwt_test_token",
        { text: "Timeout test", tone: "academic", length: "expanded" },
        undefined,
        20,
      ),
    (err: unknown) =>
      err instanceof BackendApiError && err.status === 504 && err.code === "CLIENT_TIMEOUT",
  );
});

test("fetchUserHistory queries paginated history with Bearer token", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let capturedUrl = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    capturedUrl = String(input);
    return new Response(
      JSON.stringify({
        success: true,
        data: {
          items: [],
          pagination: { page: 2, limit: 6, total: 8, totalPages: 2 },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const history = await fetchUserHistory("jwt_hist", 2, 6);
  assert.match(capturedUrl, /\/api\/v1\/history\?page=2&limit=6$/);
  assert.equal(history.pagination.page, 2);
});

test("mapHumanizerError handles auth, quota exhaustion, provider failure, timeout, validation, and network cases", () => {
  const unauth = mapHumanizerError(
    new BackendApiError("Missing token", 401, "AUTHENTICATION_REQUIRED"),
  );
  assert.equal(unauth.action, "sign-in");
  assert.equal(unauth.retryable, false);

  const freeExhausted = mapHumanizerError(
    new BackendApiError("Free lifetime limit reached", 403, "WORD_LIMIT_EXCEEDED", {
      plan: "free",
      limit: 300,
      wordsUsed: 295,
      remainingWords: 5,
      requestedWords: 20,
    }),
  );
  assert.equal(freeExhausted.action, "upgrade");
  assert.equal(freeExhausted.retryable, false);
  assert.match(freeExhausted.message, /5 words remaining/i);

  const proExhausted = mapHumanizerError(
    new BackendApiError("Monthly limit reached", 403, "WORD_LIMIT_EXCEEDED", {
      plan: "pro",
      limit: 30000,
      wordsUsed: 30000,
      remainingWords: 0,
      requestedWords: 12,
    }),
  );
  assert.match(proExhausted.title, /Pro monthly quota exhausted/);
  assert.equal(proExhausted.action, "upgrade");

  const premiumExhausted = mapHumanizerError(
    new BackendApiError("Monthly limit reached", 403, "WORD_LIMIT_EXCEEDED", {
      plan: "premium",
    }),
  );
  assert.match(premiumExhausted.title, /Premium monthly quota exhausted/);

  const unavailable = mapHumanizerError(
    new BackendApiError("AI service quota exceeded", 503, "AI_PROVIDER_UNAVAILABLE"),
  );
  assert.equal(unavailable.retryable, true);
  assert.match(unavailable.message, /no credits were deducted/i);

  const timeout = mapHumanizerError(
    new BackendApiError("Timed out", 504, "AI_TIMEOUT"),
  );
  assert.equal(timeout.retryable, true);

  const invalid = mapHumanizerError(
    new BackendApiError("Input exceeds 3000 words", 400, "MAX_INPUT_WORDS_EXCEEDED"),
  );
  assert.equal(invalid.retryable, false);

  const netErr = mapHumanizerError(
    new BackendApiError("Network failed", 0, "NETWORK_ERROR"),
  );
  assert.equal(netErr.retryable, true);
});

test("Razorpay billing client APIs and currency formatting behave cleanly", async (t) => {
  assert.equal(formatRupeesFromPaise(39900, "INR"), "₹399/month");
  assert.equal(formatRupeesFromPaise(69900, "INR"), "₹699/month");
  assert.equal(formatRupeesFromPaise(299900, "INR", "yearly"), "₹2,999/year");
  assert.equal(formatRupeesFromPaise(599900, "INR", "yearly"), "₹5,999/year");
  assert.equal(formatRupeesAmountOnly(299900, "INR"), "₹2,999");

  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const calls: Array<{ url: string; auth: string; body: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers as Record<string, string>) ?? {};
    calls.push({ url, auth: headers.Authorization ?? "", body: String(init?.body ?? "") });

    if (url.endsWith("/billing/plans")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            plans: [
              {
                id: "pro",
                name: "Pro",
                wordLimit: 30000,
                quotaWindow: "monthly",
                pricePaise: 39900,
                yearlyPricePaise: 299900,
                currency: "INR",
                displayPrice: "₹399/month",
                yearlyDisplayPrice: "₹2,999/year",
                checkoutAvailable: true,
                yearlyCheckoutAvailable: true,
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/billing/checkout")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            keyId: "rzp_test_123",
            subscriptionId: "sub_abc123",
            plan: "pro",
            planName: "Pro",
            amountPaise: 19900,
            currency: "INR",
            wordLimit: 30000,
            customerPrefill: { name: "Test", email: "test@example.com" },
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/billing/verify")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            verificationStatus: "active",
            plan: "pro",
            wordLimit: 30000,
            subscription: {
              plan: "pro",
              status: "active",
              monthlyWordLimit: 30000,
              currentPeriodStart: "2026-12-13T00:00:00.000Z",
              currentPeriodEnd: "2027-01-12T00:00:00.000Z",
            },
            message: "Pro subscription is active",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        data: {
          subscription: {
            plan: "pro",
            status: "cancelled",
            monthlyWordLimit: 30000,
            currentPeriodStart: "2026-12-13T00:00:00.000Z",
            currentPeriodEnd: "2027-01-12T00:00:00.000Z",
            cancelAtCycleEnd: true,
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const plans = await fetchBillingPlans();
  assert.equal(plans.plans[0]?.pricePaise, 39900);
  assert.equal(plans.plans[0]?.yearlyPricePaise, 299900);

  const checkout = await createBillingCheckout("jwt_billing", "pro", "yearly");
  assert.equal(checkout.subscriptionId, "sub_abc123");
  assert.equal(calls[1]?.auth, "Bearer jwt_billing");
  assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), {
    plan: "pro",
    billingInterval: "yearly",
  });

  const verified = await verifyBillingPayment("jwt_billing", {
    razorpay_payment_id: "pay_xyz",
    razorpay_subscription_id: "sub_abc123",
    razorpay_signature: "sig_hex",
  });
  assert.equal(verified.verificationStatus, "active");

  const cancelled = await cancelActiveSubscription("jwt_billing", true);
  assert.equal(cancelled.subscription.status, "cancelled");
  assert.equal(cancelled.subscription.cancelAtCycleEnd, true);
});

test("computeTextMetrics matches expected word counts across whitespace and 3,000-word drafts", () => {
  assert.deepEqual(computeTextMetrics("   \n\t  "), {
    words: 0,
    characters: 0,
    sentences: 0,
    readingMinutes: 0,
  });

  const sample = "First sentence. Second question? Third!";
  const sampleMetrics = computeTextMetrics(sample);
  assert.equal(sampleMetrics.words, 5);
  assert.equal(sampleMetrics.sentences, 3);
  assert.equal(sampleMetrics.readingMinutes, 1);

  const threeThousandWords = Array.from({ length: 3000 }, (_, i) => `word${i}`).join("  ");
  const largeMetrics = computeTextMetrics(threeThousandWords);
  assert.equal(largeMetrics.words, 3000);
  assert.equal(largeMetrics.readingMinutes, 15);
});

test("mapHumanizerError safely classifies content rejection, database unavailability, and inactive billing", () => {
  const rejected = mapHumanizerError(
    new BackendApiError("Blocked by safety", 422, "AI_CONTENT_REJECTED"),
  );
  assert.equal(rejected.retryable, false);
  assert.match(rejected.message, /no credits were charged/i);

  const dbDown = mapHumanizerError(
    new BackendApiError("Database offline", 503, "DATABASE_UNAVAILABLE"),
  );
  assert.equal(dbDown.retryable, true);

  const inactive = mapHumanizerError(
    new BackendApiError("Subscription inactive", 403, "SUBSCRIPTION_INACTIVE"),
  );
  assert.equal(inactive.action, "upgrade");
  assert.equal(inactive.retryable, false);
});

test("getApiBaseUrl refuses localhost fallback in production when NEXT_PUBLIC_API_URL is unset", async (t) => {
  const envRecord = process.env as Record<string, string | undefined>;
  const origNodeEnv = envRecord.NODE_ENV;
  const origApiUrl = envRecord.NEXT_PUBLIC_API_URL;

  t.after(() => {
    envRecord.NODE_ENV = origNodeEnv;
    if (origApiUrl === undefined) {
      delete envRecord.NEXT_PUBLIC_API_URL;
    } else {
      envRecord.NEXT_PUBLIC_API_URL = origApiUrl;
    }
  });

  envRecord.NODE_ENV = "production";
  delete envRecord.NEXT_PUBLIC_API_URL;

  assert.equal(getApiBaseUrl(), "");
  assert.equal(isApiBaseUrlConfigured(), false);

  await assert.rejects(
    () => fetchBillingPlans(),
    (err: unknown) => err instanceof BackendApiError && err.code === "API_URL_NOT_CONFIGURED",
  );
});

test("Centralized plan catalog exposes updated Monthly and Yearly prices with Free preserved", () => {
  assert.equal(FREE_PLAN.wordLimit, 300);
  assert.equal(PRO_PLAN.wordLimit, 30_000);
  assert.equal(PREMIUM_PLAN.wordLimit, 100_000);

  const freeMonthly = getPlanPricingForInterval(FREE_PLAN, "monthly");
  const freeYearly = getPlanPricingForInterval(FREE_PLAN, "yearly");
  assert.equal(freeMonthly.displayPrice, "₹0");
  assert.equal(freeYearly.displayPrice, "₹0");
  assert.equal(freeMonthly.periodSuffix, null);
  assert.equal(freeYearly.periodSuffix, null);

  const proMonthly = getPlanPricingForInterval(PRO_PLAN, "monthly");
  const proYearly = getPlanPricingForInterval(PRO_PLAN, "yearly");
  assert.equal(proMonthly.pricePaise, 39_900);
  assert.equal(proMonthly.amountText, "₹399");
  assert.equal(proMonthly.periodSuffix, "/month");
  assert.equal(proMonthly.displayPrice, "₹399/month");
  assert.equal(proYearly.pricePaise, 299_900);
  assert.equal(proYearly.amountText, "₹2,999");
  assert.equal(proYearly.periodSuffix, "/year");
  assert.equal(proYearly.displayPrice, "₹2,999/year");

  const premMonthly = getPlanPricingForInterval(PREMIUM_PLAN, "monthly");
  const premYearly = getPlanPricingForInterval(PREMIUM_PLAN, "yearly");
  assert.equal(premMonthly.pricePaise, 69_900);
  assert.equal(premMonthly.amountText, "₹699");
  assert.equal(premMonthly.periodSuffix, "/month");
  assert.equal(premMonthly.displayPrice, "₹699/month");
  assert.equal(premYearly.pricePaise, 599_900);
  assert.equal(premYearly.amountText, "₹5,999");
  assert.equal(premYearly.periodSuffix, "/year");
  assert.equal(premYearly.displayPrice, "₹5,999/year");
});
