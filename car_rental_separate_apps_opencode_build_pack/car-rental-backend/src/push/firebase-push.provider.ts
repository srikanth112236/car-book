import { Inject, Injectable, Logger, Optional } from '@nestjs/common';

/**
 * Shared Firebase Cloud Messaging (FCM v1) provider — Phase 1 single mobile
 * push transport.
 *
 * Both mobile apps register Firebase registration tokens (via
 * `@react-native-firebase/messaging`) into `pushdevices`; this provider sends
 * FCM HTTP v1 messages through `firebase-admin` for **every** mobile push
 * (ride lifecycle, rewards, engagement, critical alerts).
 *
 * - Android messages are strictly **data-only** (no `notification` block) so
 *   the app's background handler builds the local notification and system
 *   duplicates are impossible.
 * - iOS messages carry `notification` (unless `silentUpdate`) plus APNs
 *   headers (`apns-priority`, `apns-collapse-id`, `interruption-level`).
 * - Credentials come from `FCM_SERVICE_ACCOUNT_JSON` or
 *   `GOOGLE_APPLICATION_CREDENTIALS` (+ optional `FCM_PROJECT_ID`). Missing
 *   credentials fail closed with `{ skipped: true, errorCode:
 *   'PROVIDER_UNAVAILABLE' }` — never throw into business flows.
 * - Permanent token errors mark `invalidToken: true` so callers prune the
 *   device row.
 */

export type FirebasePushPriority = 'silent' | 'normal' | 'high' | 'critical';

export interface FirebasePushDeviceMessage {
  token: string;
  platform: 'android' | 'ios';
  notificationId: string;
  event: string;
  eventSeq?: number;
  title: string;
  body?: string;
  deepLink?: string;
  data?: Record<string, unknown>;
  priority?: FirebasePushPriority;
  /** Android data-only / iOS content-available background update. */
  silentUpdate?: boolean;
  ttlSec?: number;
  collapseKey?: string;
  interruptionLevel?: 'active' | 'time-sensitive' | 'passive' | 'critical';
}

export interface FirebasePushSendResult {
  ok: boolean;
  messageId?: string;
  errorCode?: string;
  invalidToken?: boolean;
  skipped?: boolean;
  retryable?: boolean;
}

export interface FirebasePushProviderOptions {
  /** Test/ops seam: replaces the firebase-admin send call. */
  sendImpl?: (message: Record<string, any>) => Promise<string>;
  env?: NodeJS.ProcessEnv;
}

const INVALID_FCM_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
  'messaging/invalid-argument',
  'UNREGISTERED',
  'InvalidArgument',
  'SENDER_ID_MISMATCH',
]);

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function stringData(data: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined || value === null) continue;
    const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (!text) continue;
    const maxLen = key === 'richPayload' ? 3000 : 500;
    out[String(key).slice(0, 60)] = text.slice(0, maxLen);
  }
  return out;
}

@Injectable()
export class FirebasePushProvider {
  private readonly logger = new Logger(FirebasePushProvider.name);
  private firebaseApp: any = null;
  private initAttempted = false;
  private readonly sendImpl?: (message: Record<string, any>) => Promise<string>;
  private readonly envOverride?: NodeJS.ProcessEnv;

  constructor(@Optional() @Inject('FIREBASE_PUSH_OPTIONS') options?: FirebasePushProviderOptions) {
    this.sendImpl = options?.sendImpl;
    this.envOverride = options?.env;
  }

  /** Feature flag for the rides notification stack (`RIDES_PUSH_ENABLED`). */
  isEnabled(env: NodeJS.ProcessEnv = this.env ?? process.env): boolean {
    return clean(env?.RIDES_PUSH_ENABLED).toLowerCase() === 'true';
  }

  private get env(): NodeJS.ProcessEnv {
    return this.envOverride ?? process.env;
  }

  /** True when FCM v1 credentials appear to be configured. */
  isConfigured(env: NodeJS.ProcessEnv = this.env): boolean {
    if (this.sendImpl) return true;
    return Boolean(clean(env?.FCM_SERVICE_ACCOUNT_JSON) || clean(env?.GOOGLE_APPLICATION_CREDENTIALS));
  }

  private ensureFirebaseApp(): any | null {
    if (this.firebaseApp) return this.firebaseApp;
    if (this.initAttempted) return null;
    this.initAttempted = true;
    const env = this.env;
    const jsonRaw = clean(env?.FCM_SERVICE_ACCOUNT_JSON);
    const projectId = clean(env?.FCM_PROJECT_ID);
    if (!jsonRaw && !clean(env?.GOOGLE_APPLICATION_CREDENTIALS)) {
      this.logger.warn('FCM credentials missing; mobile push running in fail-closed skip mode');
      return null;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');
      const existing = getApps();
      if (existing.length > 0) {
        this.firebaseApp = existing[0];
        return this.firebaseApp;
      }
      const credential = jsonRaw ? cert(JSON.parse(jsonRaw)) : applicationDefault();
      this.firebaseApp = initializeApp({
        credential,
        ...(projectId ? { projectId } : {}),
      });
      return this.firebaseApp;
    } catch (err: any) {
      this.logger.error(`Failed to initialize firebase-admin: ${err?.message || err}`);
      return null;
    }
  }

  private async acquireSender(): Promise<((message: Record<string, any>) => Promise<string>) | null> {
    if (this.sendImpl) return this.sendImpl;
    const app = this.ensureFirebaseApp();
    if (!app) return null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { getMessaging } = require('firebase-admin/messaging');
      const messaging = getMessaging(app);
      return (message: Record<string, any>) => messaging.send(message);
    } catch (err: any) {
      this.logger.error(`Failed to load firebase messaging: ${err?.message || err}`);
      return null;
    }
  }

  /** Build the platform-specific FCM v1 message (pure, testable). */
  buildMessage(payload: FirebasePushDeviceMessage): Record<string, any> {
    const priority: FirebasePushPriority = payload.priority ?? 'normal';
    const silentUpdate = payload.silentUpdate === true || priority === 'silent';
    const ttlSec = Math.min(86_400, Math.max(30, Math.trunc(Number(payload.ttlSec) || 3600)));
    const data: Record<string, string> = {
      v: '1',
      notificationId: payload.notificationId,
      event: payload.event,
      type: payload.event,
      title: payload.title,
      ...(payload.body ? { body: payload.body } : {}),
      ...(payload.deepLink ? { deepLink: payload.deepLink } : {}),
      ...(payload.eventSeq !== undefined ? { eventSeq: String(payload.eventSeq) } : {}),
      ...stringData(payload.data),
      ...(silentUpdate ? { silentUpdate: '1' } : {}),
    };

    if (payload.platform === 'android') {
      return {
        token: payload.token,
        data,
        android: {
          priority: priority === 'high' || priority === 'critical' ? 'high' : 'normal',
          ttl: ttlSec * 1000,
          ...(payload.collapseKey ? { collapseKey: payload.collapseKey } : {}),
        },
      };
    }

    const interruption =
      payload.interruptionLevel ??
      (priority === 'critical' || priority === 'high' ? 'time-sensitive' : 'active');
    return {
      token: payload.token,
      ...(silentUpdate ? {} : { notification: { title: payload.title, body: payload.body ?? '' } }),
      data,
      apns: {
        headers: {
          'apns-priority': silentUpdate ? '5' : '10',
          ...(payload.collapseKey ? { 'apns-collapse-id': payload.collapseKey } : {}),
        },
        payload: {
          aps: {
            ...(silentUpdate
              ? { 'content-available': 1 }
              : {
                  sound: 'default',
                  'interruption-level': interruption,
                  'thread-id': `kwiqdo_${payload.event}`,
                }),
          },
        },
      },
    };
  }

  /** Send one FCM v1 message; never throws. */
  async sendToDevice(payload: FirebasePushDeviceMessage): Promise<FirebasePushSendResult> {
    const token = clean(payload?.token);
    if (!token) {
      return { ok: false, errorCode: 'EMPTY_TOKEN', invalidToken: true };
    }
    const sender = await this.acquireSender();
    if (!sender) {
      return { ok: false, skipped: true, errorCode: 'PROVIDER_UNAVAILABLE' };
    }
    try {
      const message = this.buildMessage({ ...payload, token });
      const messageId = await sender(message);
      return { ok: true, ...(messageId ? { messageId: String(messageId) } : {}) };
    } catch (err: any) {
      const code = clean(err?.code || err?.errorInfo?.code || 'SEND_ERROR') || 'SEND_ERROR';
      const invalidToken = INVALID_FCM_CODES.has(code);
      const retryable = !invalidToken && !code.includes('invalid-argument');
      return { ok: false, errorCode: code, invalidToken, retryable };
    }
  }
}
