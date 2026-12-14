import { Router } from 'express';
import { adminRouter } from './admin.routes.js';
import { billingRouter } from './billing.routes.js';
import { dashboardRouter } from './dashboard.routes.js';
import { healthRouter } from './health.routes.js';
import { historyRouter } from './history.routes.js';
import { humanizeRouter } from './humanize.routes.js';
import { manualPaymentRouter } from './manual-payment.routes.js';
import { usageRouter } from './usage.routes.js';
import { usersRouter } from './users.routes.js';

export const apiV1Router = Router();

apiV1Router.use('/health', healthRouter);
apiV1Router.use('/users', usersRouter);
apiV1Router.use('/dashboard', dashboardRouter);
apiV1Router.use('/history', historyRouter);
apiV1Router.use('/usage', usageRouter);
apiV1Router.use('/humanize', humanizeRouter);
apiV1Router.use('/billing', billingRouter);
apiV1Router.use('/payments/manual', manualPaymentRouter);
apiV1Router.use('/admin', adminRouter);
