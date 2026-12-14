import assert from "node:assert/strict";
import test from "node:test";
import {
  approveAdminPaymentRequest,
  BackendApiError,
  fetchAdminAuditLogs,
  fetchAdminPaymentRequests,
  fetchManualPaymentConfig,
  fetchOwnManualPaymentRequests,
  rejectAdminPaymentRequest,
  retryAdminPaymentEmails,
  submitManualPaymentRequest,
} from "../src/lib/api-client";

const ORIGINAL_FETCH = globalThis.fetch;

test("manual payment client submits multipart FormData without overriding JSON Content-Type", async (t) => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;

    return new Response(
      JSON.stringify({
        success: true,
        data: {
          request: {
            id: "req_001",
            customerEmail: "buyer@example.com",
            customerName: "Test Buyer",
            plan: "pro",
            billingInterval: "yearly",
            expectedAmountPaise: 299900,
            expectedAmountInr: 2999,
            currency: "INR",
            monthlyWordAllowance: 30000,
            transactionId: "434912859012",
            paymentDate: "2026-12-14T00:00:00.000Z",
            customerNote: "Paid via UPI",
            status: "pending",
            screenshotUrl: "/payments/manual/requests/req_001/screenshot",
            screenshotMimeType: "image/png",
            screenshotSizeBytes: 128,
            reviewedByAdminEmail: null,
            reviewedAt: null,
            rejectionReason: null,
            adminNotes: null,
            activatedStartAt: null,
            activatedExpiresAt: null,
            emailNotifications: {
              adminAlert: {
                status: "sent",
                attempts: 1,
                lastAttemptAt: "2026-12-14T10:00:00.000Z",
                sentAt: "2026-12-14T10:00:00.000Z",
                lastError: null,
              },
              customerAcknowledgement: {
                status: "sent",
                attempts: 1,
                lastAttemptAt: "2026-12-14T10:00:00.000Z",
                sentAt: "2026-12-14T10:00:00.000Z",
                lastError: null,
              },
              decisionEmail: {
                status: "pending",
                attempts: 0,
                lastAttemptAt: null,
                sentAt: null,
                lastError: null,
              },
            },
            createdAt: "2026-12-14T10:00:00.000Z",
            updatedAt: "2026-12-14T10:00:00.000Z",
          },
        },
      }),
      {
        status: 201,
        headers: { "Content-Type": "application/json" },
      },
    );
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]);
  const screenshotFile = new File([pngBytes], "upi-receipt.png", { type: "image/png" });

  const result = await submitManualPaymentRequest("clerk_tok_123", {
    plan: "pro",
    billingInterval: "yearly",
    transactionId: "434912859012",
    paymentDate: "2026-12-14",
    customerNote: "Paid via UPI",
    screenshot: screenshotFile,
  });

  assert.equal(capturedUrl.endsWith("/payments/manual/requests"), true);
  assert.equal(capturedInit?.method, "POST");
  const headers = (capturedInit?.headers ?? {}) as Record<string, string>;
  assert.equal(headers.Authorization, "Bearer clerk_tok_123");
  assert.equal(headers["Content-Type"], undefined);
  assert.ok(capturedInit?.body instanceof FormData);

  const form = capturedInit.body as FormData;
  assert.equal(form.get("plan"), "pro");
  assert.equal(form.get("billingInterval"), "yearly");
  assert.equal(form.get("transactionId"), "434912859012");
  assert.equal(result.request.status, "pending");
  assert.equal(result.request.expectedAmountInr, 2999);
});

test("manual payment config and admin verification API client methods surface server responses and errors", async (t) => {
  let callIndex = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    callIndex += 1;
    const url = String(input);
    const auth = ((init?.headers ?? {}) as Record<string, string>).Authorization;
    assert.equal(auth, "Bearer admin_tok");

    if (callIndex === 1 && url.endsWith("/payments/manual/config")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            customerEmail: "admin@example.com",
            customerName: "Admin",
            currentPlan: "free",
            upiId: "humanizeai@upi",
            upiConfigured: true,
            qrImageAvailable: false,
            bankDetailsConfigured: false,
            bankDetails: null,
            plans: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (callIndex === 2 && url.endsWith("/payments/manual/requests")) {
      return new Response(JSON.stringify({ success: true, data: { requests: [] } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (callIndex === 3 && url.includes("/admin/payment-requests?")) {
      return new Response(
        JSON.stringify({
          success: false,
          error: {
            code: "ADMIN_ACCESS_REQUIRED",
            message: "Administrator permissions are required",
          },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }

    if (callIndex === 4 && url.endsWith("/admin/payment-requests/req_1/approve")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: {
            request: { id: "req_1", status: "approved", billingInterval: "monthly" },
            subscription: { plan: "pro", status: "active", monthlyWordLimit: 30000 },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (callIndex === 5 && url.endsWith("/admin/payment-requests/req_2/reject")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: { request: { id: "req_2", status: "rejected", rejectionReason: "No credit" } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (callIndex === 6 && url.endsWith("/admin/payment-requests/req_1/retry-emails")) {
      return new Response(
        JSON.stringify({
          success: true,
          data: { request: { id: "req_1", status: "approved" } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        data: {
          items: [],
          pagination: { page: 1, limit: 25, total: 0, totalPages: 1 },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  const cfg = await fetchManualPaymentConfig("admin_tok");
  assert.equal(cfg.upiId, "humanizeai@upi");

  const own = await fetchOwnManualPaymentRequests("admin_tok");
  assert.deepEqual(own.requests, []);

  await assert.rejects(
    () => fetchAdminPaymentRequests("admin_tok", { status: "pending", search: "abc" }),
    (err: unknown) =>
      err instanceof BackendApiError &&
      err.status === 403 &&
      err.code === "ADMIN_ACCESS_REQUIRED",
  );

  const approved = await approveAdminPaymentRequest("admin_tok", "req_1", "Verified in bank");
  assert.equal(approved.request.status, "approved");

  const rejected = await rejectAdminPaymentRequest("admin_tok", "req_2", {
    reason: "No credit",
  });
  assert.equal(rejected.request.status, "rejected");

  const retried = await retryAdminPaymentEmails("admin_tok", "req_1");
  assert.equal(retried.request.id, "req_1");

  const logs = await fetchAdminAuditLogs("admin_tok", 1, 25);
  assert.equal(logs.items.length, 0);
});
