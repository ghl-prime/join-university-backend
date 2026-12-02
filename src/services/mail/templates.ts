import { escapeHtml } from '@/core/utils/text.js';

/** Minimal branded HTML email (inline styles only, as email clients require). */
export const renderEmail = (input: {
  heading: string;
  paragraphs?: string[];
  rows?: Array<[label: string, value: string]>;
  button?: { label: string; url: string };
  notes?: string[];
}): { html: string; text: string } => {
  const paragraphs = input.paragraphs ?? [];
  const rows = input.rows ?? [];
  const notes = input.notes ?? [];

  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f8;font-family:Arial,Helvetica,sans-serif;color:#1b285a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px">
<tr><td style="background:#1b285a;color:#ffffff;padding:20px 24px;font-size:18px;font-weight:bold;border-radius:8px 8px 0 0">Join University</td></tr>
<tr><td style="padding:24px">
<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(input.heading)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 12px;line-height:1.5">${escapeHtml(p)}</p>`).join('')}
${
  rows.length
    ? `<table role="presentation" cellpadding="6" cellspacing="0" style="width:100%;border-collapse:collapse;margin:8px 0 16px">${rows
        .map(
          ([label, value]) =>
            `<tr><td style="vertical-align:top;font-weight:bold;width:35%;border-bottom:1px solid #eee">${escapeHtml(label)}</td><td style="border-bottom:1px solid #eee">${escapeHtml(value).replace(/\n/g, '<br>')}</td></tr>`,
        )
        .join('')}</table>`
    : ''
}
${
  input.button
    ? `<p style="margin:16px 0"><a href="${escapeHtml(input.button.url)}" style="background:#f26b5b;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold">${escapeHtml(input.button.label)}</a></p>`
    : ''
}
${notes.map((n) => `<p style="margin:0 0 8px;font-size:12px;color:#666">${escapeHtml(n)}</p>`).join('')}
</td></tr></table></td></tr></table></body></html>`;

  const text = [
    input.heading,
    '',
    ...paragraphs,
    ...rows.map(([label, value]) => `${label}: ${value}`),
    ...(input.button ? ['', `${input.button.label}: ${input.button.url}`] : []),
    ...(notes.length ? ['', ...notes] : []),
  ].join('\n');

  return { html, text };
};
