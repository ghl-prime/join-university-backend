import type { Request } from 'express';

import { AppError } from '@/core/http/app-error.js';
import { endpoint } from '@/core/http/endpoint.js';

import { userSchemas } from './user.schema.js';
import { userService } from './user.service.js';

const actorOf = (req: Request) => {
  if (!req.auth) throw AppError.unauthorized();
  return { userId: req.auth.userId, role: req.auth.role };
};

export const userController = {
  list: endpoint(userSchemas.list, async ({ query }) => userService.list(query)),
  get: endpoint(userSchemas.get, async ({ params }) => ({ data: await userService.get(params.id) })),
  create: endpoint(userSchemas.create, async ({ body, req }) => ({
    status: 201,
    message: 'Account created',
    data: await userService.create(actorOf(req), body),
  })),
  invite: endpoint(userSchemas.invite, async ({ body, req }) => ({
    status: 201,
    message: 'Invitation created',
    data: await userService.invite(actorOf(req), body),
  })),
  resendInvite: endpoint(userSchemas.resendInvite, async ({ params, req }) => ({
    message: 'Invitation renewed',
    data: await userService.resendInvite(actorOf(req), params.id),
  })),
  update: endpoint(userSchemas.update, async ({ params, body, req }) => ({
    message: 'Account updated',
    data: await userService.update(actorOf(req), params.id, body),
  })),
  resetPassword: endpoint(userSchemas.resetPassword, async ({ params, body, req }) => ({
    message: 'Password changed; the user has been signed out everywhere',
    data: await userService.resetPassword(actorOf(req), params.id, body.password),
  })),
  remove: endpoint(userSchemas.remove, async ({ params, req }) => {
    await userService.remove(actorOf(req), params.id);
    return { message: 'Account deleted', data: null };
  }),
};
