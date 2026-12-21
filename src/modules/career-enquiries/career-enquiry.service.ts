import {
  type IncomingAttachment,
  attachmentLink,
  attachmentSummary,
  removeAttachment,
  storeAttachment,
} from '@/core/attachments.js';
import { attachmentColumn, createInboxService, triageColumns } from '@/core/inbox-service.js';
import type { RequestMeta } from '@/core/submissions.js';
import { markLead } from '@/modules/visitors/visitors.service.js';
import { getDelivery } from '@/modules/delivery/delivery.service.js';
import { sendMail } from '@/services/mail/mailer.js';
import { renderEmail } from '@/services/mail/templates.js';
import { postWebhook } from '@/services/webhook.js';

import { CareerEnquiry } from './career-enquiry.model.js';
import type { CareerEnquirySubmission } from './career-enquiry.schema.js';

/** `file` is the optional multipart `attachment` (CV); it is written only after the body passed validation. */
const submit = async (input: CareerEnquirySubmission, meta: RequestMeta, file?: IncomingAttachment) => {
  const { website, terms, pageUrl, vid, ...fields } = input;
  // Every enquiry is stored and forwarded (webhook + email); a filled honeypot only marks it as spam.
  const attachment = file ? await storeAttachment(file) : undefined;
  let enquiry;
  try {
    enquiry = await CareerEnquiry.create({
      ...fields,
      agreedToTerms: terms,
      ...meta,
      pageUrl: pageUrl ?? meta.pageUrl,
      ...(attachment ? { attachment } : {}),
      ...(website ? { status: 'spam' } : {}),
    });
  } catch (error) {
    await removeAttachment(attachment);
    throw error;
  }
  await markLead(vid, enquiry._id, 'career').catch(() => undefined);

  const delivery = await getDelivery();
  const to = delivery.careersEmail;
  const email = async () => {
    if (!to) return;
    const { html, text } = renderEmail({
      heading: 'New career enquiry',
      rows: [
        ['Name', enquiry.fullName],
        ['Email', enquiry.email],
        ['Phone', enquiry.phone],
        ['Position', enquiry.position || '(not given)'],
        ['Experience', enquiry.experience || '(not given)'],
        ['Message', enquiry.message || '(none)'],
        ['CV link', enquiry.cvUrl ?? '(none)'],
        ['Attachment', attachmentSummary(attachment)],
      ],
    });
    await sendMail({
      to,
      subject: `Career enquiry, ${enquiry.fullName}`,
      text,
      html,
      replyTo: enquiry.email,
    });
  };

  const [webhook] = await Promise.all([
    // Every key is always present ('' when not given) so the CRM can map each field, CV included, from any sample.
    postWebhook(delivery.careerWebhook, {
      fullName: enquiry.fullName,
      email: enquiry.email,
      phone: enquiry.phone,
      position: enquiry.position ?? '',
      experience: enquiry.experience ?? '',
      message: enquiry.message ?? '',
      cvUrl: enquiry.cvUrl ?? '',
      attachmentUrl: attachmentLink(attachment),
      attachmentName: attachment?.name ?? '',
      agreedToTerms: terms,
      pageUrl: enquiry.pageUrl ?? '',
      createdAt: enquiry.createdAt,
      spam: Boolean(website),
      source: 'Join University website',
    }),
    email(),
  ]);
  if (webhook.status !== 'skipped')
    await CareerEnquiry.updateOne({ _id: enquiry._id }, { $set: { webhook } });
  return { id: String(enquiry._id) };
};

export const careerEnquiryService = {
  submit,
  inbox: createInboxService(CareerEnquiry, {
    label: 'Career enquiry',
    searchFields: ['fullName', 'email', 'phone', 'position', 'message'],
    csvColumns: [
      { header: 'Full name', value: (row) => row.fullName },
      { header: 'Email', value: (row) => row.email },
      { header: 'Phone', value: (row) => row.phone },
      { header: 'Position', value: (row) => row.position },
      { header: 'Experience', value: (row) => row.experience },
      { header: 'Message', value: (row) => row.message },
      { header: 'CV', value: (row) => row.cvUrl },
      attachmentColumn,
      ...triageColumns,
    ],
  }),
};
