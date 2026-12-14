import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';
import type { BillingInterval, PaidPlanId } from '../config/plans.js';

export type ManualPaymentRequestStatus = 'pending' | 'approved' | 'rejected';
export type EmailDeliveryStatus = 'pending' | 'sent' | 'failed';

export interface EmailNotificationRecord {
  status: EmailDeliveryStatus;
  attempts: number;
  lastAttemptAt: Date | null;
  sentAt: Date | null;
  lastError: string | null;
}

export interface PaymentScreenshotMeta {
  storageKey: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export interface IPaymentRequest {
  userId: Types.ObjectId;
  clerkUserId: string;
  customerEmail: string;
  customerName: string;
  plan: PaidPlanId;
  billingInterval: BillingInterval;
  expectedAmountPaise: number;
  expectedAmountInr: number;
  currency: string;
  monthlyWordAllowance: number;
  transactionId: string;
  normalizedTransactionId: string;
  paymentDate: Date;
  customerNote?: string | null;
  status: ManualPaymentRequestStatus;
  screenshot: PaymentScreenshotMeta;
  reviewedByAdminId?: string | null;
  reviewedByAdminEmail?: string | null;
  reviewedAt?: Date | null;
  rejectionReason?: string | null;
  adminNotes?: string | null;
  activatedStartAt?: Date | null;
  activatedExpiresAt?: Date | null;
  emailNotifications: {
    adminAlert: EmailNotificationRecord;
    customerAcknowledgement: EmailNotificationRecord;
    decisionEmail: EmailNotificationRecord;
  };
  createdAt: Date;
  updatedAt: Date;
}

export type PaymentRequestDocument = HydratedDocument<IPaymentRequest>;

const emailNotificationSubSchema = new Schema<EmailNotificationRecord>(
  {
    status: {
      type: String,
      enum: ['pending', 'sent', 'failed'],
      required: true,
      default: 'pending',
    },
    attempts: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lastAttemptAt: {
      type: Date,
      default: null,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    lastError: {
      type: String,
      default: null,
      maxlength: 300,
    },
  },
  { _id: false },
);

const screenshotMetaSubSchema = new Schema<PaymentScreenshotMeta>(
  {
    storageKey: {
      type: String,
      required: true,
      trim: true,
    },
    originalFileName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 1,
    },
    sha256: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { _id: false },
);

const paymentRequestSchema = new Schema<IPaymentRequest>(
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
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    customerName: {
      type: String,
      required: true,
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
    },
    expectedAmountPaise: {
      type: Number,
      required: true,
      min: 1,
    },
    expectedAmountInr: {
      type: Number,
      required: true,
      min: 1,
    },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      default: 'INR',
    },
    monthlyWordAllowance: {
      type: Number,
      required: true,
      min: 1,
    },
    transactionId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    normalizedTransactionId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    paymentDate: {
      type: Date,
      required: true,
    },
    customerNote: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      required: true,
      default: 'pending',
      index: true,
    },
    screenshot: {
      type: screenshotMetaSubSchema,
      required: true,
    },
    reviewedByAdminId: {
      type: String,
      default: null,
      trim: true,
    },
    reviewedByAdminEmail: {
      type: String,
      default: null,
      lowercase: true,
      trim: true,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    adminNotes: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    activatedStartAt: {
      type: Date,
      default: null,
    },
    activatedExpiresAt: {
      type: Date,
      default: null,
    },
    emailNotifications: {
      type: {
        adminAlert: {
          type: emailNotificationSubSchema,
          required: true,
          default: () => ({
            status: 'pending',
            attempts: 0,
            lastAttemptAt: null,
            sentAt: null,
            lastError: null,
          }),
        },
        customerAcknowledgement: {
          type: emailNotificationSubSchema,
          required: true,
          default: () => ({
            status: 'pending',
            attempts: 0,
            lastAttemptAt: null,
            sentAt: null,
            lastError: null,
          }),
        },
        decisionEmail: {
          type: emailNotificationSubSchema,
          required: true,
          default: () => ({
            status: 'pending',
            attempts: 0,
            lastAttemptAt: null,
            sentAt: null,
            lastError: null,
          }),
        },
      },
      required: true,
      default: () => ({
        adminAlert: {
          status: 'pending',
          attempts: 0,
          lastAttemptAt: null,
          sentAt: null,
          lastError: null,
        },
        customerAcknowledgement: {
          status: 'pending',
          attempts: 0,
          lastAttemptAt: null,
          sentAt: null,
          lastError: null,
        },
        decisionEmail: {
          status: 'pending',
          attempts: 0,
          lastAttemptAt: null,
          sentAt: null,
          lastError: null,
        },
      }),
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

paymentRequestSchema.index({ userId: 1, createdAt: -1 });
paymentRequestSchema.index({ status: 1, createdAt: -1 });
paymentRequestSchema.index({ clerkUserId: 1, status: 1 });

export const PaymentRequestModel: Model<IPaymentRequest> =
  (mongoose.models.PaymentRequest as Model<IPaymentRequest> | undefined) ??
  mongoose.model<IPaymentRequest>('PaymentRequest', paymentRequestSchema);
