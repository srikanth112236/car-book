import { Injectable, Logger, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import { PushDevicesService } from '../../push/push-devices.service';
import { NotificationPreferencesService } from '../../push/notification-preferences.service';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';

export interface RewardsPushInput {
  companyId: string;
  event: string;
  title: string;
  body?: string;
  data?: Record<string, any>;
  deepLink?: string;
  notificationId?: string;
  /** Deterministic dedupe key for the unified inbox row + delivery logs. */
  dedupeKey?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RewardsPushResult {
  sent: number;
  failed: number;
  devices: number;
  skipped?: string;
  prunedTokens?: number;
}

function flattenData(data: Record<string, any>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined || value === null) continue;
    const text =
      typeof value === 'object' ? JSON.stringify(value) : String(value);
    if (!text) continue;
    out[String(key).slice(0, 60)] = text.slice(0, 500);
  }
  return out;
}

/**
 * Phase 5 rewards push dispatcher (T3 unlock/activation notifications).
 *
 * Uses the native push device registry (`pushdevices`, populated by both apps
 * through `POST /push/devices`) and the shared push provider abstraction
 * (dev transport locally; FCM/APNs in configured environments). Deep links:
 * `wheelhouse-captain://rewards` and `wheelhouse://rewards`.
 */
@Injectable()
export class RewardsPushService {
  private readonly logger = new Logger(RewardsPushService.name);

  constructor(
    private readonly devices: PushDevicesService,
    @Optional() private readonly providers?: DeliveryProvidersService,
    @Optional() private readonly metrics?: DeliveryMetricsService,
    @Optional() private readonly notificationPreferences?: NotificationPreferencesService,
    @Optional() private readonly dispatcher?: NotificationDispatchService,
  ) {}

  sendToCaptain(
    input: Omit<RewardsPushInput, 'companyId'> & { companyId: string; riderId: string },
  ): Promise<RewardsPushResult> {
    return this.send('captain', input.companyId, input.riderId, {
      ...input,
      deepLink: input.deepLink ?? 'wheelhouse-captain://rewards',
    });
  }

  sendToCustomer(
    input: Omit<RewardsPushInput, 'companyId'> & { companyId: string; customerId: string },
  ): Promise<RewardsPushResult> {
    return this.send('customer', input.companyId, input.customerId, {
      ...input,
      deepLink: input.deepLink ?? 'wheelhouse://rewards',
    });
  }

  /**
   * Shared direct principal dispatch for other routers (e.g. engagement
   * channel router). `skipPreferenceCheck` is only for callers that already
   * enforced their own opt-in/topic/quiet-hours/cap guard.
   */
  sendToPrincipal(
    input: RewardsPushInput & {
      companyId: string;
      audience: 'captain' | 'customer';
      principalId: string;
    },
    options: { skipPreferenceCheck?: boolean } = {},
  ): Promise<RewardsPushResult> {
    return this.send(input.audience, input.companyId, input.principalId, input, options);
  }

  private async send(
    audience: 'captain' | 'customer',
    companyIdInput: string,
    principalIdInput: string,
    input: RewardsPushInput,
    options: { skipPreferenceCheck?: boolean } = {},
  ): Promise<RewardsPushResult> {
    const companyId = String(companyIdInput ?? '').trim();
    const principalId = String(principalIdInput ?? '').trim();
    const event = String(input.event ?? '').trim();
    if (!companyId || !principalId || !event) {
      return { sent: 0, failed: 0, devices: 0, skipped: 'invalid_input' };
    }
    // Phase 1 unified pipeline: preferences + inbox row + realtime hint +
    // FCM v1 push + delivery log all run inside NotificationDispatchService.
    if (this.dispatcher) {
      const result = await this.dispatcher.dispatch({
        companyId,
        audience,
        principalId,
        event,
        title: input.title,
        body: input.body,
        deepLink: input.deepLink,
        data: input.data,
        dedupeKey: input.dedupeKey,
        notificationId: input.notificationId,
        skipPreferenceCheck: options.skipPreferenceCheck === true,
        now: input.now,
        env: input.env,
      });
      const skipped = result.skipped ?? result.push.skipped;
      this.metrics?.inc('rewards_push_total', {
        audience,
        event,
        result: result.sent > 0 ? 'sent' : skipped ? 'skipped' : 'failed',
        ...(skipped ? { reason: skipped } : {}),
      });
      return {
        sent: result.sent,
        failed: result.failed,
        devices: result.devices,
        ...(result.prunedTokens > 0 ? { prunedTokens: result.prunedTokens } : {}),
        ...(skipped ? { skipped } : {}),
      };
    }
    // Legacy direct path (kept for unit harnesses that construct the service
    // without the dispatcher; production DI always injects the dispatcher).
    // P1.4: respect per-user notification preferences + quiet hours for the
    // push channel. In-app delivery (socket/inbox) is unaffected. Engagement
    // dispatch already ran its topic/quiet/cap/mute guards so it opts out.
    if (!options.skipPreferenceCheck && this.notificationPreferences) {
      const decision = await this.notificationPreferences.evaluateDelivery({
        companyId,
        audience,
        principalId,
        event,
      });
      if (!decision.allowed) {
        this.metrics?.inc('rewards_push_total', {
          audience,
          event,
          result: 'skipped',
          reason: decision.reason ?? 'preferences',
        });
        return { sent: 0, failed: 0, devices: 0, skipped: decision.reason ?? 'preferences' };
      }
    }
    let devices: any[] = [];
    try {
      devices = await this.devices.listActiveDevices(companyId, audience, principalId);
    } catch (error: any) {
      this.logger.warn(`rewards push device lookup failed: ${error?.message || error}`);
      this.metrics?.inc('rewards_push_total', { audience, event, result: 'failed' });
      return { sent: 0, failed: 0, devices: 0, skipped: 'device_lookup_failed' };
    }
    if (!Array.isArray(devices) || devices.length === 0) {
      this.metrics?.inc('rewards_push_total', { audience, event, result: 'skipped' });
      return { sent: 0, failed: 0, devices: 0, skipped: 'no_active_device' };
    }
    const provider = this.providers?.push;
    if (!provider) {
      this.metrics?.inc('rewards_push_total', { audience, event, result: 'failed' }, devices.length);
      return { sent: 0, failed: devices.length, devices: devices.length, skipped: 'provider_unavailable' };
    }
    const notificationId =
      String(input.notificationId ?? '').trim() ||
      `rewards_${event}_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
    let sent = 0;
    let failed = 0;
    let prunedTokens = 0;
    for (const device of devices) {
      const platform = String(device?.platform ?? '').toLowerCase();
      const transport = platform === 'android' ? 'fcm' : platform === 'ios' ? 'apns' : 'webpush';
      const token = String(device?.pushToken ?? '').trim();
      if (!token) {
        failed += 1;
        continue;
      }
      const data = flattenData({
        ...(input.data ?? {}),
        event,
        type: event,
        deepLink: input.deepLink ?? '',
        notificationId,
        platform: platform || 'web',
        deviceId: String(device?.deviceId ?? ''),
      });
      try {
        const result = await provider.send({
          endpoint: token,
          title: input.title,
          body: input.body,
          event,
          notificationId,
          eventSeq: 0,
          transport,
          data,
        });
        if (result.invalidToken) {
          failed += 1;
          prunedTokens += 1;
          try {
            await this.devices.markInvalid(String(device?._id ?? ''), 'provider_invalid_token');
          } catch {
            /* prune is best-effort */
          }
          continue;
        }
        if (result.delivered) sent += 1;
        else failed += 1;
      } catch (error: any) {
        failed += 1;
        this.logger.warn(`rewards push send failed (${event}): ${error?.message || error}`);
      }
    }
    if (sent > 0) this.metrics?.inc('rewards_push_total', { audience, event, result: 'sent' }, sent);
    if (failed > 0) this.metrics?.inc('rewards_push_total', { audience, event, result: 'failed' }, failed);
    return {
      sent,
      failed,
      devices: devices.length,
      ...(prunedTokens > 0 ? { prunedTokens } : {}),
    };
  }
}
