import { type InferSchemaType, Schema, model } from 'mongoose';

import { attachmentField } from '@/core/attachments.js';
import { submissionTriageFields } from '@/core/submissions.js';

const careerEnquirySchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    phone: { type: String, required: true, trim: true },
    position: { type: String, trim: true, default: '' },
    experience: { type: String, trim: true, default: '' },
    message: { type: String, trim: true, default: '' },
    cvUrl: { type: String, trim: true },
    /** Optional uploaded CV (`{ url, name, size, mimetype, key }`), see core/attachments.ts. */
    attachment: attachmentField,
    agreedToTerms: { type: Boolean, default: false },
    ...submissionTriageFields,
  },
  { timestamps: true, versionKey: false },
);
careerEnquirySchema.index({ createdAt: -1 });

export type CareerEnquiryRecord = InferSchemaType<typeof careerEnquirySchema>;
export const CareerEnquiry = model('CareerEnquiry', careerEnquirySchema);
