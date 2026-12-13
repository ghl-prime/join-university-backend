import { Router } from 'express';

import { blogController } from './blog.controller.js';

/** /api/v1/blog — published posts. */
export const blogPublicRoutes = Router()
  .get('/', blogController.listPublic)
  .get('/tags', blogController.tags)
  .get('/:slug', blogController.getPublic);

/** /api/v1/admin/blog — editor and above. */
export const blogAdminRoutes = Router()
  .get('/', blogController.listAdmin)
  .post('/', blogController.create)
  .get('/meta', blogController.meta)
  .get('/ai/status', blogController.aiStatus)
  .post('/ai/sync', blogController.syncAi)
  .get('/:id', blogController.get)
  .patch('/:id', blogController.update)
  .delete('/:id', blogController.remove);
