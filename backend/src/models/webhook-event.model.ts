import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

export type WebhookProcessingStatus = 'processing' | 'processed' | 'ignored' | 'failed';

export interface IWebhookEvent {
  provider: 'cashfree' | 'razorpay';
  eventKey: string;
  eventId?: string | null;
  eventType: string;
  cashfreeOrderId?: string | null;
  cashfreePaymentId?: string | null;
  webhookTimestamp?: string | null;
  payloadCreatedAt?: number | null;
  status: WebhookProcessingStatus;
  errorReason?: string | null;
  processedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type WebhookEventDocument = HydratedDocument<IWebhookEvent>;

const webhookEventSchema = new Schema<IWebhookEvent>(
  {
    provider: {
      type: String,
      enum: ['cashfree', 'razorpay'],
      required: true,
      default: 'cashfree',
    },
    eventKey: {
      type: String,
      required: true,
      trim: true,
    },
    eventId: {
      type: String,
      default: null,
      trim: true,
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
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
    webhookTimestamp: {
      type: String,
      default: null,
      trim: true,
    },
    payloadCreatedAt: {
      type: Number,
      default: null,
    },
    status: {
      type: String,
      enum: ['processing', 'processed', 'ignored', 'failed'],
      required: true,
      default: 'processing',
    },
    errorReason: {
      type: String,
      default: null,
      trim: true,
    },
    processedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

webhookEventSchema.index({ provider: 1, eventKey: 1 }, { unique: true });
webhookEventSchema.index(
  { eventId: 1 },
  {
    unique: true,
    partialFilterExpression: { eventId: { $type: 'string' } },
  },
);

export const WebhookEventModel: Model<IWebhookEvent> =
  (mongoose.models.WebhookEvent as Model<IWebhookEvent> | undefined) ??
  mongoose.model<IWebhookEvent>('WebhookEvent', webhookEventSchema);

export const PaymentWebhookEventModel = WebhookEventModel;
export type IPaymentWebhookEvent = IWebhookEvent;
export type PaymentWebhookEventDocument = WebhookEventDocument;
