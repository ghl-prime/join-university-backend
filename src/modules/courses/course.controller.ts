import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { courseSchemas } from './course.schema.js';
import { courseService } from './course.service.js';

export const courseController = {
  listPublic: endpoint(courseSchemas.publicList, async ({ query }) => courseService.listPublic(query)),
  getPublic: endpoint(courseSchemas.publicBySlug, async ({ params }) => ({
    data: await courseService.getPublicBySlug(params.slug),
  })),
  related: endpoint(courseSchemas.related, async ({ params, query }) => ({
    data: await courseService.related(params.slug, query.limit),
  })),

  listAdmin: endpoint(courseSchemas.adminList, async ({ query }) => courseService.listAdmin(query)),
  meta: endpoint({}, async () => ({ data: await courseService.adminMeta() })),
  get: endpoint(courseSchemas.byId, async ({ params }) => ({ data: await courseService.getById(params.id) })),
  create: endpoint(courseSchemas.create, async ({ body, req }) => ({
    status: 201,
    message: 'Course created',
    data: await courseService.create(body, currentUserId(req)),
  })),
  update: endpoint(courseSchemas.update, async ({ params, body, req }) => ({
    message: 'Course updated',
    data: await courseService.update(params.id, body, currentUserId(req)),
  })),
  remove: endpoint(courseSchemas.byId, async ({ params }) => {
    await courseService.remove(params.id);
    return { message: 'Course deleted', data: null };
  }),
};
