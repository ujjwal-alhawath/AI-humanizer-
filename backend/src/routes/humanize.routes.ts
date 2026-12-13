import { Router } from 'express';
import { humanizeContent } from '../controllers/humanize.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { humanizeRateLimiter } from '../middleware/rate-limit.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const humanizeRouter = Router();

humanizeRouter.post(
  '/',
  requireAuth,
  humanizeRateLimiter,
  validateNoSpoofedIdentity,
  requireDatabase,
  humanizeContent,
);
