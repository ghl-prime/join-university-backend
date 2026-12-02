import { Router } from 'express';

import { pageSeoController } from './page-seo.controller.js';

/** /api/v1/seo — read by the frontend's generateMetadata() and sitemap.ts. */
export const pageSeoPublicRoutes = Router()
  .get('/', pageSeoController.byPath)
  .get('/sitemap', pageSeoController.sitemap);

/** /api/v1/admin/seo — editor and above. */
export const pageSeoAdminRoutes = Router()
  .get('/', pageSeoController.listAdmin)
  .post('/', pageSeoController.create)
  .get('/:id', pageSeoController.get)
  .patch('/:id', pageSeoController.update)
  .delete('/:id', pageSeoController.remove)
  .post('/:id/revalidate', pageSeoController.revalidate);
