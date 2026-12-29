import { Router } from 'express';

import { requireRole } from '@/core/middleware/auth.js';

import { settingsController } from './settings.controller.js';

/**
 * /api/v1/settings — public site settings (header/footer/contact details).
 * /api/v1/settings/custom-code — the enabled custom-code snippets ({ placement, code }) the website puts on every page.
 */
export const settingsPublicRoutes = Router()
  .get('/', settingsController.getPublic)
  .get('/custom-code', settingsController.getPublicCustomCode);

/** /api/v1/admin/settings — admin and above (custom code included). */
export const settingsAdminRoutes = Router()
  .use(requireRole('admin'))
  .get('/', settingsController.getAdmin)
  .put('/', settingsController.replace)
  .patch('/', settingsController.patch)
  .get('/custom-code', settingsController.getCustomCode)
  .put('/custom-code', settingsController.replaceCustomCode);
