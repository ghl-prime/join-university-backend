import { env } from '@/config/env.js';
import { decryptSecret, encryptSecret } from '@/core/utils/secret.js';

import { DeliverySetting } from './delivery.model.js';
import type { DeliveryUpdate } from './delivery.schema.js';

export type MailProviderName = 'none' | 'smtp' | 'gmail' | 'sendgrid';

/** What the app actually uses: dashboard value if set, else the environment variable. */
export interface EffectiveDelivery {
  mail: {
    provider: MailProviderName;
    host?: string;
    port: number;
    secure?: boolean;
    allowSelfSigned: boolean;
    user?: string;
    pass?: string;
    sendgridKey?: string;
    fromEmail?: string;
    fromName: string;
  };
  formsEmail?: string;
  careersEmail?: string;
  contactWebhook?: string;
  careerWebhook?: string;
  formsDefaultWebhook?: string;
  adminUrl?: string;
}

const TTL_MS = 15_000;
let cache: { at: number; value: EffectiveDelivery } | undefined;
export const invalidateDelivery = () => {
  cache = undefined;
};

const pick = (...values: (string | undefined | null)[]) => values.find((v) => v && v.trim())?.trim() || undefined;

const load = async (): Promise<EffectiveDelivery> => {
  const d = await DeliverySetting.findOne({ key: 'delivery' }).lean();
  const m = d?.mail;
  const provider: MailProviderName = m?.provider || env.MAIL_PROVIDER;
  return {
    mail: {
      provider,
      host: pick(m?.host, env.SMTP_HOST),
      port: m?.port ?? env.SMTP_PORT,
      secure: m?.secure ?? env.SMTP_SECURE,
      allowSelfSigned: m?.allowSelfSigned ?? env.SMTP_ALLOW_SELF_SIGNED ?? false,
      user: pick(m?.user, env.SMTP_USER),
      pass: pick(decryptSecret(m?.passEnc), env.SMTP_PASS),
      sendgridKey: pick(decryptSecret(m?.sendgridKeyEnc), env.SENDGRID_API_KEY),
      fromEmail: pick(m?.fromEmail, env.MAIL_FROM, m?.user, env.SMTP_USER),
      fromName: pick(m?.fromName, env.MAIL_FROM_NAME) ?? 'Join University',
    },
    formsEmail: pick(d?.notify?.formsEmail, env.NOTIFY_EMAIL),
    careersEmail: pick(d?.notify?.careersEmail, env.CAREERS_NOTIFY_EMAIL, d?.notify?.formsEmail, env.NOTIFY_EMAIL),
    contactWebhook: d?.webhooks?.contactEnabled === false ? undefined : pick(d?.webhooks?.contactUrl, env.CONTACT_WEBHOOK_URL),
    careerWebhook: d?.webhooks?.careerEnabled === false ? undefined : pick(d?.webhooks?.careerUrl, env.CAREER_WEBHOOK_URL),
    formsDefaultWebhook: pick(d?.webhooks?.formsDefaultUrl, env.FORMS_DEFAULT_WEBHOOK_URL),
    adminUrl: pick(d?.adminUrl, env.ADMIN_URL, env.FRONTEND_URL),
  };
};

export const getDelivery = async (): Promise<EffectiveDelivery> => {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const value = await load();
  cache = { at: Date.now(), value };
  return value;
};

/** For the dashboard: saved values (never the secrets, only whether they are set) plus what is currently in effect. */
const view = async () => {
  const d = await DeliverySetting.findOne({ key: 'delivery' }).lean();
  const eff = await load();
  return {
    mail: {
      provider: d?.mail?.provider ?? '',
      host: d?.mail?.host ?? '',
      port: d?.mail?.port ?? null,
      secure: d?.mail?.secure ?? null,
      allowSelfSigned: d?.mail?.allowSelfSigned ?? null,
      user: d?.mail?.user ?? '',
      passSet: Boolean(d?.mail?.passEnc),
      sendgridKeySet: Boolean(d?.mail?.sendgridKeyEnc),
      fromEmail: d?.mail?.fromEmail ?? '',
      fromName: d?.mail?.fromName ?? '',
    },
    notify: { formsEmail: d?.notify?.formsEmail ?? '', careersEmail: d?.notify?.careersEmail ?? '' },
    webhooks: {
      contactUrl: d?.webhooks?.contactUrl ?? '',
      contactEnabled: d?.webhooks?.contactEnabled ?? true,
      careerUrl: d?.webhooks?.careerUrl ?? '',
      careerEnabled: d?.webhooks?.careerEnabled ?? true,
      formsDefaultUrl: d?.webhooks?.formsDefaultUrl ?? '',
    },
    adminUrl: d?.adminUrl ?? '',
    /** What is in effect right now (dashboard value, else .env), without secrets. */
    effective: {
      mailProvider: eff.mail.provider,
      mailReady: isReady(eff),
      fromEmail: eff.mail.fromEmail ?? '',
      formsEmail: eff.formsEmail ?? '',
      careersEmail: eff.careersEmail ?? '',
      contactWebhook: eff.contactWebhook ?? '',
      careerWebhook: eff.careerWebhook ?? '',
      adminUrl: eff.adminUrl ?? '',
    },
  };
};

export const isReady = (eff: EffectiveDelivery): boolean => {
  const m = eff.mail;
  if (!m.fromEmail) return false;
  switch (m.provider) {
    case 'smtp':
      return Boolean(m.host && m.user && m.pass);
    case 'gmail':
      return Boolean(m.user && m.pass);
    case 'sendgrid':
      return Boolean(m.sendgridKey);
    default:
      return false;
  }
};

const update = async (input: DeliveryUpdate, userId: string) => {
  const set: Record<string, unknown> = { updatedBy: userId };
  const { mail, notify, webhooks, adminUrl } = input;
  if (mail) {
    const { pass, sendgridKey, port, secure, allowSelfSigned, ...plain } = mail;
    for (const [k, v] of Object.entries(plain)) set[`mail.${k}`] = v;
    if (port !== undefined) set['mail.port'] = port ?? undefined;
    if (secure !== undefined) set['mail.secure'] = secure ?? undefined;
    if (allowSelfSigned !== undefined) set['mail.allowSelfSigned'] = allowSelfSigned ?? undefined;
    if (pass !== undefined) set['mail.passEnc'] = pass ? encryptSecret(pass) : '';
    if (sendgridKey !== undefined) set['mail.sendgridKeyEnc'] = sendgridKey ? encryptSecret(sendgridKey) : '';
  }
  for (const [k, v] of Object.entries(notify ?? {})) set[`notify.${k}`] = v;
  for (const [k, v] of Object.entries(webhooks ?? {})) set[`webhooks.${k}`] = v;
  if (adminUrl !== undefined) set.adminUrl = adminUrl;
  await DeliverySetting.updateOne({ key: 'delivery' }, { $set: set, $setOnInsert: { key: 'delivery' } }, { upsert: true });
  invalidateDelivery();
  return view();
};

export const deliveryService = { view, update };
