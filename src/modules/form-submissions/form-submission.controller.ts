import { endpoint } from '@/core/http/endpoint.js';
import { requestMeta } from '@/core/submissions.js';

import { formSubmissionSchemas } from './form-submission.schema.js';
import { formSubmissionService } from './form-submission.service.js';

export const formSubmissionController = {
  submit: endpoint(formSubmissionSchemas.submit, async ({ body, req }) => ({
    status: 201,
    message: 'Thank you — your form has been sent.',
    data: await formSubmissionService.submit(body, requestMeta(req), req.file),
  })),
  resend: endpoint(formSubmissionSchemas.byId, async ({ params }) => ({
    message: 'Webhook delivery attempted',
    data: await formSubmissionService.resend(params.id),
  })),
  listForms: endpoint({}, async () => ({ data: await formSubmissionService.listForms() })),
  listSettings: endpoint({}, async () => ({ data: await formSubmissionService.listSettings() })),
  updateSetting: endpoint(formSubmissionSchemas.updateSetting, async ({ params, body }) => ({
    message: 'Form settings saved',
    data: await formSubmissionService.updateSetting(params.formKey, body),
  })),
};
