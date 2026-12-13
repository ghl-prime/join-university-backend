import { z } from 'zod';

import { honeypot, optionalText, phoneNumber } from '@/core/submissions.js';

/**
 * The website contact form (frontend src/content/contact.ts `contactForm`): Full name, Email, Phone number, Subject,
 * Add a note, Agree to terms. `note` is stored as `message` (the source backend's field name).
 */
export const contactSchemas = {
  submit: {
    body: z
      .object({
        fullName: z.string().trim().min(1, 'This field is required.').max(120),
        email: z.email('Please enter a valid email address.').trim().toLowerCase().max(254),
        phone: phoneNumber,
        subject: z.string().trim().min(1, 'This field is required.').max(200),
        note: optionalText(5000),
        message: optionalText(5000),
        terms: z.literal(true, 'Please agree to the terms and conditions.'),
        pageUrl: optionalText(500),
        /** Visitor-tracker browser id (llc_vid cookie); links the submission to its visit on the Visitors page. */
        vid: optionalText(64),
        ...honeypot,
      })
      .transform(({ note, message, terms, ...rest }) => ({
        ...rest,
        message: message ?? note ?? '',
        agreedToTerms: terms,
      })),
  },
};

export type ContactSubmission = z.infer<typeof contactSchemas.submit.body>;
