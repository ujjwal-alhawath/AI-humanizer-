import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { humanizeText } from '../services/humanize.service.js';
import type { ApiSuccessResponse, HumanizeResponseDto } from '../types/api.js';
import { AppError } from '../utils/app-error.js';
import { validateHumanizeRequest } from '../utils/validation.js';

export type HumanizeExecutor = typeof humanizeText;

/**
 * Factory for POST /api/v1/humanize controller handler, enabling dependency injection in tests.
 */
export function createHumanizeController(executor: HumanizeExecutor = humanizeText) {
  return async function humanizeContentHandler(
    req: Request,
    res: Response<ApiSuccessResponse<HumanizeResponseDto>>,
  ): Promise<void> {
    if (!req.authContext) {
      throw new AppError('Authentication context is missing', 401, 'AUTHENTICATION_REQUIRED');
    }

    const payload = validateHumanizeRequest(req.body, env.ai.maxInputWords);
    const result = await executor({
      authContext: req.authContext,
      text: payload.text,
      tone: payload.tone,
      length: payload.length,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  };
}

/**
 * POST /api/v1/humanize
 * Authenticates user via Clerk, validates inputs, reserves word credits atomically,
 * invokes the configured AI provider, persists history, and commits credits.
 */
export const humanizeContent = createHumanizeController();
