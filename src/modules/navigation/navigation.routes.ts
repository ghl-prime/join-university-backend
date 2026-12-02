import { Router } from 'express';

import { requireRole } from '@/core/middleware/auth.js';

import { navigationController } from './navigation.controller.js';

/** /api/v1/navigation */
export const navigationPublicRoutes = Router()
  .get('/', navigationController.listPublic)
  .get('/:key', navigationController.getPublic);

/** /api/v1/admin/navigation — editors edit menus; deleting a menu needs admin. */
export const navigationAdminRoutes = Router()
  .get('/', navigationController.listAdmin)
  .put('/:key', navigationController.upsert)
  .delete('/:key', requireRole('admin'), navigationController.remove);
