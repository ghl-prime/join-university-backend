import { endpoint } from '@/core/http/endpoint.js';

import { programmeTypeSchemas } from './programme-type.schema.js';
import { programmeTypeService } from './programme-type.service.js';

export const programmeTypeController = {
  listPublic: endpoint({}, async () => ({ data: await programmeTypeService.listPublic() })),
  listAdmin: endpoint({}, async () => ({ data: await programmeTypeService.listAdmin() })),
  create: endpoint(programmeTypeSchemas.create, async ({ body }) => ({
    status: 201,
    message: 'Programme type created',
    data: await programmeTypeService.create(body),
  })),
  update: endpoint(programmeTypeSchemas.update, async ({ params, body }) => ({
    message: 'Programme type updated',
    data: await programmeTypeService.update(params.id, body),
  })),
  remove: endpoint(programmeTypeSchemas.byId, async ({ params }) => {
    await programmeTypeService.remove(params.id);
    return { message: 'Programme type deleted', data: null };
  }),
};
