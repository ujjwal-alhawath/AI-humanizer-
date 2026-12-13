import { Router } from 'express';
import { getDashboardOverview } from '../controllers/account.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const dashboardRouter = Router();

dashboardRouter.get('/', requireAuth, validateNoSpoofedIdentity, requireDatabase, getDashboardOverview);
