import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { navigationSchemas } from './navigation.schema.js';
import { navigationService } from './navigation.service.js';

export const navigationController = {
  listPublic: endpoint({}, async () => ({ data: await navigationService.listPublic() })),
  getPublic: endpoint(navigationSchemas.byKey, async ({ params }) => ({
    data: await navigationService.getPublic(params.key),
  })),
  listAdmin: endpoint({}, async () => ({ data: await navigationService.listAdmin() })),
  upsert: endpoint(navigationSchemas.upsert, async ({ params, body, req }) => ({
    message: 'Menu saved',
    data: await navigationService.upsert(params.key, body, currentUserId(req)),
  })),
  remove: endpoint(navigationSchemas.byKey, async ({ params }) => {
    await navigationService.remove(params.key);
    return { message: 'Menu deleted', data: null };
  }),
};
