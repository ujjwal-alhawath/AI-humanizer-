import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';

export type WebhookProcessingStatus = 'processing' | 'processed' | 'ignored' | 'failed';

export interface IWebhookEvent {
  provider: 'razorpay';
  eventKey: string;
  eventType: string;
  razorpaySubscriptionId?: string | null;
  razorpayPaymentId?: string | null;
  payloadCreatedAt?: number | null;
  status: WebhookProcessingStatus;
  processedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type WebhookEventDocument = HydratedDocument<IWebhookEvent>;

const webhookEventSchema = new Schema<IWebhookEvent>(
  {
    provider: {
      type: String,
      enum: ['razorpay'],
      required: true,
      default: 'razorpay',
    },
    eventKey: {
      type: String,
      required: true,
      trim: true,
    },
    eventType: {
      type: String,
      required: true,
      trim: true,
    },
    razorpaySubscriptionId: {
      type: String,
      default: null,
      trim: true,
    },
    razorpayPaymentId: {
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

export const WebhookEventModel: Model<IWebhookEvent> =
  (mongoose.models.WebhookEvent as Model<IWebhookEvent> | undefined) ??
  mongoose.model<IWebhookEvent>('WebhookEvent', webhookEventSchema);
