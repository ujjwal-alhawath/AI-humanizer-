import type { Request, Response } from 'express';
import type { ApiErrorResponse } from '../types/api.js';

/**
 * Handles unmatched routes with a standardized 404 JSON payload.
 */
export function notFoundHandler(req: Request, res: Response<ApiErrorResponse>): void {
  res.status(404).json({
    success: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} was not found`,
    },
  });
}
