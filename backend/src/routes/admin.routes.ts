import { Router } from 'express';
import { adminPaymentController } from '../controllers/admin-payment.controller.js';
import { requireAdmin } from '../middleware/admin.middleware.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { sensitiveRateLimiter } from '../middleware/rate-limit.middleware.js';
import { requireDatabase } from '../middleware/require-database.middleware.js';
import { validateNoSpoofedIdentity } from '../utils/validation.js';

export const adminRouter = Router();

// Every admin API enforces verified Clerk JWT + server-side Admin allowlist
adminRouter.use(requireAuth, requireAdmin, validateNoSpoofedIdentity, requireDatabase);

adminRouter.get('/overview', adminPaymentController.getOverview);
adminRouter.get('/transactions', adminPaymentController.listTransactions);
adminRouter.get('/transactions/:id', adminPaymentController.getTransactionDetail);
adminRouter.post(
  '/transactions/:id/reconcile',
  sensitiveRateLimiter,
  adminPaymentController.reconcileTransaction,
);
adminRouter.get('/subscriptions', adminPaymentController.listSubscriptions);
adminRouter.get('/subscriptions/:userId', adminPaymentController.getSubscriptionDetail);
adminRouter.post(
  '/subscriptions/:userId/revoke',
  sensitiveRateLimiter,
  adminPaymentController.revokeSubscription,
);
adminRouter.get('/audit-logs', adminPaymentController.listAuditLogs);
adminRouter.post(
  '/subscriptions/expire-due',
  sensitiveRateLimiter,
  adminPaymentController.runExpirySweep,
);
