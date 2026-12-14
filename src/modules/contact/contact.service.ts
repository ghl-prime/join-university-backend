import { createInboxService, triageColumns } from '@/core/inbox-service.js';
import type { RequestMeta } from '@/core/submissions.js';
import { markLead } from '@/modules/visitors/visitors.service.js';
import { getDelivery } from '@/modules/delivery/delivery.service.js';
import { sendMail } from '@/services/mail/mailer.js';
import { renderEmail } from '@/services/mail/templates.js';
import { postWebhook } from '@/services/webhook.js';

import { Contact } from './contact.model.js';
import type { ContactSubmission } from './contact.schema.js';

const notify = async (contact: {
  fullName: string;
  email: string;
  phone: string;
  subject: string;
  message: string;
}) => {
  const to = (await getDelivery()).formsEmail;
  if (!to) return;
  const { html, text } = renderEmail({
    heading: 'New contact form message',
    rows: [
      ['Name', contact.fullName],
      ['Email', contact.email],
      ['Phone', contact.phone],
      ['Subject', contact.subject],
      ['Message', contact.message || '(none)'],
    ],
  });
  await sendMail({
    to,
    subject: `Contact form: ${contact.subject}, ${contact.fullName}`,
    text,
    html,
    replyTo: contact.email,
  });
};

/** Stores the message first, then forwards it (CRM webhook + email). Neither can fail the request. */
const submit = async (input: ContactSubmission, meta: RequestMeta) => {
  const { website, pageUrl, vid, ...fields } = input;
  // Honeypot filled: keep the message for review as spam (no webhook or email) instead of losing it.
  if (website) {
    const spam = await Contact.create({
      ...fields,
      ...meta,
      pageUrl: pageUrl ?? meta.pageUrl,
      status: 'spam',
    });
    return { id: String(spam._id) };
  }
  const contact = await Contact.create({ ...fields, ...meta, pageUrl: pageUrl ?? meta.pageUrl });
  await markLead(vid, contact._id, 'contact').catch(() => undefined);
  const delivery = await getDelivery();
  const [webhook] = await Promise.all([
    postWebhook(delivery.contactWebhook, {
      fullName: contact.fullName,
      email: contact.email,
      phone: contact.phone,
      subject: contact.subject,
      message: contact.message,
      pageUrl: contact.pageUrl,
      createdAt: contact.createdAt,
      source: 'Join University website',
    }),
    notify(contact),
  ]);
  if (webhook.status !== 'skipped') await Contact.updateOne({ _id: contact._id }, { $set: { webhook } });
  return { id: String(contact._id) };
};

export const contactService = {
  submit,
  inbox: createInboxService(Contact, {
    label: 'Message',
    searchFields: ['fullName', 'email', 'phone', 'subject', 'message'],
    csvColumns: [
      { header: 'Full name', value: (row) => row.fullName },
      { header: 'Email', value: (row) => row.email },
      { header: 'Phone', value: (row) => row.phone },
      { header: 'Subject', value: (row) => row.subject },
      { header: 'Message', value: (row) => row.message },
      ...triageColumns,
    ],
  }),
};
