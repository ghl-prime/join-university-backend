import { z } from 'zod';

import { checkboxTrue, honeypot, optionalText, phoneNumber } from '@/core/submissions.js';

/**
 * "Join our team" enquiries from /career. The live page only lists HR phone/WhatsApp; this gives the new site a form
 * that lands in the admin inbox. A CV can be linked by URL (`cvUrl`) or attached: send multipart/form-data with the
 * file in `attachment` (PDF/Word/image, FORM_UPLOAD_* limits); `terms` may then be "true" / "on".
 */
export const careerEnquirySchemas = {
  submit: {
    body: z.object({
      fullName: z.string().trim().min(1, 'This field is required.').max(120),
      email: z.email('Please enter a valid email address.').trim().toLowerCase().max(254),
      phone: phoneNumber,
      position: optionalText(200),
      experience: optionalText(2000),
      message: optionalText(5000),
      cvUrl: z
        .url()
        .max(1000)
        .optional()
        .or(z.literal('').transform(() => undefined)),
      terms: checkboxTrue('Please agree to the terms and conditions.'),
      pageUrl: optionalText(500),
      /** Visitor-tracker browser id (llc_vid cookie); links the submission to its visit on the Visitors page. */
      vid: optionalText(64),
      ...honeypot,
    }),
  },
};

export type CareerEnquirySubmission = z.infer<typeof careerEnquirySchemas.submit.body>;
