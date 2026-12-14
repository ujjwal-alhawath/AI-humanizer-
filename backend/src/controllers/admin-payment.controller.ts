import type { Request, Response } from 'express';
import {
  manualPaymentService,
  type AdminPaymentListResult,
  type ManualPaymentService,
} from '../services/payments/manual-payment.service.js';
import { expireDueSubscriptionsSweep } from '../services/payments/subscription-expiry.service.js';
import type {
  ApiSuccessResponse,
  ManualPaymentRequestDto,
  PaymentAuditLogDto,
  SubscriptionSummaryDto,
} from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import {
  parsePaginationParams,
  validateAdminApprovalPayload,
  validateAdminPaymentListQuery,
  validateAdminRejectionPayload,
} from '../utils/validation.js';

function getRequiredAuthContext(req: Request) {
  if (!req.authContext) {
    throw new AppError('Authentication context is missing', 401, 'AUTHENTICATION_REQUIRED');
  }
  return req.authContext;
}

export function createAdminPaymentController(service: ManualPaymentService = manualPaymentService) {
  return {
    async listRequests(
      req: Request,
      res: Response<ApiSuccessResponse<AdminPaymentListResult>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const filters = validateAdminPaymentListQuery(req.query as Record<string, unknown>);
      const result = await service.listAdminRequests(authContext, filters);
      res.status(200).json({
        success: true,
        data: result,
      });
    },

    async getScreenshot(req: Request, res: Response): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const requestId = String(req.params.id ?? '');
      const file = await service.readScreenshotForAuthorizedViewer(authContext, requestId, true);
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).send(file.buffer);
    },

    async approveRequest(
      req: Request,
      res: Response<
        ApiSuccessResponse<{
          request: ManualPaymentRequestDto;
          subscription: SubscriptionSummaryDto | null;
        }>
      >,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const requestId = String(req.params.id ?? '');
      const { adminNotes } = validateAdminApprovalPayload(req.body);
      const result = await service.approvePaymentRequest(authContext, requestId, adminNotes);
      res.status(200).json({
        success: true,
        data: result,
      });
    },

    async rejectRequest(
      req: Request,
      res: Response<ApiSuccessResponse<{ request: ManualPaymentRequestDto }>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const requestId = String(req.params.id ?? '');
      const { reason, adminNotes } = validateAdminRejectionPayload(req.body);
      const request = await service.rejectPaymentRequest(authContext, requestId, reason, adminNotes);
      res.status(200).json({
        success: true,
        data: { request },
      });
    },

    async retryEmails(
      req: Request,
      res: Response<ApiSuccessResponse<{ request: ManualPaymentRequestDto }>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const requestId = String(req.params.id ?? '');
      const request = await service.retryEmailsForRequest(authContext, requestId);
      res.status(200).json({
        success: true,
        data: { request },
      });
    },

    async listAuditLogs(
      req: Request,
      res: Response<
        ApiSuccessResponse<{
          items: readonly PaymentAuditLogDto[];
          pagination: { page: number; limit: number; total: number; totalPages: number };
        }>
      >,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const { page, limit } = parsePaginationParams(req.query as Record<string, unknown>, 25, 100);
      const logs = await service.listAdminAuditLogs(authContext, page, limit);
      res.status(200).json({
        success: true,
        data: logs,
      });
    },

    async runExpirySweep(
      _req: Request,
      res: Response<ApiSuccessResponse<{ scannedCount: number; expiredCount: number }>>,
    ): Promise<void> {
      const result = await expireDueSubscriptionsSweep(new Date());
      res.status(200).json({
        success: true,
        data: result,
      });
    },
  };
}

export const adminPaymentController = createAdminPaymentController();
