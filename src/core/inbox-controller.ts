import { Router } from 'express';
import type { ZodRawShape } from 'zod';

import { endpoint } from '@/core/http/endpoint.js';
import type { createInboxService } from '@/core/inbox-service.js';
import { type InboxListQuery, inboxSchemas } from '@/core/submissions.js';
import { sendCsv } from '@/core/utils/csv.js';

type InboxService = ReturnType<typeof createInboxService>;

/**
 * Admin inbox routes: GET /, GET /export.csv, PATCH /bulk, POST /bulk-delete, GET /:id, PATCH /:id, DELETE /:id.
 * `extraQuery` adds filters (e.g. `formKey`) to the list and export queries; the service must list them in
 * `filterFields`.
 */
export const inboxAdminRouter = (
  service: InboxService,
  exportName: string,
  extraQuery: ZodRawShape = {},
): Router => {
  const listSchema = { query: inboxSchemas.list.query.extend(extraQuery) };
  const exportSchema = { query: inboxSchemas.export.query.extend(extraQuery) };
  return Router()
    .get(
      '/',
      endpoint(listSchema, async ({ query }) => service.list(query as InboxListQuery)),
    )
    .get(
      '/export.csv',
      endpoint(exportSchema, async ({ query, res }) => {
        const date = new Date().toISOString().slice(0, 10);
        sendCsv(res, `${exportName}-${date}.csv`, await service.exportCsv(query));
        return undefined;
      }),
    )
    .patch(
      '/bulk',
      endpoint(inboxSchemas.bulkUpdate, async ({ body }) => ({
        message: 'Saved',
        data: await service.bulkUpdate(body.ids, body.update),
      })),
    )
    .post(
      '/bulk-delete',
      endpoint(inboxSchemas.bulkDelete, async ({ body }) => ({
        message: 'Deleted',
        data: await service.bulkRemove(body.ids),
      })),
    )
    .get(
      '/:id',
      endpoint(inboxSchemas.byId, async ({ params }) => ({ data: await service.get(params.id) })),
    )
    .patch(
      '/:id',
      endpoint(inboxSchemas.update, async ({ params, body }) => ({
        message: 'Saved',
        data: await service.update(params.id, body),
      })),
    )
    .delete(
      '/:id',
      endpoint(inboxSchemas.byId, async ({ params }) => {
        await service.remove(params.id);
        return { message: 'Deleted', data: null };
      }),
    );
};
