import { ServiceUnavailableException } from '@nestjs/common';
import { createHash, createSign } from 'node:crypto';
import http2 from 'node:http2';
import webpush from 'web-push';
import {
  PushMessageInput,
  PushMessageResult,
  PushProvider,
  PushTransport,
  PushTransportInput,
  PushTransportKind,
  PushTransportResult,
} from './provider.interfaces';

/**
 * Live push transports (Chunk 8.4): Web Push (VAPID), FCM legacy HTTP and
 * APNs token-based HTTP/2. All transports validate input, time out, map
 * permanent invalid-token responses to `invalidToken: true` (so device rows
 * are pruned) and fail closed with 503 PUSH_PROVIDER_UNAVAILABLE otherwise.
 * Provider keys/tokens are never logged.
 */

export const DELIVERY_PUSH_DEFAULT_TIMEOUT_MS = 15000;
export const DELIVERY_FCM_SEND_URL = 'https://fcm.googleapis.com/fcm/send';
export const DELIVERY_APNS_PRODUCTION_HOST = 'https://api.push.apple.com';
export const DELIVERY_APNS_SANDBOX_HOST = 'https://api.sandbox.push.apple.com';

export type LivePushSelection = 'webpush' | 'fcm' | 'apns' | 'multi';

export const LIVE_PUSH_REQUIRED_ENV: Record<LivePushSelection, string[]> = {
  webpush: ['WEB_PUSH_VAPID_PUBLIC_KEY', 'WEB_PUSH_VAPID_PRIVATE_KEY'],
  fcm: ['DELIVERY_FCM_SERVER_KEY'],
  apns: [
    'DELIVERY_APNS_KEY_ID',
    'DELIVERY_APNS_TEAM_ID',
    'DELIVERY_APNS_PRIVATE_KEY',
    'DELIVERY_APNS_BUNDLE_ID',
  ],
  multi: [
    'WEB_PUSH_VAPID_PUBLIC_KEY',
    'WEB_PUSH_VAPID_PRIVATE_KEY',
    'DELIVERY_FCM_SERVER_KEY',
    'DELIVERY_APNS_KEY_ID',
    'DELIVERY_APNS_TEAM_ID',
    'DELIVERY_APNS_PRIVATE_KEY',
    'DELIVERY_APNS_BUNDLE_ID',
  ],
};

export interface PushConfigValidation {
  ok: boolean;
  missingEnv: string[];
  reason?: string;
}

type PushFetch = (url: string, init?: any) => Promise<any>;
type PushFetchResponse = {
  ok?: boolean;
  status?: number;
  text?: () => Promise<string>;
  json?: () => Promise<any>;
};
export type WebpushSender = (subscription: any, payload: string, options?: any) => Promise<any>;
export interface ApnsRequestInput {
  host: string;
  path: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs: number;
}
export interface ApnsRequestResponse {
  status: number;
  body: string;
  apnsId?: string;
}
export type ApnsRequester = (input: ApnsRequestInput) => Promise<ApnsRequestResponse>;

export interface LivePushOptions {
  fetchImpl?: PushFetch;
  webpushSender?: WebpushSender;
  apnsRequester?: ApnsRequester;
  now?: () => Date;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function isProduction(env: NodeJS.ProcessEnv): boolean {
  return clean(env?.NODE_ENV).toLowerCase() === 'production';
}

function isPlaceholder(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !value ||
    lower.includes('change-me') ||
    lower.includes('change_me') ||
    lower.includes('placeholder') ||
    lower.includes('dev-secret') ||
    lower.includes('your_') ||
    lower.includes('your-')
  );
}

function safeCode(value: unknown): string {
  const text = clean(value);
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(text) ? text : 'PROVIDER_ERROR';
}

function pushUnavailable(kind: string, reason: string, extra: Record<string, any> = {}): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'PUSH_PROVIDER_UNAVAILABLE',
    provider: `push:${kind}`,
    reason,
    message: `Push transport "${kind}" is unavailable; notification was not sent`,
    ...extra,
  });
}

function hashId(prefix: string, basis: string): string {
  return `${prefix}_${createHash('sha256').update(basis).digest('hex').slice(0, 24)}`;
}

function parseTimeout(env: NodeJS.ProcessEnv): number {
  const raw = Number(env?.DELIVERY_PUSH_TIMEOUT_MS);
  return Number.isFinite(raw) ? Math.min(60000, Math.max(1000, Math.trunc(raw))) : DELIVERY_PUSH_DEFAULT_TIMEOUT_MS;
}

function stringData(input: PushTransportInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.data ?? {})) {
    if (value === undefined || value === null) continue;
    out[String(key).slice(0, 64)] = String(value).slice(0, 1000);
  }
  out.notificationId = String(input.notificationId).slice(0, 120);
  out.event = String(input.event).slice(0, 120);
  if (input.eventSeq !== undefined) out.eventSeq = String(input.eventSeq);
  return out;
}

function parsePositiveTtl(input: PushTransportInput): number | undefined {
  if (input.ttlSec !== undefined && Number.isFinite(Number(input.ttlSec)) && Number(input.ttlSec) > 0) {
    return Math.min(2419200, Math.max(0, Math.trunc(Number(input.ttlSec))));
  }
  const expiry = input.data?.expiresAt;
  if (expiry) {
    const when = new Date(String(expiry)).getTime();
    if (Number.isFinite(when)) {
      const secs = Math.round((when - Date.now()) / 1000);
      if (secs > 0) return Math.min(2419200, secs);
    }
  }
  return undefined;
}

export function validateLivePushConfig(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
): PushConfigValidation {
  const selected = clean(selectedProvider || env?.DELIVERY_PUSH_PROVIDER).toLowerCase() as LivePushSelection;
  const required = LIVE_PUSH_REQUIRED_ENV[selected];
  if (!required) return { ok: false, missingEnv: [], reason: `UNSUPPORTED_PROVIDER:${selected || 'unset'}` };
  const missingEnv = required.filter((name) => !clean(env?.[name]));
  if (missingEnv.length) return { ok: false, missingEnv, reason: 'MISSING_PROVIDER_CREDENTIALS' };
  if (required.some((name) => isPlaceholder(clean(env?.[name])))) {
    return { ok: false, missingEnv: [], reason: 'PUSH_PLACEHOLDER_CREDENTIALS' };
  }
  if (selected === 'apns' || selected === 'multi') {
    const environment = clean(env?.DELIVERY_APNS_ENVIRONMENT).toLowerCase();
    if (environment && environment !== 'production' && environment !== 'sandbox') {
      return { ok: false, missingEnv: [], reason: 'APNS_ENVIRONMENT_INVALID' };
    }
    if (isProduction(env) && environment === 'sandbox') {
      return { ok: false, missingEnv: [], reason: 'APNS_SANDBOX_NOT_ALLOWED_IN_PRODUCTION' };
    }
    const baseUrl = clean(env?.DELIVERY_APNS_BASE_URL);
    if (baseUrl) {
      try {
        const parsed = new URL(baseUrl);
        if (parsed.protocol !== 'https:') {
          return { ok: false, missingEnv: [], reason: 'APNS_INSECURE_BASE_URL' };
        }
      } catch {
        return { ok: false, missingEnv: [], reason: 'APNS_INVALID_BASE_URL' };
      }
    }
  }
  return { ok: true, missingEnv: [] };
}

/** Web Push transport using web-push VAPID; subscription token is JSON `{endpoint,keys:{p256dh,auth}}`. */
export class WebPushTransport implements PushTransport {
  readonly kind = 'webpush' as const;
  readonly name = 'webpush';
  readonly live: boolean;
  readonly devMode = false;
  private readonly validation: PushConfigValidation;
  private readonly publicKey: string;
  private readonly privateKey: string;
  private readonly subject: string;
  private readonly sender: WebpushSender;
  private readonly env: NodeJS.ProcessEnv;

  constructor(env: NodeJS.ProcessEnv = process.env, options: LivePushOptions = {}) {
    this.env = env;
    this.validation = validateLivePushConfig('webpush', env);
    this.live = this.validation.ok;
    this.publicKey = clean(env?.WEB_PUSH_VAPID_PUBLIC_KEY);
    this.privateKey = clean(env?.WEB_PUSH_VAPID_PRIVATE_KEY);
    this.subject = clean(env?.WEB_PUSH_VAPID_SUBJECT) || 'mailto:no-reply@wheelhouse.local';
    this.sender =
      options.webpushSender ??
      (async (subscription, payload, sendOptions) => {
        webpush.setVapidDetails(this.subject, this.publicKey, this.privateKey);
        return webpush.sendNotification(subscription, payload, sendOptions);
      });
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw pushUnavailable('webpush', this.validation.reason || 'WEBPUSH_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
  }

  private parseSubscription(token: string): any | null {
    try {
      const parsed = JSON.parse(token);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const endpoint = clean(parsed.endpoint);
      const p256dh = clean(parsed.keys?.p256dh ?? parsed.p256dh);
      const auth = clean(parsed.keys?.auth ?? parsed.auth);
      if (!/^https:\/\//i.test(endpoint) || !p256dh || !auth) return null;
      return { endpoint, keys: { p256dh, auth } };
    } catch {
      return null;
    }
  }

  async send(input: PushTransportInput): Promise<PushTransportResult> {
    this.assertConfigured();
    const token = clean(input?.token);
    const subscription = this.parseSubscription(token);
    if (!subscription) {
      return {
        delivered: false,
        transport: 'webpush',
        provider: this.name,
        messageId: hashId('webpush-invalid', `${input?.notificationId}|${input?.event}`),
        devMode: false,
        invalidToken: true,
      };
    }
    const payload = JSON.stringify({
      notificationId: input.notificationId,
      event: input.event,
      eventSeq: input.eventSeq,
      title: input.title,
      body: input.body,
      ...(input.data?.deepLink ? { deepLink: input.data.deepLink } : {}),
      ...(input.data?.expiresAt ? { expiresAt: input.data.expiresAt } : {}),
      sound: Boolean(input.sound),
      dataOnly: Boolean(input.dataOnly),
      data: input.data ?? {},
    });
    const ttl = parsePositiveTtl(input) ?? 3600;
    const urgency =
      input.priority === 'critical' ? 'high' : input.priority === 'normal' ? 'normal' : 'high';
    try {
      await this.sender(subscription, payload, { TTL: ttl, urgency });
      return {
        delivered: true,
        transport: 'webpush',
        provider: this.name,
        messageId: hashId('webpush', `${input.notificationId}|${input.event}|${subscription.endpoint}`),
        devMode: false,
      };
    } catch (error: any) {
      const status = Number(error?.statusCode || error?.status || 0);
      if (status === 404 || status === 410) {
        return {
          delivered: false,
          transport: 'webpush',
          provider: this.name,
          messageId: hashId('webpush-invalid', `${input.notificationId}|${input.event}`),
          devMode: false,
          invalidToken: true,
        };
      }
      throw pushUnavailable('webpush', status ? `WEBPUSH_HTTP_${status}` : 'WEBPUSH_SEND_FAILED');
    }
  }
}

/** FCM legacy HTTP transport (`DELIVERY_FCM_SERVER_KEY`); maps invalid registration errors to invalidToken. */
export class FcmPushTransport implements PushTransport {
  readonly kind = 'fcm' as const;
  readonly name = 'fcm';
  readonly live: boolean;
  readonly devMode = false;
  private readonly validation: PushConfigValidation;
  private readonly serverKey: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: PushFetch | null;
  private readonly env: NodeJS.ProcessEnv;

  constructor(env: NodeJS.ProcessEnv = process.env, options: LivePushOptions = {}) {
    this.env = env;
    this.validation = validateLivePushConfig('fcm', env);
    this.live = this.validation.ok;
    this.serverKey = clean(env?.DELIVERY_FCM_SERVER_KEY);
    this.timeoutMs = parseTimeout(env);
    this.fetchImpl =
      options.fetchImpl ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw pushUnavailable('fcm', this.validation.reason || 'FCM_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
  }

  async send(input: PushTransportInput): Promise<PushTransportResult> {
    this.assertConfigured();
    if (!this.fetchImpl) throw pushUnavailable('fcm', 'FETCH_UNAVAILABLE');
    const token = clean(input?.token);
    if (!token) {
      return {
        delivered: false,
        transport: 'fcm',
        provider: this.name,
        messageId: hashId('fcm-invalid', `${input?.notificationId}|${input?.event}`),
        devMode: false,
        invalidToken: true,
      };
    }
    const data = stringData(input);
    if (input.title) data.title = String(input.title).slice(0, 200);
    if (input.body) data.body = String(input.body).slice(0, 1000);
    const ttl = parsePositiveTtl(input);
    const body: Record<string, any> = {
      to: token,
      priority: input.priority === 'normal' ? 'normal' : 'high',
      ...(!input.dataOnly
        ? {
            notification: {
              title: String(input.title || '').slice(0, 200),
              body: String(input.body || '').slice(0, 1000),
              ...(input.sound ? { sound: 'default' } : {}),
            },
          }
        : {}),
      data,
      ...(ttl !== undefined ? { time_to_live: ttl } : {}),
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = (await this.fetchImpl(DELIVERY_FCM_SEND_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `key=${this.serverKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })) as PushFetchResponse;
      const text =
        typeof response?.text === 'function'
          ? await response.text().catch(() => '')
          : typeof response?.json === 'function'
            ? JSON.stringify(await response.json().catch(() => null))
            : '';
      let parsed: any = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      const providerError = clean(parsed?.error ?? parsed?.results?.[0]?.error);
      const invalidCodes = [
        'InvalidRegistration',
        'NotRegistered',
        'MismatchSenderId',
        'InvalidPackageName',
        'UNREGISTERED',
        'InvalidArgument',
      ];
      if (invalidCodes.includes(providerError)) {
        return {
          delivered: false,
          transport: 'fcm',
          provider: this.name,
          messageId: hashId('fcm-invalid', `${input.notificationId}|${input.event}`),
          devMode: false,
          invalidToken: true,
        };
      }
      if (!response?.ok) {
        throw pushUnavailable(
          'fcm',
          `HTTP_${Number(response?.status) || 0}:${safeCode(providerError || parsed?.error || parsed?.message)}`,
          { providerStatus: Number(response?.status) || 0 },
        );
      }
      if (!parsed || typeof parsed !== 'object' || Number(parsed.failure) > 0 || Number(parsed.success) !== 1) {
        throw pushUnavailable('fcm', 'INVALID_PROVIDER_RESPONSE');
      }
      const messageId = clean(parsed.message_id) || clean(parsed.messageId);
      if (!messageId) throw pushUnavailable('fcm', 'INVALID_PROVIDER_RESPONSE');
      return {
        delivered: true,
        transport: 'fcm',
        provider: this.name,
        messageId,
        devMode: false,
      };
    } catch (error: any) {
      if (error instanceof ServiceUnavailableException) throw error;
      if (error?.name === 'AbortError') throw pushUnavailable('fcm', 'TIMEOUT');
      throw pushUnavailable('fcm', 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
    }
  }
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

/** Create a short-lived APNs ES256 provider token (reused by adapter/tests; never logs private key). */
export function createApnsProviderToken(
  env: NodeJS.ProcessEnv,
  nowMs: number = Date.now(),
): { token: string; issuedAt: number; expiresAt: number } {
  const keyId = clean(env?.DELIVERY_APNS_KEY_ID);
  const teamId = clean(env?.DELIVERY_APNS_TEAM_ID);
  const privateKey = clean(env?.DELIVERY_APNS_PRIVATE_KEY).replace(/\\n/g, '\n');
  if (!keyId || !teamId || !privateKey) {
    throw pushUnavailable('apns', 'APNS_CREDENTIALS_MISSING');
  }
  const issuedAt = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const claims = base64url(JSON.stringify({ iss: teamId, iat: issuedAt }));
  const signingInput = `${header}.${claims}`;
  try {
    const signature = createSign('sha256')
      .update(signingInput)
      .sign({ key: privateKey, dsaEncoding: 'ieee-p1363' });
    return {
      token: `${signingInput}.${base64url(signature)}`,
      issuedAt,
      expiresAt: issuedAt + 3000,
    };
  } catch {
    throw pushUnavailable('apns', 'APNS_PRIVATE_KEY_INVALID');
  }
}

function defaultApnsRequest(input: ApnsRequestInput): Promise<ApnsRequestResponse> {
  return new Promise((resolve, reject) => {
    let client: any;
    try {
      client = http2.connect(input.host);
    } catch {
      reject(new Error('NETWORK_ERROR'));
      return;
    }
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        client.close();
      } catch {
        /* ignore */
      }
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error('TIMEOUT'))), input.timeoutMs);
    client.on('error', () => finish(() => reject(new Error('NETWORK_ERROR'))));
    let req: any;
    try {
      req = client.request({
        ':method': 'POST',
        ':path': input.path,
        'content-type': 'application/json',
        ...input.headers,
      });
    } catch {
      finish(() => reject(new Error('NETWORK_ERROR')));
      return;
    }
    let status = 0;
    let apnsId = '';
    const chunks: Buffer[] = [];
    req.on('response', (headers: Record<string, any>) => {
      status = Number(headers?.[':status'] || 0);
      apnsId = clean(headers?.['apns-id']);
    });
    req.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    req.on('end', () =>
      finish(() =>
        resolve({
          status,
          body: Buffer.concat(chunks).toString('utf8'),
          ...(apnsId ? { apnsId } : {}),
        }),
      ),
    );
    req.on('error', () => finish(() => reject(new Error('NETWORK_ERROR'))));
    req.end(input.body);
  });
}

/** APNs token-based HTTP/2 transport (`DELIVERY_APNS_*` ES256 JWT + bundle topic). */
export class ApnsPushTransport implements PushTransport {
  readonly kind = 'apns' as const;
  readonly name = 'apns';
  readonly live: boolean;
  readonly devMode = false;
  private readonly validation: PushConfigValidation;
  private readonly env: NodeJS.ProcessEnv;
  private readonly timeoutMs: number;
  private readonly requester: ApnsRequester;
  private readonly now: () => Date;
  private cachedToken: { token: string; expiresAt: number } | null = null;

  constructor(env: NodeJS.ProcessEnv = process.env, options: LivePushOptions = {}) {
    this.env = env;
    this.validation = validateLivePushConfig('apns', env);
    this.live = this.validation.ok;
    this.timeoutMs = parseTimeout(env);
    this.requester = options.apnsRequester ?? defaultApnsRequest;
    this.now = options.now ?? (() => new Date());
  }

  private assertConfigured(): void {
    if (!this.validation.ok) {
      throw pushUnavailable('apns', this.validation.reason || 'APNS_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
  }

  private host(): string {
    const baseUrl = clean(this.env?.DELIVERY_APNS_BASE_URL).replace(/\/+$/, '');
    if (baseUrl) return baseUrl;
    const environment = clean(this.env?.DELIVERY_APNS_ENVIRONMENT).toLowerCase();
    if (environment === 'sandbox' || (!environment && !isProduction(this.env))) {
      return DELIVERY_APNS_SANDBOX_HOST;
    }
    return DELIVERY_APNS_PRODUCTION_HOST;
  }

  private providerToken(): string {
    const nowMs = this.now().getTime();
    if (this.cachedToken && nowMs / 1000 < this.cachedToken.expiresAt - 300) return this.cachedToken.token;
    const created = createApnsProviderToken(this.env, nowMs);
    this.cachedToken = { token: created.token, expiresAt: created.expiresAt };
    return created.token;
  }

  async send(input: PushTransportInput): Promise<PushTransportResult> {
    this.assertConfigured();
    const token = clean(input?.token).replace(/^apns:/i, '');
    if (!token) {
      return {
        delivered: false,
        transport: 'apns',
        provider: this.name,
        messageId: hashId('apns-invalid', `${input?.notificationId}|${input?.event}`),
        devMode: false,
        invalidToken: true,
      };
    }
    const bundleId = clean(this.env?.DELIVERY_APNS_BUNDLE_ID);
    const ttl = parsePositiveTtl(input);
    const data = { ...(input.data ?? {}) };
    const aps: Record<string, any> = {
      ...(!input.dataOnly
        ? {
            alert: {
              title: String(input.title || '').slice(0, 200),
              body: String(input.body || '').slice(0, 1000),
            },
          }
        : {}),
      ...(input.sound ? { sound: 'default' } : {}),
      ...(input.dataOnly ? { 'content-available': 1 } : {}),
      'mutable-content': 1,
      ...(input.event ? { 'thread-id': String(input.event).slice(0, 120) } : {}),
    };
    const payload = JSON.stringify({
      aps,
      ...data,
      notificationId: String(input.notificationId),
      event: String(input.event),
      ...(input.eventSeq !== undefined ? { eventSeq: input.eventSeq } : {}),
    });
    const headers: Record<string, string> = {
      authorization: `bearer ${this.providerToken()}`,
      'apns-topic': bundleId,
      'apns-push-type': input.dataOnly ? 'background' : 'alert',
      'apns-priority': input.dataOnly ? '5' : '10',
      ...(ttl !== undefined ? { 'apns-expiration': String(Math.floor(this.now().getTime() / 1000) + ttl) } : {}),
    };
    let response: ApnsRequestResponse;
    try {
      response = await this.requester({
        host: this.host(),
        path: `/3/device/${encodeURIComponent(token)}`,
        headers,
        body: payload,
        timeoutMs: this.timeoutMs,
      });
    } catch (error: any) {
      const reason = clean(error?.message);
      throw pushUnavailable('apns', reason === 'TIMEOUT' ? 'TIMEOUT' : 'NETWORK_ERROR');
    }
    let body: any = null;
    try {
      body = response?.body ? JSON.parse(response.body) : null;
    } catch {
      body = null;
    }
    const providerReason = clean(body?.reason);
    const invalidReasons = ['BadDeviceToken', 'Unregistered', 'DeviceTokenNotForTopic', 'ExpiredToken'];
    if (invalidReasons.includes(providerReason)) {
      return {
        delivered: false,
        transport: 'apns',
        provider: this.name,
        messageId: hashId('apns-invalid', `${input.notificationId}|${input.event}`),
        devMode: false,
        invalidToken: true,
      };
    }
    if (Number(response?.status) !== 200) {
      throw pushUnavailable(
        'apns',
        `APNS_${Number(response?.status) || 0}:${safeCode(providerReason || 'ERROR')}`,
        { providerStatus: Number(response?.status) || 0 },
      );
    }
    return {
      delivered: true,
      transport: 'apns',
      provider: this.name,
      messageId: clean(response?.apnsId) || hashId('apns', `${input.notificationId}|${input.event}`),
      devMode: false,
    };
  }
}

function transportKindFor(input: PushMessageInput): PushTransportKind {
  if (input.transport && ['webpush', 'fcm', 'apns'].includes(input.transport)) return input.transport;
  const endpoint = String(input.endpoint || '').trim().toLowerCase();
  if (endpoint.startsWith('fcm:') || endpoint.startsWith('fcm/')) return 'fcm';
  if (endpoint.startsWith('apns:') || endpoint.startsWith('apns/')) return 'apns';
  const platform = String(input.data?.platform || '').trim().toLowerCase();
  if (platform === 'android') return 'fcm';
  if (platform === 'ios') return 'apns';
  return 'webpush';
}

/**
 * Live PushProvider that routes to configured live transports by device
 * platform (`multi` configures all three; single selections configure one
 * transport and fail closed for unconfigured platforms).
 */
export class LivePushProvider implements PushProvider {
  readonly name: string;
  readonly live: boolean;
  readonly devMode = false;
  private readonly validation: PushConfigValidation;
  private readonly transports: Partial<Record<PushTransportKind, PushTransport>> = {};

  constructor(
    selectedProvider = 'multi',
    env: NodeJS.ProcessEnv = process.env,
    options: LivePushOptions = {},
  ) {
    const selected = clean(selectedProvider || env?.DELIVERY_PUSH_PROVIDER || 'multi').toLowerCase();
    this.name = selected === 'multi' ? 'live-push' : `live-push-${selected}`;
    this.validation = validateLivePushConfig(selected, env);
    this.live = this.validation.ok;
    if (selected === 'multi') {
      this.transports.webpush = new WebPushTransport(env, options);
      this.transports.fcm = new FcmPushTransport(env, options);
      this.transports.apns = new ApnsPushTransport(env, options);
    } else if (selected === 'webpush') {
      this.transports.webpush = new WebPushTransport(env, options);
    } else if (selected === 'fcm') {
      this.transports.fcm = new FcmPushTransport(env, options);
    } else if (selected === 'apns') {
      this.transports.apns = new ApnsPushTransport(env, options);
    }
  }

  transportFor(input: PushMessageInput): PushTransportKind {
    if (input.transport && this.transports[input.transport]) return input.transport;
    const preferred = transportKindFor(input);
    return this.transports[preferred] ? preferred : preferred;
  }

  transport(kind: PushTransportKind): PushTransport | undefined {
    return this.transports[kind];
  }

  async send(input: PushMessageInput): Promise<PushMessageResult> {
    if (!this.validation.ok) {
      throw pushUnavailable('push', this.validation.reason || 'PUSH_PROVIDER_NOT_CONFIGURED', {
        missingEnv: this.validation.missingEnv,
      });
    }
    const kind = transportKindFor(input);
    const transport = this.transports[kind];
    if (!transport) {
      throw new ServiceUnavailableException({
        code: 'PROVIDER_NOT_CONFIGURED',
        provider: `push:${kind}`,
        reason: `PUSH_TRANSPORT_NOT_CONFIGURED:${kind}`,
        message: `Push transport "${kind}" is not configured in DELIVERY_PUSH_PROVIDER=${clean(this.name).replace(/^live-push-/, '')}`,
      });
    }
    const priority = input.data?.priority as 'normal' | 'high' | 'critical' | undefined;
    const result = await transport.send({
      token: input.endpoint,
      title: input.title,
      body: input.body,
      event: input.event,
      notificationId: input.notificationId,
      eventSeq: input.eventSeq,
      priority,
      sound:
        input.data?.sound === 'true' ||
        input.data?.sound === 'critical' ||
        input.data?.sound === 'default',
      dataOnly: input.data?.pushDataOnly === 'true' || input.data?.pushDataOnly === '1',
      data: input.data,
    });
    return {
      delivered: result.delivered,
      provider: result.provider,
      messageId: result.messageId,
      devMode: false,
      invalidToken: result.invalidToken,
      transport: result.transport,
    };
  }
}

export function createLivePushProvider(
  selectedProvider: string,
  env: NodeJS.ProcessEnv = process.env,
  options: LivePushOptions = {},
): PushProvider {
  return new LivePushProvider(selectedProvider, env, options);
}
