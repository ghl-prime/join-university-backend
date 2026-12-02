import { Router } from 'express';

import { programmeTypeController } from './programme-type.controller.js';

/** /api/v1/programme-types */
export const programmeTypePublicRoutes = Router().get('/', programmeTypeController.listPublic);

/** /api/v1/admin/programme-types — editor and above. */
export const programmeTypeAdminRoutes = Router()
  .get('/', programmeTypeController.listAdmin)
  .post('/', programmeTypeController.create)
  .patch('/:id', programmeTypeController.update)
  .delete('/:id', programmeTypeController.remove);
