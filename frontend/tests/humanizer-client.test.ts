import assert from "node:assert/strict";
import test from "node:test";
import {
  BackendApiError,
  createBillingCheckout,
  fetchAdminAuditLogs,
  fetchAdminOverview,
  fetchAdminSubscriptionDetail,
  fetchAdminSubscriptions,
  fetchAdminTransactionDetail,
  fetchAdminTransactions,
  fetchBillingPlans,
  fetchBillingStatus,
  fetchUserHistory,
  getApiBaseUrl,
  humanizeTextRequest,
  isApiBaseUrlConfigured,
  reconcileAdminTransaction,
  revokeAdminSubscription,
  triggerAdminExpirySweep,
  verifyBillingPayment,
} from "../src/lib/api-client";
import { verifyBillingPaymentWithFreshToken } from "../src/lib/billing-verification";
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

test("Cashfree billing client APIs and currency formatting behave cleanly", async (t) => {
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

    if (url.endsWith("/billing/orders")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            environment: "sandbox",
            orderId: "cf_hai_ord_abc123",
            cfOrderId: "212345678",
            paymentSessionId: "session_sandbox_xyz123",
            receipt: "hai_rcpt_001",
            plan: "pro",
            planName: "Pro",
            billingInterval: "yearly",
            amountPaise: 299900,
            currency: "INR",
            wordLimit: 30000,
            returnUrl: "http://localhost:3000/pricing?order_id={order_id}",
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
            orderId: "cf_hai_ord_abc123",
            paymentId: "cf_pay_998877",
            subscription: {
              plan: "pro",
              status: "active",
              billingInterval: "yearly",
              paymentSource: "cashfree",
              monthlyWordLimit: 30000,
              currentPeriodStart: "2026-12-21T00:00:00.000Z",
              currentPeriodEnd: "2027-12-21T00:00:00.000Z",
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
          cashfreeEnvironment: "sandbox",
          paymentsConfigured: true,
          subscription: {
            plan: "pro",
            status: "active",
            billingInterval: "yearly",
            paymentSource: "cashfree",
            monthlyWordLimit: 30000,
            currentPeriodStart: "2026-12-21T00:00:00.000Z",
            currentPeriodEnd: "2027-12-21T00:00:00.000Z",
          },
          payments: [
            {
              id: "payrow_1",
              plan: "pro",
              billingInterval: "yearly",
              billingProvider: "cashfree",
              amountPaise: 299900,
              currency: "INR",
              status: "captured",
              signatureVerified: true,
              cashfreeOrderId: "cf_hai_ord_abc123",
              cashfreePaymentId: "cf_pay_998877",
              failureReason: null,
              refundStatus: "none",
              refundedAmountPaise: 0,
              paidAt: "2026-12-21T00:00:00.000Z",
              createdAt: "2026-12-21T00:00:00.000Z",
            },
          ],
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const plans = await fetchBillingPlans();
  assert.equal(plans.plans[0]?.pricePaise, 39900);
  assert.equal(plans.plans[0]?.yearlyPricePaise, 299900);

  const checkout = await createBillingCheckout("jwt_billing", "pro", "yearly");
  assert.equal(checkout.orderId, "cf_hai_ord_abc123");
  assert.equal(checkout.paymentSessionId, "session_sandbox_xyz123");
  assert.equal(checkout.environment, "sandbox");
  assert.equal(calls[1]?.auth, "Bearer jwt_billing");
  assert.deepEqual(JSON.parse(calls[1]?.body ?? "{}"), {
    plan: "pro",
    billingInterval: "yearly",
  });

  const verified = await verifyBillingPayment("jwt_billing", {
    order_id: "cf_hai_ord_abc123",
  });
  assert.equal(verified.verificationStatus, "active");

  const status = await fetchBillingStatus("jwt_billing");
  assert.equal(status.cashfreeEnvironment, "sandbox");
  assert.equal(status.payments[0]?.cashfreePaymentId, "cf_pay_998877");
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

test("Cashfree admin payment API client helpers handle overview, transactions, reconcile, subscriptions, detail, revoke, and audit logs", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = ((init?.headers ?? {}) as Record<string, string>).Authorization;
    assert.equal(auth, "Bearer admin_jwt");

    if (url.endsWith("/admin/overview")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            cashfreeEnvironment: "sandbox",
            paymentsConfigured: true,
            webhookConfigured: true,
            totalSuccessfulPayments: 3,
            totalRevenuePaise: 119700,
            totalRefundedPaise: 0,
            netRevenuePaise: 119700,
            successfulTransactions: 3,
            failedTransactions: 1,
            pendingTransactions: 0,
            refundedTransactions: 0,
            activePaidSubscriptions: 2,
            expiredSubscriptions: 1,
            proCustomerCount: 1,
            premiumCustomerCount: 1,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/admin/transactions?")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            items: [{ id: "tx_1", status: "captured" }],
            counts: { all: 1, captured: 1, pending: 0, failed: 0, refunded: 0 },
            pagination: { page: 1, limit: 20, total: 1, totalPages: 1 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/admin/transactions/tx_1")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: { transaction: { id: "tx_1" }, subscription: null, auditLogs: [] },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/admin/transactions/tx_1/reconcile")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            reconciliation: { updatedStatus: "captured", activationApplied: true, gatewayStatus: "SUCCESS" },
            transaction: { id: "tx_1", status: "captured" },
            subscription: null,
            auditLogs: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/admin/subscriptions?")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: { items: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/admin/subscriptions/usr_1")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            subscription: { userId: "usr_1", plan: "pro", status: "active" },
            payments: [{ id: "tx_1", status: "captured" }],
            auditLogs: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/admin/subscriptions/usr_1/revoke")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: { subscription: { userId: "usr_1", plan: "free", status: "cancelled" } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/admin/subscriptions/expire-due")) {
      return new Response(
        JSON.stringify({ success: true, data: { scannedCount: 2, expiredCount: 1 } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        data: { items: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 1 } },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const ov = await fetchAdminOverview("admin_jwt");
  assert.equal(ov.cashfreeEnvironment, "sandbox");
  assert.equal(ov.proCustomerCount, 1);
  assert.equal(ov.premiumCustomerCount, 1);
  assert.equal(ov.totalSuccessfulPayments, 3);

  const txList = await fetchAdminTransactions("admin_jwt", { status: "captured", search: "tx_1" });
  assert.equal(txList.items.length, 1);

  const detail = await fetchAdminTransactionDetail("admin_jwt", "tx_1");
  assert.equal(detail.transaction.id, "tx_1");

  const rec = await reconcileAdminTransaction("admin_jwt", "tx_1");
  assert.equal(rec.reconciliation.updatedStatus, "captured");

  const subs = await fetchAdminSubscriptions("admin_jwt", { status: "paid" });
  assert.equal(subs.items.length, 0);

  const subDetail = await fetchAdminSubscriptionDetail("admin_jwt", "usr_1");
  assert.equal(subDetail.subscription.plan, "pro");
  assert.equal(subDetail.payments.length, 1);

  const revoked = await revokeAdminSubscription("admin_jwt", "usr_1", "Refunded");
  assert.equal(revoked.subscription.plan, "free");

  const sweep = await triggerAdminExpirySweep("admin_jwt");
  assert.equal(sweep.expiredCount, 1);

  const logs = await fetchAdminAuditLogs("admin_jwt", 1, 25);
  assert.equal(logs.items.length, 0);
});

test("verifyBillingPaymentWithFreshToken refreshes expired pre-checkout JWTs and settles pending responses", async () => {
  const seenTokens: string[] = [];
  const skipCacheFlags: Array<boolean | undefined> = [];

  // 1. Even if initialToken was captured before checkout (>60s ago), verification prefers skipCache fresh token
  let callIndex = 0;
  const activeAfterRefresh = await verifyBillingPaymentWithFreshToken({
    orderId: "cf_hai_order_1",
    initialToken: "stale_jwt_65s_old",
    getToken: async (opts) => {
      skipCacheFlags.push(opts?.skipCache);
      callIndex += 1;
      return callIndex === 1 ? "stale_jwt_65s_old" : "fresh_jwt_minted";
    },
    verifyFn: async (token, payload) => {
      seenTokens.push(token);
      assert.equal(payload.order_id, "cf_hai_order_1");
      if (token === "stale_jwt_65s_old") {
        throw new BackendApiError("Authentication token has expired", 401, "TOKEN_EXPIRED");
      }
      return {
        verificationStatus: "active",
        plan: "pro",
        wordLimit: 30000,
        orderId: "cf_hai_order_1",
        paymentId: "1489649409336188416",
        subscription: {
          plan: "pro",
          status: "active",
          billingInterval: "monthly",
          monthlyWordLimit: 30000,
          currentPeriodStart: "2026-12-24T15:35:00.000Z",
          currentPeriodEnd: "2027-01-24T15:35:00.000Z",
          cancelAtCycleEnd: false,
          cancelledAt: null,
          pendingPlan: null,
          lastOrderId: "cf_hai_order_1",
          lastPaymentId: "1489649409336188416",
        },
        message: "Pro (monthly) plan is now active (30,000 words/month).",
      };
    },
    pollIntervalMs: 1,
  });

  assert.equal(activeAfterRefresh.verificationStatus, "active");
  assert.deepEqual(seenTokens, ["stale_jwt_65s_old", "fresh_jwt_minted"]);
  assert.ok(skipCacheFlags.every((f) => f === true));

  // 2. Transient pending status polls briefly and transitions to active without error
  let pollCalls = 0;
  const settledAfterPoll = await verifyBillingPaymentWithFreshToken({
    orderId: "cf_hai_order_2",
    getToken: async () => `fresh_poll_jwt_${pollCalls}`,
    verifyFn: async () => {
      pollCalls += 1;
      const isSettled = pollCalls >= 2;
      return {
        verificationStatus: isSettled ? "active" : "pending",
        plan: isSettled ? "pro" : "free",
        wordLimit: isSettled ? 30000 : 300,
        orderId: "cf_hai_order_2",
        paymentId: isSettled ? "1489650126562172416" : null,
        subscription: {
          plan: isSettled ? "pro" : "free",
          status: "active",
          billingInterval: isSettled ? "yearly" : null,
          monthlyWordLimit: isSettled ? 30000 : 0,
          currentPeriodStart: "2026-12-24T15:38:00.000Z",
          currentPeriodEnd: isSettled ? "2027-12-24T15:38:00.000Z" : null,
          cancelAtCycleEnd: false,
          cancelledAt: null,
          pendingPlan: null,
          lastOrderId: isSettled ? "cf_hai_order_2" : null,
          lastPaymentId: isSettled ? "1489650126562172416" : null,
        },
        message: isSettled ? "Pro (yearly) plan is now active." : "Pending confirmation.",
      };
    },
    maxPendingPolls: 2,
    pollIntervalMs: 5,
  });

  assert.equal(settledAfterPoll.verificationStatus, "active");
  assert.equal(pollCalls, 2);

  // 3. Signed-out / null token throws 401 cleanly without marking payment failed
  await assert.rejects(
    () =>
      verifyBillingPaymentWithFreshToken({
        orderId: "cf_hai_order_3",
        getToken: async () => null,
      }),
    (err: unknown) => err instanceof BackendApiError && err.status === 401,
  );
});
