import { Router } from 'express';
import {
  handleScreenshotUploadMiddleware,
  manualPaymentController,
} from '../controllers/manual-payment.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { sensitiveRateLimiter } from '../middleware/rate-limit.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const manualPaymentRouter = Router();

manualPaymentRouter.get(
  '/config',
  requireAuth,
  validateNoSpoofedIdentity,
  requireDatabase,
  manualPaymentController.getConfig,
);

manualPaymentRouter.get('/qr', requireAuth, manualPaymentController.getUpiQrImage);

manualPaymentRouter.get(
  '/requests',
  requireAuth,
  validateNoSpoofedIdentity,
  requireDatabase,
  manualPaymentController.listOwnRequests,
);

manualPaymentRouter.post(
  '/requests',
  requireAuth,
  sensitiveRateLimiter,
  requireDatabase,
  handleScreenshotUploadMiddleware,
  validateNoSpoofedIdentity,
  manualPaymentController.submitRequest,
);

manualPaymentRouter.get(
  '/requests/:id/screenshot',
  requireAuth,
  validateNoSpoofedIdentity,
  requireDatabase,
  manualPaymentController.getOwnScreenshot,
);
