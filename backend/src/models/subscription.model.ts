import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';
import type { BillingInterval, PlanId } from '../config/plans.js';

export type SubscriptionStatus =
  | 'active'
  | 'inactive'
  | 'pending'
  | 'past_due'
  | 'cancelled'
  | 'expired';

export type SubscriptionPaymentSource = 'free' | 'manual' | 'razorpay';

export interface ISubscription {
  userId: Types.ObjectId;
  plan: PlanId;
  status: SubscriptionStatus;
  billingInterval?: BillingInterval | null;
  paymentSource?: SubscriptionPaymentSource;
  monthlyWordLimit: number;
  currentPeriodStart: Date;
  currentPeriodEnd: Date | null;
  activePaymentRequestId?: Types.ObjectId | null;
  approvedByAdminId?: string | null;
  approvedAt?: Date | null;
  razorpayCustomerId?: string | null;
  razorpaySubscriptionId?: string | null;
  razorpayPlanId?: string | null;
  pendingPlan?: PlanId | null;
  pendingRazorpaySubscriptionId?: string | null;
  cancelAtCycleEnd?: boolean;
  cancelledAt?: Date | null;
  lastPaymentId?: string | null;
  lastEventAt?: Date | null;
  billingCycleKey?: string | null;
}

export type SubscriptionDocument = HydratedDocument<ISubscription>;

const subscriptionSchema = new Schema<ISubscription>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    plan: {
      type: String,
      enum: ['free', 'pro', 'premium'],
      required: true,
      default: 'free',
    },
    status: {
      type: String,
      enum: ['active', 'inactive', 'pending', 'past_due', 'cancelled', 'expired'],
      required: true,
      default: 'active',
    },
    billingInterval: {
      type: String,
      enum: ['monthly', 'yearly', null],
      default: null,
    },
    paymentSource: {
      type: String,
      enum: ['free', 'manual', 'razorpay'],
      default: 'free',
    },
    monthlyWordLimit: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    currentPeriodStart: {
      type: Date,
      required: true,
      default: Date.now,
    },
    currentPeriodEnd: {
      type: Date,
      default: null,
    },
    activePaymentRequestId: {
      type: Schema.Types.ObjectId,
      ref: 'PaymentRequest',
      default: null,
    },
    approvedByAdminId: {
      type: String,
      default: null,
      trim: true,
    },
    approvedAt: {
      type: Date,
      default: null,
    },
    razorpayCustomerId: {
      type: String,
      default: null,
      trim: true,
    },
    razorpaySubscriptionId: {
      type: String,
      default: null,
      trim: true,
    },
    razorpayPlanId: {
      type: String,
      default: null,
      trim: true,
    },
    pendingPlan: {
      type: String,
      enum: ['free', 'pro', 'premium', null],
      default: null,
    },
    pendingRazorpaySubscriptionId: {
      type: String,
      default: null,
      trim: true,
    },
    cancelAtCycleEnd: {
      type: Boolean,
      default: false,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    lastPaymentId: {
      type: String,
      default: null,
      trim: true,
    },
    lastEventAt: {
      type: Date,
      default: null,
    },
    billingCycleKey: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: false,
    versionKey: false,
  },
);

subscriptionSchema.index({ razorpaySubscriptionId: 1 }, { unique: true, sparse: true });
subscriptionSchema.index({ pendingRazorpaySubscriptionId: 1 }, { sparse: true });
subscriptionSchema.index({ plan: 1, currentPeriodEnd: 1 });

export const SubscriptionModel: Model<ISubscription> =
  (mongoose.models.Subscription as Model<ISubscription> | undefined) ??
  mongoose.model<ISubscription>('Subscription', subscriptionSchema);
