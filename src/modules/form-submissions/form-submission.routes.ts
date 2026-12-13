import { Router } from 'express';

import { inboxAdminRouter } from '@/core/inbox-controller.js';
import { formsLimiter } from '@/core/middleware/rate-limit.js';
import { formAttachmentUpload } from '@/core/middleware/upload.js';

import { formSubmissionSchemas } from './form-submission.schema.js';
import { formSubmissionController } from './form-submission.controller.js';
import { formSubmissionService } from './form-submission.service.js';

/**
 * POST /api/v1/forms — generic website forms (rate limited). JSON, or multipart/form-data with an optional file in
 * `attachment` (the limiter runs before the upload is read).
 */
export const formSubmissionPublicRoutes = Router().post(
  '/',
  formsLimiter,
  formAttachmentUpload,
  formSubmissionController.submit,
);

/** /api/v1/admin/form-submissions — admin and above (personal data). Fixed paths come before /:id. */
export const formSubmissionAdminRoutes = Router()
  .get('/forms', formSubmissionController.listForms)
  .get('/settings', formSubmissionController.listSettings)
  .patch('/settings/:formKey', formSubmissionController.updateSetting)
  .post('/:id/resend', formSubmissionController.resend)
  .use(inboxAdminRouter(formSubmissionService.inbox, 'form-submissions', formSubmissionSchemas.filterShape));
