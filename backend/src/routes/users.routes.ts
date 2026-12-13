import { Router } from 'express';
import {
  getCurrentUserProfile,
  getVerifiedSession,
  initializeCurrentAccount,
} from '../controllers/account.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { sensitiveRateLimiter } from '../middleware/rate-limit.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const usersRouter = Router();

usersRouter.get('/session', requireAuth, validateNoSpoofedIdentity, getVerifiedSession);
usersRouter.post(
  '/init',
  requireAuth,
  sensitiveRateLimiter,
  validateNoSpoofedIdentity,
  requireDatabase,
  initializeCurrentAccount,
);
usersRouter.get('/me', requireAuth, validateNoSpoofedIdentity, requireDatabase, getCurrentUserProfile);
