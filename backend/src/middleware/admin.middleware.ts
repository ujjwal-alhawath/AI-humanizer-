import { createClerkClient } from '@clerk/express';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import type { AuthenticatedContext } from '../types/api.js';
import { AppError } from '../utils/app-error.js';

export interface AdminAuthorizerConfig {
  readonly userIds: readonly string[];
  readonly email: string | undefined;
  readonly configured: boolean;
}

export type AdminIdentityEmailResolver = (
  authContext: AuthenticatedContext,
) => Promise<{ readonly email: string }>;

export interface AdminCheckDependencies {
  readonly adminConfig?: AdminAuthorizerConfig;
  readonly identityResolver?: AdminIdentityEmailResolver;
}

let cachedAdminClerkClient: ReturnType<typeof createClerkClient> | null = null;

async function resolveAdminCandidateEmail(
  authContext: AuthenticatedContext,
): Promise<{ readonly email: string }> {
  if (env.clerk.secretKey) {
    if (!cachedAdminClerkClient) {
      cachedAdminClerkClient = createClerkClient({ secretKey: env.clerk.secretKey });
    }
    const clerkUser = await cachedAdminClerkClient.users.getUser(authContext.clerkUserId);
    const primaryEmail =
      clerkUser.emailAddresses.find(
        (entry) => entry.id === clerkUser.primaryEmailAddressId,
      )?.emailAddress ?? clerkUser.emailAddresses[0]?.emailAddress;
    if (primaryEmail) {
      return { email: primaryEmail.toLowerCase() };
    }
  }

  if (authContext.emailFromClaims) {
    return { email: authContext.emailFromClaims.toLowerCase() };
  }

  throw new AppError('Unable to verify administrator email', 403, 'ADMIN_ACCESS_REQUIRED');
}

/**
 * Server-side administrator authorization check.
 * Fails closed unless ADMIN_USER_IDS or ADMIN_EMAIL explicitly matches the
 * server-verified Clerk user identity (never trusts client-supplied roles or emails).
 */
export async function isAuthorizedAdmin(
  authContext: AuthenticatedContext,
  deps?: AdminCheckDependencies,
): Promise<boolean> {
  const adminConfig = deps?.adminConfig ?? env.admin;
  if (!adminConfig.configured) {
    return false;
  }

  if (adminConfig.userIds.length > 0) {
    return adminConfig.userIds.includes(authContext.clerkUserId);
  }

  if (adminConfig.email) {
    try {
      const resolver = deps?.identityResolver ?? resolveAdminCandidateEmail;
      const identity = await resolver(authContext);
      return identity.email.toLowerCase() === adminConfig.email.toLowerCase();
    } catch {
      return false;
    }
  }

  return false;
}

export function createAdminMiddleware(deps?: AdminCheckDependencies) {
  return async function requireAdminMiddleware(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    if (!req.authContext) {
      next(new AppError('Authentication context is missing', 401, 'AUTHENTICATION_REQUIRED'));
      return;
    }

    const adminConfig = deps?.adminConfig ?? env.admin;
    if (!adminConfig.configured) {
      next(
        new AppError(
          'Admin access is not configured on this server.',
          403,
          'ADMIN_ACCESS_REQUIRED',
        ),
      );
      return;
    }

    const authorized = await isAuthorizedAdmin(req.authContext, deps);
    if (!authorized) {
      next(
        new AppError(
          'Administrator permissions are required for this action.',
          403,
          'ADMIN_ACCESS_REQUIRED',
        ),
      );
      return;
    }

    next();
  };
}

export const requireAdmin = createAdminMiddleware();
