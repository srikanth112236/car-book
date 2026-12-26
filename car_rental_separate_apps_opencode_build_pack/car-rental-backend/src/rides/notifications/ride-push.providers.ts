import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  FirebasePushProvider,
  type FirebasePushPriority,
} from '../../push/firebase-push.provider';

export interface RidePushMessagePayload {
  token: string;
  platform: 'android' | 'ios';
  notificationId: string;
  eventSeq: number;
  type: string;
  rideId: string;
  tier: string;
  channel: string;
  popup: string;
  title: string;
  body: string;
  deepLink: string;
  collapseKey: string;
  expiresAt: string;
  ttlSec: number;
  ongoing: string;
  silentUpdate?: boolean;
  iosInterruptionLevel: 'active' | 'time-sensitive';
}

export interface RidePushSendResult {
  ok: boolean;
  messageId?: string;
  errorCode?: string;
  invalidToken?: boolean;
  retryable?: boolean;
  skipped?: boolean;
}

const INVALID_FCM_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
  'UNREGISTERED',
  'INVALID_ARGUMENT',
  'SENDER_ID_MISMATCH',
]);

/**
 * Ride lifecycle push adapter (B0-2) — now a thin compatibility wrapper over
 * the shared `FirebasePushProvider` FCM v1 transport (Phase 1). Keeps the
 * original `RidePushMessagePayload`/`isEnabled` contract used by
 * `RidePushDispatcherService` and its tests while there is only one FCM v1
 * implementation for every mobile push.
 */
@Injectable()
export class RidePushProvider {
  private readonly logger = new Logger(RidePushProvider.name);
  private readonly firebase: FirebasePushProvider;

  constructor(@Optional() firebase?: FirebasePushProvider) {
    this.firebase = firebase ?? new FirebasePushProvider();
  }

  isEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return this.firebase.isEnabled(env);
  }

  async send(payload: RidePushMessagePayload): Promise<RidePushSendResult> {
    if (!this.isEnabled()) {
      return { ok: false, skipped: true, errorCode: 'PUSH_DISABLED' };
    }
    const priority: FirebasePushPriority = payload.silentUpdate
      ? 'silent'
      : payload.tier === 'T4' || payload.tier === 'T3'
        ? 'high'
        : 'normal';
    const data: Record<string, unknown> = {
      v: '1',
      type: payload.type,
      rideId: payload.rideId,
      tier: payload.tier,
      channel: payload.channel,
      popup: payload.popup,
      deepLink: payload.deepLink,
      collapseKey: payload.collapseKey,
      expiresAt: payload.expiresAt,
      ongoing: payload.ongoing,
      ...(payload.silentUpdate ? { silentUpdate: '1' } : {}),
    };
    try {
      // Legacy test doubles may return the old firebase-admin error codes.
      const result = await this.firebase.sendToDevice({
        token: payload.token,
        platform: payload.platform,
        notificationId: payload.notificationId,
        event: payload.type,
        eventSeq: payload.eventSeq,
        title: payload.title,
        body: payload.body,
        deepLink: payload.deepLink,
        data,
        priority,
        silentUpdate: payload.silentUpdate,
        ttlSec: payload.ttlSec,
        collapseKey: payload.collapseKey,
        interruptionLevel: payload.iosInterruptionLevel,
      });
      if (!result.ok && result.errorCode) {
        // Keep legacy aliases recognised by older callers/specs.
        const invalidToken =
          result.invalidToken === true || INVALID_FCM_CODES.has(result.errorCode);
        return {
          ok: false,
          ...(result.errorCode ? { errorCode: result.errorCode } : {}),
          invalidToken,
          retryable: result.retryable === true,
          ...(result.skipped ? { skipped: true } : {}),
        };
      }
      return {
        ok: result.ok,
        ...(result.messageId ? { messageId: result.messageId } : {}),
        ...(result.errorCode ? { errorCode: result.errorCode } : {}),
        ...(result.invalidToken ? { invalidToken: true } : {}),
        ...(result.retryable ? { retryable: true } : {}),
        ...(result.skipped ? { skipped: true } : {}),
      };
    } catch (err: any) {
      this.logger.warn(`Ride push send failed: ${err?.message || err}`);
      return { ok: false, errorCode: 'SEND_ERROR', retryable: true };
    }
  }
}
