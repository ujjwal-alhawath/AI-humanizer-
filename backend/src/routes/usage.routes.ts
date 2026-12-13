import { Router } from 'express';
import { checkCurrentUsageQuota } from '../controllers/account.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const usageRouter = Router();

usageRouter.post('/check', requireAuth, validateNoSpoofedIdentity, requireDatabase, checkCurrentUsageQuota);
