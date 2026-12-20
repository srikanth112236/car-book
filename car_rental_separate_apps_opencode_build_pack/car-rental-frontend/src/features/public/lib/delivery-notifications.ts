export type DeliveryPushPriority = 'normal' | 'high' | 'critical';

export interface DeliveryPushPayload {
  notificationId: string;
  event: string;
  eventSeq: number;
  title: string;
  body?: string;
  deepLink?: string;
  priority: DeliveryPushPriority;
  pushDataOnly: boolean;
  sound: boolean;
  expiresAt?: string;
  data?: Record<string, any>;
}

export type DeliveryPushDropReason = 'duplicate' | 'stale_seq' | 'expired' | 'invalid';

export type DeliveryPushGateResult =
  | { accepted: true; payload: DeliveryPushPayload }
  | { accepted: false; reason: DeliveryPushDropReason; notificationId?: string };

export interface DeliveryPushGateStats {
  accepted: number;
  dropped: number;
  byReason: Record<DeliveryPushDropReason, number>;
}

export interface DeliveryPushGateOptions {
  now?: () => number;
  maxSeenIds?: number;
}

function asRecord(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : null;
}

function readField(source: Record<string, any>, data: Record<string, any>, key: string): any {
  if (source[key] !== undefined && source[key] !== null) return source[key];
  return data[key];
}

function readSequence(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
}

function readBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
  return false;
}

function readPriority(value: unknown): DeliveryPushPriority {
  const raw = String(value ?? '').trim().toLowerCase();
  return raw === 'high' || raw === 'critical' ? raw : 'normal';
}

/**
 * Normalizes a delivery push payload from the service worker or realtime
 * bridge. Every notification must carry `notificationId` + `event` + an
 * integer `eventSeq`; otherwise it is dropped as invalid.
 */
export function normalizeDeliveryPushPayload(raw: unknown): DeliveryPushPayload | null {
  const outer = asRecord(raw);
  if (!outer) return null;
  const source = asRecord(outer.payload) ?? outer;
  const data = asRecord(source.data) ?? {};
  const notificationId = String(readField(source, data, 'notificationId') ?? '').trim();
  const event = String(readField(source, data, 'event') ?? '').trim();
  const eventSeq = readSequence(readField(source, data, 'eventSeq'));
  if (!notificationId || notificationId.length > 240) return null;
  if (!event || event.length > 160) return null;
  if (eventSeq === null) return null;

  const titleRaw = String(readField(source, data, 'title') ?? '').trim();
  const title = (titleRaw || event.replace(/[._]/g, ' ')).slice(0, 200);
  const bodyRaw = readField(source, data, 'body');
  const body = bodyRaw !== undefined && bodyRaw !== null ? String(bodyRaw).slice(0, 2000) : undefined;
  const deepLinkRaw = readField(source, data, 'deepLink');
  const deepLink = deepLinkRaw ? String(deepLinkRaw).slice(0, 500) : undefined;
  const expiresRaw = readField(source, data, 'expiresAt');
  let expiresAt: string | undefined;
  if (expiresRaw) {
    const parsed = expiresRaw instanceof Date ? expiresRaw : new Date(String(expiresRaw));
    if (Number.isFinite(parsed.getTime())) expiresAt = parsed.toISOString();
  }
  const pushDataOnly = readBoolean(readField(source, data, 'pushDataOnly'));
  const sound = readBoolean(readField(source, data, 'sound'));

  return {
    notificationId,
    event,
    eventSeq,
    title,
    ...(body ? { body } : {}),
    ...(deepLink ? { deepLink } : {}),
    priority: readPriority(readField(source, data, 'priority')),
    pushDataOnly,
    sound,
    ...(expiresAt ? { expiresAt } : {}),
    ...(Object.keys(data).length ? { data: { ...data } } : {}),
  };
}

const EMPTY_REASON_COUNTS = (): Record<DeliveryPushDropReason, number> => ({
  duplicate: 0,
  stale_seq: 0,
  expired: 0,
  invalid: 0,
});

/**
 * Client-side notification gate (Chunk 4.5, Plan 8.5):
 * - drops duplicate `notificationId`s even if the same push is delivered twice;
 * - drops stale/out-of-order `eventSeq` per scope (e.g. "Rider on the way"
 *   arriving after "Completed");
 * - drops expired critical notifications/offers at `expiresAt`.
 */
export class DeliveryNotificationGate {
  private readonly now: () => number;
  private readonly maxSeenIds: number;
  private readonly lastSeq = new Map<string, number>();
  private readonly seenIds = new Set<string>();
  private readonly seenOrder: string[] = [];
  private stats: DeliveryPushGateStats = { accepted: 0, dropped: 0, byReason: EMPTY_REASON_COUNTS() };

  constructor(options: DeliveryPushGateOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.maxSeenIds = Math.max(10, options.maxSeenIds ?? 500);
  }

  accept(raw: unknown, scope = 'default'): DeliveryPushGateResult {
    const payload = normalizeDeliveryPushPayload(raw);
    if (!payload) return this.drop('invalid');
    if (this.seenIds.has(payload.notificationId)) {
      return this.drop('duplicate', payload.notificationId);
    }
    const key = scope || 'default';
    const lastSeq = this.lastSeq.get(key);
    if (lastSeq !== undefined && payload.eventSeq <= lastSeq) {
      return this.drop('stale_seq', payload.notificationId);
    }
    if (payload.expiresAt && Date.parse(payload.expiresAt) <= this.now()) {
      return this.drop('expired', payload.notificationId);
    }
    this.rememberId(payload.notificationId);
    this.lastSeq.set(key, payload.eventSeq);
    this.stats.accepted += 1;
    return { accepted: true, payload };
  }

  lastSequence(scope = 'default'): number | undefined {
    return this.lastSeq.get(scope);
  }

  snapshot(): DeliveryPushGateStats {
    return {
      accepted: this.stats.accepted,
      dropped: this.stats.dropped,
      byReason: { ...this.stats.byReason },
    };
  }

  reset(): void {
    this.lastSeq.clear();
    this.seenIds.clear();
    this.seenOrder.length = 0;
    this.stats = { accepted: 0, dropped: 0, byReason: EMPTY_REASON_COUNTS() };
  }

  private rememberId(notificationId: string): void {
    this.seenIds.add(notificationId);
    this.seenOrder.push(notificationId);
    while (this.seenOrder.length > this.maxSeenIds) {
      const oldest = this.seenOrder.shift();
      if (oldest) this.seenIds.delete(oldest);
    }
  }

  private drop(reason: DeliveryPushDropReason, notificationId?: string): DeliveryPushGateResult {
    this.stats.dropped += 1;
    this.stats.byReason[reason] += 1;
    return {
      accepted: false,
      reason,
      ...(notificationId ? { notificationId } : {}),
    };
  }
}

export interface DeliveryPushEventTargetLike {
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

export interface DeliveryPushClientOptions {
  onNotification: (payload: DeliveryPushPayload) => void;
  onDropped?: (reason: DeliveryPushDropReason, raw: unknown) => void;
  scope?: string;
  now?: () => number;
  gate?: DeliveryNotificationGate;
  windowTarget?: DeliveryPushEventTargetLike | null;
  serviceWorker?: DeliveryPushEventTargetLike | null;
}

/**
 * Browser notification client (Chunk 4.5). Bridges service-worker push
 * messages (`WH_PUSH_RECEIVED`) and same-window `wh:push-received` events
 * through the duplicate/stale/expiry gate before surfacing them to the UI.
 */
export class DeliveryPushClient {
  private readonly gate: DeliveryNotificationGate;
  private readonly scope: string;
  private readonly windowTarget: DeliveryPushEventTargetLike | null;
  private readonly serviceWorker: DeliveryPushEventTargetLike | null;
  private started = false;

  constructor(private readonly options: DeliveryPushClientOptions) {
    this.gate = options.gate ?? new DeliveryNotificationGate({ now: options.now });
    this.scope = options.scope ?? 'default';
    this.windowTarget =
      options.windowTarget !== undefined
        ? options.windowTarget
        : typeof window !== 'undefined'
          ? window
          : null;
    this.serviceWorker =
      options.serviceWorker !== undefined
        ? options.serviceWorker
        : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
          ? (navigator.serviceWorker as unknown as DeliveryPushEventTargetLike)
          : null;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.windowTarget?.addEventListener('message', this.onWindowMessage);
    this.windowTarget?.addEventListener('wh:push-received', this.onCustomPushEvent);
    this.serviceWorker?.addEventListener('message', this.onServiceWorkerMessage);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.windowTarget?.removeEventListener('message', this.onWindowMessage);
    this.windowTarget?.removeEventListener('wh:push-received', this.onCustomPushEvent);
    this.serviceWorker?.removeEventListener('message', this.onServiceWorkerMessage);
  }

  handle(raw: unknown): DeliveryPushGateResult {
    const result = this.gate.accept(raw, this.scope);
    if (result.accepted) {
      this.options.onNotification(result.payload);
    } else {
      this.options.onDropped?.(result.reason, raw);
    }
    return result;
  }

  stats(): DeliveryPushGateStats {
    return this.gate.snapshot();
  }

  private readonly onWindowMessage = (event: any): void => {
    if (event?.data?.type === 'WH_PUSH_RECEIVED') this.handle(event.data.payload);
  };

  private readonly onServiceWorkerMessage = (event: any): void => {
    if (event?.data?.type === 'WH_PUSH_RECEIVED') this.handle(event.data.payload);
  };

  private readonly onCustomPushEvent = (event: any): void => {
    const detail = event && typeof event === 'object' && 'detail' in event ? event.detail : event;
    this.handle(detail);
  };
}
