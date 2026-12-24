import nodemailer, { type Transporter } from 'nodemailer';

import { logger } from '@/core/logger.js';
import { type EffectiveDelivery, getDelivery } from '@/modules/delivery/delivery.service.js';

/**
 * Provider abstraction kept from the source backend (Gmail / SMTP via nodemailer), plus SendGrid over its HTTP API
 * (no SDK needed). Configured in the dashboard (Settings → Email), with .env values as the fallback. When nothing is configured every send is a logged no-op, so form
 * submissions are still stored and the request never fails because of email.
 */
export interface MailMessage {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
}

interface MailProvider {
  readonly name: string;
  send(message: MailMessage & { from: string; fromName: string }): Promise<void>;
}

const smtpProvider = (options: {
  host: string;
  port: number;
  secure: boolean;
  allowSelfSigned: boolean;
  user: string;
  pass: string;
}): MailProvider => {
  let transporter: Transporter | undefined;
  return {
    name: 'smtp',
    async send(message) {
      transporter ??= nodemailer.createTransport({
        host: options.host,
        port: options.port,
        secure: options.secure,
        auth: { user: options.user, pass: options.pass },
        // Mail servers with a self-signed or private certificate fail verification unless this is allowed.
        ...(options.allowSelfSigned ? { tls: { rejectUnauthorized: false } } : {}),
        connectionTimeout: 15_000,
        greetingTimeout: 15_000,
        socketTimeout: 30_000,
      });
      await transporter.sendMail({
        from: { name: message.fromName, address: message.from },
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html ?? message.text,
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      });
    },
  };
};

const sendgridProvider = (apiKey: string): MailProvider => ({
  name: 'sendgrid',
  async send(message) {
    const to = (Array.isArray(message.to) ? message.to : [message.to]).map((address) => ({ email: address }));
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personalizations: [{ to }],
        from: { email: message.from, name: message.fromName },
        ...(message.replyTo ? { reply_to: { email: message.replyTo } } : {}),
        subject: message.subject,
        content: [
          { type: 'text/plain', value: message.text },
          ...(message.html ? [{ type: 'text/html', value: message.html }] : []),
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok)
      throw new Error(`SendGrid responded ${response.status}: ${await response.text().catch(() => '')}`);
  },
});

/** One SMTP transporter per distinct account, so connections are reused between sends. */
const smtpCache = new Map<string, MailProvider>();
const smtpFor = (o: {
  host: string;
  port: number;
  secure: boolean;
  allowSelfSigned: boolean;
  user: string;
  pass: string;
}) => {
  const k = JSON.stringify(o);
  let p = smtpCache.get(k);
  if (!p) {
    smtpCache.clear();
    p = smtpProvider(o);
    smtpCache.set(k, p);
  }
  return p;
};

const resolveProvider = (eff: EffectiveDelivery): MailProvider | null => {
  const m = eff.mail;
  switch (m.provider) {
    case 'smtp':
      return m.host && m.user && m.pass
        ? smtpFor({
            host: m.host,
            port: m.port,
            secure: m.secure ?? m.port === 465,
            allowSelfSigned: m.allowSelfSigned,
            user: m.user,
            pass: m.pass,
          })
        : null;
    case 'gmail':
      return m.user && m.pass
        ? // Google shows app passwords in groups of four.
          smtpFor({
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            allowSelfSigned: false,
            user: m.user,
            pass: m.pass.replace(/\s+/g, ''),
          })
        : null;
    case 'sendgrid':
      return m.sendgridKey ? sendgridProvider(m.sendgridKey) : null;
    default:
      return null;
  }
};

/** Mail settings come from the dashboard (Settings → Email), falling back to the .env values. */
export const isMailConfigured = async (): Promise<boolean> => {
  const eff = await getDelivery();
  return Boolean(resolveProvider(eff) && eff.mail.fromEmail);
};

/** Sends an email and throws when it cannot be delivered (used by "send test email"). */
export const sendMailOrThrow = async (message: MailMessage): Promise<void> => {
  const eff = await getDelivery();
  const provider = resolveProvider(eff);
  if (!provider || !eff.mail.fromEmail) throw new Error('Email is not set up yet. Save the mail settings first.');
  await provider.send({ ...message, from: eff.mail.fromEmail, fromName: eff.mail.fromName });
};

/** Sends an email; resolves `false` (and logs) instead of throwing when mail is off or delivery fails. */
export const sendMail = async (message: MailMessage): Promise<boolean> => {
  if (!(await isMailConfigured())) {
    logger.debug({ subject: message.subject }, 'Mail not configured; skipping email');
    return false;
  }
  try {
    await sendMailOrThrow(message);
    return true;
  } catch (error) {
    logger.error({ err: error, subject: message.subject }, 'Email delivery failed');
    return false;
  }
};
