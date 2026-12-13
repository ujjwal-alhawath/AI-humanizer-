import mongoose, { Schema, type HydratedDocument, type Model, type Types } from 'mongoose';

export type HistoryTone = 'Natural' | 'Professional' | 'Academic' | 'Friendly';

export interface IHumanizationHistory {
  userId: Types.ObjectId;
  originalText: string;
  rewrittenText: string;
  tone: HistoryTone;
  wordCount: number;
  createdAt: Date;
}

export type HumanizationHistoryDocument = HydratedDocument<IHumanizationHistory>;

const humanizationHistorySchema = new Schema<IHumanizationHistory>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    originalText: {
      type: String,
      required: true,
    },
    rewrittenText: {
      type: String,
      required: true,
    },
    tone: {
      type: String,
      enum: ['Natural', 'Professional', 'Academic', 'Friendly'],
      required: true,
    },
    wordCount: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

humanizationHistorySchema.index({ userId: 1, createdAt: -1 });

export const HumanizationHistoryModel: Model<IHumanizationHistory> =
  (mongoose.models.HumanizationHistory as Model<IHumanizationHistory> | undefined) ??
  mongoose.model<IHumanizationHistory>('HumanizationHistory', humanizationHistorySchema);
