import nodemailer, { type Transporter } from 'nodemailer';

import { env } from '@/config/env.js';
import { logger } from '@/core/logger.js';

/**
 * Provider abstraction kept from the source backend (Gmail / SMTP via nodemailer), plus SendGrid over its HTTP API
 * (no SDK needed). Configuration is env-only. When nothing is configured every send is a logged no-op, so form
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

const resolveProvider = (): MailProvider | null => {
  switch (env.MAIL_PROVIDER) {
    case 'smtp':
      return env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS
        ? smtpProvider({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_SECURE ?? env.SMTP_PORT === 465,
            user: env.SMTP_USER,
            pass: env.SMTP_PASS,
          })
        : null;
    case 'gmail':
      return env.SMTP_USER && env.SMTP_PASS
        ? smtpProvider({
            host: 'smtp.gmail.com',
            port: 465,
            secure: true,
            user: env.SMTP_USER,
            // Google shows app passwords in groups of four.
            pass: env.SMTP_PASS.replace(/\s+/g, ''),
          })
        : null;
    case 'sendgrid':
      return env.SENDGRID_API_KEY ? sendgridProvider(env.SENDGRID_API_KEY) : null;
    case 'none':
      return null;
  }
};

const provider = resolveProvider();
const fromAddress = env.MAIL_FROM ?? env.SMTP_USER;

export const isMailConfigured = (): boolean => Boolean(provider && fromAddress);

/** Sends an email; resolves `false` (and logs) instead of throwing when mail is off or delivery fails. */
export const sendMail = async (message: MailMessage): Promise<boolean> => {
  if (!provider || !fromAddress) {
    logger.debug({ subject: message.subject }, 'Mail not configured; skipping email');
    return false;
  }
  try {
    await provider.send({ ...message, from: fromAddress, fromName: env.MAIL_FROM_NAME });
    return true;
  } catch (error) {
    logger.error({ err: error, provider: provider.name, subject: message.subject }, 'Email delivery failed');
    return false;
  }
};
