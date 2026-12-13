import { Router } from 'express';

import { env } from '@/config/env.js';
import { imageUpload } from '@/core/middleware/upload.js';

import { galleryController } from './gallery.controller.js';

/** /api/v1/gallery?album=life-at-ju */
export const galleryPublicRoutes = Router().get('/', galleryController.listPublic);

/** /api/v1/admin/gallery — editor and above. */
export const galleryAdminRoutes = Router()
  .get('/', galleryController.listAdmin)
  .post('/', galleryController.create)
  .post('/upload', imageUpload.array('files', env.UPLOAD_MAX_BATCH), galleryController.upload)
  .patch('/reorder', galleryController.reorder)
  .patch('/:id', galleryController.update)
  .delete('/:id', galleryController.remove);
