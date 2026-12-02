import { type InferSchemaType, Schema, model } from 'mongoose';

import { submissionTriageFields } from '@/core/submissions.js';

/**
 * Contact-form messages. Collection `contacts` as in the source backend; JU's form has a single `fullName` (the
 * source had firstName/lastName) and a `subject`.
 */
const contactSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    phone: { type: String, required: true, trim: true },
    subject: { type: String, required: true, trim: true },
    message: { type: String, trim: true, default: '' },
    agreedToTerms: { type: Boolean, default: false },
    ...submissionTriageFields,
  },
  { timestamps: true, versionKey: false },
);
contactSchema.index({ createdAt: -1 });

export type ContactRecord = InferSchemaType<typeof contactSchema>;
export const Contact = model('Contact', contactSchema);
