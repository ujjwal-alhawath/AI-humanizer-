import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase, getDatabaseHealthStatus } from './config/database.js';
import { env } from './config/env.js';
import { startSubscriptionExpiryScheduler } from './services/payments/subscription-expiry.service.js';
import { logger } from './utils/logger.js';

async function startServer(): Promise<void> {
  const dbConnected = await connectDatabase();
  const app = createApp();
  const expiryScheduler = startSubscriptionExpiryScheduler();

  const onListening = () => {
    logger.info('Humanize AI backend server started', {
      host: env.host ?? ':: (dual-stack)',
      port: env.port,
      environment: env.nodeEnv,
      apiPrefix: env.apiPrefix,
      database: env.mongodb.dbName,
      databaseStatus: dbConnected ? 'connected' : getDatabaseHealthStatus(),
      authConfigured: env.clerk.configured,
      healthPath:
        env.nodeEnv === 'production'
          ? `${env.apiPrefix}/health`
          : `http://localhost:${env.port}${env.apiPrefix}/health`,
    });
  };

  const server = env.host
    ? app.listen(env.port, env.host, onListening)
    : app.listen(env.port, onListening);

  // Align Node HTTP keep-alive slightly above typical cloud ALB 60s idle timeouts
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  server.on('error', (error: NodeJS.ErrnoException) => {
    logger.error('Failed to start HTTP server', {
      code: error.code,
      message: error.message,
      host: env.host,
      port: env.port,
    });
    process.exit(1);
  });

  function shutdown(signal: string): void {
    logger.info(`Received ${signal}, closing HTTP server gracefully`);
    expiryScheduler.stop();
    server.close(async (error) => {
      if (error) {
        logger.error('Error during HTTP server shutdown', { message: error.message });
        await disconnectDatabase();
        process.exit(1);
      }
      await disconnectDatabase();
      logger.info('HTTP server and database connections closed');
      process.exit(0);
    });

    setTimeout(() => {
      logger.warn('Forced shutdown after timeout');
      process.exit(1);
    }, 5000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void startServer();
