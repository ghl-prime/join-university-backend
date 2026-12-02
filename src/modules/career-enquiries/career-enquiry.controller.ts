import { endpoint } from '@/core/http/endpoint.js';
import { requestMeta } from '@/core/submissions.js';

import { careerEnquirySchemas } from './career-enquiry.schema.js';
import { careerEnquiryService } from './career-enquiry.service.js';

export const careerEnquiryController = {
  submit: endpoint(careerEnquirySchemas.submit, async ({ body, req }) => ({
    status: 201,
    message: 'Thank you for your interest — our HR team will contact you soon.',
    data: await careerEnquiryService.submit(body, requestMeta(req), req.file),
  })),
};
