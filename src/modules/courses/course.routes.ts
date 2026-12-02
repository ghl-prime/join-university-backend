import { Router } from 'express';

import { courseController } from './course.controller.js';

/** /api/v1/courses — published courses for the website. */
export const coursePublicRoutes = Router()
  .get('/', courseController.listPublic)
  .get('/:slug', courseController.getPublic)
  .get('/:slug/related', courseController.related);

/** /api/v1/admin/courses — editor and above. */
export const courseAdminRoutes = Router()
  .get('/', courseController.listAdmin)
  .post('/', courseController.create)
  .get('/meta', courseController.meta)
  .get('/:id', courseController.get)
  .patch('/:id', courseController.update)
  .delete('/:id', courseController.remove);
