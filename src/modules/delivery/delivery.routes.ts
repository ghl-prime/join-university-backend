import { Router } from 'express';

import { requireRole } from '@/core/middleware/auth.js';

import { deliveryController } from './delivery.controller.js';

/** /api/v1/admin/delivery — email account, notification addresses and form webhooks (admin and above). */
export const deliveryAdminRoutes = Router()
  .use(requireRole('admin'))
  .get('/', deliveryController.get)
  .put('/', deliveryController.update)
  .post('/test-email', deliveryController.testEmail)
  .post('/test-webhook', deliveryController.testWebhook);
