import mongoose, { type ClientSession, type Types } from 'mongoose';
import { env } from '../../config/env.js';
import type { BillingInterval, PaidPlanId, PlanId } from '../../config/plans.js';
import { isAuthorizedAdmin } from '../../middleware/admin.middleware.js';
import {
  PaymentAuditLogModel,
  PaymentRequestModel,
  SubscriptionModel,
  UsageModel,
  UserModel,
  type EmailNotificationRecord,
  type IPaymentAuditLog,
  type IPaymentRequest,
  type ManualPaymentRequestStatus,
  type PaymentAuditLogDocument,
  type PaymentRequestDocument,
  type PaymentScreenshotMeta,
  type SubscriptionDocument,
  type UserDocument,
} from '../../models/index.js';
import type {
  AuthenticatedContext,
  ManualPaymentConfigDto,
  ManualPaymentRequestDto,
  PaymentAuditLogDto,
  SubscriptionSummaryDto,
} from '../../types/api.js';
import { AppError } from '../../utils/app-error.js';
import {
  defaultIdentityResolver,
  ensureUserInitialized,
  toSubscriptionDto,
  type ClerkIdentityResolver,
} from '../account.service.js';
import {
  getBillingPlanCatalog,
  resolveConfiguredPaidPlan,
  type RazorpayRuntimeEnvConfig,
} from '../billing/plan-catalog.js';
import {
  addUtcBillingMonths,
  resolveActiveSubscriptionEntitlement,
} from '../billing/subscription-entitlement.js';
import {
  createPaymentEmailService,
  type EmailSendResult,
  type PaymentEmailService,
} from '../notifications/email.service.js';
import {
  createLocalPrivateScreenshotStorage,
  validateUploadedScreenshotFile,
  type ScreenshotStorageAdapter,
} from './screenshot-storage.js';

export interface ManualPaymentRuntimeConfig {
  readonly upiId: string | undefined;
  readonly upiQrImagePath: string | undefined;
  readonly bankAccountName: string | undefined;
  readonly bankAccountNumber: string | undefined;
  readonly bankIfsc: string | undefined;
  readonly bankName: string | undefined;
  readonly maxScreenshotBytes: number;
  readonly razorpayCatalog: RazorpayRuntimeEnvConfig;
}

export interface SubmitManualPaymentInput {
  readonly plan: PaidPlanId;
  readonly billingInterval: BillingInterval;
  readonly transactionId: string;
  readonly normalizedTransactionId: string;
  readonly paymentDate: Date;
  readonly customerNote: string | null;
}

export interface ManualPaymentUploadFile {
  readonly buffer?: Buffer;
  readonly originalname?: string;
  readonly size?: number;
}

export interface AdminPaymentListResult {
  readonly items: readonly ManualPaymentRequestDto[];
  readonly counts: {
    readonly all: number;
    readonly pending: number;
    readonly approved: number;
    readonly rejected: number;
  };
  readonly pagination: {
    readonly page: number;
    readonly limit: number;
    readonly total: number;
    readonly totalPages: number;
  };
}

export interface ManualPaymentStoreAdapter {
  ensureUser(
    authContext: AuthenticatedContext,
    identityResolver: ClerkIdentityResolver,
  ): Promise<{
    readonly userDoc: UserDocument;
    readonly subscription: SubscriptionDocument;
  }>;
  runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T>;
  findPendingRequestForUser(userId: Types.ObjectId): Promise<PaymentRequestDocument | null>;
  findRequestByNormalizedTransactionId(
    normalizedTransactionId: string,
  ): Promise<PaymentRequestDocument | null>;
  findRequestById(requestId: string): Promise<PaymentRequestDocument | null>;
  createPaymentRequest(
    input: {
      readonly userId: Types.ObjectId;
      readonly clerkUserId: string;
      readonly customerEmail: string;
      readonly customerName: string;
      readonly plan: PaidPlanId;
      readonly billingInterval: BillingInterval;
      readonly expectedAmountPaise: number;
      readonly expectedAmountInr: number;
      readonly currency: string;
      readonly monthlyWordAllowance: number;
      readonly transactionId: string;
      readonly normalizedTransactionId: string;
      readonly paymentDate: Date;
      readonly customerNote: string | null;
      readonly screenshot: PaymentScreenshotMeta;
    },
    session?: ClientSession,
  ): Promise<PaymentRequestDocument>;
  updateEmailNotificationStatus(
    requestId: Types.ObjectId,
    field: 'adminAlert' | 'customerAcknowledgement' | 'decisionEmail',
    outcome: EmailSendResult,
    attemptedAt: Date,
  ): Promise<PaymentRequestDocument | null>;
  listRequestsForUser(userId: Types.ObjectId): Promise<PaymentRequestDocument[]>;
  listAdminRequests(filters: {
    readonly status: 'all' | ManualPaymentRequestStatus;
    readonly search: string;
    readonly page: number;
    readonly limit: number;
  }): Promise<{
    readonly docs: PaymentRequestDocument[];
    readonly total: number;
    readonly counts: {
      readonly all: number;
      readonly pending: number;
      readonly approved: number;
      readonly rejected: number;
    };
  }>;
  approveRequestAtomically(
    params: {
      readonly requestId: Types.ObjectId;
      readonly reviewedByAdminId: string;
      readonly reviewedByAdminEmail: string | null;
      readonly reviewedAt: Date;
      readonly adminNotes: string | null;
      readonly startDate: Date;
      readonly expiryDate: Date;
    },
    session?: ClientSession,
  ): Promise<{
    readonly request: PaymentRequestDocument | null;
    readonly user: UserDocument | null;
    readonly subscription: SubscriptionDocument | null;
    readonly previousPlan: PlanId | null;
    readonly previousPeriodEnd: Date | null;
  }>;
  rejectRequestAtomically(
    params: {
      readonly requestId: Types.ObjectId;
      readonly reviewedByAdminId: string;
      readonly reviewedByAdminEmail: string | null;
      readonly reviewedAt: Date;
      readonly rejectionReason: string;
      readonly adminNotes: string | null;
    },
    session?: ClientSession,
  ): Promise<PaymentRequestDocument | null>;
  appendAuditLog(
    entry: Omit<IPaymentAuditLog, 'createdAt'>,
    session?: ClientSession,
  ): Promise<void>;
  listAuditLogs(page: number, limit: number): Promise<{
    readonly docs: PaymentAuditLogDocument[];
    readonly total: number;
  }>;
}

const PLAN_TIER_RANK: Record<PlanId, number> = {
  free: 0,
  pro: 1,
  premium: 2,
};

function isReplicaSetUnsupportedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as { code?: unknown; codeName?: unknown; message?: unknown };
  const message = typeof record.message === 'string' ? record.message : '';
  return (
    record.code === 20 ||
    record.codeName === 'IllegalOperation' ||
    message.includes('Transaction numbers are only allowed')
  );
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toEmailSummaryDto(rec: EmailNotificationRecord) {
  return {
    status: rec.status,
    attempts: rec.attempts,
    lastAttemptAt: rec.lastAttemptAt ? rec.lastAttemptAt.toISOString() : null,
    sentAt: rec.sentAt ? rec.sentAt.toISOString() : null,
    lastError: rec.lastError ?? null,
  };
}

export function toManualPaymentRequestDto(
  doc: IPaymentRequest & { _id: Types.ObjectId },
  screenshotUrlPrefix = '/payments/manual/requests',
): ManualPaymentRequestDto {
  const id = doc._id.toString();
  return {
    id,
    customerEmail: doc.customerEmail,
    customerName: doc.customerName,
    plan: doc.plan,
    billingInterval: doc.billingInterval,
    expectedAmountPaise: doc.expectedAmountPaise,
    expectedAmountInr: doc.expectedAmountInr,
    currency: doc.currency,
    monthlyWordAllowance: doc.monthlyWordAllowance,
    transactionId: doc.transactionId,
    paymentDate: doc.paymentDate.toISOString(),
    customerNote: doc.customerNote ?? null,
    status: doc.status,
    screenshotUrl: `${screenshotUrlPrefix}/${id}/screenshot`,
    screenshotMimeType: doc.screenshot.mimeType,
    screenshotSizeBytes: doc.screenshot.sizeBytes,
    reviewedByAdminEmail: doc.reviewedByAdminEmail ?? null,
    reviewedAt: doc.reviewedAt ? doc.reviewedAt.toISOString() : null,
    rejectionReason: doc.rejectionReason ?? null,
    adminNotes: doc.adminNotes ?? null,
    activatedStartAt: doc.activatedStartAt ? doc.activatedStartAt.toISOString() : null,
    activatedExpiresAt: doc.activatedExpiresAt ? doc.activatedExpiresAt.toISOString() : null,
    emailNotifications: {
      adminAlert: toEmailSummaryDto(doc.emailNotifications.adminAlert),
      customerAcknowledgement: toEmailSummaryDto(doc.emailNotifications.customerAcknowledgement),
      decisionEmail: toEmailSummaryDto(doc.emailNotifications.decisionEmail),
    },
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toPaymentAuditLogDto(
  doc: IPaymentAuditLog & { _id: Types.ObjectId },
): PaymentAuditLogDto {
  return {
    id: doc._id.toString(),
    action: doc.action,
    paymentRequestId: doc.paymentRequestId ? doc.paymentRequestId.toString() : null,
    clerkUserId: doc.clerkUserId,
    actorClerkUserId: doc.actorClerkUserId,
    actorRole: doc.actorRole,
    actorEmail: doc.actorEmail ?? null,
    plan: doc.plan,
    billingInterval: doc.billingInterval ?? null,
    amountPaise: doc.amountPaise,
    transactionId: doc.transactionId ?? null,
    previousPlan: doc.previousPlan ?? null,
    previousPeriodEnd: doc.previousPeriodEnd ? doc.previousPeriodEnd.toISOString() : null,
    newPeriodStart: doc.newPeriodStart ? doc.newPeriodStart.toISOString() : null,
    newPeriodEnd: doc.newPeriodEnd ? doc.newPeriodEnd.toISOString() : null,
    reason: doc.reason ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}

export function createMongooseManualPaymentStore(): ManualPaymentStoreAdapter {
  return {
    async ensureUser(authContext, identityResolver) {
      const initialized = await ensureUserInitialized(authContext, identityResolver);
      return {
        userDoc: initialized.userDoc,
        subscription: initialized.subscriptionDoc,
      };
    },

    async runInTransaction<T>(fn: (session?: ClientSession) => Promise<T>): Promise<T> {
      const session = await mongoose.startSession();
      try {
        let output!: T;
        await session.withTransaction(async () => {
          output = await fn(session);
        });
        return output;
      } catch (error) {
        if (isReplicaSetUnsupportedError(error)) {
          return await fn(undefined);
        }
        throw error;
      } finally {
        await session.endSession();
      }
    },

    async findPendingRequestForUser(userId) {
      return PaymentRequestModel.findOne({ userId, status: 'pending' });
    },

    async findRequestByNormalizedTransactionId(normalizedTransactionId) {
      return PaymentRequestModel.findOne({ normalizedTransactionId });
    },

    async findRequestById(requestId) {
      if (!mongoose.Types.ObjectId.isValid(requestId)) {
        return null;
      }
      return PaymentRequestModel.findById(requestId);
    },

    async createPaymentRequest(input, session) {
      try {
        const docs = await PaymentRequestModel.create([input], session ? { session } : undefined);
        return docs[0]!;
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          throw new AppError(
            'This transaction/reference ID has already been submitted.',
            409,
            'DUPLICATE_TRANSACTION_ID',
          );
        }
        throw error;
      }
    },

    async updateEmailNotificationStatus(requestId, field, outcome, attemptedAt) {
      const prefix = `emailNotifications.${field}`;
      return PaymentRequestModel.findByIdAndUpdate(
        requestId,
        {
          $set: {
            [`${prefix}.status`]: outcome.ok ? 'sent' : 'failed',
            [`${prefix}.lastAttemptAt`]: attemptedAt,
            ...(outcome.ok
              ? {
                  [`${prefix}.sentAt`]: attemptedAt,
                  [`${prefix}.lastError`]: null,
                }
              : {
                  [`${prefix}.lastError`]: outcome.error ?? 'Delivery failed',
                }),
          },
          $inc: {
            [`${prefix}.attempts`]: 1,
          },
        },
        { returnDocument: 'after' },
      );
    },

    async listRequestsForUser(userId) {
      return PaymentRequestModel.find({ userId }).sort({ createdAt: -1 }).limit(50);
    },

    async listAdminRequests(filters) {
      const baseQuery: Record<string, unknown> = {};
      if (filters.status !== 'all') {
        baseQuery.status = filters.status;
      }
      if (filters.search) {
        const rx = new RegExp(escapeRegExp(filters.search), 'i');
        baseQuery.$or = [
          { customerEmail: rx },
          { customerName: rx },
          { transactionId: rx },
          { plan: rx },
        ];
      }

      const skip = (filters.page - 1) * filters.limit;
      const [docs, total, pending, approved, rejected] = await Promise.all([
        PaymentRequestModel.find(baseQuery)
          .sort({ status: 1, createdAt: -1 })
          .skip(skip)
          .limit(filters.limit),
        PaymentRequestModel.countDocuments(baseQuery),
        PaymentRequestModel.countDocuments({ status: 'pending' }),
        PaymentRequestModel.countDocuments({ status: 'approved' }),
        PaymentRequestModel.countDocuments({ status: 'rejected' }),
      ]);

      return {
        docs,
        total,
        counts: {
          all: pending + approved + rejected,
          pending,
          approved,
          rejected,
        },
      };
    },

    async approveRequestAtomically(params, session) {
      const approvedRequest = await PaymentRequestModel.findOneAndUpdate(
        { _id: params.requestId, status: 'pending' },
        {
          $set: {
            status: 'approved',
            reviewedByAdminId: params.reviewedByAdminId,
            reviewedByAdminEmail: params.reviewedByAdminEmail,
            reviewedAt: params.reviewedAt,
            adminNotes: params.adminNotes,
            activatedStartAt: params.startDate,
            activatedExpiresAt: params.expiryDate,
          },
        },
        { returnDocument: 'after', session },
      );

      if (!approvedRequest) {
        return {
          request: null,
          user: null,
          subscription: null,
          previousPlan: null,
          previousPeriodEnd: null,
        };
      }

      const existingSub = await SubscriptionModel.findOne({ userId: approvedRequest.userId }).session(
        session ?? null,
      );
      const previousPlan = existingSub?.plan ?? null;
      const previousPeriodEnd = existingSub?.currentPeriodEnd ?? null;

      const billingCycleKey = `manual_${approvedRequest._id.toString()}`;
      const initialUsagePeriod = `${billingCycleKey}:m0`;

      const [updatedUser, updatedSub] = await Promise.all([
        UserModel.findOneAndUpdate(
          { _id: approvedRequest.userId },
          { $set: { plan: approvedRequest.plan } },
          { returnDocument: 'after', session },
        ),
        SubscriptionModel.findOneAndUpdate(
          { userId: approvedRequest.userId },
          {
            $set: {
              userId: approvedRequest.userId,
              plan: approvedRequest.plan,
              status: 'active',
              billingInterval: approvedRequest.billingInterval,
              paymentSource: 'manual',
              monthlyWordLimit: approvedRequest.monthlyWordAllowance,
              currentPeriodStart: params.startDate,
              currentPeriodEnd: params.expiryDate,
              billingCycleKey,
              activePaymentRequestId: approvedRequest._id,
              approvedByAdminId: params.reviewedByAdminId,
              approvedAt: params.reviewedAt,
              cancelAtCycleEnd: false,
              cancelledAt: null,
              pendingPlan: null,
              pendingRazorpaySubscriptionId: null,
            },
          },
          { upsert: true, returnDocument: 'after', session },
        ),
        UsageModel.findOneAndUpdate(
          { userId: approvedRequest.userId, billingPeriod: initialUsagePeriod },
          {
            $set: {
              userId: approvedRequest.userId,
              totalWordsUsed: 0,
              requestCount: 0,
              billingPeriod: initialUsagePeriod,
            },
          },
          { upsert: true, session },
        ),
      ]);

      return {
        request: approvedRequest,
        user: updatedUser,
        subscription: updatedSub,
        previousPlan,
        previousPeriodEnd,
      };
    },

    async rejectRequestAtomically(params, session) {
      return PaymentRequestModel.findOneAndUpdate(
        { _id: params.requestId, status: 'pending' },
        {
          $set: {
            status: 'rejected',
            reviewedByAdminId: params.reviewedByAdminId,
            reviewedByAdminEmail: params.reviewedByAdminEmail,
            reviewedAt: params.reviewedAt,
            rejectionReason: params.rejectionReason,
            adminNotes: params.adminNotes,
          },
        },
        { returnDocument: 'after', session },
      );
    },

    async appendAuditLog(entry, session) {
      await PaymentAuditLogModel.create([entry], session ? { session } : undefined);
    },

    async listAuditLogs(page, limit) {
      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        PaymentAuditLogModel.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit),
        PaymentAuditLogModel.countDocuments({}),
      ]);
      return { docs, total };
    },
  };
}

export interface ManualPaymentServiceDependencies {
  readonly config: ManualPaymentRuntimeConfig;
  readonly store: ManualPaymentStoreAdapter;
  readonly storage: ScreenshotStorageAdapter;
  readonly emailService: PaymentEmailService;
  readonly identityResolver: ClerkIdentityResolver;
  readonly checkIsAdmin: (authContext: AuthenticatedContext) => Promise<boolean>;
  readonly now: () => Date;
}

export function createManualPaymentService(overrides?: Partial<ManualPaymentServiceDependencies>) {
  const defaultConfig: ManualPaymentRuntimeConfig = {
    upiId: env.manualPayments.upiId,
    upiQrImagePath: env.manualPayments.upiQrImagePath,
    bankAccountName: env.manualPayments.bankAccountName,
    bankAccountNumber: env.manualPayments.bankAccountNumber,
    bankIfsc: env.manualPayments.bankIfsc,
    bankName: env.manualPayments.bankName,
    maxScreenshotBytes: env.manualPayments.maxScreenshotBytes,
    razorpayCatalog: env.razorpay,
  };

  const deps: ManualPaymentServiceDependencies = {
    config: overrides?.config ?? defaultConfig,
    store: overrides?.store ?? createMongooseManualPaymentStore(),
    storage:
      overrides?.storage ??
      createLocalPrivateScreenshotStorage(env.manualPayments.screenshotsDir),
    emailService: overrides?.emailService ?? createPaymentEmailService(),
    identityResolver: overrides?.identityResolver ?? defaultIdentityResolver,
    checkIsAdmin:
      overrides?.checkIsAdmin ??
      ((ctx) => isAuthorizedAdmin(ctx, { identityResolver: overrides?.identityResolver })),
    now: overrides?.now ?? (() => new Date()),
  };

  async function resolveReviewerEmail(authContext: AuthenticatedContext): Promise<string | null> {
    if (authContext.emailFromClaims) {
      return authContext.emailFromClaims.toLowerCase();
    }
    try {
      const identity = await deps.identityResolver(authContext);
      return identity.email;
    } catch {
      return null;
    }
  }

  async function getCustomerPaymentConfig(
    authContext: AuthenticatedContext,
  ): Promise<ManualPaymentConfigDto> {
    const { userDoc } = await deps.store.ensureUser(authContext, deps.identityResolver);
    const hasBankDetails = Boolean(
      deps.config.bankAccountNumber ||
        deps.config.bankAccountName ||
        deps.config.bankIfsc ||
        deps.config.bankName,
    );

    return {
      customerEmail: userDoc.email,
      customerName: userDoc.name,
      currentPlan: userDoc.plan,
      upiId: deps.config.upiId ?? null,
      upiConfigured: Boolean(deps.config.upiId),
      qrImageAvailable: Boolean(deps.config.upiQrImagePath),
      bankDetailsConfigured: hasBankDetails,
      bankDetails: hasBankDetails
        ? {
            accountName: deps.config.bankAccountName ?? null,
            accountNumber: deps.config.bankAccountNumber ?? null,
            ifsc: deps.config.bankIfsc ?? null,
            bankName: deps.config.bankName ?? null,
          }
        : null,
      plans: getBillingPlanCatalog(deps.config.razorpayCatalog),
    };
  }

  async function submitPaymentRequest(
    authContext: AuthenticatedContext,
    input: SubmitManualPaymentInput,
    screenshotFile: ManualPaymentUploadFile | undefined,
  ): Promise<ManualPaymentRequestDto> {
    const validatedUpload = validateUploadedScreenshotFile(
      screenshotFile,
      deps.config.maxScreenshotBytes,
    );

    const { userDoc, subscription } = await deps.store.ensureUser(
      authContext,
      deps.identityResolver,
    );

    const planConfig = resolveConfiguredPaidPlan(
      input.plan,
      deps.config.razorpayCatalog,
      input.billingInterval,
    );

    const existingPending = await deps.store.findPendingRequestForUser(userDoc._id);
    if (existingPending) {
      throw new AppError(
        'You already have a payment request awaiting verification. Wait for review before submitting another.',
        409,
        'PENDING_PAYMENT_EXISTS',
      );
    }

    const currentEntitlement = resolveActiveSubscriptionEntitlement(
      userDoc,
      subscription,
      deps.now(),
    );
    if (
      userDoc.plan !== 'free' &&
      currentEntitlement.hasActivePaidAccess &&
      PLAN_TIER_RANK[input.plan] < PLAN_TIER_RANK[userDoc.plan]
    ) {
      throw new AppError(
        'You already have an active higher-tier plan until the end of your current period.',
        409,
        'PLAN_DOWNGRADE_NOT_ALLOWED_MID_CYCLE',
      );
    }

    const existingTxn = await deps.store.findRequestByNormalizedTransactionId(
      input.normalizedTransactionId,
    );
    if (existingTxn) {
      throw new AppError(
        'This transaction/reference ID has already been submitted.',
        409,
        'DUPLICATE_TRANSACTION_ID',
      );
    }

    const storedScreenshot = await deps.storage.saveScreenshot(validatedUpload);

    let createdDoc!: PaymentRequestDocument;
    try {
      createdDoc = await deps.store.runInTransaction(async (session) => {
        const created = await deps.store.createPaymentRequest(
          {
            userId: userDoc._id,
            clerkUserId: authContext.clerkUserId,
            customerEmail: userDoc.email,
            customerName: userDoc.name,
            plan: planConfig.id,
            billingInterval: input.billingInterval,
            expectedAmountPaise: planConfig.pricePaise,
            expectedAmountInr: Math.round(planConfig.pricePaise / 100),
            currency: planConfig.currency,
            monthlyWordAllowance: planConfig.wordLimit,
            transactionId: input.transactionId,
            normalizedTransactionId: input.normalizedTransactionId,
            paymentDate: input.paymentDate,
            customerNote: input.customerNote,
            screenshot: storedScreenshot,
          },
          session,
        );

        await deps.store.appendAuditLog(
          {
            action: 'request_submitted',
            paymentRequestId: created._id,
            userId: userDoc._id,
            clerkUserId: authContext.clerkUserId,
            actorClerkUserId: authContext.clerkUserId,
            actorRole: 'customer',
            actorEmail: userDoc.email,
            plan: created.plan,
            billingInterval: created.billingInterval,
            amountPaise: created.expectedAmountPaise,
            transactionId: created.transactionId,
          },
          session,
        );

        return created;
      });
    } catch (error) {
      await deps.storage.deleteScreenshot(storedScreenshot.storageKey);
      throw error;
    }

    // Store request safely FIRST; send emails non-blockingly and record delivery status
    const submittedAt = createdDoc.createdAt ?? deps.now();
    const emailCtx = {
      requestId: createdDoc._id.toString(),
      customerEmail: createdDoc.customerEmail,
      customerName: createdDoc.customerName,
      plan: createdDoc.plan,
      billingInterval: createdDoc.billingInterval,
      amountPaise: createdDoc.expectedAmountPaise,
      monthlyWordAllowance: createdDoc.monthlyWordAllowance,
      transactionId: createdDoc.transactionId,
      paymentDate: createdDoc.paymentDate,
      submittedAt,
    };

    const [adminOutcome, customerOutcome] = await Promise.all([
      deps.emailService.sendAdminPaymentSubmittedAlert(emailCtx),
      deps.emailService.sendCustomerAcknowledgement(emailCtx),
    ]);

    const attemptedAt = deps.now();
    const afterAdminUpdate = await deps.store.updateEmailNotificationStatus(
      createdDoc._id,
      'adminAlert',
      adminOutcome,
      attemptedAt,
    );
    const afterCustomerUpdate = await deps.store.updateEmailNotificationStatus(
      createdDoc._id,
      'customerAcknowledgement',
      customerOutcome,
      attemptedAt,
    );

    const latestDoc = afterCustomerUpdate ?? afterAdminUpdate ?? createdDoc;
    return toManualPaymentRequestDto(latestDoc);
  }

  async function listCustomerRequests(
    authContext: AuthenticatedContext,
  ): Promise<ManualPaymentRequestDto[]> {
    const { userDoc } = await deps.store.ensureUser(authContext, deps.identityResolver);
    const docs = await deps.store.listRequestsForUser(userDoc._id);
    return docs.map((doc) => toManualPaymentRequestDto(doc, '/payments/manual/requests'));
  }

  async function readScreenshotForAuthorizedViewer(
    authContext: AuthenticatedContext,
    requestId: string,
    requireAdminOnly = false,
  ): Promise<{ readonly buffer: Buffer; readonly mimeType: string; readonly fileName: string }> {
    const requestDoc = await deps.store.findRequestById(requestId);
    if (!requestDoc) {
      throw new AppError('Payment request not found', 404, 'PAYMENT_REQUEST_NOT_FOUND');
    }

    const admin = await deps.checkIsAdmin(authContext);
    if (requireAdminOnly && !admin) {
      throw new AppError('Administrator permissions are required', 403, 'ADMIN_ACCESS_REQUIRED');
    }

    if (!admin && requestDoc.clerkUserId !== authContext.clerkUserId) {
      throw new AppError(
        'You do not have permission to view this payment screenshot.',
        403,
        'FORBIDDEN',
      );
    }

    const buffer = await deps.storage.readScreenshot(requestDoc.screenshot.storageKey);
    return {
      buffer,
      mimeType: requestDoc.screenshot.mimeType,
      fileName: requestDoc.screenshot.originalFileName,
    };
  }

  async function listAdminRequests(
    authContext: AuthenticatedContext,
    filters: {
      readonly status: 'all' | ManualPaymentRequestStatus;
      readonly search: string;
      readonly page: number;
      readonly limit: number;
    },
  ): Promise<AdminPaymentListResult> {
    if (!(await deps.checkIsAdmin(authContext))) {
      throw new AppError('Administrator permissions are required', 403, 'ADMIN_ACCESS_REQUIRED');
    }

    const result = await deps.store.listAdminRequests(filters);
    return {
      items: result.docs.map((doc) =>
        toManualPaymentRequestDto(doc, '/admin/payment-requests'),
      ),
      counts: result.counts,
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / filters.limit)),
      },
    };
  }

  async function approvePaymentRequest(
    adminAuthContext: AuthenticatedContext,
    requestId: string,
    adminNotes: string | null = null,
  ): Promise<{
    readonly request: ManualPaymentRequestDto;
    readonly subscription: SubscriptionSummaryDto | null;
  }> {
    if (!(await deps.checkIsAdmin(adminAuthContext))) {
      throw new AppError('Administrator permissions are required', 403, 'ADMIN_ACCESS_REQUIRED');
    }

    const existing = await deps.store.findRequestById(requestId);
    if (!existing) {
      throw new AppError('Payment request not found', 404, 'PAYMENT_REQUEST_NOT_FOUND');
    }

    if (existing.clerkUserId === adminAuthContext.clerkUserId) {
      throw new AppError(
        'Customers cannot approve their own payment requests.',
        403,
        'SELF_APPROVAL_FORBIDDEN',
      );
    }

    if (existing.status !== 'pending') {
      throw new AppError(
        `Payment request has already been ${existing.status}. Duplicate approvals are blocked.`,
        409,
        'PAYMENT_REQUEST_ALREADY_PROCESSED',
      );
    }

    const reviewerEmail = await resolveReviewerEmail(adminAuthContext);
    const startDate = deps.now();
    const billingMonths = existing.billingInterval === 'yearly' ? 12 : 1;
    const expiryDate = addUtcBillingMonths(startDate, billingMonths);

    const txOutcome = await deps.store.runInTransaction(async (session) => {
      const outcome = await deps.store.approveRequestAtomically(
        {
          requestId: existing._id,
          reviewedByAdminId: adminAuthContext.clerkUserId,
          reviewedByAdminEmail: reviewerEmail,
          reviewedAt: startDate,
          adminNotes,
          startDate,
          expiryDate,
        },
        session,
      );

      if (!outcome.request) {
        throw new AppError(
          'Payment request was already processed by another review.',
          409,
          'PAYMENT_REQUEST_ALREADY_PROCESSED',
        );
      }

      await deps.store.appendAuditLog(
        {
          action: 'request_approved',
          paymentRequestId: outcome.request._id,
          userId: outcome.request.userId,
          clerkUserId: outcome.request.clerkUserId,
          actorClerkUserId: adminAuthContext.clerkUserId,
          actorRole: 'admin',
          actorEmail: reviewerEmail,
          plan: outcome.request.plan,
          billingInterval: outcome.request.billingInterval,
          amountPaise: outcome.request.expectedAmountPaise,
          transactionId: outcome.request.transactionId,
          previousPlan: outcome.previousPlan,
          previousPeriodEnd: outcome.previousPeriodEnd,
          newPeriodStart: startDate,
          newPeriodEnd: expiryDate,
          reason: adminNotes ?? 'Manual payment verified and approved by admin',
        },
        session,
      );

      return outcome;
    });

    const approvedDoc = txOutcome.request!;
    const emailOutcome = await deps.emailService.sendCustomerApprovedConfirmation({
      requestId: approvedDoc._id.toString(),
      customerEmail: approvedDoc.customerEmail,
      customerName: approvedDoc.customerName,
      plan: approvedDoc.plan,
      billingInterval: approvedDoc.billingInterval,
      amountPaise: approvedDoc.expectedAmountPaise,
      monthlyWordAllowance: approvedDoc.monthlyWordAllowance,
      transactionId: approvedDoc.transactionId,
      paymentDate: approvedDoc.paymentDate,
      submittedAt: approvedDoc.createdAt,
      activatedStartAt: approvedDoc.activatedStartAt,
      activatedExpiresAt: approvedDoc.activatedExpiresAt,
    });

    const finalDoc =
      (await deps.store.updateEmailNotificationStatus(
        approvedDoc._id,
        'decisionEmail',
        emailOutcome,
        deps.now(),
      )) ?? approvedDoc;

    return {
      request: toManualPaymentRequestDto(finalDoc, '/admin/payment-requests'),
      subscription: txOutcome.subscription ? toSubscriptionDto(txOutcome.subscription) : null,
    };
  }

  async function rejectPaymentRequest(
    adminAuthContext: AuthenticatedContext,
    requestId: string,
    reason: string,
    adminNotes: string | null = null,
  ): Promise<ManualPaymentRequestDto> {
    if (!(await deps.checkIsAdmin(adminAuthContext))) {
      throw new AppError('Administrator permissions are required', 403, 'ADMIN_ACCESS_REQUIRED');
    }

    const existing = await deps.store.findRequestById(requestId);
    if (!existing) {
      throw new AppError('Payment request not found', 404, 'PAYMENT_REQUEST_NOT_FOUND');
    }

    if (existing.clerkUserId === adminAuthContext.clerkUserId) {
      throw new AppError(
        'Customers cannot review their own payment requests.',
        403,
        'SELF_APPROVAL_FORBIDDEN',
      );
    }

    if (existing.status !== 'pending') {
      throw new AppError(
        `Payment request has already been ${existing.status}.`,
        409,
        'PAYMENT_REQUEST_ALREADY_PROCESSED',
      );
    }

    const reviewerEmail = await resolveReviewerEmail(adminAuthContext);
    const reviewedAt = deps.now();

    const rejectedDoc = await deps.store.runInTransaction(async (session) => {
      const updated = await deps.store.rejectRequestAtomically(
        {
          requestId: existing._id,
          reviewedByAdminId: adminAuthContext.clerkUserId,
          reviewedByAdminEmail: reviewerEmail,
          reviewedAt,
          rejectionReason: reason,
          adminNotes,
        },
        session,
      );

      if (!updated) {
        throw new AppError(
          'Payment request was already processed by another review.',
          409,
          'PAYMENT_REQUEST_ALREADY_PROCESSED',
        );
      }

      await deps.store.appendAuditLog(
        {
          action: 'request_rejected',
          paymentRequestId: updated._id,
          userId: updated.userId,
          clerkUserId: updated.clerkUserId,
          actorClerkUserId: adminAuthContext.clerkUserId,
          actorRole: 'admin',
          actorEmail: reviewerEmail,
          plan: updated.plan,
          billingInterval: updated.billingInterval,
          amountPaise: updated.expectedAmountPaise,
          transactionId: updated.transactionId,
          reason,
        },
        session,
      );

      return updated;
    });

    const emailOutcome = await deps.emailService.sendCustomerRejectedNotice({
      requestId: rejectedDoc._id.toString(),
      customerEmail: rejectedDoc.customerEmail,
      customerName: rejectedDoc.customerName,
      plan: rejectedDoc.plan,
      billingInterval: rejectedDoc.billingInterval,
      amountPaise: rejectedDoc.expectedAmountPaise,
      monthlyWordAllowance: rejectedDoc.monthlyWordAllowance,
      transactionId: rejectedDoc.transactionId,
      paymentDate: rejectedDoc.paymentDate,
      submittedAt: rejectedDoc.createdAt,
      rejectionReason: rejectedDoc.rejectionReason,
    });

    const finalDoc =
      (await deps.store.updateEmailNotificationStatus(
        rejectedDoc._id,
        'decisionEmail',
        emailOutcome,
        deps.now(),
      )) ?? rejectedDoc;

    return toManualPaymentRequestDto(finalDoc, '/admin/payment-requests');
  }

  async function retryEmailsForRequest(
    adminAuthContext: AuthenticatedContext,
    requestId: string,
  ): Promise<ManualPaymentRequestDto> {
    if (!(await deps.checkIsAdmin(adminAuthContext))) {
      throw new AppError('Administrator permissions are required', 403, 'ADMIN_ACCESS_REQUIRED');
    }

    const doc = await deps.store.findRequestById(requestId);
    if (!doc) {
      throw new AppError('Payment request not found', 404, 'PAYMENT_REQUEST_NOT_FOUND');
    }

    const ctx = {
      requestId: doc._id.toString(),
      customerEmail: doc.customerEmail,
      customerName: doc.customerName,
      plan: doc.plan,
      billingInterval: doc.billingInterval,
      amountPaise: doc.expectedAmountPaise,
      monthlyWordAllowance: doc.monthlyWordAllowance,
      transactionId: doc.transactionId,
      paymentDate: doc.paymentDate,
      submittedAt: doc.createdAt,
      activatedStartAt: doc.activatedStartAt,
      activatedExpiresAt: doc.activatedExpiresAt,
      rejectionReason: doc.rejectionReason,
    };

    let latest: PaymentRequestDocument = doc;
    const now = deps.now();

    if (doc.emailNotifications.adminAlert.status !== 'sent') {
      const outcome = await deps.emailService.sendAdminPaymentSubmittedAlert(ctx);
      latest =
        (await deps.store.updateEmailNotificationStatus(doc._id, 'adminAlert', outcome, now)) ??
        latest;
    }

    if (doc.emailNotifications.customerAcknowledgement.status !== 'sent') {
      const outcome = await deps.emailService.sendCustomerAcknowledgement(ctx);
      latest =
        (await deps.store.updateEmailNotificationStatus(
          doc._id,
          'customerAcknowledgement',
          outcome,
          now,
        )) ?? latest;
    }

    if (
      (doc.status === 'approved' || doc.status === 'rejected') &&
      doc.emailNotifications.decisionEmail.status !== 'sent'
    ) {
      const outcome =
        doc.status === 'approved'
          ? await deps.emailService.sendCustomerApprovedConfirmation(ctx)
          : await deps.emailService.sendCustomerRejectedNotice(ctx);
      latest =
        (await deps.store.updateEmailNotificationStatus(
          doc._id,
          'decisionEmail',
          outcome,
          now,
        )) ?? latest;
    }

    const reviewerEmail = await resolveReviewerEmail(adminAuthContext);
    await deps.store.appendAuditLog({
      action: 'email_notification_retried',
      paymentRequestId: doc._id,
      userId: doc.userId,
      clerkUserId: doc.clerkUserId,
      actorClerkUserId: adminAuthContext.clerkUserId,
      actorRole: 'admin',
      actorEmail: reviewerEmail,
      plan: doc.plan,
      billingInterval: doc.billingInterval,
      amountPaise: doc.expectedAmountPaise,
      transactionId: doc.transactionId,
    });

    return toManualPaymentRequestDto(latest, '/admin/payment-requests');
  }

  async function listAdminAuditLogs(
    adminAuthContext: AuthenticatedContext,
    page: number,
    limit: number,
  ): Promise<{
    readonly items: readonly PaymentAuditLogDto[];
    readonly pagination: {
      readonly page: number;
      readonly limit: number;
      readonly total: number;
      readonly totalPages: number;
    };
  }> {
    if (!(await deps.checkIsAdmin(adminAuthContext))) {
      throw new AppError('Administrator permissions are required', 403, 'ADMIN_ACCESS_REQUIRED');
    }

    const result = await deps.store.listAuditLogs(page, limit);
    return {
      items: result.docs.map(toPaymentAuditLogDto),
      pagination: {
        page,
        limit,
        total: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / limit)),
      },
    };
  }

  return {
    getCustomerPaymentConfig,
    submitPaymentRequest,
    listCustomerRequests,
    readScreenshotForAuthorizedViewer,
    listAdminRequests,
    approvePaymentRequest,
    rejectPaymentRequest,
    retryEmailsForRequest,
    listAdminAuditLogs,
  };
}

export type ManualPaymentService = ReturnType<typeof createManualPaymentService>;
export const manualPaymentService = createManualPaymentService();
