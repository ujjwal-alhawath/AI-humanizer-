import { Router } from 'express';
import { adminPaymentController } from '../controllers/admin-payment.controller.js';
import { requireAdmin } from '../middleware/admin.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { sensitiveRateLimiter } from '../middleware/rate-limit.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const adminRouter = Router();

// Every admin API enforces verified Clerk JWT + server-side Admin authorization
adminRouter.use(requireAuth, requireAdmin, validateNoSpoofedIdentity, requireDatabase);

adminRouter.get('/payment-requests', adminPaymentController.listRequests);
adminRouter.get('/payment-requests/:id/screenshot', adminPaymentController.getScreenshot);
adminRouter.post(
  '/payment-requests/:id/approve',
  sensitiveRateLimiter,
  adminPaymentController.approveRequest,
);
adminRouter.post(
  '/payment-requests/:id/reject',
  sensitiveRateLimiter,
  adminPaymentController.rejectRequest,
);
adminRouter.post(
  '/payment-requests/:id/retry-emails',
  sensitiveRateLimiter,
  adminPaymentController.retryEmails,
);
adminRouter.get('/audit-logs', adminPaymentController.listAuditLogs);
adminRouter.post(
  '/subscriptions/expire-due',
  sensitiveRateLimiter,
  adminPaymentController.runExpirySweep,
);
