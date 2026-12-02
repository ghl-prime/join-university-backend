import { Router } from 'express';

import { requireRole } from '@/core/middleware/auth.js';

import { settingsController } from './settings.controller.js';

/** /api/v1/settings — public site settings (header/footer/contact details). */
export const settingsPublicRoutes = Router().get('/', settingsController.getPublic);

/** /api/v1/admin/settings — admin and above. */
export const settingsAdminRoutes = Router()
  .use(requireRole('admin'))
  .get('/', settingsController.getAdmin)
  .put('/', settingsController.replace)
  .patch('/', settingsController.patch);
