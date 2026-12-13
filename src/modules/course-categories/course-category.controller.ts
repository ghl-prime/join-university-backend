import { endpoint } from '@/core/http/endpoint.js';

import { courseCategorySchemas } from './course-category.schema.js';
import { courseCategoryService } from './course-category.service.js';

export const courseCategoryController = {
  listPublic: endpoint({}, async () => ({ data: await courseCategoryService.listPublic() })),
  listAdmin: endpoint({}, async () => ({ data: await courseCategoryService.listAdmin() })),
  create: endpoint(courseCategorySchemas.create, async ({ body }) => ({
    status: 201,
    message: 'Category created',
    data: await courseCategoryService.create(body),
  })),
  update: endpoint(courseCategorySchemas.update, async ({ params, body }) => ({
    message: 'Category updated',
    data: await courseCategoryService.update(params.id, body),
  })),
  remove: endpoint(courseCategorySchemas.byId, async ({ params }) => {
    await courseCategoryService.remove(params.id);
    return { message: 'Category deleted', data: null };
  }),
};
