import { Router } from 'express';
import { billingController } from '../controllers/billing.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { sensitiveRateLimiter } from '../middleware/rate-limit.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { AppError } from '../utils/app-error.js';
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
  '/orders',
  requireAuth,
  sensitiveRateLimiter,
  validateNoSpoofedIdentity,
  requireDatabase,
  billingController.createCheckout,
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

billingRouter.post(
  '/webhook',
  (req, _res, next) => {
    const sig = req.headers['x-webhook-signature'];
    const ts = req.headers['x-webhook-timestamp'];
    if (
      typeof sig !== 'string' ||
      sig.trim().length === 0 ||
      typeof ts !== 'string' ||
      ts.trim().length === 0
    ) {
      next(
        new AppError(
          'Missing Cashfree webhook signature or timestamp header',
          401,
          'INVALID_WEBHOOK_SIGNATURE',
        ),
      );
      return;
    }
    next();
  },
  requireDatabase,
  billingController.handleWebhook,
);
