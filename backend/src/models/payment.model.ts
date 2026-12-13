import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';
import type { PaidPlanId } from '../config/plans.js';

export type PaymentRecordStatus = 'created' | 'pending' | 'captured' | 'failed' | 'refunded';

export interface IPayment {
  userId: Types.ObjectId;
  clerkUserId: string;
  plan: PaidPlanId;
  billingProvider: 'razorpay';
  razorpaySubscriptionId: string;
  razorpayPlanId: string;
  razorpayPaymentId?: string | null;
  razorpayOrderId?: string | null;
  razorpayInvoiceId?: string | null;
  amountPaise: number;
  currency: string;
  status: PaymentRecordStatus;
  signatureVerified: boolean;
  failureReason?: string | null;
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
    plan: {
      type: String,
      enum: ['pro', 'premium'],
      required: true,
    },
    billingProvider: {
      type: String,
      enum: ['razorpay'],
      required: true,
      default: 'razorpay',
    },
    razorpaySubscriptionId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    razorpayPlanId: {
      type: String,
      required: true,
      trim: true,
    },
    razorpayPaymentId: {
      type: String,
      default: null,
      trim: true,
    },
    razorpayOrderId: {
      type: String,
      default: null,
      trim: true,
    },
    razorpayInvoiceId: {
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
    signatureVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    failureReason: {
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

paymentSchema.index({ razorpayPaymentId: 1 }, { unique: true, sparse: true });
paymentSchema.index({ userId: 1, createdAt: -1 });

export const PaymentModel: Model<IPayment> =
  (mongoose.models.Payment as Model<IPayment> | undefined) ??
  mongoose.model<IPayment>('Payment', paymentSchema);
