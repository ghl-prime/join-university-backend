import { Router } from 'express';

import { courseCategoryController } from './course-category.controller.js';

/** /api/v1/course-categories */
export const courseCategoryPublicRoutes = Router().get('/', courseCategoryController.listPublic);

/** /api/v1/admin/course-categories */
export const courseCategoryAdminRoutes = Router()
  .get('/', courseCategoryController.listAdmin)
  .post('/', courseCategoryController.create)
  .patch('/:id', courseCategoryController.update)
  .delete('/:id', courseCategoryController.remove);
