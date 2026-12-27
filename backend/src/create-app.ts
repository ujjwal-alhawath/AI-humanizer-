import cors from 'cors';
import express, { type Express, type RequestHandler } from 'express';
import * as helmetModule from 'helmet';
import type { HelmetOptions } from 'helmet';
import { env } from './config/env.js';
import { getLivenessHealth } from './controllers/health.controller.js';
import { errorHandler } from './middleware/error.middleware.js';
import { notFoundHandler } from './middleware/not-found.middleware.js';
import { apiRateLimiter } from './middleware/rate-limit.middleware.js';
import { apiV1Router } from './routes/index.js';
import { AppError } from './utils/app-error.js';

type HelmetMiddlewareFactory = (options?: Readonly<HelmetOptions>) => RequestHandler;

function isHelmetMiddlewareFactory(value: unknown): value is HelmetMiddlewareFactory {
  return typeof value === 'function';
}

function resolveHelmetMiddlewareFactory(moduleExport: unknown): HelmetMiddlewareFactory {
  // Vercel's NodeNext TypeScript loader resolves helmet's .d.cts without resolutionMode,
  // typing the default export as the module namespace object rather than the factory function.
  if (
    typeof moduleExport === 'object' &&
    moduleExport !== null &&
    'default' in moduleExport &&
    isHelmetMiddlewareFactory(moduleExport.default)
  ) {
    return moduleExport.default;
  }

  if (isHelmetMiddlewareFactory(moduleExport)) {
    return moduleExport;
  }

  throw new Error('Failed to resolve helmet middleware factory.');
}

const helmet = resolveHelmetMiddlewareFactory(helmetModule);

/**
 * Builds and configures the Express application instance without binding a port.
 * Separating app creation from server startup enables both persistent Node servers
 * and stateless Vercel Functions / unit tests.
 */
export function createApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  if (env.trustProxy !== false) {
    app.set('trust proxy', env.trustProxy);
  }

  app.use(helmet());

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(
          new AppError(
            `Origin "${origin}" is not allowed by CORS policy`,
            403,
            'CORS_FORBIDDEN',
          ),
        );
      },
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: true,
    }),
  );

  app.use(
    express.json({
      limit: '1mb',
      verify(req, _res, buf) {
        (req as express.Request).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.get('/health', getLivenessHealth);
  app.use(env.apiPrefix, apiRateLimiter, apiV1Router);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
