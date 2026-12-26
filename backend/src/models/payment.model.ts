import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';
import type { BillingInterval, PaidPlanId } from '../config/plans.js';

export type PaymentRecordStatus = 'created' | 'pending' | 'captured' | 'failed' | 'refunded';
export type PaymentRefundStatus = 'none' | 'pending' | 'partial' | 'processed' | 'failed';
export type BillingProviderName = 'cashfree' | 'razorpay';

export interface IPayment {
  userId: Types.ObjectId;
  clerkUserId: string;
  customerEmail?: string | null;
  plan: PaidPlanId;
  billingInterval: BillingInterval;
  billingProvider: BillingProviderName;
  mode: 'sandbox' | 'production' | 'test' | 'live';
  receipt?: string | null;
  cashfreeOrderId?: string | null;
  cashfreeCfOrderId?: string | null;
  cashfreePaymentId?: string | null;
  paymentSessionId?: string | null;
  amountPaise: number;
  currency: string;
  status: PaymentRecordStatus;
  rawGatewayStatus?: string | null;
  signatureVerified: boolean;
  activationApplied: boolean;
  paidAt?: Date | null;
  failureReason?: string | null;
  refundStatus: PaymentRefundStatus;
  refundId?: string | null;
  refundedAmountPaise: number;
  refundedAt?: Date | null;
  lastWebhookEventId?: string | null;
  billingCycleStart?: Date | null;
  billingCycleEnd?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type PaymentDocument = HydratedDocument<IPayment>;

const paymentSchema = new Schema<IPayment>(
  {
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
    customerEmail: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },
    plan: {
      type: String,
      enum: ['pro', 'premium'],
      required: true,
    },
    billingInterval: {
      type: String,
      enum: ['monthly', 'yearly'],
      required: true,
      default: 'monthly',
    },
    billingProvider: {
      type: String,
      enum: ['cashfree', 'razorpay'],
      required: true,
      default: 'cashfree',
    },
    mode: {
      type: String,
      enum: ['sandbox', 'production', 'test', 'live'],
      required: true,
      default: 'sandbox',
    },
    receipt: {
      type: String,
      default: null,
      trim: true,
    },
    cashfreeOrderId: {
      type: String,
      default: null,
      trim: true,
    },
    cashfreeCfOrderId: {
      type: String,
      default: null,
      trim: true,
    },
    cashfreePaymentId: {
      type: String,
      default: null,
      trim: true,
    },
    paymentSessionId: {
      type: String,
      default: null,
      trim: true,
    },
    amountPaise: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      default: 'INR',
    },
    status: {
      type: String,
      enum: ['created', 'pending', 'captured', 'failed', 'refunded'],
      required: true,
      default: 'created',
    },
    rawGatewayStatus: {
      type: String,
      default: null,
      trim: true,
    },
    signatureVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    activationApplied: {
      type: Boolean,
      required: true,
      default: false,
    },
    paidAt: {
      type: Date,
      default: null,
    },
    failureReason: {
      type: String,
      default: null,
      trim: true,
    },
    refundStatus: {
      type: String,
      enum: ['none', 'pending', 'partial', 'processed', 'failed'],
      required: true,
      default: 'none',
    },
    refundId: {
      type: String,
      default: null,
      trim: true,
    },
    refundedAmountPaise: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    refundedAt: {
      type: Date,
      default: null,
    },
    lastWebhookEventId: {
      type: String,
      default: null,
      trim: true,
    },
    billingCycleStart: {
      type: Date,
      default: null,
    },
    billingCycleEnd: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

paymentSchema.index(
  { cashfreeOrderId: 1 },
  {
    unique: true,
    partialFilterExpression: { cashfreeOrderId: { $type: 'string' } },
  },
);
paymentSchema.index(
  { cashfreePaymentId: 1 },
  {
    unique: true,
    partialFilterExpression: { cashfreePaymentId: { $type: 'string' } },
  },
);
paymentSchema.index({ userId: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: -1 });

export const PaymentModel: Model<IPayment> =
  (mongoose.models.Payment as Model<IPayment> | undefined) ??
  mongoose.model<IPayment>('Payment', paymentSchema);
