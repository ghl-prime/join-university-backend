import { Router } from 'express';

import { testimonialController } from './testimonial.controller.js';

/** /api/v1/testimonials */
export const testimonialPublicRoutes = Router().get('/', testimonialController.listPublic);

/** /api/v1/admin/testimonials — editor and above. */
export const testimonialAdminRoutes = Router()
  .get('/', testimonialController.listAdmin)
  .post('/', testimonialController.create)
  .patch('/:id', testimonialController.update)
  .delete('/:id', testimonialController.remove);
