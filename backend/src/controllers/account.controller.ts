import type { Request, Response } from 'express';
import { getDatabaseHealthStatus } from '../config/database.js';
import {
  ensureUserInitialized,
  getAuthenticatedDashboard,
  getPaginatedHistory,
} from '../services/account.service.js';
import { checkWordQuota } from '../services/usage.service.js';
import type {
  ApiSuccessResponse,
  DashboardDataDto,
  DependencyStatus,
  UserProfileDto,
} from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import {
  parsePaginationParams,
  rejectClientSuppliedUserId,
  validateTextQuotaInput,
} from '../utils/validation.js';

function getRequiredAuthContext(req: Request) {
  if (!req.authContext) {
    throw new AppError('Authentication context is missing', 401, 'AUTHENTICATION_REQUIRED');
  }
  return req.authContext;
}

/**
 * GET /api/v1/users/session
 * Verifies the Clerk session JWT and returns authoritative identity metadata
 * without requiring a database connection.
 */
export function getVerifiedSession(
  req: Request,
  res: Response<
    ApiSuccessResponse<{
      verified: true;
      clerkUserId: string;
      sessionId: string | null;
      databaseStatus: DependencyStatus;
    }>
  >,
): void {
  const authContext = getRequiredAuthContext(req);
  res.status(200).json({
    success: true,
    data: {
      verified: true,
      clerkUserId: authContext.clerkUserId,
      sessionId: authContext.sessionId ?? null,
      databaseStatus: getDatabaseHealthStatus(),
    },
  });
}

/**
 * POST /api/v1/users/init
 * Idempotently provisions a new MongoDB user profile with the Free (300 lifetime words) tier.
 */
export async function initializeCurrentAccount(
  req: Request,
  res: Response<ApiSuccessResponse<{ user: UserProfileDto; created: boolean }>>,
): Promise<void> {
  rejectClientSuppliedUserId(req.body);
  const authContext = getRequiredAuthContext(req);
  const result = await ensureUserInitialized(authContext);

  res.status(result.created ? 201 : 200).json({
    success: true,
    data: {
      user: result.user,
      created: result.created,
    },
  });
}

/**
 * GET /api/v1/users/me
 * Returns the authenticated user's profile and remaining word credits.
 */
export async function getCurrentUserProfile(
  req: Request,
  res: Response<ApiSuccessResponse<{ user: UserProfileDto }>>,
): Promise<void> {
  const authContext = getRequiredAuthContext(req);
  const result = await ensureUserInitialized(authContext);

  res.status(200).json({
    success: true,
    data: {
      user: result.user,
    },
  });
}

/**
 * GET /api/v1/dashboard
 * Returns authenticated user profile, subscription tier, usage counters, and history.
 */
export async function getDashboardOverview(
  req: Request,
  res: Response<ApiSuccessResponse<DashboardDataDto>>,
): Promise<void> {
  const authContext = getRequiredAuthContext(req);
  const { limit } = parsePaginationParams(req.query as Record<string, unknown>, 10, 50);
  const dashboard = await getAuthenticatedDashboard(authContext, limit);

  res.status(200).json({
    success: true,
    data: dashboard,
  });
}

/**
 * GET /api/v1/history
 * Returns paginated humanization history strictly scoped to the verified user.
 */
export async function listUserHistory(req: Request, res: Response): Promise<void> {
  const authContext = getRequiredAuthContext(req);
  const { page, limit } = parsePaginationParams(req.query as Record<string, unknown>, 10, 50);
  const result = await getPaginatedHistory(authContext, page, limit);

  res.status(200).json({
    success: true,
    data: result,
  });
}

/**
 * POST /api/v1/usage/check
 * Computes server-side word count for input text and verifies quota eligibility
 * without trusting any client-supplied counts or invoking AI rewriting.
 */
export async function checkCurrentUsageQuota(req: Request, res: Response): Promise<void> {
  const authContext = getRequiredAuthContext(req);
  const text = validateTextQuotaInput(req.body);
  const quota = await checkWordQuota(authContext, text);

  res.status(200).json({
    success: true,
    data: quota,
  });
}
