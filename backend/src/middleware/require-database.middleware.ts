import type { NextFunction, Request, Response } from 'express';
import { connectDatabase, isDatabaseConnected } from '../config/database.js';
import { AppError } from '../utils/app-error.js';

/**
 * Guards database-backed endpoints when MongoDB Atlas is unconfigured or unreachable.
 * On cold serverless invocations (where server.ts startup has not run), lazily initializes
 * and reuses the shared Mongoose connection pool on the first DB-backed request.
 */
export async function requireDatabase(
  _req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  if (!isDatabaseConnected()) {
    const connected = await connectDatabase();
    if (!connected && !isDatabaseConnected()) {
      next(
        new AppError(
          'Database service is currently unavailable. Please verify MONGODB_URI connectivity.',
          503,
          'DATABASE_UNAVAILABLE',
        ),
      );
      return;
    }
  }
  next();
}
