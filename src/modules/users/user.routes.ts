import { Router } from 'express';

import { requireRole } from '@/core/middleware/auth.js';

import { userController } from './user.controller.js';

/** /api/v1/admin/users — admin and super_admin (finer rank rules live in the service). */
export const userAdminRoutes = Router()
  .use(requireRole('admin'))
  .get('/', userController.list)
  .post('/', userController.create)
  .post('/invite', userController.invite)
  .post('/:id/resend-invite', userController.resendInvite)
  .get('/:id', userController.get)
  .patch('/:id', userController.update)
  .patch('/:id/password', userController.resetPassword)
  .delete('/:id', userController.remove);
