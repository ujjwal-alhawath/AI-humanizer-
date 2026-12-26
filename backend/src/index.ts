import express from 'express';
import { createApp } from './create-app.js';

/**
 * Vercel Functions serverless Express entrypoint (@vercel/express).
 * Local Node/Docker execution continues using dist/server.js so port binding
 * and background schedulers never run inside serverless function imports.
 */
const app: express.Express = createApp();

export default app;
