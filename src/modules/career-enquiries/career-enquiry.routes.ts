import { Router } from 'express';

import { inboxAdminRouter } from '@/core/inbox-controller.js';
import { formsLimiter } from '@/core/middleware/rate-limit.js';
import { formAttachmentUpload } from '@/core/middleware/upload.js';

import { careerEnquiryController } from './career-enquiry.controller.js';
import { careerEnquiryService } from './career-enquiry.service.js';

/** POST /api/v1/career-enquiries (rate limited) — JSON, or multipart/form-data with an optional CV in `attachment`. */
export const careerEnquiryPublicRoutes = Router().post(
  '/',
  formsLimiter,
  formAttachmentUpload,
  careerEnquiryController.submit,
);

/** /api/v1/admin/career-enquiries — admin and above (personal data). */
export const careerEnquiryAdminRoutes = inboxAdminRouter(careerEnquiryService.inbox, 'career-enquiries');
