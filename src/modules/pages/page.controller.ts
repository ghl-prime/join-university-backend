import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { pageSchemas } from './page.schema.js';
import { pageService } from './page.service.js';

export const pageController = {
  getPublic: endpoint(pageSchemas.bySlug, async ({ params }) => ({
    data: await pageService.getPublic(params.slug),
  })),
  listAdmin: endpoint({}, async () => ({ data: await pageService.listAdmin() })),
  getAdmin: endpoint(pageSchemas.bySlug, async ({ params }) => ({
    data: await pageService.getAdmin(params.slug),
  })),
  upsert: endpoint(pageSchemas.upsert, async ({ params, body, req }) => ({
    message: 'Page saved',
    data: await pageService.upsert(params.slug, body, currentUserId(req)),
  })),
  setSection: endpoint(pageSchemas.updateSection, async ({ params, body, req }) => ({
    message: 'Section saved',
    data: await pageService.setSection(params.slug, params.key, body.value, currentUserId(req)),
  })),
  removeSection: endpoint(pageSchemas.removeSection, async ({ params, req }) => ({
    message: 'Section removed',
    data: await pageService.removeSection(params.slug, params.key, currentUserId(req)),
  })),
  remove: endpoint(pageSchemas.bySlug, async ({ params }) => {
    await pageService.remove(params.slug);
    return { message: 'Page deleted', data: null };
  }),
};
