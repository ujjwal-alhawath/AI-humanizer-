import { Router } from 'express';
import { billingController } from '../controllers/billing.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { sensitiveRateLimiter } from '../middleware/rate-limit.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const billingRouter = Router();

billingRouter.get('/plans', billingController.getPlans);

billingRouter.get(
  '/status',
  requireAuth,
  validateNoSpoofedIdentity,
  requireDatabase,
  billingController.getStatus,
);

billingRouter.post(
  '/checkout',
  requireAuth,
  sensitiveRateLimiter,
  validateNoSpoofedIdentity,
  requireDatabase,
  billingController.createCheckout,
);

billingRouter.post(
  '/verify',
  requireAuth,
  sensitiveRateLimiter,
  validateNoSpoofedIdentity,
  requireDatabase,
  billingController.verifyCheckoutPayment,
);

billingRouter.post(
  '/cancel',
  requireAuth,
  sensitiveRateLimiter,
  validateNoSpoofedIdentity,
  requireDatabase,
  billingController.cancelActiveSubscription,
);

billingRouter.post('/webhook', requireDatabase, billingController.handleWebhook);
