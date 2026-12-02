import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';
import { filesOf } from '@/modules/media/media.controller.js';

import { gallerySchemas } from './gallery.schema.js';
import { galleryService } from './gallery.service.js';

export const galleryController = {
  listPublic: endpoint(gallerySchemas.publicList, async ({ query }) => ({
    data: await galleryService.listPublic(query.album),
  })),
  listAdmin: endpoint(gallerySchemas.adminList, async ({ query }) => ({
    data: await galleryService.listAdmin(query.album),
  })),
  create: endpoint(gallerySchemas.create, async ({ body }) => ({
    status: 201,
    message: 'Gallery item added',
    data: await galleryService.create(body),
  })),
  upload: endpoint(gallerySchemas.upload, async ({ body, req }) => ({
    status: 201,
    message: 'Photos added',
    data: await galleryService.uploadPhotos(filesOf(req), body.album, body.alt, currentUserId(req)),
  })),
  update: endpoint(gallerySchemas.update, async ({ params, body }) => ({
    message: 'Gallery item saved',
    data: await galleryService.update(params.id, body),
  })),
  reorder: endpoint(gallerySchemas.reorder, async ({ body }) => ({
    message: 'Order saved',
    data: await galleryService.reorder(body.ids),
  })),
  remove: endpoint(gallerySchemas.byId, async ({ params }) => {
    await galleryService.remove(params.id);
    return { message: 'Gallery item removed', data: null };
  }),
};
