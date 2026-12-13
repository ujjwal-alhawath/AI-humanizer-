import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import type { ApiErrorResponse } from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import { logger } from '../utils/logger.js';

function isJsonSyntaxError(err: unknown): err is SyntaxError & { status?: number; type?: string } {
  return (
    err instanceof SyntaxError &&
    typeof (err as { status?: unknown }).status === 'number' &&
    (err as { status?: number }).status === 400 &&
    (err as { type?: unknown }).type === 'entity.parse.failed'
  );
}

/**
 * Centralized Express error handler translating operational and unexpected errors
 * into a uniform JSON error contract without leaking sensitive internals.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response<ApiErrorResponse>,
  _next: NextFunction,
): void {
  if (isJsonSyntaxError(err)) {
    res.status(400).json({
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
      },
    });
    return;
  }

  if (err instanceof AppError) {
    logger.warn('Operational request error', {
      code: err.code,
      statusCode: err.statusCode,
      path: req.originalUrl,
      method: req.method,
    });

    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  const message = err instanceof Error ? err.message : 'Unexpected server error';
  logger.error('Unhandled server error', {
    message,
    path: req.originalUrl,
    method: req.method,
    ...(env.nodeEnv !== 'production' && err instanceof Error ? { stack: err.stack } : {}),
  });

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: env.nodeEnv === 'production' ? 'An unexpected error occurred' : message,
    },
  });
}
