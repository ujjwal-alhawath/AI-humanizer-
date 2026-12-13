import mongoose from 'mongoose';
import {
  HumanizationHistoryModel,
  PaymentModel,
  SubscriptionModel,
  UsageModel,
  UserModel,
  WebhookEventModel,
} from '../models/index.js';
import type { DependencyStatus } from '../types/api.js';
import { logger } from '../utils/logger.js';
import { env } from './env.js';

export const TARGET_DATABASE_NAME = env.mongodb.dbName;

let activeConnectPromise: Promise<boolean> | null = null;
let listenersBound = false;

function sanitizeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/\/\/[^@/\s]+@/g, '//***:***@');
}

function isValidMongoUri(uri: string): boolean {
  return /^mongodb(\+srv)?:\/\/[^/\s]+/i.test(uri.trim());
}

function bindConnectionListeners(): void {
  if (listenersBound) return;
  listenersBound = true;

  mongoose.connection.on('connected', () => {
    logger.info('MongoDB Atlas connection established', {
      database: mongoose.connection.name || TARGET_DATABASE_NAME,
    });
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB Atlas connection disconnected');
  });

  mongoose.connection.on('error', (error) => {
    logger.error('MongoDB Atlas runtime error', {
      message: sanitizeErrorMessage(error),
    });
  });
}

async function ensureModelIndexes(): Promise<void> {
  await Promise.all([
    UserModel.init(),
    SubscriptionModel.init(),
    UsageModel.init(),
    HumanizationHistoryModel.init(),
    PaymentModel.init(),
    WebhookEventModel.init(),
  ]);
}

/**
 * Establishes a reusable Mongoose connection to MongoDB Atlas (`humanizeai` database).
 * Never throws or crashes silently when credentials are missing or unreachable;
 * returns `false` so health checks and DB guards degrade safely without exposing secrets.
 */
export async function connectDatabase(): Promise<boolean> {
  if (!env.mongodb.uri) {
    logger.warn('MONGODB_URI is not configured; database-backed routes will remain unavailable');
    return false;
  }

  if (!isValidMongoUri(env.mongodb.uri)) {
    logger.error('MONGODB_URI configuration is invalid; expected mongodb:// or mongodb+srv:// URI');
    return false;
  }

  if (mongoose.connection.readyState === 1) {
    return true;
  }

  if (activeConnectPromise) {
    return activeConnectPromise;
  }

  bindConnectionListeners();

  activeConnectPromise = (async () => {
    try {
      await mongoose.connect(env.mongodb.uri!, {
        dbName: TARGET_DATABASE_NAME,
        maxPoolSize: 20,
        minPoolSize: 2,
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000,
        socketTimeoutMS: 45000,
      });
      await ensureModelIndexes();
      return true;
    } catch (error) {
      logger.error('Failed to connect to MongoDB Atlas', {
        message: sanitizeErrorMessage(error),
      });
      return false;
    } finally {
      activeConnectPromise = null;
    }
  })();

  return activeConnectPromise;
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 0) {
    return;
  }

  try {
    await mongoose.disconnect();
  } catch (error) {
    logger.error('Error while closing MongoDB connection', {
      message: sanitizeErrorMessage(error),
    });
  }
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export function getDatabaseHealthStatus(): DependencyStatus {
  if (!env.mongodb.configured) {
    return 'not_configured';
  }
  return mongoose.connection.readyState === 1 ? 'connected' : 'degraded';
}
