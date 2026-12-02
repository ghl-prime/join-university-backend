import { endpoint } from '@/core/http/endpoint.js';
import { requestMeta } from '@/core/submissions.js';

import { contactSchemas } from './contact.schema.js';
import { contactService } from './contact.service.js';

export const contactController = {
  submit: endpoint(contactSchemas.submit, async ({ body, req }) => ({
    status: 201,
    message: 'Thank you — your message has been sent. We will get back to you shortly.',
    data: await contactService.submit(body, requestMeta(req)),
  })),
};
