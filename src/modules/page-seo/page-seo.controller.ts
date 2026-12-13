import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { pageSeoSchemas } from './page-seo.schema.js';
import { pageSeoService } from './page-seo.service.js';

export const pageSeoController = {
  byPath: endpoint(pageSeoSchemas.byPath, async ({ query }) => ({
    data: await pageSeoService.getByPath(query.path, query.locale),
  })),
  sitemap: endpoint({}, async () => ({ data: await pageSeoService.sitemap() })),

  listAdmin: endpoint(pageSeoSchemas.adminList, async ({ query }) => pageSeoService.listAdmin(query)),
  get: endpoint(pageSeoSchemas.byId, async ({ params }) => ({
    data: await pageSeoService.getById(params.id),
  })),
  create: endpoint(pageSeoSchemas.create, async ({ body, req }) => ({
    status: 201,
    message: 'SEO entry created',
    data: await pageSeoService.create(body, currentUserId(req)),
  })),
  update: endpoint(pageSeoSchemas.update, async ({ params, body, req }) => ({
    message: 'SEO entry saved',
    data: await pageSeoService.update(params.id, body, currentUserId(req)),
  })),
  remove: endpoint(pageSeoSchemas.byId, async ({ params }) => {
    await pageSeoService.remove(params.id);
    return { message: 'SEO entry deleted', data: null };
  }),
  revalidate: endpoint(pageSeoSchemas.byId, async ({ params }) => ({
    message: 'Revalidation requested',
    data: await pageSeoService.triggerRevalidate(params.id),
  })),
};
