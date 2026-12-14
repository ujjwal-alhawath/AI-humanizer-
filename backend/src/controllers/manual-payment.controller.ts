import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import {
  manualPaymentService,
  type ManualPaymentService,
} from '../services/payments/manual-payment.service.js';
import { detectImageSignature } from '../services/payments/screenshot-storage.js';
import type {
  ApiSuccessResponse,
  ManualPaymentConfigDto,
  ManualPaymentRequestDto,
} from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import { validateManualPaymentSubmitPayload } from '../utils/validation.js';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function getRequiredAuthContext(req: Request) {
  if (!req.authContext) {
    throw new AppError('Authentication context is missing', 401, 'AUTHENTICATION_REQUIRED');
  }
  return req.authContext;
}

const screenshotUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.manualPayments.maxScreenshotBytes,
    files: 1,
    fields: 12,
  },
}).single('screenshot');

export function handleScreenshotUploadMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  screenshotUpload(req, res, (error) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        next(
          new AppError(
            `Payment screenshot must not exceed ${Math.round(env.manualPayments.maxScreenshotBytes / (1024 * 1024))} MB.`,
            400,
            'SCREENSHOT_TOO_LARGE',
          ),
        );
        return;
      }
      next(new AppError(`Invalid file upload: ${error.message}`, 400, 'INVALID_UPLOAD'));
      return;
    }

    next(error);
  });
}

export function createManualPaymentController(service: ManualPaymentService = manualPaymentService) {
  return {
    async getConfig(
      req: Request,
      res: Response<ApiSuccessResponse<ManualPaymentConfigDto>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const config = await service.getCustomerPaymentConfig(authContext);
      res.status(200).json({
        success: true,
        data: config,
      });
    },

    async getUpiQrImage(_req: Request, res: Response): Promise<void> {
      const configuredPath = env.manualPayments.upiQrImagePath;
      if (!configuredPath) {
        throw new AppError('UPI QR code image is not configured yet.', 404, 'QR_NOT_CONFIGURED');
      }

      if (/^https?:\/\//i.test(configuredPath)) {
        res.redirect(302, configuredPath);
        return;
      }

      const resolvedPath = path.isAbsolute(configuredPath)
        ? path.resolve(configuredPath)
        : path.resolve(backendRoot, configuredPath);

      let buffer: Buffer;
      try {
        buffer = await fs.readFile(resolvedPath);
      } catch {
        throw new AppError('Configured UPI QR image file was not found.', 404, 'QR_NOT_FOUND');
      }

      const sig = detectImageSignature(buffer);
      if (!sig) {
        throw new AppError('Configured UPI QR file is not a valid image.', 500, 'INVALID_QR_IMAGE');
      }

      res.setHeader('Content-Type', sig.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.status(200).send(buffer);
    },

    async listOwnRequests(
      req: Request,
      res: Response<ApiSuccessResponse<{ requests: ManualPaymentRequestDto[] }>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const requests = await service.listCustomerRequests(authContext);
      res.status(200).json({
        success: true,
        data: { requests },
      });
    },

    async submitRequest(
      req: Request,
      res: Response<ApiSuccessResponse<{ request: ManualPaymentRequestDto }>>,
    ): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const validated = validateManualPaymentSubmitPayload(req.body);
      const request = await service.submitPaymentRequest(authContext, validated, req.file);
      res.status(201).json({
        success: true,
        data: { request },
      });
    },

    async getOwnScreenshot(req: Request, res: Response): Promise<void> {
      const authContext = getRequiredAuthContext(req);
      const requestId = String(req.params.id ?? '');
      const file = await service.readScreenshotForAuthorizedViewer(authContext, requestId, false);
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `inline; filename="${file.fileName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(200).send(file.buffer);
    },
  };
}

export const manualPaymentController = createManualPaymentController();
