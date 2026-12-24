import { type InferSchemaType, Schema, model } from 'mongoose';

/**
 * Outgoing delivery settings managed in the dashboard (one document, key `delivery`): the mail account, who is
 * notified of each form, and the CRM webhook of the contact and career forms. Anything left empty falls back to the
 * environment variables, so an existing .env setup keeps working. Credentials are stored encrypted.
 */
const deliverySchema = new Schema(
  {
    key: { type: String, default: 'delivery', unique: true },
    mail: {
      provider: { type: String, enum: ['', 'none', 'smtp', 'gmail', 'sendgrid'], default: '' },
      host: { type: String, trim: true, default: '' },
      port: { type: Number },
      secure: { type: Boolean },
      /** Accept a self-signed or private TLS certificate on the SMTP server (unset = .env value). */
      allowSelfSigned: { type: Boolean },
      user: { type: String, trim: true, default: '' },
      passEnc: { type: String, default: '' },
      sendgridKeyEnc: { type: String, default: '' },
      fromEmail: { type: String, trim: true, default: '' },
      fromName: { type: String, trim: true, default: '' },
    },
    notify: {
      formsEmail: { type: String, trim: true, default: '' },
      careersEmail: { type: String, trim: true, default: '' },
    },
    webhooks: {
      contactUrl: { type: String, trim: true, default: '' },
      contactEnabled: { type: Boolean, default: true },
      careerUrl: { type: String, trim: true, default: '' },
      careerEnabled: { type: Boolean, default: true },
      formsDefaultUrl: { type: String, trim: true, default: '' },
    },
    adminUrl: { type: String, trim: true, default: '' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, versionKey: false },
);

export type DeliveryRecord = InferSchemaType<typeof deliverySchema>;
export const DeliverySetting = model('DeliverySetting', deliverySchema);
