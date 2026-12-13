import { env } from '@/config/env.js';
import {
  type Attachment,
  type IncomingAttachment,
  attachmentLink,
  attachmentSummary,
  removeAttachment,
  storeAttachment,
} from '@/core/attachments.js';
import { AppError } from '@/core/http/app-error.js';
import { type InboxRow, attachmentColumn, createInboxService, triageColumns } from '@/core/inbox-service.js';
import type { RequestMeta } from '@/core/submissions.js';
import { markLead } from '@/modules/visitors/visitors.service.js';
import { sendMail } from '@/services/mail/mailer.js';
import { renderEmail } from '@/services/mail/templates.js';
import { postWebhook } from '@/services/webhook.js';

import { FormSetting, FormSubmission } from './form-submission.model.js';
import type { FormSettingInput, FormSubmissionInput } from './form-submission.schema.js';

interface Answer {
  key: string;
  label: string;
  value: string;
}

/** Settings row for a form, created with defaults the first time the form is submitted. */
const settingFor = (formKey: string, formName: string) =>
  FormSetting.findOneAndUpdate(
    { formKey },
    {
      $set: { formName },
      $setOnInsert: { webhookUrl: env.FORMS_DEFAULT_WEBHOOK_URL ?? '', webhookEnabled: true },
    },
    { upsert: true, new: true },
  ).lean();

/** Webhook body: { "Question label": value, ... } plus request details (Elementor-style, as in the source). */
const webhookBody = (submission: {
  formKey: string;
  formName: string;
  fields: Answer[];
  pageUrl?: string;
  createdAt?: Date;
  attachment?: Partial<Attachment> | null;
}) => ({
  ...Object.fromEntries(submission.fields.map((f) => [f.label, f.value])),
  ...(submission.attachment?.url
    ? {
        Attachment: attachmentLink(submission.attachment),
        'Attachment name': submission.attachment.name ?? '',
      }
    : {}),
  form_id: submission.formKey,
  form_name: submission.formName,
  'Page URL': submission.pageUrl ?? '',
  Date: (submission.createdAt ?? new Date()).toISOString(),
  'Powered by': 'Join University website',
});

const deliver = async (submissionId: string) => {
  const submission = await FormSubmission.findById(submissionId);
  if (!submission) throw AppError.notFound('Submission');
  const setting = await settingFor(submission.formKey, submission.formName);
  const url = setting.webhookEnabled && setting.webhookUrl ? setting.webhookUrl : undefined;
  const webhook = await postWebhook(url, webhookBody(submission));
  submission.set({ webhook });
  await submission.save();
  return { submission, setting, webhook };
};

/** `file` is the optional multipart `attachment`; it is written only after the body passed validation. */
const submit = async (input: FormSubmissionInput, meta: RequestMeta, file?: IncomingAttachment) => {
  const { website, pageUrl, vid, ...fields } = input;
  if (website) {
    const spam = await FormSubmission.create({
      ...fields,
      ...meta,
      pageUrl: pageUrl ?? meta.pageUrl,
      status: 'spam',
    });
    return { id: String(spam._id) };
  }
  const attachment = file ? await storeAttachment(file) : undefined;
  let submission;
  try {
    submission = await FormSubmission.create({
      ...fields,
      ...meta,
      pageUrl: pageUrl ?? meta.pageUrl,
      ...(attachment ? { attachment } : {}),
    });
  } catch (error) {
    await removeAttachment(attachment);
    throw error;
  }
  await markLead(vid, submission._id, 'form').catch(() => undefined);
  const { setting } = await deliver(String(submission._id));

  const to = setting.notifyEmail || env.NOTIFY_EMAIL;
  if (to) {
    const { html, text } = renderEmail({
      heading: `New submission: ${submission.formName}`,
      rows: [
        ...submission.fields.map((f): [string, string] => [f.label, f.value || '(empty)']),
        ...(attachment ? [['Attachment', attachmentSummary(attachment)] as [string, string]] : []),
      ],
    });
    await sendMail({ to, subject: `Website form: ${submission.formName}`, text, html });
  }
  return { id: String(submission._id) };
};

const resend = async (id: string) => (await deliver(id)).webhook;

const listSettings = () => FormSetting.find().sort({ formName: 1 }).lean();

const updateSetting = async (formKey: string, input: FormSettingInput) =>
  FormSetting.findOneAndUpdate(
    { formKey },
    { $set: input, $setOnInsert: { formKey, ...(input.formName ? {} : { formName: formKey }) } },
    { upsert: true, new: true, runValidators: true },
  ).lean();

/** One row per form: counts from the submissions, merged with the form's settings (webhook, notification email). */
const listForms = async () => {
  const [groups, settings] = await Promise.all([
    FormSubmission.aggregate<{
      _id: string;
      formName: string;
      total: number;
      newCount: number;
      unread: number;
      lastAt: Date;
    }>([
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$formKey',
          formName: { $first: '$formName' },
          total: { $sum: 1 },
          newCount: { $sum: { $cond: [{ $eq: ['$status', 'new'] }, 1, 0] } },
          unread: { $sum: { $cond: [{ $eq: ['$isRead', false] }, 1, 0] } },
          lastAt: { $max: '$createdAt' },
        },
      },
    ]),
    FormSetting.find().lean(),
  ]);
  const settingByKey = new Map(settings.map((s) => [s.formKey, s]));
  const rows = groups.map((group) => {
    const setting = settingByKey.get(group._id);
    return {
      formKey: group._id,
      formName: setting?.formName || group.formName,
      total: group.total,
      new: group.newCount,
      unread: group.unread,
      lastAt: group.lastAt,
      webhookUrl: setting?.webhookUrl ?? '',
      webhookEnabled: setting?.webhookEnabled ?? true,
      notifyEmail: setting?.notifyEmail ?? '',
    };
  });
  // Forms that have settings but no submissions yet still get a row.
  for (const setting of settings) {
    if (groups.some((g) => g._id === setting.formKey)) continue;
    rows.push({
      formKey: setting.formKey,
      formName: setting.formName,
      total: 0,
      new: 0,
      unread: 0,
      lastAt: undefined as unknown as Date,
      webhookUrl: setting.webhookUrl ?? '',
      webhookEnabled: setting.webhookEnabled,
      notifyEmail: setting.notifyEmail ?? '',
    });
  }
  return rows.sort((a, b) => b.new - a.new || a.formName.localeCompare(b.formName));
};

const answersOf = (row: InboxRow) => (Array.isArray(row.fields) ? (row.fields as Answer[]) : []);

export const formSubmissionService = {
  submit,
  resend,
  listForms,
  listSettings,
  updateSetting,
  inbox: createInboxService(FormSubmission, {
    label: 'Submission',
    filterFields: ['formKey'],
    searchFields: ['formKey', 'formName', 'fields.value'],
    csvColumns: [
      { header: 'Form', value: (row) => row.formName },
      { header: 'Form key', value: (row) => row.formKey },
      {
        header: 'Answers',
        value: (row) =>
          answersOf(row)
            .map((f) => `${f.label}: ${f.value}`)
            .join('\n'),
      },
      attachmentColumn,
      ...triageColumns,
    ],
  }),
};
