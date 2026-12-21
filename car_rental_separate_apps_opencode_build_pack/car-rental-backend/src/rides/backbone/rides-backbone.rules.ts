/**
 * Local Rides Phase 8.2 queue/stream backbone rules (pure, deterministic).
 *
 * Design:
 * - The persisted ride outbox (`rides.events`) is relayed into Redis Streams
 *   partitioned by `city:zoneId` partition keys.
 * - Delayed work (offer expiry, waiting ticks, ride expiry, stream retries)
 *   lives in per-partition Redis sorted sets scored by due timestamp; workers
 *   promote due jobs into the partition stream.
 * - Streams use a consumer group, explicit ack/delete, bounded MAXLEN and a
 *   per-partition DLQ stream. Retryable failures are re-scheduled with
 *   exponential backoff; permanent errors or exhausted attempts move to DLQ.
 * - API and worker deployments share the same codebase but are selected by
 *   `RIDES_WORKER_ROLE` (`api` default in production, `all` in local/test,
 *   `worker` for a dedicated worker deployment created without an HTTP server).
 */
export const RIDE_BACKBONE_DEFAULTS = {
  enabled: true,
  workerEnabled: true,
  outboxLookbackMs: 300_000,
  minOutboxLookbackMs: 10_000,
  maxOutboxLookbackMs: 3_600_000,
  outboxBatchRides: 200,
  minOutboxBatchRides: 1,
  maxOutboxBatchRides: 1_000,
  outboxEventsPerRide: 50,
  minOutboxEventsPerRide: 1,
  maxOutboxEventsPerRide: 500,
  dedupeTtlSec: 3_600,
  minDedupeTtlSec: 60,
  maxDedupeTtlSec: 86_400,
  streamMaxLen: 10_000,
  minStreamMaxLen: 100,
  maxStreamMaxLen: 1_000_000,
  dlqMaxLen: 10_000,
  minDlqMaxLen: 100,
  maxDlqMaxLen: 1_000_000,
  retryMaxAttempts: 5,
  minRetryMaxAttempts: 1,
  maxRetryMaxAttempts: 20,
  retryBaseMs: 2_000,
  minRetryBaseMs: 100,
  maxRetryBaseMs: 60_000,
  retryMaxMs: 300_000,
  minRetryMaxMs: 1_000,
  maxRetryMaxMs: 3_600_000,
  drainBatch: 50,
  minDrainBatch: 1,
  maxDrainBatch: 500,
  delayedBatch: 100,
  minDelayedBatch: 1,
  maxDelayedBatch: 1_000,
  delayedRetentionSec: 3_600,
  minDelayedRetentionSec: 60,
  maxDelayedRetentionSec: 86_400,
  waitingTickMs: 60_000,
  minWaitingTickMs: 1_000,
  maxWaitingTickMs: 3_600_000,
  workerPollIntervalMs: 1_000,
  minWorkerPollIntervalMs: 250,
  maxWorkerPollIntervalMs: 60_000,
  waitTimeMs: 2_000,
  minWaitTimeMs: 0,
  maxWaitTimeMs: 30_000,
  maxEventPayloadChars: 4_000,
} as const;

export type RidesWorkerRole = 'api' | 'worker' | 'all';

export interface RidesBackbonePolicy {
  enabled: boolean;
  workerEnabled: boolean;
  outboxLookbackMs: number;
  outboxBatchRides: number;
  outboxEventsPerRide: number;
  dedupeTtlSec: number;
  streamMaxLen: number;
  dlqMaxLen: number;
  retryMaxAttempts: number;
  retryBaseMs: number;
  retryMaxMs: number;
  drainBatch: number;
  delayedBatch: number;
  delayedRetentionSec: number;
  waitingTickMs: number;
  workerPollIntervalMs: number;
  waitTimeMs: number;
  maxEventPayloadChars: number;
  consumerGroup: string;
  consumerName: string;
}

export interface RidesWorkerMode {
  role: RidesWorkerRole;
  runWorkers: boolean;
  runApi: boolean;
  apiProducerEnabled: boolean;
  runInlineLifecycleTicker: boolean;
}

function parseBool(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return fallback;
}

function parseNumberInRange(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

function cleanToken(raw: unknown, fallback: string, maxLen = 80): string {
  const value = String(raw ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_.:-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (value || fallback).slice(0, maxLen);
}

export function resolveRidesWorkerMode(
  env: NodeJS.ProcessEnv = process.env,
): RidesWorkerMode {
  const rawRole = String(env?.RIDES_WORKER_ROLE ?? '').trim().toLowerCase();
  const isProd = String(env?.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const role: RidesWorkerRole =
    rawRole === 'api' || rawRole === 'worker' || rawRole === 'all'
      ? rawRole
      : isProd
        ? 'api'
        : 'all';
  const workerEnabled = parseBool(env?.RIDES_BACKBONE_WORKER_ENABLED, true);
  const runWorkers = workerEnabled && (role === 'worker' || role === 'all');
  return {
    role,
    runWorkers,
    runApi: role !== 'worker',
    apiProducerEnabled: role !== 'worker' && parseBool(env?.RIDES_API_PRODUCER_ENABLED, true),
    runInlineLifecycleTicker:
      runWorkers && parseBool(env?.RIDE_LIFECYCLE_TICKER_ENABLED, true),
  };
}

export function resolveRidesBackbonePolicy(
  env: NodeJS.ProcessEnv = process.env,
): RidesBackbonePolicy {
  const consumerGroup = cleanToken(
    env?.RIDES_BACKBONE_CONSUMER_GROUP,
    'rides-workers',
    64,
  );
  const consumerName = cleanToken(
    env?.RIDES_BACKBONE_CONSUMER,
    `${process.pid || 'worker'}-${Math.random().toString(36).slice(2, 8)}`,
    80,
  );
  return {
    enabled: parseBool(env?.RIDES_BACKBONE_ENABLED, RIDE_BACKBONE_DEFAULTS.enabled),
    workerEnabled: parseBool(
      env?.RIDES_BACKBONE_WORKER_ENABLED,
      RIDE_BACKBONE_DEFAULTS.workerEnabled,
    ),
    outboxLookbackMs: parseNumberInRange(
      env?.RIDES_BACKBONE_OUTBOX_LOOKBACK_MS,
      RIDE_BACKBONE_DEFAULTS.outboxLookbackMs,
      RIDE_BACKBONE_DEFAULTS.minOutboxLookbackMs,
      RIDE_BACKBONE_DEFAULTS.maxOutboxLookbackMs,
    ),
    outboxBatchRides: parseNumberInRange(
      env?.RIDES_BACKBONE_OUTBOX_BATCH_RIDES,
      RIDE_BACKBONE_DEFAULTS.outboxBatchRides,
      RIDE_BACKBONE_DEFAULTS.minOutboxBatchRides,
      RIDE_BACKBONE_DEFAULTS.maxOutboxBatchRides,
    ),
    outboxEventsPerRide: parseNumberInRange(
      env?.RIDES_BACKBONE_OUTBOX_EVENTS_PER_RIDE,
      RIDE_BACKBONE_DEFAULTS.outboxEventsPerRide,
      RIDE_BACKBONE_DEFAULTS.minOutboxEventsPerRide,
      RIDE_BACKBONE_DEFAULTS.maxOutboxEventsPerRide,
    ),
    dedupeTtlSec: parseNumberInRange(
      env?.RIDES_BACKBONE_DEDUPE_TTL_SEC,
      RIDE_BACKBONE_DEFAULTS.dedupeTtlSec,
      RIDE_BACKBONE_DEFAULTS.minDedupeTtlSec,
      RIDE_BACKBONE_DEFAULTS.maxDedupeTtlSec,
    ),
    streamMaxLen: parseNumberInRange(
      env?.RIDES_BACKBONE_STREAM_MAXLEN,
      RIDE_BACKBONE_DEFAULTS.streamMaxLen,
      RIDE_BACKBONE_DEFAULTS.minStreamMaxLen,
      RIDE_BACKBONE_DEFAULTS.maxStreamMaxLen,
    ),
    dlqMaxLen: parseNumberInRange(
      env?.RIDES_BACKBONE_DLQ_MAXLEN,
      RIDE_BACKBONE_DEFAULTS.dlqMaxLen,
      RIDE_BACKBONE_DEFAULTS.minDlqMaxLen,
      RIDE_BACKBONE_DEFAULTS.maxDlqMaxLen,
    ),
    retryMaxAttempts: parseNumberInRange(
      env?.RIDES_BACKBONE_MAX_ATTEMPTS,
      RIDE_BACKBONE_DEFAULTS.retryMaxAttempts,
      RIDE_BACKBONE_DEFAULTS.minRetryMaxAttempts,
      RIDE_BACKBONE_DEFAULTS.maxRetryMaxAttempts,
    ),
    retryBaseMs: parseNumberInRange(
      env?.RIDES_BACKBONE_RETRY_BASE_MS,
      RIDE_BACKBONE_DEFAULTS.retryBaseMs,
      RIDE_BACKBONE_DEFAULTS.minRetryBaseMs,
      RIDE_BACKBONE_DEFAULTS.maxRetryBaseMs,
    ),
    retryMaxMs: parseNumberInRange(
      env?.RIDES_BACKBONE_RETRY_MAX_MS,
      RIDE_BACKBONE_DEFAULTS.retryMaxMs,
      RIDE_BACKBONE_DEFAULTS.minRetryMaxMs,
      RIDE_BACKBONE_DEFAULTS.maxRetryMaxMs,
    ),
    drainBatch: parseNumberInRange(
      env?.RIDES_BACKBONE_DRAIN_BATCH,
      RIDE_BACKBONE_DEFAULTS.drainBatch,
      RIDE_BACKBONE_DEFAULTS.minDrainBatch,
      RIDE_BACKBONE_DEFAULTS.maxDrainBatch,
    ),
    delayedBatch: parseNumberInRange(
      env?.RIDES_BACKBONE_DELAYED_BATCH,
      RIDE_BACKBONE_DEFAULTS.delayedBatch,
      RIDE_BACKBONE_DEFAULTS.minDelayedBatch,
      RIDE_BACKBONE_DEFAULTS.maxDelayedBatch,
    ),
    delayedRetentionSec: parseNumberInRange(
      env?.RIDES_BACKBONE_DELAYED_RETENTION_SEC,
      RIDE_BACKBONE_DEFAULTS.delayedRetentionSec,
      RIDE_BACKBONE_DEFAULTS.minDelayedRetentionSec,
      RIDE_BACKBONE_DEFAULTS.maxDelayedRetentionSec,
    ),
    waitingTickMs: parseNumberInRange(
      env?.RIDES_BACKBONE_WAITING_TICK_MS,
      RIDE_BACKBONE_DEFAULTS.waitingTickMs,
      RIDE_BACKBONE_DEFAULTS.minWaitingTickMs,
      RIDE_BACKBONE_DEFAULTS.maxWaitingTickMs,
    ),
    workerPollIntervalMs: parseNumberInRange(
      env?.RIDES_BACKBONE_WORKER_POLL_MS,
      RIDE_BACKBONE_DEFAULTS.workerPollIntervalMs,
      RIDE_BACKBONE_DEFAULTS.minWorkerPollIntervalMs,
      RIDE_BACKBONE_DEFAULTS.maxWorkerPollIntervalMs,
    ),
    waitTimeMs: parseNumberInRange(
      env?.RIDES_BACKBONE_XREADGROUP_BLOCK_MS,
      RIDE_BACKBONE_DEFAULTS.waitTimeMs,
      RIDE_BACKBONE_DEFAULTS.minWaitTimeMs,
      RIDE_BACKBONE_DEFAULTS.maxWaitTimeMs,
    ),
    maxEventPayloadChars: RIDE_BACKBONE_DEFAULTS.maxEventPayloadChars,
    consumerGroup,
    consumerName,
  };
}

export function normalizeRideBackbonePartitionPart(
  raw: unknown,
  fallback: string,
  maxLen = 48,
): string {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (value || fallback).slice(0, maxLen);
}

/** Partition by city + zone; unknown city/zone are explicitly labelled, never invented. */
export function resolveRideBackbonePartition(input: {
  zoneId?: string | null;
  city?: string | null;
  cityNormalized?: string | null;
  zoneSnapshot?: Record<string, any> | null;
}): string {
  const snapshot =
    input?.zoneSnapshot && typeof input.zoneSnapshot === 'object' ? input.zoneSnapshot : {};
  const city = normalizeRideBackbonePartitionPart(
    input?.city ?? input?.cityNormalized ?? snapshot.city ?? snapshot.cityNormalized,
    'unknown-city',
    32,
  );
  const zone = normalizeRideBackbonePartitionPart(
    input?.zoneId ?? snapshot.zoneId,
    'unknown-zone',
    48,
  );
  return `${city}:${zone}`;
}

export function resolveRideBackbonePartitionForRide(ride: any): string {
  if (!ride || typeof ride !== 'object') return resolveRideBackbonePartition({});
  const snapshot =
    ride.dispatch?.zoneSnapshot && typeof ride.dispatch.zoneSnapshot === 'object'
      ? ride.dispatch.zoneSnapshot
      : {};
  return resolveRideBackbonePartition({
    zoneId: ride.zoneId ?? snapshot.zoneId,
    city:
      snapshot.city ??
      snapshot.cityNormalized ??
      ride.city ??
      ride.cityNormalized ??
      ride.pickup?.city ??
      ride.pickup?.cityNormalized,
    zoneSnapshot: snapshot,
  });
}

export const RIDE_BACKBONE_KEYS = {
  prefix: 'rides:backbone',
  stream(partition: string): string {
    return `rides:backbone:stream:${partition}`;
  },
  dlq(partition: string): string {
    return `rides:backbone:dlq:${partition}`;
  },
  delayed(partition: string): string {
    return `rides:backbone:delayed:${partition}`;
  },
  partitions(): string {
    return 'rides:backbone:partitions';
  },
  delayedPartitions(): string {
    return 'rides:backbone:delayed:partitions';
  },
  dedupe(eventId: string): string {
    return `rides:backbone:outbox:seen:${encodeURIComponent(eventId)}`;
  },
} as const;

export const RIDE_BACKBONE_JOB_TYPES = [
  'offer_expiry',
  'waiting_tick',
  'ride_expiry',
  'stream_retry',
] as const;
export type RideBackboneJobType = (typeof RIDE_BACKBONE_JOB_TYPES)[number];

export const RIDE_BACKBONE_EVENT_KINDS = ['ride_event', 'delayed_job', 'stream_retry'] as const;
export type RideBackboneEventKind = (typeof RIDE_BACKBONE_EVENT_KINDS)[number];

export const RIDE_BACKBONE_JOB_KINDS = ['delayed_job', 'stream_retry'] as const;
export type RideBackboneJobKind = (typeof RIDE_BACKBONE_JOB_KINDS)[number];

export interface RideOutboxRecord {
  eventId: string;
  type: string;
  companyId: string;
  rideId: string;
  zoneId: string;
  city: string;
  partition: string;
  seq: number | null;
  sentAt: string;
  payload: string;
}

export function buildRideOutboxRecord(
  ride: any,
  event: any,
  index = 0,
  options: { now?: Date; maxPayloadChars?: number } = {},
): RideOutboxRecord | null {
  if (!ride || typeof ride !== 'object' || !event || typeof event !== 'object') return null;
  const rideId = String(ride.rideId ?? '').trim();
  const companyId = String(ride.companyId ?? '').trim();
  if (!rideId || !companyId) return null;
  const rawSeq = Number(event.seq);
  const seq = Number.isFinite(rawSeq) ? Math.trunc(rawSeq) : null;
  const type = String(event.type ?? '').trim() || 'ride.event';
  const eventId = `${rideId}:${seq !== null ? seq : `i${index}`}`;
  const snapshot =
    ride.dispatch?.zoneSnapshot && typeof ride.dispatch.zoneSnapshot === 'object'
      ? ride.dispatch.zoneSnapshot
      : {};
  const partition = resolveRideBackbonePartitionForRide(ride);
  const zoneId = String(ride.zoneId ?? snapshot.zoneId ?? 'unknown-zone');
  const city = String(snapshot.city ?? snapshot.cityNormalized ?? ride.city ?? 'unknown-city');
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const sentAtRaw = event.sentAt ? new Date(String(event.sentAt)) : now;
  const sentAt = Number.isFinite(sentAtRaw.getTime()) ? sentAtRaw.toISOString() : now.toISOString();
  let payload = '';
  try {
    payload = JSON.stringify(event.data ?? {});
  } catch {
    payload = '{}';
  }
  const maxChars = options.maxPayloadChars ?? RIDE_BACKBONE_DEFAULTS.maxEventPayloadChars;
  if (payload.length > maxChars) payload = payload.slice(0, Math.max(0, maxChars - 1)) + '…';
  return { eventId, type, companyId, rideId, zoneId, city, partition, seq, sentAt, payload };
}

export interface RideBackboneDelayedJob {
  jobId: string;
  kind: RideBackboneJobKind;
  type: RideBackboneJobType;
  partition: string;
  companyId: string;
  rideId: string;
  zoneId: string;
  city: string;
  dueAt: string;
  createdAt: string;
  attempts?: number;
  payload?: Record<string, any>;
}

export function buildOfferExpiryJob(input: {
  ride: any;
  offer: any;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): RideBackboneDelayedJob | null {
  const ride = input?.ride;
  const offer = input?.offer;
  if (!ride || !offer) return null;
  const rideId = String(ride.rideId ?? '').trim();
  const offerId = String(offer.offerId ?? '').trim();
  const companyId = String(ride.companyId ?? offer.companyId ?? '').trim();
  if (!rideId || !offerId || !companyId) return null;
  const now =
    input.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();
  const expiryRaw = offer.expiresAt ? new Date(String(offer.expiresAt)) : null;
  const dueAt =
    expiryRaw && Number.isFinite(expiryRaw.getTime())
      ? expiryRaw
      : new Date(now.getTime() + 15_000);
  const partition = resolveRideBackbonePartitionForRide(ride);
  return {
    jobId: `offer-expiry:${offerId}`,
    kind: 'delayed_job',
    type: 'offer_expiry',
    partition,
    companyId,
    rideId,
    zoneId: String(ride.zoneId ?? ride.dispatch?.zoneSnapshot?.zoneId ?? 'unknown-zone'),
    city: String(ride.dispatch?.zoneSnapshot?.city ?? ride.city ?? 'unknown-city'),
    dueAt: dueAt.toISOString(),
    createdAt: now.toISOString(),
    payload: {
      offerId,
      riderId: offer.riderId ? String(offer.riderId) : undefined,
      wave: offer.wave ?? null,
    },
  };
}

export function buildWaitingTickJob(input: {
  ride: any;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  stage?: 'pickup' | 'drop';
}): RideBackboneDelayedJob | null {
  const ride = input?.ride;
  if (!ride) return null;
  const rideId = String(ride.rideId ?? '').trim();
  const companyId = String(ride.companyId ?? '').trim();
  if (!rideId || !companyId) return null;
  const env = input.env ?? process.env;
  const policy = resolveRidesBackbonePolicy(env);
  const now =
    input.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();
  const arrivedAt = ride.arrivedPickupAt ? new Date(String(ride.arrivedPickupAt)) : now;
  const base = Number.isFinite(arrivedAt.getTime()) ? arrivedAt : now;
  const dueAt = new Date(Math.max(now.getTime(), base.getTime() + policy.waitingTickMs));
  return {
    jobId: `waiting-tick:${rideId}:${input.stage ?? 'pickup'}:${dueAt.getTime()}`,
    kind: 'delayed_job',
    type: 'waiting_tick',
    partition: resolveRideBackbonePartitionForRide(ride),
    companyId,
    rideId,
    zoneId: String(ride.zoneId ?? ride.dispatch?.zoneSnapshot?.zoneId ?? 'unknown-zone'),
    city: String(ride.dispatch?.zoneSnapshot?.city ?? ride.city ?? 'unknown-city'),
    dueAt: dueAt.toISOString(),
    createdAt: now.toISOString(),
    payload: { stage: input.stage ?? 'pickup' },
  };
}

export function buildRideExpiryJob(input: {
  ride: any;
  dueAt: Date | string;
  now?: Date;
}): RideBackboneDelayedJob | null {
  const ride = input?.ride;
  if (!ride) return null;
  const rideId = String(ride.rideId ?? '').trim();
  const companyId = String(ride.companyId ?? '').trim();
  if (!rideId || !companyId) return null;
  const dueRaw = input.dueAt instanceof Date ? input.dueAt : new Date(String(input.dueAt));
  if (!Number.isFinite(dueRaw.getTime())) return null;
  const now =
    input.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();
  return {
    jobId: `ride-expiry:${rideId}:${dueRaw.getTime()}`,
    kind: 'delayed_job',
    type: 'ride_expiry',
    partition: resolveRideBackbonePartitionForRide(ride),
    companyId,
    rideId,
    zoneId: String(ride.zoneId ?? ride.dispatch?.zoneSnapshot?.zoneId ?? 'unknown-zone'),
    city: String(ride.dispatch?.zoneSnapshot?.city ?? ride.city ?? 'unknown-city'),
    dueAt: dueRaw.toISOString(),
    createdAt: now.toISOString(),
    payload: {},
  };
}

export function serializeRideBackboneDelayedJob(job: RideBackboneDelayedJob): string {
  const boundedPayload = JSON.stringify(job.payload ?? {});
  return JSON.stringify({
    ...job,
    payload:
      boundedPayload.length <= RIDE_BACKBONE_DEFAULTS.maxEventPayloadChars
        ? job.payload ?? {}
        : { truncated: boundedPayload.slice(0, RIDE_BACKBONE_DEFAULTS.maxEventPayloadChars) },
  });
}

export function parseRideBackboneDelayedJob(raw: unknown): RideBackboneDelayedJob | null {
  let parsed: any = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const jobId = String(parsed.jobId ?? '').trim();
  const partition = String(parsed.partition ?? '').trim();
  const companyId = String(parsed.companyId ?? '').trim();
  const rideId = String(parsed.rideId ?? '').trim();
  const type = String(parsed.type ?? '').trim() as RideBackboneJobType;
  const kind = String(parsed.kind ?? 'delayed_job').trim() as RideBackboneJobKind;
  const dueAt = new Date(String(parsed.dueAt ?? ''));
  if (
    !jobId ||
    !partition ||
    !companyId ||
    !rideId ||
    !(RIDE_BACKBONE_JOB_TYPES as readonly string[]).includes(type) ||
    !(RIDE_BACKBONE_JOB_KINDS as readonly string[]).includes(kind) ||
    !Number.isFinite(dueAt.getTime())
  ) {
    return null;
  }
  return {
    jobId,
    kind,
    type,
    partition,
    companyId,
    rideId,
    zoneId: String(parsed.zoneId ?? 'unknown-zone'),
    city: String(parsed.city ?? 'unknown-city'),
    dueAt: dueAt.toISOString(),
    createdAt: new Date(String(parsed.createdAt ?? dueAt.toISOString())).toISOString(),
    ...(Number.isFinite(Number(parsed.attempts))
      ? { attempts: Math.max(0, Math.trunc(Number(parsed.attempts))) }
      : {}),
    ...(parsed.payload && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload)
      ? { payload: parsed.payload }
      : {}),
  };
}

export function encodeRideBackboneFields(input: Record<string, unknown>): string[] {
  const fields: string[] = [];
  for (const [key, value] of Object.entries(input ?? {})) {
    if (value === undefined || value === null) continue;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    fields.push(key, String(text).slice(0, RIDE_BACKBONE_DEFAULTS.maxEventPayloadChars * 4));
  }
  return fields;
}

export function decodeRideBackboneFields(fields: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (Array.isArray(fields)) {
    for (let i = 0; i + 1 < fields.length; i += 2) {
      out[String(fields[i])] = String(fields[i + 1] ?? '');
    }
    return out;
  }
  if (fields && typeof fields === 'object') {
    for (const [key, value] of Object.entries(fields as Record<string, unknown>)) {
      if (value !== undefined && value !== null) out[String(key)] = String(value);
    }
  }
  return out;
}

export function computeRideBackboneRetryDelayMs(
  attempt: number,
  policy: Pick<RidesBackbonePolicy, 'retryBaseMs' | 'retryMaxMs'>,
): number {
  const safeAttempt = Math.max(1, Math.trunc(Number(attempt) || 1));
  const base = Math.max(0, Number(policy.retryBaseMs) || 0);
  const max = Math.max(base, Number(policy.retryMaxMs) || base);
  return Math.min(max, Math.round(base * 2 ** Math.min(20, safeAttempt - 1)));
}

export interface RideBackboneErrorInfo {
  code: string;
  message: string;
  permanent: boolean;
}

const PERMANENT_BACKBONE_ERROR =
  /^(VALIDATION|INVALID_|BACKBONE_INVALID|RIDE_NOT_FOUND|RIDE_FORBIDDEN|RIDE_INVALID_TRANSITION|RIDE_OFFER_EXPIRED|RIDE_OFFER_ALREADY_TAKEN|RIDE_RIDER_ALREADY|RIDE_VEHICLE_ALREADY|BAD_|UNSUPPORTED_)/i;

export function classifyRideBackboneError(error: unknown): RideBackboneErrorInfo {
  const err: any = error;
  const response = err?.getResponse?.() ?? err?.response ?? null;
  const code = String(
    err?.code ??
      response?.code ??
      response?.reasonCode ??
      err?.reasonCode ??
      err?.name ??
      'BACKBONE_JOB_FAILED',
  )
    .trim()
    .slice(0, 120) || 'BACKBONE_JOB_FAILED';
  const message = String(
    response?.message ?? err?.message ?? error ?? 'Backbone job failed',
  )
    .trim()
    .slice(0, 800) || 'Backbone job failed';
  return {
    code,
    message,
    permanent: PERMANENT_BACKBONE_ERROR.test(code) || /invalid payload|unknown job/i.test(message),
  };
}

export function buildRideBackboneStreamEvent(input: {
  kind: RideBackboneEventKind;
  type: string;
  companyId: string;
  rideId: string;
  zoneId?: string | null;
  city?: string | null;
  partition: string;
  eventId?: string;
  attempts?: number;
  payload?: unknown;
  createdAt?: Date;
}): Record<string, string> {
  const createdAt =
    input.createdAt instanceof Date && Number.isFinite(input.createdAt.getTime())
      ? input.createdAt.toISOString()
      : new Date().toISOString();
  return {
    eventId: String(input.eventId ?? `${input.kind}:${input.rideId}:${input.type}:${createdAt}`),
    kind: String(input.kind),
    type: String(input.type),
    companyId: String(input.companyId),
    rideId: String(input.rideId),
    zoneId: String(input.zoneId ?? 'unknown-zone'),
    city: String(input.city ?? 'unknown-city'),
    partition: String(input.partition),
    attempts: String(Math.max(0, Math.trunc(Number(input.attempts ?? 0) || 0))),
    createdAt,
    payload: (() => {
      try {
        const text = JSON.stringify(input.payload ?? {});
        return text.length > RIDE_BACKBONE_DEFAULTS.maxEventPayloadChars
          ? text.slice(0, RIDE_BACKBONE_DEFAULTS.maxEventPayloadChars)
          : text;
      } catch {
        return '{}';
      }
    })(),
  };
}
