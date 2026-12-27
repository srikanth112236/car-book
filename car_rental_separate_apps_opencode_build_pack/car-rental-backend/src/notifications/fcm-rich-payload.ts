import {
  DEFAULT_RICH_PUSH_COLOR,
  resolveRichPushForPlatform,
  sanitizeRichPushHtml,
  validateRichPushConfig,
  type PushPlatform,
  type RichPushConfig,
  type RichPushResolvedPayload,
} from '../../../wheelhouse-shared/notifications/rich-push';

export interface BuildFcmRichPayloadInput {
  eventKey: string;
  title: string;
  body: string;
  deepLink?: string;
  platform?: PushPlatform;
  pushConfig?: unknown;
  /** Client capability reported on device token registration (e.g. 'notifee_v2'). */
  clientPushEngine?: string;
  /** Extra string data fields to include (e.g. rideId, parcelId, otp). */
  meta?: Record<string, string | number | boolean | undefined | null>;
  /** Override kill switch for unit tests; defaults to process.env.PUSH_RICH_ENABLED === 'true'. */
  richEnabled?: boolean;
}

export interface BuiltFcmMessage {
  skipped: boolean;
  reason?: string;
  mode: 'notifee_v2' | 'legacy_v1';
  notification?: {
    title: string;
    body: string;
  };
  data: Record<string, string>;
  android: {
    priority: 'HIGH' | 'NORMAL';
    ttl: string;
    collapseKey?: string;
    notification?: {
      color: string;
      channelId: string;
      sound?: string;
      imageUrl?: string;
    };
  };
  apns?: {
    headers: Record<string, string>;
    payload: {
      aps: {
        'mutable-content': 1;
        category: string;
        'interruption-level': 'active' | 'time-sensitive' | 'critical';
        sound?: string;
      };
    };
  };
}

function buildApnsPayload(
  eventKey: string,
  effective: { channelId?: string; style?: string; sound?: string },
  androidPriority: 'HIGH' | 'NORMAL',
): NonNullable<BuiltFcmMessage['apns']> {
  const interruptionLevel: 'active' | 'time-sensitive' =
    effective.style === 'fullscreen' || androidPriority === 'HIGH'
      ? 'time-sensitive'
      : 'active';
  return {
    headers: {
      'apns-priority': androidPriority === 'HIGH' ? '10' : '5',
    },
    payload: {
      aps: {
        'mutable-content': 1,
        category: effective.channelId || eventKey,
        'interruption-level': interruptionLevel,
        ...(effective.sound ? { sound: effective.sound } : { sound: 'default' }),
      },
    },
  };
}

function toStringMap(
  meta?: Record<string, string | number | boolean | undefined | null>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!meta) return out;
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined || v === null) continue;
    out[k] = String(v).slice(0, 500);
  }
  return out;
}

export function isRichPushFlagEnabled(override?: boolean): boolean {
  if (typeof override === 'boolean') return override;
  const raw = String(process.env.PUSH_RICH_ENABLED ?? 'false').trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

export function buildFcmRichMessage(input: BuildFcmRichPayloadInput): BuiltFcmMessage {
  const platform: PushPlatform = input.platform ?? 'android';
  let config: RichPushConfig | undefined;

  if (input.pushConfig !== undefined && input.pushConfig !== null) {
    const validated = validateRichPushConfig(input.pushConfig);
    if (validated.ok && validated.value) {
      config = validated.value;
    }
  }

  const { enabled, effective } = resolveRichPushForPlatform(config, platform);
  if (!enabled) {
    return {
      skipped: true,
      reason: `platform_disabled:${platform}`,
      mode: 'legacy_v1',
      data: {},
      android: { priority: 'NORMAL', ttl: '3600s' },
    };
  }

  const meta = toStringMap(input.meta);
  const useNotifee =
    isRichPushFlagEnabled(input.richEnabled) &&
    effective.templateVersion === 2 &&
    input.clientPushEngine === 'notifee_v2';

  const ttlSeconds = effective.ttlSeconds ?? 3600;
  const androidPriority: 'HIGH' | 'NORMAL' =
    effective.priority === 'high' || effective.style === 'fullscreen' ? 'HIGH' : 'NORMAL';

  if (useNotifee) {
    const richPayload: RichPushResolvedPayload = {
      eventKey: input.eventKey,
      title: input.title,
      body: input.body,
      style: effective.style,
      color: effective.color || DEFAULT_RICH_PUSH_COLOR,
      channelId: effective.channelId,
      priority: effective.priority,
      ...(effective.sound ? { sound: effective.sound } : {}),
      ...(effective.imageUrl ? { imageUrl: effective.imageUrl } : {}),
      ...(effective.largeIconUrl ? { largeIconUrl: effective.largeIconUrl } : {}),
      ...(effective.htmlBody ? { htmlBody: sanitizeRichPushHtml(effective.htmlBody) } : {}),
      ...(effective.inboxLines ? { inboxLines: effective.inboxLines } : {}),
      ...(effective.progress ? { progress: effective.progress } : {}),
      actions: effective.actions ?? [],
      ...(input.deepLink ? { deepLink: input.deepLink } : {}),
      ...(effective.collapseKey ? { collapseKey: effective.collapseKey } : {}),
      ...(Object.keys(meta).length > 0 ? { meta } : {}),
    };

    return {
      skipped: false,
      mode: 'notifee_v2',
      // Data-only so Notifee renders the exact UI without Android double-displaying
      data: {
        ...meta,
        eventKey: input.eventKey,
        pushEngine: 'notifee_v2',
        title: input.title,
        body: input.body,
        ...(input.deepLink ? { deepLink: input.deepLink } : {}),
        richPayload: JSON.stringify(richPayload),
      },
      android: {
        priority: androidPriority,
        ttl: `${ttlSeconds}s`,
        ...(effective.collapseKey ? { collapseKey: effective.collapseKey } : {}),
      },
      apns: buildApnsPayload(input.eventKey, effective, androidPriority),
    };
  }

  // Legacy v1 fallback (works on v1.0.0 devices or when kill switch is off)
  // Keep Android data-only so foreground handlers do not trigger a duplicate OS banner.
  return {
    skipped: false,
    mode: 'legacy_v1',
    data: {
      ...meta,
      eventKey: input.eventKey,
      pushEngine: 'legacy_v1',
      title: input.title,
      body: input.body,
      priority: effective.priority,
      actions: JSON.stringify(effective.actions ?? []),
      ...(effective.color ? { color: effective.color } : { color: DEFAULT_RICH_PUSH_COLOR }),
      channelId: effective.channelId,
      ...(effective.sound ? { sound: effective.sound } : {}),
      ...(effective.imageUrl ? { imageUrl: effective.imageUrl } : {}),
      ...(input.deepLink ? { deepLink: input.deepLink } : {}),
    },
    android: {
      priority: androidPriority,
      ttl: `${ttlSeconds}s`,
      ...(effective.collapseKey ? { collapseKey: effective.collapseKey } : {}),
    },
    apns: buildApnsPayload(input.eventKey, effective, androidPriority),
  };
}
