import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';
import type { BillingInterval, PlanId } from '../config/plans.js';

export type PaymentAuditAction =
  | 'order_created'
  | 'payment_verified'
  | 'payment_failed'
  | 'payment_refunded'
  | 'subscription_activated'
  | 'subscription_renewed'
  | 'subscription_upgraded'
  | 'subscription_expired'
  | 'subscription_revoked_admin'
  | 'payment_reconciled_admin'
  | 'request_submitted'
  | 'request_approved'
  | 'request_rejected'
  | 'email_notification_retried'
  | 'email_notification_failed';

export type PaymentAuditActorRole = 'customer' | 'admin' | 'system' | 'webhook';

export interface IPaymentAuditLog {
  action: PaymentAuditAction;
  paymentId?: Types.ObjectId | null;
  paymentRequestId?: Types.ObjectId | null;
  userId: Types.ObjectId;
  clerkUserId: string;
  actorClerkUserId: string;
  actorRole: PaymentAuditActorRole;
  actorEmail?: string | null;
  plan: PlanId;
  billingInterval?: BillingInterval | null;
  amountPaise: number;
  cashfreeOrderId?: string | null;
  cashfreePaymentId?: string | null;
  webhookEventId?: string | null;
  transactionId?: string | null;
  previousPlan?: PlanId | null;
  previousPeriodEnd?: Date | null;
  newPeriodStart?: Date | null;
  newPeriodEnd?: Date | null;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

export type PaymentAuditLogDocument = HydratedDocument<IPaymentAuditLog>;

const paymentAuditLogSchema = new Schema<IPaymentAuditLog>(
  {
    action: {
      type: String,
      enum: [
        'order_created',
        'payment_verified',
        'payment_failed',
        'payment_refunded',
        'subscription_activated',
        'subscription_renewed',
        'subscription_upgraded',
        'subscription_expired',
        'subscription_revoked_admin',
        'payment_reconciled_admin',
        'request_submitted',
        'request_approved',
        'request_rejected',
        'email_notification_retried',
        'email_notification_failed',
      ],
      required: true,
      index: true,
    },
    paymentId: {
      type: Schema.Types.ObjectId,
      ref: 'Payment',
      default: null,
      index: true,
    },
    paymentRequestId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentRequest',
      default: null,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    clerkUserId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    actorClerkUserId: {
      type: String,
      required: true,
      trim: true,
    },
    actorRole: {
      type: String,
      enum: ['customer', 'admin', 'system', 'webhook'],
      required: true,
    },
    actorEmail: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },
    plan: {
      type: String,
      enum: ['free', 'pro', 'premium'],
      required: true,
    },
    billingInterval: {
      type: String,
      enum: ['monthly', 'yearly', null],
      default: null,
    },
    amountPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    cashfreeOrderId: {
      type: String,
      default: null,
      trim: true,
    },
    cashfreePaymentId: {
      type: String,
      default: null,
      trim: true,
    },
    webhookEventId: {
      type: String,
      default: null,
      trim: true,
    },
    transactionId: {
      type: String,
      default: null,
      trim: true,
    },
    previousPlan: {
      type: String,
      enum: ['free', 'pro', 'premium', null],
      default: null,
    },
    previousPeriodEnd: {
      type: Date,
      default: null,
    },
    newPeriodStart: {
      type: Date,
      default: null,
    },
    newPeriodEnd: {
      type: Date,
      default: null,
    },
    reason: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

paymentAuditLogSchema.index({ createdAt: -1 });
paymentAuditLogSchema.index({ paymentId: 1, createdAt: -1 });
paymentAuditLogSchema.index({ userId: 1, createdAt: -1 });
paymentAuditLogSchema.index({ cashfreeOrderId: 1, createdAt: -1 });

export const PaymentAuditLogModel: Model<IPaymentAuditLog> =
  (mongoose.models.PaymentAuditLog as Model<IPaymentAuditLog> | undefined) ??
  mongoose.model<IPaymentAuditLog>('PaymentAuditLog', paymentAuditLogSchema);
