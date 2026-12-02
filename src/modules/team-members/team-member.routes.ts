import { Router } from 'express';

import { teamMemberController } from './team-member.controller.js';

/** /api/v1/team-members — About page "Meet Our Experts". */
export const teamMemberPublicRoutes = Router().get('/', teamMemberController.listPublic);

/** /api/v1/admin/team-members — editor and above. */
export const teamMemberAdminRoutes = Router()
  .get('/', teamMemberController.listAdmin)
  .post('/', teamMemberController.create)
  .patch('/reorder', teamMemberController.reorder)
  .patch('/:id', teamMemberController.update)
  .delete('/:id', teamMemberController.remove);
