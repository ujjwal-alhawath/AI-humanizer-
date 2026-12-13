import type { AuthenticatedContext } from './api.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authContext?: AuthenticatedContext;
      rawBody?: Buffer;
    }
  }
}

export {};
