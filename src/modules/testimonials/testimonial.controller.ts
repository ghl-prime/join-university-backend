import { endpoint } from '@/core/http/endpoint.js';

import { testimonialSchemas } from './testimonial.schema.js';
import { testimonialService } from './testimonial.service.js';

export const testimonialController = {
  listPublic: endpoint(testimonialSchemas.publicList, async ({ query }) => ({
    data: await testimonialService.listPublic(query.limit),
  })),
  listAdmin: endpoint({}, async () => ({ data: await testimonialService.listAdmin() })),
  create: endpoint(testimonialSchemas.create, async ({ body }) => ({
    status: 201,
    message: 'Testimonial created',
    data: await testimonialService.create(body),
  })),
  update: endpoint(testimonialSchemas.update, async ({ params, body }) => ({
    message: 'Testimonial saved',
    data: await testimonialService.update(params.id, body),
  })),
  remove: endpoint(testimonialSchemas.byId, async ({ params }) => {
    await testimonialService.remove(params.id);
    return { message: 'Testimonial deleted', data: null };
  }),
};
