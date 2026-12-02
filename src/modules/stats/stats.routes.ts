import { Router } from 'express';

import { statsController } from './stats.controller.js';

/** /api/v1/admin/stats — dashboard overview + sidebar badges (editor and above; inbox numbers need admin). */
export const statsAdminRoutes = Router().get('/', statsController.overview);
