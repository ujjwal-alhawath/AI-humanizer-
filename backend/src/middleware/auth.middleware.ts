import { verifyToken } from '@clerk/express';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../utils/app-error.js';

export interface VerifiedJwtClaims {
  sub?: unknown;
  sid?: unknown;
  azp?: unknown;
  email?: unknown;
  name?: unknown;
  [key: string]: unknown;
}

export type TokenVerifier = (token: string) => Promise<VerifiedJwtClaims>;

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

async function defaultTokenVerifier(token: string): Promise<VerifiedJwtClaims> {
  const claims = (await verifyToken(token, {
    ...(env.clerk.secretKey ? { secretKey: env.clerk.secretKey } : {}),
    ...(env.clerk.jwtKey ? { jwtKey: env.clerk.jwtKey } : {}),
  })) as VerifiedJwtClaims;

  // Enforce authorizedParties whenever a browser session azp claim is present.
  // Backend-minted session tokens may omit azp, so only validate azp when included.
  if (
    typeof claims.azp === 'string' &&
    claims.azp.trim().length > 0 &&
    env.clerk.authorizedParties.length > 0 &&
    !env.clerk.authorizedParties.includes(claims.azp)
  ) {
    throw new AppError('Token authorized party is not allowed', 401, 'INVALID_TOKEN');
  }

  return claims;
}

function classifyJwtFailure(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  const message = error instanceof Error ? error.message.toLowerCase() : '';
  const reason =
    typeof error === 'object' && error !== null && 'reason' in error
      ? String((error as { reason?: unknown }).reason).toLowerCase()
      : '';

  if (message.includes('expired') || reason.includes('expired')) {
    return new AppError('Authentication token has expired', 401, 'TOKEN_EXPIRED');
  }

  return new AppError('Invalid or unverified authentication token', 401, 'INVALID_TOKEN');
}

/**
 * Factory creating Express middleware that verifies Clerk session JWTs on protected API routes.
 * Never reads or trusts user identifiers provided in request bodies, query strings, or headers.
 */
export function createClerkAuthMiddleware(verifier: TokenVerifier = defaultTokenVerifier) {
  return async function requireClerkAuth(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    if (!env.clerk.configured) {
      next(
        new AppError(
          'Authentication service is not configured on the backend',
          503,
          'AUTH_NOT_CONFIGURED',
        ),
      );
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      next(
        new AppError(
          'Authorization Bearer token is required',
          401,
          'AUTHENTICATION_REQUIRED',
        ),
      );
      return;
    }

    try {
      const claims = await verifier(token);
      if (typeof claims.sub !== 'string' || claims.sub.trim().length === 0) {
        next(new AppError('Token is missing a valid subject claim', 401, 'INVALID_TOKEN'));
        return;
      }

      req.authContext = {
        clerkUserId: claims.sub.trim(),
        sessionId: typeof claims.sid === 'string' ? claims.sid : undefined,
        emailFromClaims: typeof claims.email === 'string' ? claims.email : undefined,
        nameFromClaims: typeof claims.name === 'string' ? claims.name : undefined,
      };

      next();
    } catch (error) {
      next(classifyJwtFailure(error));
    }
  };
}

export const requireAuth = createClerkAuthMiddleware();
