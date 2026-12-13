import type { Request, Response } from 'express';
import { getDatabaseHealthStatus } from '../config/database.js';
import { env } from '../config/env.js';
import type { ApiSuccessResponse, DependencyStatus, HealthCheckData } from '../types/api.js';

function resolveStatus(configured: boolean): DependencyStatus {
  return configured ? 'configured' : 'not_configured';
}

/**
 * Lightweight liveness probe suitable for container orchestrators and load balancers.
 */
export function getLivenessHealth(_req: Request, res: Response): void {
  res.status(200).json({
    status: 'ok',
    service: 'humanize-ai-backend',
    timestamp: new Date().toISOString(),
  });
}

/**
 * Detailed API health endpoint reporting service runtime metadata and module readiness.
 */
export function getApiHealth(_req: Request, res: Response<ApiSuccessResponse<HealthCheckData>>): void {
  res.status(200).json({
    success: true,
    data: {
      status: 'ok',
      service: 'humanize-ai-backend',
      version: env.appVersion,
      environment: env.nodeEnv,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      modules: {
        database: getDatabaseHealthStatus(),
        auth: resolveStatus(env.readiness.authConfigured),
        aiService: resolveStatus(env.readiness.aiConfigured),
        payments: resolveStatus(env.readiness.paymentsConfigured),
      },
    },
  });
}
