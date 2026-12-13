import { Router } from 'express';
import { listUserHistory } from '../controllers/account.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const historyRouter = Router();

historyRouter.get('/', requireAuth, validateNoSpoofedIdentity, requireDatabase, listUserHistory);
