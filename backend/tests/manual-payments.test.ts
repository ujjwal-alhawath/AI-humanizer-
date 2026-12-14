import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { isAuthorizedAdmin } from '../src/middleware/admin.middleware.js';
import {
  PaymentAuditLogModel,
  SubscriptionModel,
  UserModel,
  type IPaymentAuditLog,
  type PaymentAuditLogDocument,
  type PaymentRequestDocument,
  type SubscriptionDocument,
  type UserDocument,
} from '../src/models/index.js';
import {
  addUtcBillingMonths,
  resolveActiveSubscriptionEntitlement,
} from '../src/services/billing/subscription-entitlement.js';
import {
  createPaymentEmailService,
  type OutboundEmailMessage,
} from '../src/services/notifications/email.service.js';
import {
  createManualPaymentService,
  type ManualPaymentStoreAdapter,
} from '../src/services/payments/manual-payment.service.js';
import {
  createLocalPrivateScreenshotStorage,
  detectImageSignature,
  validateUploadedScreenshotFile,
} from '../src/services/payments/screenshot-storage.js';
import {
  expireDueSubscriptionsSweep,
  expirePaidSubscriptionAtomically,
} from '../src/services/payments/subscription-expiry.service.js';
import type { AuthenticatedContext } from '../src/types/api.js';
import { AppError } from '../src/utils/app-error.js';
import {
  normalizeTransactionReference,
  validateAdminRejectionPayload,
  validateManualPaymentSubmitPayload,
} from '../src/utils/validation.js';

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1, 2, 3]);
const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2]);
const WEBP_HEADER = Buffer.concat([
  Buffer.from('RIFF', 'ascii'),
  Buffer.from([0x24, 0, 0, 0]),
  Buffer.from('WEBP', 'ascii'),
  Buffer.from([0x56, 0x50, 0x38, 0x20]),
]);

function makeTestRazorpayCatalog() {
  return {
    configured: false,
    currency: 'INR',
    plans: {
      pro: {
        planId: undefined,
        yearlyPlanId: undefined,
        pricePaise: 39_900,
        yearlyPricePaise: 299_900,
        wordLimit: 30_000,
      },
      premium: {
        planId: undefined,
        yearlyPlanId: undefined,
        pricePaise: 69_900,
        yearlyPricePaise: 599_900,
        wordLimit: 100_000,
      },
    },
  };
}

function createInMemoryManualPaymentHarness(options?: {
  nowDate?: Date;
  smtpConfigured?: boolean;
  failEmailSend?: boolean;
}) {
  let currentNow = new Date(options?.nowDate ?? '2026-12-14T10:30:00.000Z');
  const sentEmails: OutboundEmailMessage[] = [];
  let shouldFailEmail = options?.failEmailSend ?? false;

  const users = new Map<string, UserDocument>();
  const subscriptions = new Map<string, SubscriptionDocument>();
  const requests = new Map<string, PaymentRequestDocument>();
  const auditLogs: PaymentAuditLogDocument[] = [];

  function ensureUserDoc(authContext: AuthenticatedContext, email: string, name: string) {
    let user = [...users.values()].find((u) => u.clerkUserId === authContext.clerkUserId);
    if (!user) {
      const id = new mongoose.Types.ObjectId();
      user = {
        _id: id,
        clerkUserId: authContext.clerkUserId,
        email,
        name,
        plan: 'free',
        wordsUsed: 42,
        freeWordLimit: 300,
        createdAt: new Date(currentNow),
        updatedAt: new Date(currentNow),
      } as unknown as UserDocument;
      users.set(id.toString(), user);
    }

    let sub = subscriptions.get(user._id.toString());
    if (!sub) {
      sub = {
        _id: new mongoose.Types.ObjectId(),
        userId: user._id,
        clerkUserId: user.clerkUserId,
        plan: 'free',
        status: 'active',
        billingInterval: null,
        paymentSource: 'free',
        activePaymentRequestId: null,
        monthlyWordLimit: 0,
        currentPeriodStart: new Date(currentNow),
        currentPeriodEnd: null,
        billingCycleKey: null,
        cancelAtCycleEnd: false,
      } as unknown as SubscriptionDocument;
      subscriptions.set(user._id.toString(), sub);
    }

    return { userDoc: user, subscription: sub };
  }

  const store: ManualPaymentStoreAdapter = {
    async ensureUser(authContext, resolver) {
      const resolved = await resolver(authContext);
      return ensureUserDoc(authContext, resolved.email, resolved.name);
    },
    async runInTransaction(fn) {
      return await fn(undefined);
    },
    async findPendingRequestForUser(userId) {
      return (
        [...requests.values()].find(
          (r) => r.userId.toString() === userId.toString() && r.status === 'pending',
        ) ?? null
      );
    },
    async findRequestByNormalizedTransactionId(normalized) {
      return (
        [...requests.values()].find((r) => r.normalizedTransactionId === normalized) ?? null
      );
    },
    async findRequestById(requestId) {
      return requests.get(requestId) ?? null;
    },
    async createPaymentRequest(input) {
      const id = new mongoose.Types.ObjectId();
      const doc = {
        _id: id,
        ...input,
        status: 'pending',
        reviewedByAdminId: null,
        reviewedByAdminEmail: null,
        reviewedAt: null,
        rejectionReason: null,
        adminNotes: null,
        activatedStartAt: null,
        activatedExpiresAt: null,
        emailNotifications: {
          adminAlert: { status: 'pending', attempts: 0, lastAttemptAt: null, sentAt: null, lastError: null },
          customerAcknowledgement: {
            status: 'pending',
            attempts: 0,
            lastAttemptAt: null,
            sentAt: null,
            lastError: null,
          },
          decisionEmail: { status: 'pending', attempts: 0, lastAttemptAt: null, sentAt: null, lastError: null },
        },
        createdAt: new Date(currentNow),
        updatedAt: new Date(currentNow),
      } as unknown as PaymentRequestDocument;
      requests.set(id.toString(), doc);
      return doc;
    },
    async updateEmailNotificationStatus(requestId, field, outcome, attemptedAt) {
      const doc = requests.get(requestId.toString());
      if (!doc) return null;
      const rec = doc.emailNotifications[field];
      rec.attempts += 1;
      rec.lastAttemptAt = attemptedAt;
      rec.status = outcome.ok ? 'sent' : 'failed';
      rec.sentAt = outcome.ok ? attemptedAt : null;
      rec.lastError = outcome.ok ? null : (outcome.error ?? 'SMTP send error');
      doc.updatedAt = attemptedAt;
      return doc;
    },
    async listRequestsForUser(userId) {
      return [...requests.values()]
        .filter((r) => r.userId.toString() === userId.toString())
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    },
    async listAdminRequests(filters) {
      const allDocs = [...requests.values()];
      const counts = {
        all: allDocs.length,
        pending: allDocs.filter((d) => d.status === 'pending').length,
        approved: allDocs.filter((d) => d.status === 'approved').length,
        rejected: allDocs.filter((d) => d.status === 'rejected').length,
      };
      const filtered = allDocs.filter((d) => {
        if (filters.status !== 'all' && d.status !== filters.status) return false;
        if (filters.search) {
          const needle = filters.search.toLowerCase();
          return (
            d.customerEmail.toLowerCase().includes(needle) ||
            d.transactionId.toLowerCase().includes(needle) ||
            d._id.toString().toLowerCase().includes(needle)
          );
        }
        return true;
      });
      const offset = (filters.page - 1) * filters.limit;
      return {
        docs: filtered.slice(offset, offset + filters.limit),
        total: filtered.length,
        counts,
      };
    },
    async approveRequestAtomically(params) {
      const doc = requests.get(params.requestId.toString());
      if (!doc || doc.status !== 'pending') {
        return {
          request: null,
          user: null,
          subscription: null,
          previousPlan: null,
          previousPeriodEnd: null,
        };
      }
      const user = users.get(doc.userId.toString()) ?? null;
      const sub = subscriptions.get(doc.userId.toString()) ?? null;
      const previousPlan = sub?.plan ?? user?.plan ?? null;
      const previousPeriodEnd = sub?.currentPeriodEnd ?? null;

      doc.status = 'approved';
      doc.reviewedByAdminId = params.reviewedByAdminId;
      doc.reviewedByAdminEmail = params.reviewedByAdminEmail;
      doc.reviewedAt = params.reviewedAt;
      doc.adminNotes = params.adminNotes;
      doc.activatedStartAt = params.startDate;
      doc.activatedExpiresAt = params.expiryDate;
      doc.updatedAt = params.reviewedAt;

      if (user) {
        user.plan = doc.plan;
      }
      if (sub) {
        sub.plan = doc.plan;
        sub.status = 'active';
        sub.billingInterval = doc.billingInterval;
        sub.paymentSource = 'manual';
        sub.activePaymentRequestId = doc._id;
        sub.monthlyWordLimit = doc.monthlyWordAllowance;
        sub.currentPeriodStart = params.startDate;
        sub.currentPeriodEnd = params.expiryDate;
        sub.billingCycleKey = `manual_${doc._id.toString()}:m0`;
        sub.cancelAtCycleEnd = false;
      }

      return { request: doc, user, subscription: sub, previousPlan, previousPeriodEnd };
    },
    async rejectRequestAtomically(params) {
      const doc = requests.get(params.requestId.toString());
      if (!doc || doc.status !== 'pending') return null;
      doc.status = 'rejected';
      doc.reviewedByAdminId = params.reviewedByAdminId;
      doc.reviewedByAdminEmail = params.reviewedByAdminEmail;
      doc.reviewedAt = params.reviewedAt;
      doc.rejectionReason = params.rejectionReason;
      doc.adminNotes = params.adminNotes;
      doc.updatedAt = params.reviewedAt;
      return doc;
    },
    async appendAuditLog(entry: Omit<IPaymentAuditLog, 'createdAt'>) {
      const logDoc = {
        _id: new mongoose.Types.ObjectId(),
        ...entry,
        createdAt: new Date(currentNow),
      } as unknown as PaymentAuditLogDocument;
      auditLogs.unshift(logDoc);
    },
    async listAuditLogs(page, limit) {
      const offset = (page - 1) * limit;
      return {
        docs: auditLogs.slice(offset, offset + limit),
        total: auditLogs.length,
      };
    },
  };

  return {
    store,
    users,
    subscriptions,
    requests,
    auditLogs,
    sentEmails,
    setNow(next: Date) {
      currentNow = next;
    },
    getNow() {
      return new Date(currentNow);
    },
    setFailEmail(val: boolean) {
      shouldFailEmail = val;
    },
    createEmailService() {
      return createPaymentEmailService({
        config: {
          appBaseUrl: 'https://app.humanizeai.test',
          adminEmail: 'owner-admin@gmail.com',
          supportEmail: 'support@humanizeai.test',
          smtp: {
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            user: 'notifier@gmail.com',
            pass: 'app-password-placeholder',
            from: 'Humanize AI <notifier@gmail.com>',
            configured: options?.smtpConfigured ?? true,
          },
        },
        sender: {
          async send(msg) {
            if (shouldFailEmail) {
              throw new Error('SMTP connection timeout');
            }
            sentEmails.push(msg);
          },
        },
      });
    },
  };
}

test('screenshot upload validation checks magic bytes, file size, and path safety', async (t) => {
  assert.equal(detectImageSignature(PNG_HEADER)?.mimeType, 'image/png');
  assert.equal(detectImageSignature(JPEG_HEADER)?.mimeType, 'image/jpeg');
  assert.equal(detectImageSignature(WEBP_HEADER)?.mimeType, 'image/webp');
  assert.equal(detectImageSignature(Buffer.from('<html>not an image</html>')), null);

  assert.throws(
    () => validateUploadedScreenshotFile(undefined),
    (err: unknown) => err instanceof AppError && err.code === 'SCREENSHOT_REQUIRED',
  );
  assert.throws(
    () =>
      validateUploadedScreenshotFile({
        buffer: Buffer.from('<script>alert(1)</script>'),
        originalname: 'fake.png',
      }),
    (err: unknown) => err instanceof AppError && err.code === 'INVALID_SCREENSHOT_TYPE',
  );
  assert.throws(
    () =>
      validateUploadedScreenshotFile(
        { buffer: Buffer.concat([PNG_HEADER, Buffer.alloc(1024)]), originalname: 'big.png' },
        500,
      ),
    (err: unknown) => err instanceof AppError && err.code === 'SCREENSHOT_TOO_LARGE',
  );

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hai-screens-'));
  t.after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const storage = createLocalPrivateScreenshotStorage(tmpDir);
  const validated = validateUploadedScreenshotFile({
    buffer: PNG_HEADER,
    originalname: '../../etc/passwd.png',
  });
  const stored = await storage.saveScreenshot(validated);
  assert.equal(stored.mimeType, 'image/png');
  assert.match(stored.storageKey, /^[a-f0-9-]+\.png$/);

  const loaded = await storage.readScreenshot(stored.storageKey);
  assert.deepEqual(loaded, PNG_HEADER);

  await assert.rejects(
    () => storage.readScreenshot('../outside.png'),
    (err: unknown) => err instanceof AppError && err.code === 'INVALID_STORAGE_KEY',
  );
});

test('manual payment validation rejects client price manipulation and bad payloads', () => {
  assert.equal(normalizeTransactionReference('  upi / 4349 1285 9012 '), 'UPI/434912859012');

  assert.throws(
    () =>
      validateManualPaymentSubmitPayload({
        plan: 'pro',
        billingInterval: 'yearly',
        transactionId: '434912859012',
        paymentDate: new Date().toISOString().slice(0, 10),
        expectedAmountPaise: 100,
      }),
    (err: unknown) => err instanceof AppError && err.code === 'VALIDATION_ERROR',
  );

  assert.throws(
    () =>
      validateManualPaymentSubmitPayload({
        userId: 'spoofed_user',
        plan: 'pro',
        billingInterval: 'monthly',
        transactionId: '434912859012',
        paymentDate: new Date().toISOString().slice(0, 10),
      }),
    (err: unknown) => err instanceof AppError && err.code === 'VALIDATION_ERROR',
  );

  assert.throws(
    () => validateAdminRejectionPayload({ reason: 'no' }),
    (err: unknown) => err instanceof AppError && err.code === 'VALIDATION_ERROR',
  );
});

test('customer submission, duplicate TXN protection, and non-blocking Gmail notification retry', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hai-pay-submit-'));
  t.after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  const harness = createInMemoryManualPaymentHarness({ failEmailSend: true });
  const buyerAuth: AuthenticatedContext = {
    clerkUserId: 'clerk_buyer_1',
    sessionId: 'sess_buyer_1',
    emailFromClaims: 'buyer1@example.com',
  };
  const adminAuth: AuthenticatedContext = {
    clerkUserId: 'clerk_admin_1',
    sessionId: 'sess_admin_1',
    emailFromClaims: 'owner-admin@gmail.com',
  };

  const service = createManualPaymentService({
    config: {
      upiId: 'humanizeai@okicici',
      upiQrImagePath: undefined,
      bankAccountName: 'Humanize AI Labs',
      bankAccountNumber: '1234567890',
      bankIfsc: 'ICIC0000123',
      bankName: 'ICICI Bank',
      maxScreenshotBytes: 5 * 1024 * 1024,
      razorpayCatalog: makeTestRazorpayCatalog(),
    },
    store: harness.store,
    storage: createLocalPrivateScreenshotStorage(tmpDir),
    emailService: harness.createEmailService(),
    identityResolver: async (ctx) => ({
      email: ctx.emailFromClaims ?? `${ctx.clerkUserId}@example.com`,
      name: ctx.clerkUserId === 'clerk_admin_1' ? 'Owner Admin' : 'Buyer One',
    }),
    checkIsAdmin: async (ctx) => ctx.clerkUserId === 'clerk_admin_1',
    now: () => harness.getNow(),
  });

  // Submission must succeed and persist in MongoDB even if SMTP delivery fails
  const created = await service.submitPaymentRequest(
    buyerAuth,
    {
      plan: 'pro',
      billingInterval: 'yearly',
      transactionId: 'UTR-9988776655',
      normalizedTransactionId: 'UTR-9988776655',
      paymentDate: new Date('2026-12-14T00:00:00.000Z'),
      customerNote: 'Paid yearly',
    },
    { buffer: PNG_HEADER, originalname: 'receipt.png' },
  );

  assert.equal(created.status, 'pending');
  assert.equal(created.expectedAmountPaise, 299_900);
  assert.equal(created.expectedAmountInr, 2999);
  assert.equal(created.monthlyWordAllowance, 30_000);
  assert.equal(created.emailNotifications.adminAlert.status, 'failed');
  assert.equal(created.emailNotifications.customerAcknowledgement.status, 'failed');

  // Plan must stay free while pending
  const buyerDoc = [...harness.users.values()].find((u) => u.clerkUserId === buyerAuth.clerkUserId);
  assert.equal(buyerDoc?.plan, 'free');

  // Duplicate pending request blocked
  await assert.rejects(
    () =>
      service.submitPaymentRequest(
        buyerAuth,
        {
          plan: 'premium',
          billingInterval: 'monthly',
          transactionId: 'UTR-1122334455',
          normalizedTransactionId: 'UTR-1122334455',
          paymentDate: new Date('2026-12-14T00:00:00.000Z'),
          customerNote: null,
        },
        { buffer: PNG_HEADER, originalname: 'receipt2.png' },
      ),
    (err: unknown) => err instanceof AppError && err.code === 'PENDING_PAYMENT_EXISTS',
  );

  // Duplicate TXN ID by a different user is also rejected
  const otherBuyer: AuthenticatedContext = {
    clerkUserId: 'clerk_buyer_2',
    sessionId: 'sess_buyer_2',
    emailFromClaims: 'buyer2@example.com',
  };
  await assert.rejects(
    () =>
      service.submitPaymentRequest(
        otherBuyer,
        {
          plan: 'pro',
          billingInterval: 'monthly',
          transactionId: ' utr-9988776655 ',
          normalizedTransactionId: 'UTR-9988776655',
          paymentDate: new Date('2026-12-14T00:00:00.000Z'),
          customerNote: null,
        },
        { buffer: JPEG_HEADER, originalname: 'dup.jpg' },
      ),
    (err: unknown) => err instanceof AppError && err.code === 'DUPLICATE_TRANSACTION_ID',
  );

  // Another non-admin customer cannot inspect buyer1's private screenshot
  await assert.rejects(
    () => service.readScreenshotForAuthorizedViewer(otherBuyer, created.id, false),
    (err: unknown) => err instanceof AppError && err.code === 'FORBIDDEN',
  );
  // Owner can read private screenshot
  const ownerScreen = await service.readScreenshotForAuthorizedViewer(buyerAuth, created.id, false);
  assert.deepEqual(ownerScreen.buffer, PNG_HEADER);

  // Now SMTP recovers and Admin retries failed notifications
  harness.setFailEmail(false);
  const retried = await service.retryEmailsForRequest(adminAuth, created.id);
  assert.equal(retried.emailNotifications.adminAlert.status, 'sent');
  assert.equal(retried.emailNotifications.customerAcknowledgement.status, 'sent');
  assert.equal(harness.sentEmails.length, 2);
  assert.equal(harness.sentEmails[0]?.to, 'owner-admin@gmail.com');
  assert.match(harness.sentEmails[0]?.text ?? '', /\/admin\?requestId=/);
  assert.equal(harness.sentEmails[1]?.to, 'buyer1@example.com');
});

test('admin authorization, anti-self-approval, UTC monthly/yearly expiry dates, and duplicate approval blocking', async (t) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hai-pay-approve-'));
  t.after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  // Verify server-side admin helper strictly checks configured Clerk ID / Email
  assert.equal(
    await isAuthorizedAdmin(
      { clerkUserId: 'usr_nonadmin', sessionId: 's1', emailFromClaims: 'user@example.com' },
      { adminConfig: { userIds: ['usr_admin'], email: 'admin@gmail.com', configured: true } },
    ),
    false,
  );
  assert.equal(
    await isAuthorizedAdmin(
      { clerkUserId: 'usr_admin', sessionId: 's2', emailFromClaims: 'admin@gmail.com' },
      { adminConfig: { userIds: ['usr_admin'], email: 'admin@gmail.com', configured: true } },
    ),
    true,
  );

  const harness = createInMemoryManualPaymentHarness({
    nowDate: new Date('2026-12-14T15:00:00.000Z'),
  });
  const customerAuth: AuthenticatedContext = {
    clerkUserId: 'clerk_cust_1',
    sessionId: 's_cust_1',
    emailFromClaims: 'customer@example.com',
  };
  const adminAuth: AuthenticatedContext = {
    clerkUserId: 'clerk_admin_owner',
    sessionId: 's_admin_1',
    emailFromClaims: 'owner-admin@gmail.com',
  };

  const service = createManualPaymentService({
    config: {
      upiId: 'humanizeai@upi',
      upiQrImagePath: undefined,
      bankAccountName: undefined,
      bankAccountNumber: undefined,
      bankIfsc: undefined,
      bankName: undefined,
      maxScreenshotBytes: 5 * 1024 * 1024,
      razorpayCatalog: makeTestRazorpayCatalog(),
    },
    store: harness.store,
    storage: createLocalPrivateScreenshotStorage(tmpDir),
    emailService: harness.createEmailService(),
    identityResolver: async (ctx) => ({
      email: ctx.emailFromClaims ?? 'user@example.com',
      name: 'User',
    }),
    checkIsAdmin: async (ctx) => ctx.clerkUserId === 'clerk_admin_owner',
    now: () => harness.getNow(),
  });

  // Admin submits a test request as themselves and tries to self-approve -> 403
  const adminOwnReq = await service.submitPaymentRequest(
    adminAuth,
    {
      plan: 'pro',
      billingInterval: 'monthly',
      transactionId: 'SELF-TXN-111111',
      normalizedTransactionId: 'SELF-TXN-111111',
      paymentDate: new Date('2026-12-14T00:00:00.000Z'),
      customerNote: null,
    },
    { buffer: PNG_HEADER, originalname: 'self.png' },
  );

  await assert.rejects(
    () => service.approvePaymentRequest(adminAuth, adminOwnReq.id, 'Self try'),
    (err: unknown) => err instanceof AppError && err.code === 'SELF_APPROVAL_FORBIDDEN',
  );

  // Customer submits Pro Monthly
  const monthlyReq = await service.submitPaymentRequest(
    customerAuth,
    {
      plan: 'pro',
      billingInterval: 'monthly',
      transactionId: 'PRO-MON-123456',
      normalizedTransactionId: 'PRO-MON-123456',
      paymentDate: new Date('2026-12-14T00:00:00.000Z'),
      customerNote: null,
    },
    { buffer: WebPOrPng(), originalname: 'pro.webp' },
  );

  // Customer cannot call admin endpoints
  await assert.rejects(
    () => service.listAdminRequests(customerAuth, { status: 'all', search: '', page: 1, limit: 20 }),
    (err: unknown) => err instanceof AppError && err.code === 'ADMIN_ACCESS_REQUIRED',
  );
  await assert.rejects(
    () => service.approvePaymentRequest(customerAuth, monthlyReq.id, null),
    (err: unknown) => err instanceof AppError && err.code === 'ADMIN_ACCESS_REQUIRED',
  );

  // Admin approves Pro Monthly on 14 Dec 2026 -> expires 14 Jan 2027 (UTC)
  const monthlyApproval = await service.approvePaymentRequest(adminAuth, monthlyReq.id, 'Verified');
  assert.equal(monthlyApproval.request.status, 'approved');
  assert.equal(monthlyApproval.request.activatedStartAt, '2026-12-14T15:00:00.000Z');
  assert.equal(monthlyApproval.request.activatedExpiresAt, '2027-01-14T15:00:00.000Z');
  assert.equal(monthlyApproval.subscription?.plan, 'pro');
  assert.equal(monthlyApproval.subscription?.monthlyWordLimit, 30_000);
  assert.equal(monthlyApproval.subscription?.billingInterval, 'monthly');
  assert.equal(monthlyApproval.subscription?.paymentSource, 'manual');

  // Re-approving the same request must fail and never extend period twice
  await assert.rejects(
    () => service.approvePaymentRequest(adminAuth, monthlyReq.id, 'Double click'),
    (err: unknown) => err instanceof AppError && err.code === 'PAYMENT_REQUEST_ALREADY_PROCESSED',
  );
  const subAfterDouble = [...harness.subscriptions.values()].find(
    (s) => s.clerkUserId === customerAuth.clerkUserId,
  );
  assert.equal(subAfterDouble?.currentPeriodEnd?.toISOString(), '2027-01-14T15:00:00.000Z');

  // Customer upgrades/submits Premium Yearly; admin approves on 14 Dec 2026 -> 14 Dec 2027 (UTC)
  const yearlyReq = await service.submitPaymentRequest(
    customerAuth,
    {
      plan: 'premium',
      billingInterval: 'yearly',
      transactionId: 'PREM-YR-999000',
      normalizedTransactionId: 'PREM-YR-999000',
      paymentDate: new Date('2026-12-14T00:00:00.000Z'),
      customerNote: null,
    },
    { buffer: PNG_HEADER, originalname: 'prem.png' },
  );
  const yearlyApproval = await service.approvePaymentRequest(adminAuth, yearlyReq.id, 'Settled');
  assert.equal(yearlyApproval.request.expectedAmountPaise, 599_900);
  assert.equal(yearlyApproval.request.activatedStartAt, '2026-12-14T15:00:00.000Z');
  assert.equal(yearlyApproval.request.activatedExpiresAt, '2027-12-14T15:00:00.000Z');
  assert.equal(yearlyApproval.subscription?.plan, 'premium');
  assert.equal(yearlyApproval.subscription?.monthlyWordLimit, 100_000);

  // Admin rejection test preserves Free/current subscription and writes audit + decision email
  const customer2: AuthenticatedContext = {
    clerkUserId: 'clerk_cust_2',
    sessionId: 's_cust_2',
    emailFromClaims: 'customer2@example.com',
  };
  const rejectedReq = await service.submitPaymentRequest(
    customer2,
    {
      plan: 'pro',
      billingInterval: 'monthly',
      transactionId: 'BAD-TXN-777777',
      normalizedTransactionId: 'BAD-TXN-777777',
      paymentDate: new Date('2026-12-14T00:00:00.000Z'),
      customerNote: null,
    },
    { buffer: JPEG_HEADER, originalname: 'bad.jpg' },
  );
  const rejected = await service.rejectPaymentRequest(
    adminAuth,
    rejectedReq.id,
    'UTR not reflected in bank statement',
    'Checked HDFC statement',
  );
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.rejectionReason, 'UTR not reflected in bank statement');
  assert.equal(rejected.emailNotifications.decisionEmail.status, 'sent');
  const cust2User = [...harness.users.values()].find((u) => u.clerkUserId === 'clerk_cust_2');
  assert.equal(cust2User?.plan, 'free');

  const logs = await service.listAdminAuditLogs(adminAuth, 1, 25);
  assert.ok(logs.items.some((entry) => entry.action === 'request_approved'));
  assert.ok(logs.items.some((entry) => entry.action === 'request_rejected'));
});

function WebPOrPng() {
  return WEBP_HEADER;
}

test('UTC calendar math, yearly monthly bucket rotation, and automatic subscription expiry fallback to Free', async (t) => {
  // Exact calendar examples from requirements
  assert.equal(
    addUtcBillingMonths(new Date('2026-12-14T00:00:00.000Z'), 1).toISOString(),
    '2027-01-14T00:00:00.000Z',
  );
  assert.equal(
    addUtcBillingMonths(new Date('2026-12-14T00:00:00.000Z'), 12).toISOString(),
    '2027-12-14T00:00:00.000Z',
  );
  // End-of-month clamping (Jan 31 -> Feb 28 / Feb 29 leap year)
  assert.equal(
    addUtcBillingMonths(new Date('2026-01-31T12:00:00.000Z'), 1).toISOString(),
    '2026-02-28T12:00:00.000Z',
  );
  assert.equal(
    addUtcBillingMonths(new Date('2024-01-31T12:00:00.000Z'), 1).toISOString(),
    '2024-02-29T12:00:00.000Z',
  );

  // Entitlement rotates monthly usage buckets over a 12-month yearly subscription and expires at end
  const reqId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const yearlyUser = {
    plan: 'pro' as const,
    freeWordLimit: 300,
  };
  const yearlySub = {
    _id: new mongoose.Types.ObjectId(),
    userId,
    clerkUserId: 'clerk_yearly_1',
    plan: 'pro' as const,
    status: 'active' as const,
    billingInterval: 'yearly' as const,
    paymentSource: 'manual' as const,
    activePaymentRequestId: reqId,
    monthlyWordLimit: 30_000,
    currentPeriodStart: new Date('2026-12-14T08:00:00.000Z'),
    currentPeriodEnd: new Date('2027-12-14T08:00:00.000Z'),
    billingCycleKey: `manual_${reqId.toString()}`,
    cancelAtCycleEnd: false,
  } as unknown as SubscriptionDocument;

  const month0 = resolveActiveSubscriptionEntitlement(
    yearlyUser,
    yearlySub,
    new Date('2026-12-20T08:00:00.000Z'),
  );
  assert.equal(month0.effectivePlan, 'pro');
  assert.equal(month0.wordLimit, 30_000);
  assert.equal(month0.billingPeriod, `manual_${reqId.toString()}:m0`);
  assert.equal(month0.isExpired, false);
  assert.equal(month0.hasActivePaidAccess, true);

  const month2 = resolveActiveSubscriptionEntitlement(
    yearlyUser,
    yearlySub,
    new Date('2027-02-15T08:00:00.000Z'),
  );
  assert.equal(month2.effectivePlan, 'pro');
  assert.equal(month2.billingPeriod, `manual_${reqId.toString()}:m2`);

  const afterExpiry = resolveActiveSubscriptionEntitlement(
    yearlyUser,
    yearlySub,
    new Date('2027-12-14T08:00:00.000Z'),
  );
  assert.equal(afterExpiry.hasActivePaidAccess, false);
  assert.equal(afterExpiry.isExpired, true);
  assert.equal(afterExpiry.effectiveStatus, 'expired');

  const revertedFree = resolveActiveSubscriptionEntitlement(
    { plan: 'free', freeWordLimit: 300 },
    yearlySub,
    new Date('2027-12-14T08:00:00.000Z'),
  );
  assert.equal(revertedFree.effectivePlan, 'free');
  assert.equal(revertedFree.quotaWindow, 'lifetime');
  assert.equal(revertedFree.wordLimit, 300);

  // Test atomic expiry + background sweep with mocked Mongoose methods
  const expiredSubDoc = {
    _id: new mongoose.Types.ObjectId(),
    userId,
    clerkUserId: 'clerk_expiring_1',
    plan: 'premium',
    status: 'active',
    billingInterval: 'monthly',
    paymentSource: 'manual',
    activePaymentRequestId: reqId,
    monthlyWordLimit: 100_000,
    currentPeriodStart: new Date('2026-11-14T00:00:00.000Z'),
    currentPeriodEnd: new Date('2026-12-14T00:00:00.000Z'),
  } as unknown as SubscriptionDocument;

  const userDoc = {
    _id: userId,
    clerkUserId: 'clerk_expiring_1',
    email: 'expiring@example.com',
    plan: 'premium',
    wordsUsed: 180,
    freeWordLimit: 300,
  } as unknown as UserDocument;

  let auditEntriesCreated = 0;
  let findOneCallCount = 0;

  const subFindOneMock = mock.method(SubscriptionModel, 'findOneAndUpdate', async () => {
    findOneCallCount += 1;
    if (findOneCallCount === 1) {
      return {
        ...expiredSubDoc,
        plan: 'free',
        status: 'expired',
        billingInterval: null,
        monthlyWordLimit: 0,
      };
    }
    return null; // Idempotent: second concurrent caller gets null
  });
  const subFindMock = mock.method(SubscriptionModel, 'find', async () => [expiredSubDoc]);
  const userUpdateMock = mock.method(UserModel, 'updateOne', async () => ({ modifiedCount: 1 }));
  const userFindByIdMock = mock.method(UserModel, 'findById', async () => userDoc);
  const auditCreateMock = mock.method(PaymentAuditLogModel, 'create', async () => {
    auditEntriesCreated += 1;
    return {};
  });

  t.after(() => {
    subFindOneMock.mock.restore();
    subFindMock.mock.restore();
    userUpdateMock.mock.restore();
    userFindByIdMock.mock.restore();
    auditCreateMock.mock.restore();
  });

  const first = await expirePaidSubscriptionAtomically({
    subscription: expiredSubDoc,
    userDoc,
    now: new Date('2026-12-14T01:00:00.000Z'),
  });
  assert.equal(first.transitioned, true);
  assert.equal(userDoc.plan, 'free');
  assert.equal(userDoc.freeWordLimit, 300);
  assert.equal(auditEntriesCreated, 1);

  // Repeat/concurrent expiry sweep sees findOneAndUpdate -> null and does not double-log
  const sweep = await expireDueSubscriptionsSweep(new Date('2026-12-14T01:05:00.000Z'));
  assert.equal(sweep.scannedCount, 1);
  assert.equal(sweep.expiredCount, 0);
  assert.equal(auditEntriesCreated, 1);
});

test('manual payment and admin Express endpoints enforce Clerk authentication', async () => {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const protectedRoutes: Array<[string, string]> = [
      ['GET', '/api/v1/payments/manual/config'],
      ['GET', '/api/v1/payments/manual/qr'],
      ['GET', '/api/v1/payments/manual/requests'],
      ['POST', '/api/v1/payments/manual/requests'],
      ['GET', '/api/v1/payments/manual/requests/650000000000000000000001/screenshot'],
      ['GET', '/api/v1/admin/payment-requests'],
      ['POST', '/api/v1/admin/payment-requests/650000000000000000000001/approve'],
      ['POST', '/api/v1/admin/payment-requests/650000000000000000000001/reject'],
      ['GET', '/api/v1/admin/audit-logs'],
    ];

    for (const [method, route] of protectedRoutes) {
      const res = await fetch(`${baseUrl}${route}`, { method });
      assert.equal(res.status, 401, `${method} ${route} should require auth`);
      const body = (await res.json()) as { success: boolean; error: { code: string } };
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'AUTHENTICATION_REQUIRED');
    }
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});
