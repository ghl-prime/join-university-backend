import { Router } from 'express';

import { inboxAdminRouter } from '@/core/inbox-controller.js';
import { formsLimiter } from '@/core/middleware/rate-limit.js';

import { contactController } from './contact.controller.js';
import { contactService } from './contact.service.js';

/** POST /api/v1/contact — the website contact form (rate limited). */
export const contactPublicRoutes = Router().post('/', formsLimiter, contactController.submit);

/** /api/v1/admin/contacts — admin and above (personal data). */
export const contactAdminRoutes = inboxAdminRouter(contactService.inbox, 'contact-messages');
