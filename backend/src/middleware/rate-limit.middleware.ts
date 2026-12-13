import type { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env.js';
import type { ApiErrorResponse } from '../types/api.js';

function keyByAuthenticatedUserOrIp(req: Request): string {
  if (req.authContext?.clerkUserId) {
    return `user:${req.authContext.clerkUserId}`;
  }
  return ipKeyGenerator(req.ip ?? '0.0.0.0');
}

function createRateLimitHandler(message: string) {
  return (_req: unknown, res: { status: (code: number) => { json: (body: ApiErrorResponse) => void } }) => {
    res.status(429).json({
      success: false,
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message,
      },
    });
  };
}

export const apiRateLimiter = rateLimit({
  windowMs: env.rateLimit.windowMs,
  limit: env.rateLimit.maxRequests,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: createRateLimitHandler('Too many requests. Please slow down and try again shortly.'),
});

export const sensitiveRateLimiter = rateLimit({
  windowMs: env.rateLimit.windowMs,
  limit: env.rateLimit.sensitiveMaxRequests,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: keyByAuthenticatedUserOrIp,
  handler: createRateLimitHandler(
    'Too many account initialization or protected requests. Please try again later.',
  ),
});

export const humanizeRateLimiter = rateLimit({
  windowMs: env.rateLimit.windowMs,
  limit: env.rateLimit.sensitiveMaxRequests,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: keyByAuthenticatedUserOrIp,
  handler: createRateLimitHandler(
    'Too many humanization requests. Please wait briefly and try again.',
  ),
});
