import type { Role } from '@/modules/users/user.schema.js';

declare global {
  namespace Express {
    interface Request {
      /** Set by `requireAuth` once the access token and the user record have been checked. */
      auth?: {
        userId: string;
        email: string;
        role: Role;
      };
    }
  }
}

export {};
