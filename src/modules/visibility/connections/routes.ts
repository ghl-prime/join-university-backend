import { Router } from 'express';
import { z } from 'zod';

import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { CONNECTION_IDS } from './catalog.js';
import type { ConnectionsService } from './service.js';

const params = z.object({ provider: z.enum(CONNECTION_IDS) });
const body = z.object({ values: z.record(z.string(), z.string().max(8000)) }).strict();

/** Mounted at /api/v1/admin/visibility/connections, behind requireRole('admin') (admin and super_admin). */
export const createConnectionsRoutes = (getService: () => ConnectionsService): Router => {
  const list = endpoint({}, async () => ({ data: await getService().list() }));
  const save = endpoint({ params, body }, async ({ params: p, body: b, req }) => ({
    message: 'Connection saved',
    data: await getService().save(p.provider, b, currentUserId(req)),
  }));
  const clear = endpoint({ params }, async ({ params: p, req }) => ({
    message: 'Saved credentials removed',
    data: await getService().clear(p.provider, currentUserId(req)),
  }));
  const test = endpoint({ params }, async ({ params: p }) => ({ data: await getService().test(p.provider) }));
  return Router().get('/', list).put('/:provider', save).delete('/:provider', clear).post('/:provider/test', test);
};
