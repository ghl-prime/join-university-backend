import { endpoint } from '@/core/http/endpoint.js';

import { teamMemberSchemas } from './team-member.schema.js';
import { teamMemberService } from './team-member.service.js';

export const teamMemberController = {
  listPublic: endpoint({}, async () => ({ data: await teamMemberService.listPublic() })),
  listAdmin: endpoint({}, async () => ({ data: await teamMemberService.listAdmin() })),
  create: endpoint(teamMemberSchemas.create, async ({ body }) => ({
    status: 201,
    message: 'Team member created',
    data: await teamMemberService.create(body),
  })),
  update: endpoint(teamMemberSchemas.update, async ({ params, body }) => ({
    message: 'Team member saved',
    data: await teamMemberService.update(params.id, body),
  })),
  reorder: endpoint(teamMemberSchemas.reorder, async ({ body }) => ({
    message: 'Order saved',
    data: await teamMemberService.reorder(body.ids),
  })),
  remove: endpoint(teamMemberSchemas.byId, async ({ params }) => {
    await teamMemberService.remove(params.id);
    return { message: 'Team member deleted', data: null };
  }),
};
