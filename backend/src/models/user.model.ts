import mongoose, { Schema, type HydratedDocument, type Model } from 'mongoose';
import { SUBSCRIPTION_PLANS, type PlanId } from '../config/plans.js';

export interface IUser {
  clerkUserId: string;
  email: string;
  name: string;
  plan: PlanId;
  wordsUsed: number;
  freeWordLimit: number;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<IUser>;

const userSchema = new Schema<IUser>(
  {
    clerkUserId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      default: 'Humanize AI User',
    },
    plan: {
      type: String,
      enum: ['free', 'pro', 'premium'],
      required: true,
      default: 'free',
    },
    wordsUsed: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    freeWordLimit: {
      type: Number,
      required: true,
      default: SUBSCRIPTION_PLANS.free.wordLimit,
      min: 0,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export const UserModel: Model<IUser> =
  (mongoose.models.User as Model<IUser> | undefined) ?? mongoose.model<IUser>('User', userSchema);
