import { type InferSchemaType, Schema, model } from 'mongoose';

import { attachmentField } from '@/core/attachments.js';
import { submissionTriageFields } from '@/core/submissions.js';

/** Collections `formsubmissions` / `formsettings`, as in the source backend. */
const formSubmissionSchema = new Schema(
  {
    formKey: { type: String, required: true, trim: true, index: true },
    formName: { type: String, required: true, trim: true },
    fields: {
      type: [
        new Schema(
          {
            key: { type: String, required: true },
            label: { type: String, required: true },
            value: { type: String, default: '' },
            type: { type: String, default: 'text' },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    /** Optional visitor file (`{ url, name, size, mimetype, key }`), see core/attachments.ts. */
    attachment: attachmentField,
    ...submissionTriageFields,
  },
  { timestamps: true, versionKey: false },
);
formSubmissionSchema.index({ createdAt: -1 });

export type FormSubmissionRecord = InferSchemaType<typeof formSubmissionSchema>;
export const FormSubmission = model('FormSubmission', formSubmissionSchema);

const formSettingSchema = new Schema(
  {
    formKey: { type: String, required: true, unique: true, trim: true },
    formName: { type: String, required: true, trim: true },
    webhookUrl: { type: String, trim: true, default: '' },
    webhookEnabled: { type: Boolean, default: true },
    notifyEmail: { type: String, trim: true, default: '' },
  },
  { timestamps: true, versionKey: false },
);

export const FormSetting = model('FormSetting', formSettingSchema);
