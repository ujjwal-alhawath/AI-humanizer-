import mongoose, { type Types } from 'mongoose';
import { env } from '../../config/env.js';
import { isAuthorizedAdmin } from '../../middleware/admin.middleware.js';
import {
  PaymentAuditLogModel,
  PaymentModel,
  SubscriptionModel,
  UserModel,
  type IPayment,
  type IPaymentAuditLog,
  type ISubscription,
  type PaymentRecordStatus,
} from '../../models/index.js';
import type {
  AdminPaymentOverviewDto,
  AdminSubscriptionItemDto,
  AdminTransactionItemDto,
  AuthenticatedContext,
  PaymentAuditLogDto,
  SubscriptionSummaryDto,
} from '../../types/api.js';
import { AppError } from '../../utils/app-error.js';
import {
  defaultIdentityResolver,
  toSubscriptionDto,
  type ClerkIdentityResolver,
} from '../account.service.js';
import { billingService } from '../billing/cashfree-billing.service.js';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mapTransactionDto(
  doc: IPayment & { _id: Types.ObjectId },
  userMeta?: { readonly email: string; readonly name: string } | null,
): AdminTransactionItemDto {
  return {
    id: doc._id.toString(),
    userId: doc.userId.toString(),
    clerkUserId: doc.clerkUserId,
    customerEmail: userMeta?.email ?? doc.customerEmail ?? 'unknown',
    customerName: userMeta?.name ?? 'Humanize AI User',
    plan: doc.plan,
    billingInterval: doc.billingInterval ?? 'monthly',
    billingProvider: doc.billingProvider ?? 'cashfree',
    mode: doc.mode ?? env.cashfree.environment,
    amountPaise: doc.amountPaise,
    currency: doc.currency,
    receipt: doc.receipt ?? null,
    cashfreeOrderId: doc.cashfreeOrderId ?? null,
    cashfreeCfOrderId: doc.cashfreeCfOrderId ?? null,
    cashfreePaymentId: doc.cashfreePaymentId ?? null,
    status: doc.status,
    rawGatewayStatus: doc.rawGatewayStatus ?? null,
    signatureVerified: Boolean(doc.signatureVerified),
    activationApplied: Boolean(doc.activationApplied),
    refundStatus: doc.refundStatus ?? 'none',
    refundId: doc.refundId ?? null,
    refundedAmountPaise: doc.refundedAmountPaise ?? 0,
    refundedAt: doc.refundedAt ? doc.refundedAt.toISOString() : null,
    failureReason: doc.failureReason ?? null,
    paidAt: doc.paidAt ? doc.paidAt.toISOString() : null,
    billingCycleStart: doc.billingCycleStart ? doc.billingCycleStart.toISOString() : null,
    billingCycleEnd: doc.billingCycleEnd ? doc.billingCycleEnd.toISOString() : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function mapSubscriptionDto(
  sub: ISubscription & { _id: Types.ObjectId },
  userMeta?: { readonly clerkUserId: string; readonly email: string; readonly name: string } | null,
): AdminSubscriptionItemDto {
  return {
    id: sub._id.toString(),
    userId: sub.userId.toString(),
    clerkUserId: userMeta?.clerkUserId ?? 'unknown',
    customerEmail: userMeta?.email ?? 'unknown',
    customerName: userMeta?.name ?? 'Humanize AI User',
    plan: sub.plan,
    status: sub.status,
    billingInterval: sub.billingInterval ?? null,
    paymentSource: sub.paymentSource ?? (sub.plan === 'free' ? 'free' : 'cashfree'),
    monthlyWordLimit: sub.monthlyWordLimit,
    currentPeriodStart: sub.currentPeriodStart.toISOString(),
    currentPeriodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
    lastOrderId: sub.lastOrderId ?? null,
    lastPaymentId: sub.lastPaymentId ?? null,
    lastEventAt: sub.lastEventAt ? sub.lastEventAt.toISOString() : null,
    cancelAtCycleEnd: Boolean(sub.cancelAtCycleEnd),
    cancelledAt: sub.cancelledAt ? sub.cancelledAt.toISOString() : null,
  };
}

function mapAuditLogDto(doc: IPaymentAuditLog & { _id: Types.ObjectId }): PaymentAuditLogDto {
  return {
    id: doc._id.toString(),
    action: doc.action,
    paymentId: doc.paymentId ? doc.paymentId.toString() : null,
    clerkUserId: doc.clerkUserId,
    actorClerkUserId: doc.actorClerkUserId,
    actorRole: doc.actorRole,
    actorEmail: doc.actorEmail ?? null,
    plan: doc.plan,
    billingInterval: doc.billingInterval ?? null,
    amountPaise: doc.amountPaise,
    cashfreeOrderId: doc.cashfreeOrderId ?? null,
    cashfreePaymentId: doc.cashfreePaymentId ?? null,
    webhookEventId: doc.webhookEventId ?? null,
    previousPlan: doc.previousPlan ?? null,
    previousPeriodEnd: doc.previousPeriodEnd ? doc.previousPeriodEnd.toISOString() : null,
    newPeriodStart: doc.newPeriodStart ? doc.newPeriodStart.toISOString() : null,
    newPeriodEnd: doc.newPeriodEnd ? doc.newPeriodEnd.toISOString() : null,
    reason: doc.reason ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}

export interface AdminPaymentServiceDeps {
  readonly checkIsAdmin: (authContext: AuthenticatedContext) => Promise<boolean>;
  readonly identityResolver: ClerkIdentityResolver;
  readonly now: () => Date;
}

export function createAdminPaymentService(overrides?: Partial<AdminPaymentServiceDeps>) {
  const deps: AdminPaymentServiceDeps = {
    identityResolver: overrides?.identityResolver ?? defaultIdentityResolver,
    checkIsAdmin:
      overrides?.checkIsAdmin ??
      ((ctx) => isAuthorizedAdmin(ctx, { identityResolver: overrides?.identityResolver })),
    now: overrides?.now ?? (() => new Date()),
  };

  async function assertAdmin(authContext: AuthenticatedContext): Promise<void> {
    if (!(await deps.checkIsAdmin(authContext))) {
      throw new AppError(
        'Administrator permissions are required for this action.',
        403,
        'ADMIN_ACCESS_REQUIRED',
      );
    }
  }

  async function resolveAdminEmail(authContext: AuthenticatedContext): Promise<string | null> {
    if (authContext.emailFromClaims) {
      return authContext.emailFromClaims.toLowerCase();
    }
    try {
      const resolved = await deps.identityResolver(authContext);
      return resolved.email;
    } catch {
      return null;
    }
  }

  async function getOverview(authContext: AuthenticatedContext): Promise<AdminPaymentOverviewDto> {
    await assertAdmin(authContext);
    const now = deps.now();

    const activePaidFilter = {
      status: 'active' as const,
      $or: [{ currentPeriodEnd: null }, { currentPeriodEnd: { $gt: now } }],
    };

    const [paymentAgg, activePaidCount, expiredCount, proCount, premiumCount] = await Promise.all([
      PaymentModel.aggregate<{
        _id: PaymentRecordStatus;
        count: number;
        totalAmount: number;
        totalRefunded: number;
      }>([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalAmount: { $sum: '$amountPaise' },
            totalRefunded: { $sum: { $ifNull: ['$refundedAmountPaise', 0] } },
          },
        },
      ]),
      SubscriptionModel.countDocuments({
        plan: { $in: ['pro', 'premium'] },
        ...activePaidFilter,
      }),
      SubscriptionModel.countDocuments({ status: 'expired' }),
      SubscriptionModel.countDocuments({
        plan: 'pro',
        ...activePaidFilter,
      }),
      SubscriptionModel.countDocuments({
        plan: 'premium',
        ...activePaidFilter,
      }),
    ]);

    let capturedCount = 0;
    let failedCount = 0;
    let pendingCount = 0;
    let refundedCount = 0;
    let grossRevenuePaise = 0;
    let refundedPaise = 0;

    for (const row of paymentAgg) {
      refundedPaise += row.totalRefunded ?? 0;
      if (row._id === 'captured') {
        capturedCount += row.count;
        grossRevenuePaise += row.totalAmount;
      } else if (row._id === 'failed') {
        failedCount += row.count;
      } else if (row._id === 'created' || row._id === 'pending') {
        pendingCount += row.count;
      } else if (row._id === 'refunded') {
        refundedCount += row.count;
        grossRevenuePaise += row.totalAmount;
      }
    }

    return {
      cashfreeEnvironment: env.cashfree.environment,
      paymentsConfigured: env.cashfree.configured,
      webhookConfigured: env.cashfree.webhookConfigured,
      totalSuccessfulPayments: capturedCount,
      totalRevenuePaise: grossRevenuePaise,
      totalRefundedPaise: refundedPaise,
      netRevenuePaise: Math.max(0, grossRevenuePaise - refundedPaise),
      successfulTransactions: capturedCount,
      failedTransactions: failedCount,
      pendingTransactions: pendingCount,
      refundedTransactions: refundedCount,
      activePaidSubscriptions: activePaidCount,
      expiredSubscriptions: expiredCount,
      proCustomerCount: proCount,
      premiumCustomerCount: premiumCount,
    };
  }

  async function listTransactions(
    authContext: AuthenticatedContext,
    filters: {
      readonly status: 'all' | PaymentRecordStatus;
      readonly search: string;
      readonly page: number;
      readonly limit: number;
    },
  ): Promise<{
    readonly items: readonly AdminTransactionItemDto[];
    readonly counts: {
      readonly all: number;
      readonly captured: number;
      readonly pending: number;
      readonly failed: number;
      readonly refunded: number;
    };
    readonly pagination: {
      readonly page: number;
      readonly limit: number;
      readonly total: number;
      readonly totalPages: number;
    };
  }> {
    await assertAdmin(authContext);

    const query: Record<string, unknown> = {};
    if (filters.status === 'pending') {
      query.status = { $in: ['created', 'pending'] };
    } else if (filters.status !== 'all') {
      query.status = filters.status;
    }

    if (filters.search) {
      const regex = new RegExp(escapeRegex(filters.search), 'i');
      const matchedUsers = await UserModel.find({
        $or: [{ email: regex }, { name: regex }, { clerkUserId: regex }],
      })
        .select('_id')
        .limit(100)
        .lean();
      const matchedIds = matchedUsers.map((u) => u._id);

      query.$or = [
        { customerEmail: regex },
        { clerkUserId: regex },
        { cashfreeOrderId: regex },
        { cashfreeCfOrderId: regex },
        { cashfreePaymentId: regex },
        { receipt: regex },
        ...(matchedIds.length > 0 ? [{ userId: { $in: matchedIds } }] : []),
      ];
    }

    const skip = (filters.page - 1) * filters.limit;

    const [docs, total, allCount, capturedCount, pendingCount, failedCount, refundedCount] =
      await Promise.all([
        PaymentModel.find(query).sort({ createdAt: -1 }).skip(skip).limit(filters.limit).lean(),
        PaymentModel.countDocuments(query),
        PaymentModel.countDocuments({}),
        PaymentModel.countDocuments({ status: 'captured' }),
        PaymentModel.countDocuments({ status: { $in: ['created', 'pending'] } }),
        PaymentModel.countDocuments({ status: 'failed' }),
        PaymentModel.countDocuments({ status: 'refunded' }),
      ]);

    const userIds = [...new Set(docs.map((d) => d.userId.toString()))];
    const users =
      userIds.length > 0
        ? await UserModel.find({ _id: { $in: userIds } })
            .select('_id email name')
            .lean()
        : [];
    const userMap = new Map(users.map((u) => [u._id.toString(), { email: u.email, name: u.name }]));

    return {
      items: docs.map((d) =>
        mapTransactionDto(d as IPayment & { _id: Types.ObjectId }, userMap.get(d.userId.toString())),
      ),
      counts: {
        all: allCount,
        captured: capturedCount,
        pending: pendingCount,
        failed: failedCount,
        refunded: refundedCount,
      },
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / filters.limit)),
      },
    };
  }

  async function getTransactionDetail(
    authContext: AuthenticatedContext,
    transactionId: string,
  ): Promise<{
    readonly transaction: AdminTransactionItemDto;
    readonly subscription: SubscriptionSummaryDto | null;
    readonly auditLogs: readonly PaymentAuditLogDto[];
  }> {
    await assertAdmin(authContext);

    if (!mongoose.isValidObjectId(transactionId)) {
      throw new AppError('Invalid transaction ID', 400, 'VALIDATION_ERROR');
    }

    const payment = await PaymentModel.findById(transactionId).lean();
    if (!payment) {
      throw new AppError('Payment transaction not found', 404, 'PAYMENT_NOT_FOUND');
    }

    const [user, subscription, logs] = await Promise.all([
      UserModel.findById(payment.userId).select('email name').lean(),
      SubscriptionModel.findOne({ userId: payment.userId }).lean(),
      PaymentAuditLogModel.find({
        $or: [
          { paymentId: payment._id },
          ...(payment.cashfreeOrderId ? [{ cashfreeOrderId: payment.cashfreeOrderId }] : []),
          ...(payment.cashfreePaymentId ? [{ cashfreePaymentId: payment.cashfreePaymentId }] : []),
        ],
      })
        .sort({ createdAt: -1 })
        .limit(25)
        .lean(),
    ]);

    return {
      transaction: mapTransactionDto(
        payment as IPayment & { _id: Types.ObjectId },
        user ? { email: user.email, name: user.name } : null,
      ),
      subscription: subscription ? toSubscriptionDto(subscription as ISubscription) : null,
      auditLogs: logs.map((l) => mapAuditLogDto(l as IPaymentAuditLog & { _id: Types.ObjectId })),
    };
  }

  async function reconcileTransaction(
    authContext: AuthenticatedContext,
    transactionId: string,
  ) {
    await assertAdmin(authContext);
    const adminEmail = await resolveAdminEmail(authContext);
    const result = await billingService.reconcilePaymentById(
      authContext,
      adminEmail,
      transactionId,
    );
    const detail = await getTransactionDetail(authContext, transactionId);
    return {
      reconciliation: result,
      ...detail,
    };
  }

  async function listSubscriptions(
    authContext: AuthenticatedContext,
    filters: {
      readonly status: 'all' | 'active' | 'expired' | 'cancelled' | 'free' | 'paid';
      readonly search: string;
      readonly page: number;
      readonly limit: number;
    },
  ): Promise<{
    readonly items: readonly AdminSubscriptionItemDto[];
    readonly pagination: {
      readonly page: number;
      readonly limit: number;
      readonly total: number;
      readonly totalPages: number;
    };
  }> {
    await assertAdmin(authContext);

    const query: Record<string, unknown> = {};
    if (filters.status === 'paid') {
      query.plan = { $in: ['pro', 'premium'] };
    } else if (filters.status === 'free') {
      query.plan = 'free';
    } else if (filters.status !== 'all') {
      query.status = filters.status;
    }

    if (filters.search) {
      const regex = new RegExp(escapeRegex(filters.search), 'i');
      const matchedUsers = await UserModel.find({
        $or: [{ email: regex }, { name: regex }, { clerkUserId: regex }],
      })
        .select('_id')
        .limit(100)
        .lean();
      const matchedUserIds = matchedUsers.map((u) => u._id);

      query.$or = [
        { lastOrderId: regex },
        { lastPaymentId: regex },
        ...(matchedUserIds.length > 0 ? [{ userId: { $in: matchedUserIds } }] : []),
      ];
    }

    const skip = (filters.page - 1) * filters.limit;

    const [subs, total] = await Promise.all([
      SubscriptionModel.find(query)
        .sort({ lastEventAt: -1, currentPeriodStart: -1 })
        .skip(skip)
        .limit(filters.limit)
        .lean(),
      SubscriptionModel.countDocuments(query),
    ]);

    const userIds = [...new Set(subs.map((s) => s.userId.toString()))];
    const users =
      userIds.length > 0
        ? await UserModel.find({ _id: { $in: userIds } })
            .select('_id clerkUserId email name')
            .lean()
        : [];
    const userMap = new Map(
      users.map((u) => [
        u._id.toString(),
        { clerkUserId: u.clerkUserId, email: u.email, name: u.name },
      ]),
    );

    return {
      items: subs.map((s) =>
        mapSubscriptionDto(
          s as ISubscription & { _id: Types.ObjectId },
          userMap.get(s.userId.toString()),
        ),
      ),
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / filters.limit)),
      },
    };
  }

  async function getSubscriptionDetail(
    authContext: AuthenticatedContext,
    targetUserId: string,
  ): Promise<{
    readonly subscription: AdminSubscriptionItemDto;
    readonly payments: readonly AdminTransactionItemDto[];
    readonly auditLogs: readonly PaymentAuditLogDto[];
  }> {
    await assertAdmin(authContext);

    if (!mongoose.isValidObjectId(targetUserId)) {
      throw new AppError('Invalid user ID', 400, 'VALIDATION_ERROR');
    }

    const [user, sub, payments, auditLogs] = await Promise.all([
      UserModel.findById(targetUserId).select('_id clerkUserId email name').lean(),
      SubscriptionModel.findOne({ userId: targetUserId }).lean(),
      PaymentModel.find({ userId: targetUserId }).sort({ createdAt: -1 }).limit(25).lean(),
      PaymentAuditLogModel.find({ userId: targetUserId })
        .sort({ createdAt: -1 })
        .limit(25)
        .lean(),
    ]);

    if (!user || !sub) {
      throw new AppError('Customer subscription not found', 404, 'SUBSCRIPTION_NOT_FOUND');
    }

    const userMeta = {
      clerkUserId: user.clerkUserId,
      email: user.email,
      name: user.name,
    };

    return {
      subscription: mapSubscriptionDto(sub as ISubscription & { _id: Types.ObjectId }, userMeta),
      payments: payments.map((p) =>
        mapTransactionDto(p as IPayment & { _id: Types.ObjectId }, userMeta),
      ),
      auditLogs: auditLogs.map((l) =>
        mapAuditLogDto(l as IPaymentAuditLog & { _id: Types.ObjectId }),
      ),
    };
  }

  async function revokeSubscription(
    authContext: AuthenticatedContext,
    targetUserId: string,
    reason: string,
  ): Promise<{ readonly subscription: AdminSubscriptionItemDto }> {
    await assertAdmin(authContext);

    if (!mongoose.isValidObjectId(targetUserId)) {
      throw new AppError('Invalid user ID', 400, 'VALIDATION_ERROR');
    }

    const [user, sub] = await Promise.all([
      UserModel.findById(targetUserId),
      SubscriptionModel.findOne({ userId: targetUserId }),
    ]);

    if (!user || !sub) {
      throw new AppError('User subscription not found', 404, 'SUBSCRIPTION_NOT_FOUND');
    }

    if (sub.plan === 'free') {
      throw new AppError(
        'Customer is already on the Free tier.',
        409,
        'SUBSCRIPTION_ALREADY_FREE',
      );
    }

    const now = deps.now();
    const adminEmail = await resolveAdminEmail(authContext);
    const previousPlan = sub.plan;
    const previousInterval = sub.billingInterval ?? null;
    const previousPeriodEnd = sub.currentPeriodEnd ?? null;

    const updatedSub = await SubscriptionModel.findOneAndUpdate(
      { _id: sub._id, plan: { $in: ['pro', 'premium'] } },
      {
        $set: {
          plan: 'free',
          status: 'cancelled',
          billingInterval: null,
          monthlyWordLimit: 0,
          cancelAtCycleEnd: false,
          cancelledAt: now,
          currentPeriodEnd: now,
          billingCycleKey: null,
          lastEventAt: now,
        },
      },
      { returnDocument: 'after' },
    );

    if (!updatedSub) {
      throw new AppError(
        'Subscription was already reverted by another operation.',
        409,
        'SUBSCRIPTION_ALREADY_FREE',
      );
    }

    await UserModel.updateOne({ _id: user._id }, { $set: { plan: 'free' } });

    await PaymentAuditLogModel.create({
      action: 'subscription_revoked_admin',
      userId: user._id,
      clerkUserId: user.clerkUserId,
      actorClerkUserId: authContext.clerkUserId,
      actorRole: 'admin',
      actorEmail: adminEmail,
      plan: 'free',
      billingInterval: previousInterval,
      amountPaise: 0,
      cashfreeOrderId: updatedSub.lastOrderId ?? null,
      cashfreePaymentId: updatedSub.lastPaymentId ?? null,
      previousPlan,
      previousPeriodEnd,
      newPeriodStart: now,
      newPeriodEnd: now,
      reason,
    });

    return {
      subscription: mapSubscriptionDto(
        updatedSub.toObject() as ISubscription & { _id: Types.ObjectId },
        {
          clerkUserId: user.clerkUserId,
          email: user.email,
          name: user.name,
        },
      ),
    };
  }

  async function listAuditLogs(
    authContext: AuthenticatedContext,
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
    await assertAdmin(authContext);

    const skip = (page - 1) * limit;
    const [docs, total] = await Promise.all([
      PaymentAuditLogModel.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      PaymentAuditLogModel.countDocuments({}),
    ]);

    return {
      items: docs.map((d) => mapAuditLogDto(d as IPaymentAuditLog & { _id: Types.ObjectId })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  return {
    getOverview,
    listTransactions,
    getTransactionDetail,
    reconcileTransaction,
    listSubscriptions,
    getSubscriptionDetail,
    revokeSubscription,
    listAuditLogs,
  };
}

export type AdminPaymentService = ReturnType<typeof createAdminPaymentService>;
export const adminPaymentService = createAdminPaymentService();
