/**
 * Low-level outbound transports shared by the notification providers and the
 * tenant "test send" console. Credentials are always supplied by the caller
 * after decryption; nothing here reads or logs secrets.
 */
export interface EmailTransportConfig {
  provider: 'resend' | 'sendgrid' | 'webhook';
  from: string;
  apiKey?: string;
  webhookUrl?: string;
  webhookToken?: string;
}

export interface SmsTransportConfig {
  provider: 'twilio' | 'webhook';
  from: string;
  accountSid?: string;
  authToken?: string;
  webhookUrl?: string;
  webhookToken?: string;
  dltTemplateId?: string;
}

export interface WhatsappTransportConfig {
  provider: 'meta' | 'webhook';
  from?: string;
  token?: string;
  phoneNumberId?: string;
  webhookUrl?: string;
  webhookToken?: string;
}

export interface TransportMessage {
  to?: string;
  title: string;
  body?: string;
  html?: string;
  dltTemplateId?: string;
  whatsappTemplateName?: string;
  whatsappLanguage?: string;
  data?: Record<string, any>;
}

export interface TransportResult {
  delivered: boolean;
  reference?: string;
}

async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  form = false,
) {
  const res = await fetch(url, {
    method: 'POST',
    headers: form
      ? { 'content-type': 'application/x-www-form-urlencoded', ...headers }
      : { 'content-type': 'application/json', ...headers },
    body: form ? String(body) : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`provider ${res.status}: ${text.slice(0, 300)}`);
  }
  return text;
}

export async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers });
  const text = await res.text();
  if (!res.ok) throw new Error(`provider ${res.status}: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function emailContent(msg: TransportMessage) {
  const text = String(msg.body || '');
  let link = '';
  try {
    if (msg.data?.deepLink && process.env.WEB_URL) {
      const candidate = new URL(String(msg.data.deepLink), process.env.WEB_URL);
      if (candidate.protocol === 'http:' || candidate.protocol === 'https:') {
        link = candidate.toString();
      }
    }
  } catch {
    link = '';
  }
  const generatedHtml =
    `<h2>${escapeHtml(msg.title)}</h2><p>${escapeHtml(text)}</p>` +
    (link ? `<p><a href="${escapeHtml(link)}">Open in WheelHouse</a></p>` : '');
  return {
    html: msg.html ? String(msg.html) : generatedHtml,
    text: link ? `${text}\n\nOpen in WheelHouse: ${link}` : text,
  };
}

export async function sendEmail(
  config: EmailTransportConfig,
  msg: TransportMessage,
): Promise<TransportResult> {
  const to = String(msg.to || '').trim();
  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    throw new Error('email recipient missing or invalid');
  }
  const { html, text } = emailContent(msg);
  if (config.provider === 'resend') {
    if (!config.apiKey) throw new Error('email provider not configured');
    const raw = await postJson(
      'https://api.resend.com/emails',
      { from: config.from, to: [to], subject: msg.title, html, text },
      { authorization: `Bearer ${config.apiKey}` },
    );
    return { delivered: true, reference: parseId(raw) || 'email' };
  }
  if (config.provider === 'sendgrid') {
    if (!config.apiKey) throw new Error('email provider not configured');
    const raw = await postJson(
      'https://api.sendgrid.com/v3/mail/send',
      {
        personalizations: [{ to: [{ email: to }] }],
        from: { email: config.from.replace(/.*<([^>]+)>.*/, '$1') },
        subject: msg.title,
        content: [{ type: 'text/html', value: html }],
      },
      { authorization: `Bearer ${config.apiKey}` },
    );
    return { delivered: true, reference: parseId(raw) || 'email' };
  }
  if (config.provider === 'webhook') {
    if (!config.webhookUrl) throw new Error('email provider not configured');
    await postJson(
      config.webhookUrl,
      { to, from: config.from, subject: msg.title, text, html, data: msg.data },
      config.webhookToken ? { authorization: `Bearer ${config.webhookToken}` } : {},
    );
    return { delivered: true, reference: 'email-webhook' };
  }
  throw new Error('email provider not configured');
}

export async function sendSms(
  config: SmsTransportConfig,
  msg: TransportMessage,
): Promise<TransportResult> {
  const to = String(msg.to || '').trim();
  if (!to) throw new Error('sms recipient missing');
  const text = `${msg.title}${msg.body ? `\n${msg.body}` : ''}`;
  const dltTemplateId = msg.dltTemplateId || config.dltTemplateId;
  if (config.provider === 'webhook') {
    if (!config.webhookUrl) throw new Error('sms provider not configured');
    await postJson(
      config.webhookUrl,
      {
        to,
        message: text,
        ...(dltTemplateId ? { dltTemplateId } : {}),
        data: msg.data,
      },
      config.webhookToken ? { authorization: `Bearer ${config.webhookToken}` } : {},
    );
    return { delivered: true, reference: 'sms-webhook' };
  }
  if (config.provider === 'twilio') {
    if (!config.accountSid || !config.authToken || !config.from) {
      throw new Error('sms provider not configured');
    }
    const body = new URLSearchParams({ To: to, From: config.from, Body: text });
    const raw = await postJson(
      `https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`,
      body.toString(),
      {
        authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString('base64')}`,
      },
      true,
    );
    let reference = 'twilio';
    try {
      reference = String(JSON.parse(raw)?.sid || reference);
    } catch {
      /* ignore */
    }
    return { delivered: true, reference };
  }
  throw new Error('sms provider not configured');
}

export async function sendWhatsapp(
  config: WhatsappTransportConfig,
  msg: TransportMessage,
): Promise<TransportResult> {
  const to = String(msg.to || '').trim();
  if (!to) throw new Error('whatsapp recipient missing');
  const text = `${msg.title}${msg.body ? `\n${msg.body}` : ''}`;
  if (config.provider === 'webhook') {
    if (!config.webhookUrl) throw new Error('whatsapp provider not configured');
    await postJson(
      config.webhookUrl,
      {
        to,
        text,
        ...(msg.whatsappTemplateName
          ? {
              templateName: msg.whatsappTemplateName,
              templateLanguage: msg.whatsappLanguage || 'en_US',
            }
          : {}),
        data: msg.data,
      },
      config.webhookToken ? { authorization: `Bearer ${config.webhookToken}` } : {},
    );
    return { delivered: true, reference: 'whatsapp-webhook' };
  }
  if (config.provider === 'meta') {
    if (!config.token || !config.phoneNumberId) {
      throw new Error('whatsapp provider not configured');
    }
    const body = msg.whatsappTemplateName
      ? {
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          template: {
            name: msg.whatsappTemplateName,
            language: { code: msg.whatsappLanguage || 'en_US' },
            components: [
              {
                type: 'body',
                parameters: [{ type: 'text', text: text.slice(0, 1000) }],
              },
            ],
          },
        }
      : {
          messaging_product: 'whatsapp',
          to,
          type: 'text',
          text: { body: text },
        };
    const raw = await postJson(
      `https://graph.facebook.com/v20.0/${config.phoneNumberId}/messages`,
      body,
      { authorization: `Bearer ${config.token}` },
    );
    let reference = 'whatsapp';
    try {
      reference = String(JSON.parse(raw)?.messages?.[0]?.id || reference);
    } catch {
      /* ignore */
    }
    return { delivered: true, reference };
  }
  throw new Error('whatsapp provider not configured');
}

function parseId(raw: string) {
  try {
    const parsed = JSON.parse(raw);
    return parsed?.id ? String(parsed.id) : '';
  } catch {
    return '';
  }
}
