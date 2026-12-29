import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { settingsSchemas } from './settings.schema.js';
import { settingsService } from './settings.service.js';

export const settingsController = {
  getPublic: endpoint({}, async () => ({ data: await settingsService.get() })),
  getAdmin: endpoint({}, async () => ({ data: await settingsService.get(true) })),
  replace: endpoint(settingsSchemas.replace, async ({ body, req }) => ({
    message: 'Settings saved',
    data: await settingsService.replace(body, currentUserId(req)),
  })),
  patch: endpoint(settingsSchemas.patch, async ({ body, req }) => ({
    message: 'Settings saved',
    data: await settingsService.patch(body, currentUserId(req)),
  })),
  getPublicCustomCode: endpoint({}, async () => ({ data: await settingsService.getPublicCustomCode() })),
  getCustomCode: endpoint({}, async () => ({ data: await settingsService.getCustomCode() })),
  replaceCustomCode: endpoint(settingsSchemas.customCode, async ({ body, req }) => ({
    message: 'Custom code saved',
    data: await settingsService.replaceCustomCode(body.customCode, currentUserId(req)),
  })),
};
