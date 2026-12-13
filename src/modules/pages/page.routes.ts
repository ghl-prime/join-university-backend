import { Router } from 'express';

import { requireRole } from '@/core/middleware/auth.js';

import { pageController } from './page.controller.js';

/** /api/v1/pages */
export const pagePublicRoutes = Router().get('/:slug', pageController.getPublic);

/** /api/v1/admin/pages — editors edit content; deleting a page needs admin. */
export const pageAdminRoutes = Router()
  .get('/', pageController.listAdmin)
  .get('/:slug', pageController.getAdmin)
  .put('/:slug', pageController.upsert)
  .put('/:slug/sections/:key', pageController.setSection)
  .delete('/:slug/sections/:key', pageController.removeSection)
  .delete('/:slug', requireRole('admin'), pageController.remove);
