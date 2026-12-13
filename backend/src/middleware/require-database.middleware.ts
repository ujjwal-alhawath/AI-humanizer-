import type { NextFunction, Request, Response } from 'express';
import { isDatabaseConnected } from '../config/database.js';
import { AppError } from '../utils/app-error.js';

/**
 * Guards database-backed endpoints when MongoDB Atlas is unconfigured or unreachable.
 */
export function requireDatabase(_req: Request, _res: Response, next: NextFunction): void {
  if (!isDatabaseConnected()) {
    next(
      new AppError(
        'Database service is currently unavailable. Please verify MONGODB_URI connectivity.',
        503,
        'DATABASE_UNAVAILABLE',
      ),
    );
    return;
  }
  next();
}
