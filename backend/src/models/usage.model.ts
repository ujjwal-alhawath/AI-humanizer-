import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';

export interface IUsage {
  userId: Types.ObjectId;
  totalWordsUsed: number;
  requestCount: number;
  billingPeriod: string;
  updatedAt: Date;
}

export type UsageDocument = HydratedDocument<IUsage>;

const usageSchema = new Schema<IUsage>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    totalWordsUsed: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    requestCount: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    billingPeriod: {
      type: String,
      required: true,
      trim: true,
      default: 'lifetime',
    },
  },
  {
    timestamps: { createdAt: false, updatedAt: true },
    versionKey: false,
  },
);

usageSchema.index({ userId: 1, billingPeriod: 1 }, { unique: true });

export const UsageModel: Model<IUsage> =
  (mongoose.models.Usage as Model<IUsage> | undefined) ??
  mongoose.model<IUsage>('Usage', usageSchema);
