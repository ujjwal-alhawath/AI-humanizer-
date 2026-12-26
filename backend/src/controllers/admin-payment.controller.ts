import type { Request, Response } from 'express';
import {
  adminPaymentService,
  type AdminPaymentService,
} from '../services/admin/admin-payment.service.js';
import { expireDueSubscriptionsSweep } from '../services/payments/subscription-expiry.service.js';
import type {
  AdminPaymentOverviewDto,
  AdminSubscriptionItemDto,
  AdminTransactionItemDto,
  ApiSuccessResponse,
  PaymentAuditLogDto,
  SubscriptionSummaryDto,
} from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import {
  parsePaginationParams,
  validateAdminRevokePayload,
  validateAdminSubscriptionListQuery,
  validateAdminTransactionListQuery,
} from '../utils/validation.js';

function getRequiredAuthContext(req: Request) {
  if (!req.authContext) {
    throw new AppError('Authentication context is missing', 401, 'AUTHENTICATION_REQUIRED');
  }
  return req.authContext;
}

export function createAdminPaymentController(service: AdminPaymentService = adminPaymentService) {
  return {
    async getOverview(
      req: Request,
      res: Response<ApiSuccessResponse<AdminPaymentOverviewDto>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const overview = await service.getOverview(authContext);
      res.status(200).json({ success: true, data: overview });
    },

    async listTransactions(req: Request, res: Response): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const filters = validateAdminTransactionListQuery(req.query as Record<string, unknown>);
      const result = await service.listTransactions(authContext, filters);
      res.status(200).json({ success: true, data: result });
    },

    async getTransactionDetail(
      req: Request,
      res: Response<
        ApiSuccessResponse<{
          readonly transaction: AdminTransactionItemDto;
          readonly subscription: SubscriptionSummaryDto | null;
          readonly auditLogs: readonly PaymentAuditLogDto[];
        }>
      >,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const detail = await service.getTransactionDetail(authContext, String(req.params.id ?? ''));
      res.status(200).json({ success: true, data: detail });
    },

    async reconcileTransaction(req: Request, res: Response): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const result = await service.reconcileTransaction(
        authContext,
        String(req.params.id ?? ''),
      );
      res.status(200).json({ success: true, data: result });
    },

    async listSubscriptions(req: Request, res: Response): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const filters = validateAdminSubscriptionListQuery(req.query as Record<string, unknown>);
      const result = await service.listSubscriptions(authContext, filters);
      res.status(200).json({ success: true, data: result });
    },

    async getSubscriptionDetail(
      req: Request,
      res: Response<
        ApiSuccessResponse<{
          readonly subscription: AdminSubscriptionItemDto;
          readonly payments: readonly AdminTransactionItemDto[];
          readonly auditLogs: readonly PaymentAuditLogDto[];
        }>
      >,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const detail = await service.getSubscriptionDetail(
        authContext,
        String(req.params.userId ?? ''),
      );
      res.status(200).json({ success: true, data: detail });
    },

    async revokeSubscription(
      req: Request,
      res: Response<ApiSuccessResponse<{ readonly subscription: AdminSubscriptionItemDto }>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const { reason } = validateAdminRevokePayload(req.body);
      const result = await service.revokeSubscription(
        authContext,
        String(req.params.userId ?? ''),
        reason,
      );
      res.status(200).json({ success: true, data: result });
    },

    async listAuditLogs(req: Request, res: Response): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const { page, limit } = parsePaginationParams(req.query as Record<string, unknown>, 25, 100);
      const logs = await service.listAuditLogs(authContext, page, limit);
      res.status(200).json({ success: true, data: logs });
    },

    async runExpirySweep(
      _req: Request,
      res: Response<ApiSuccessResponse<{ scannedCount: number; expiredCount: number }>>,
    ): Promise<void> {
      const result = await expireDueSubscriptionsSweep(new Date());
      res.status(200).json({ success: true, data: result });
    },
  };
}

export const adminPaymentController = createAdminPaymentController();
