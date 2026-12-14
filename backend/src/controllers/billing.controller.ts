import type { Request, Response } from 'express';
import {
  billingService,
  type WebhookProcessResult,
} from '../services/billing/razorpay-billing.service.js';
import type {
  ApiSuccessResponse,
  BillingCheckoutDto,
  BillingPlanDto,
  BillingStatusDto,
  BillingVerificationResultDto,
  SubscriptionSummaryDto,
} from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import {
  validateCancelSubscriptionPayload,
  validateCheckoutPayload,
  validateVerifyPaymentPayload,
} from '../utils/validation.js';

export type BillingService = typeof billingService;

function getRequiredAuthContext(req: Request) {
  if (!req.authContext) {
    throw new AppError('Authentication context is missing', 401, 'AUTHENTICATION_REQUIRED');
  }
  return req.authContext;
}

export function createBillingController(service: BillingService = billingService) {
  return {
    getPlans(_req: Request, res: Response<ApiSuccessResponse<{ plans: BillingPlanDto[] }>>): void {
      res.status(200).json({
        success: true,
        data: {
          plans: service.getPlansCatalog(),
        },
      });
    },

    async getStatus(
      req: Request,
      res: Response<ApiSuccessResponse<BillingStatusDto>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const status = await service.getBillingStatus(authContext);

      res.status(200).json({
        success: true,
        data: status,
      });
    },

    async createCheckout(
      req: Request,
      res: Response<ApiSuccessResponse<BillingCheckoutDto>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const { plan, billingInterval } = validateCheckoutPayload(req.body);
      const checkout = await service.createSubscriptionCheckout(
        authContext,
        plan,
        billingInterval,
      );

      res.status(201).json({
        success: true,
        data: checkout,
      });
    },

    async verifyCheckoutPayment(
      req: Request,
      res: Response<ApiSuccessResponse<BillingVerificationResultDto>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const payload = validateVerifyPaymentPayload(req.body);
      const result = await service.verifyPayment(authContext, payload);

      res.status(200).json({
        success: true,
        data: result,
      });
    },

    async cancelActiveSubscription(
      req: Request,
      res: Response<ApiSuccessResponse<{ subscription: SubscriptionSummaryDto }>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const { cancelAtCycleEnd } = validateCancelSubscriptionPayload(req.body);
      const subscription = await service.cancelSubscription(authContext, { cancelAtCycleEnd });

      res.status(200).json({
        success: true,
        data: { subscription },
      });
    },

    async handleWebhook(
      req: Request,
      res: Response<ApiSuccessResponse<WebhookProcessResult>>,
    ): Promise<void> {
      const signature = req.headers['x-razorpay-signature'];
      if (typeof signature !== 'string' || signature.trim().length === 0) {
        throw new AppError(
          'Missing Razorpay webhook signature header',
          401,
          'INVALID_WEBHOOK_SIGNATURE',
        );
      }

      const rawBody = req.rawBody ?? (Buffer.isBuffer(req.body) ? req.body : undefined);
      if (!rawBody) {
        throw new AppError(
          'Raw webhook body buffer unavailable for signature verification',
          400,
          'INVALID_WEBHOOK_PAYLOAD',
        );
      }

      const eventIdHeader =
        typeof req.headers['x-razorpay-event-id'] === 'string'
          ? req.headers['x-razorpay-event-id']
          : undefined;

      const result = await service.processWebhook({
        rawBody,
        signature,
        eventIdHeader,
      });

      res.status(200).json({
        success: true,
        data: result,
      });
    },
  };
}

export const billingController = createBillingController();
