import type { Request } from 'express';

import { endpoint } from '@/core/http/endpoint.js';
import { currentUserId } from '@/core/middleware/auth.js';

import { mediaSchemas } from './media.schema.js';
import { mediaUsage } from './media.usage.js';
import { type IncomingFile, mediaService } from './media.service.js';

/** Files multer put on the request (`file` or `files` field). */
export const filesOf = (req: Request): IncomingFile[] => {
  const { files, file } = req;
  if (Array.isArray(files)) return files;
  if (files) return Object.values(files).flat();
  return file ? [file] : [];
};

export const mediaController = {
  list: endpoint(mediaSchemas.list, async ({ query }) => mediaService.list(query)),
  upload: endpoint(mediaSchemas.upload, async ({ body, req }) => ({
    status: 201,
    message: 'Uploaded',
    data: await mediaService.uploadMany(filesOf(req), currentUserId(req), body),
  })),
  update: endpoint(mediaSchemas.update, async ({ params, body, req }) => ({
    message: 'File updated',
    data: await mediaService.update(params.id, body, currentUserId(req)),
  })),
  usage: endpoint(mediaSchemas.byId, async ({ params }) => ({ data: await mediaUsage(params.id) })),
  remove: endpoint(mediaSchemas.byId, async ({ params }) => {
    await mediaService.remove(params.id);
    return { message: 'File deleted', data: null };
  }),
  createFolder: endpoint(mediaSchemas.createFolder, async ({ body, req }) => ({
    status: 201,
    message: 'Folder created',
    data: await mediaService.createFolder(body.path, currentUserId(req)),
  })),
  deleteFolder: endpoint(mediaSchemas.deleteFolder, async ({ query }) => ({
    message: 'Folder deleted',
    data: await mediaService.deleteFolder(query.path, query.deleteFiles === 'true'),
  })),
};
