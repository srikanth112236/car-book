import { BadRequestException } from '@nestjs/common';
import {
  captainRoom,
  customerRoom,
  isRideRewardsRealtimeEvent,
  rideRoom,
  toRideRealtimeEnvelope,
  type RideRealtimeEnvelope,
} from './rides-realtime.types';

/**
 * Local Rides Phase 8.3 realtime scale rules (pure, deterministic).
 *
 * Gateway pods subscribe to per-ride and per-zone Redis Pub/Sub channels and
 * only emit to local sockets. Persisted `ride.events` remain the authoritative
 * sequence/resume log: Pub/Sub is the low-latency fan-out signal, while the
 * existing snapshot/event polling and public SSE/events endpoints remain the
 * fallback when Redis or Pub/Sub is unavailable.
 */
export const RIDE_REALTIME_PUBSUB_DEFAULTS = {
  enabled: true,
  fallbackPollIntervalMs: 5_000,
  minFallbackPollIntervalMs: 1_000,
  maxFallbackPollIntervalMs: 60_000,
} as const;

export interface RidesRealtimePubSubPolicy {
  enabled: boolean;
  fallbackPollIntervalMs: number;
}

function parseBool(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return fallback;
}

function parseClampedInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export function resolveRidesRealtimePubSubPolicy(
  env: NodeJS.ProcessEnv = process.env,
): RidesRealtimePubSubPolicy {
  return {
    enabled: parseBool(
      env?.RIDES_REALTIME_PUBSUB_ENABLED,
      RIDE_REALTIME_PUBSUB_DEFAULTS.enabled,
    ),
    fallbackPollIntervalMs: parseClampedInt(
      env?.RIDES_REALTIME_FALLBACK_POLL_MS,
      RIDE_REALTIME_PUBSUB_DEFAULTS.fallbackPollIntervalMs,
      RIDE_REALTIME_PUBSUB_DEFAULTS.minFallbackPollIntervalMs,
      RIDE_REALTIME_PUBSUB_DEFAULTS.maxFallbackPollIntervalMs,
    ),
  };
}

function channelPart(value: unknown, label: string): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) throw new BadRequestException(`${label} is required`);
  const invalid = [...raw].some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || /\s/.test(ch);
  });
  if (raw.length > 160 || invalid) throw new BadRequestException(`${label} is invalid`);
  return encodeURIComponent(raw);
}

/** Redis Pub/Sub channel dedicated to one tenant-scoped ride. */
export function rideRealtimeChannel(companyId: string, rideId: string): string {
  return `rides:rt:ride:${channelPart(companyId, 'companyId')}:${channelPart(rideId, 'rideId')}`;
}

/** Redis Pub/Sub channel dedicated to one tenant-scoped ride zone. */
export function zoneRealtimeChannel(companyId: string, zoneId: string): string {
  return `rides:rt:zone:${channelPart(companyId, 'companyId')}:${channelPart(zoneId, 'zoneId')}`;
}

/** Redis Pub/Sub channel dedicated to one captain subject (rewards hints). */
export function captainRealtimeChannel(companyId: string, riderId: string): string {
  return `rides:rt:captain:${channelPart(companyId, 'companyId')}:${channelPart(riderId, 'riderId')}`;
}

/** Redis Pub/Sub channel dedicated to one customer subject (savings hints). */
export function customerRealtimeChannel(companyId: string, customerId: string): string {
  return `rides:rt:customer:${channelPart(companyId, 'companyId')}:${channelPart(customerId, 'customerId')}`;
}

export function subjectRealtimeChannel(
  role: 'captain' | 'customer',
  companyId: string,
  subjectId: string,
): string {
  return role === 'captain'
    ? captainRealtimeChannel(companyId, subjectId)
    : customerRealtimeChannel(companyId, subjectId);
}

export function subjectRealtimeRoom(role: 'captain' | 'customer', subjectId: string): string {
  return role === 'captain' ? captainRoom(subjectId) : customerRoom(subjectId);
}

export function rideZoneRoom(zoneIdInput: string): string {
  const zoneId = typeof zoneIdInput === 'string' ? zoneIdInput.trim() : '';
  if (!zoneId) throw new BadRequestException('zoneId is required');
  const invalid = [...zoneId].some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || /\s/.test(ch);
  });
  if (zoneId.length > 160 || invalid) throw new BadRequestException('zoneId is invalid');
  return `zone:${zoneId}`;
}

export function parseRideZoneRoom(room: unknown): { type: 'zone'; id: string } | null {
  const value = typeof room === 'string' ? room.trim() : '';
  if (!value.startsWith('zone:')) return null;
  const id = value.slice('zone:'.length).trim();
  if (!id || id.length > 160) return null;
  return { type: 'zone', id };
}

export interface RideRealtimeEventInput {
  seq?: number | string;
  type?: string;
  data?: Record<string, any>;
  sentAt?: string | Date;
}

export interface RideRealtimeRideMessage {
  v: 1;
  kind: 'ride_event';
  companyId: string;
  rideId: string;
  zoneId?: string;
  city?: string;
  room: string;
  channel: string;
  envelope: RideRealtimeEnvelope;
}

export interface RideRealtimeZoneMessage {
  v: 1;
  kind: 'zone_ride_event';
  companyId: string;
  zoneId: string;
  room: string;
  channel: string;
  rideId: string;
  envelope: RideRealtimeEnvelope;
}

export interface RideRealtimeSubjectMessage {
  v: 1;
  kind: 'subject_event';
  companyId: string;
  role: 'captain' | 'customer';
  subjectId: string;
  room: string;
  channel: string;
  event: string;
  data: Record<string, any>;
  ts: string;
}

export type RidesRealtimePubSubMessage =
  | RideRealtimeRideMessage
  | RideRealtimeZoneMessage
  | RideRealtimeSubjectMessage;

function cleanOptional(value: unknown, max = 160): string | undefined {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return undefined;
  return raw.slice(0, max);
}

export function buildRideRealtimeRideMessage(input: {
  companyId: string;
  rideId: string;
  zoneId?: string;
  city?: string;
  event: RideRealtimeEventInput;
}): RideRealtimeRideMessage | null {
  const companyId = cleanOptional(input?.companyId, 160);
  const rideId = cleanOptional(input?.rideId, 160);
  if (!companyId || !rideId) return null;
  const envelope = toRideRealtimeEnvelope(rideId, input?.event ?? {});
  if (!envelope) return null;
  let channel: string;
  try {
    channel = rideRealtimeChannel(companyId, rideId);
  } catch {
    return null;
  }
  const zoneId = cleanOptional(input?.zoneId, 160);
  const city = cleanOptional(input?.city, 120);
  return {
    v: 1,
    kind: 'ride_event',
    companyId,
    rideId,
    ...(zoneId ? { zoneId } : {}),
    ...(city ? { city } : {}),
    room: rideRoom(rideId),
    channel,
    envelope,
  };
}

export function buildRideRealtimeZoneMessage(input: {
  companyId: string;
  zoneId: string;
  event: RideRealtimeEventInput;
  rideId: string;
}): RideRealtimeZoneMessage | null {
  const companyId = cleanOptional(input?.companyId, 160);
  const zoneId = cleanOptional(input?.zoneId, 160);
  const rideId = cleanOptional(input?.rideId, 160);
  if (!companyId || !zoneId || !rideId) return null;
  const envelope = toRideRealtimeEnvelope(rideId, input?.event ?? {});
  if (!envelope) return null;
  let channel: string;
  let room: string;
  try {
    channel = zoneRealtimeChannel(companyId, zoneId);
    room = rideZoneRoom(zoneId);
  } catch {
    return null;
  }
  return {
    v: 1,
    kind: 'zone_ride_event',
    companyId,
    zoneId,
    room,
    channel,
    rideId,
    envelope,
  };
}

function normalizeEnvelope(raw: any): RideRealtimeEnvelope | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.v !== 1) return null;
  const rideId = typeof raw.rideId === 'string' ? raw.rideId.trim() : '';
  if (!rideId) return null;
  const envelope = toRideRealtimeEnvelope(rideId, {
    seq: raw.seq,
    type: raw.type,
    data: raw.data,
    sentAt: raw.ts,
  });
  if (!envelope) return null;
  if (raw.room !== envelope.room) return null;
  if (raw.stream?.type !== 'ride' || String(raw.stream?.id ?? '') !== rideId) return null;
  if (typeof raw.id === 'string' && raw.id && raw.id !== envelope.id) return null;
  return envelope;
}

export function parseRideRealtimeRideMessage(raw: unknown): RideRealtimeRideMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, any>;
  if (value.v !== 1 || value.kind !== 'ride_event') return null;
  const companyId = typeof value.companyId === 'string' ? value.companyId.trim() : '';
  const rideId = typeof value.rideId === 'string' ? value.rideId.trim() : '';
  if (!companyId || !rideId) return null;
  let expectedChannel: string;
  let expectedRoom: string;
  try {
    expectedChannel = rideRealtimeChannel(companyId, rideId);
    expectedRoom = rideRoom(rideId);
  } catch {
    return null;
  }
  if (value.channel !== expectedChannel || value.room !== expectedRoom) return null;
  const envelope = normalizeEnvelope(value.envelope);
  if (!envelope || envelope.rideId !== rideId) return null;
  const zoneId = cleanOptional(value.zoneId, 160);
  const city = cleanOptional(value.city, 120);
  return {
    v: 1,
    kind: 'ride_event',
    companyId,
    rideId,
    ...(zoneId ? { zoneId } : {}),
    ...(city ? { city } : {}),
    room: expectedRoom,
    channel: expectedChannel,
    envelope,
  };
}

export function parseRideRealtimeZoneMessage(raw: unknown): RideRealtimeZoneMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, any>;
  if (value.v !== 1 || value.kind !== 'zone_ride_event') return null;
  const companyId = typeof value.companyId === 'string' ? value.companyId.trim() : '';
  const zoneId = typeof value.zoneId === 'string' ? value.zoneId.trim() : '';
  const rideId = typeof value.rideId === 'string' ? value.rideId.trim() : '';
  if (!companyId || !zoneId || !rideId) return null;
  let expectedChannel: string;
  let expectedRoom: string;
  try {
    expectedChannel = zoneRealtimeChannel(companyId, zoneId);
    expectedRoom = rideZoneRoom(zoneId);
  } catch {
    return null;
  }
  if (value.channel !== expectedChannel || value.room !== expectedRoom) return null;
  const envelope = normalizeEnvelope(value.envelope);
  if (!envelope || envelope.rideId !== rideId) return null;
  return {
    v: 1,
    kind: 'zone_ride_event',
    companyId,
    zoneId,
    room: expectedRoom,
    channel: expectedChannel,
    rideId,
    envelope,
  };
}

export function buildRideRealtimeSubjectMessage(input: {
  companyId: string;
  role: 'captain' | 'customer';
  subjectId: string;
  event: string;
  data?: Record<string, any>;
  now?: Date;
}): RideRealtimeSubjectMessage | null {
  const companyId = cleanOptional(input?.companyId, 160);
  const subjectId = cleanOptional(input?.subjectId, 160);
  const role = input?.role === 'captain' || input?.role === 'customer' ? input.role : null;
  const event = cleanOptional(input?.event, 120);
  if (!companyId || !subjectId || !role || !event) return null;
  if (!isRideRewardsRealtimeEvent(event)) return null;
  let channel: string;
  let room: string;
  try {
    channel = subjectRealtimeChannel(role, companyId, subjectId);
    room = subjectRealtimeRoom(role, subjectId);
  } catch {
    return null;
  }
  const now = input?.now instanceof Date && Number.isFinite(input.now.getTime())
    ? input.now
    : new Date();
  return {
    v: 1,
    kind: 'subject_event',
    companyId,
    role,
    subjectId,
    room,
    channel,
    event,
    data:
      input?.data && typeof input.data === 'object' && !Array.isArray(input.data)
        ? { ...input.data }
        : {},
    ts: now.toISOString(),
  };
}

export function parseRideRealtimeSubjectMessage(raw: unknown): RideRealtimeSubjectMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, any>;
  if (value.v !== 1 || value.kind !== 'subject_event') return null;
  const companyId = typeof value.companyId === 'string' ? value.companyId.trim() : '';
  const subjectId = typeof value.subjectId === 'string' ? value.subjectId.trim() : '';
  const role = value.role === 'captain' || value.role === 'customer' ? value.role : null;
  const event = typeof value.event === 'string' ? value.event.trim() : '';
  if (!companyId || !subjectId || !role || !isRideRewardsRealtimeEvent(event)) return null;
  let expectedChannel: string;
  let expectedRoom: string;
  try {
    expectedChannel = subjectRealtimeChannel(role, companyId, subjectId);
    expectedRoom = subjectRealtimeRoom(role, subjectId);
  } catch {
    return null;
  }
  if (value.channel !== expectedChannel || value.room !== expectedRoom) return null;
  const ts =
    typeof value.ts === 'string' && Number.isFinite(new Date(value.ts).getTime())
      ? new Date(value.ts).toISOString()
      : new Date().toISOString();
  return {
    v: 1,
    kind: 'subject_event',
    companyId,
    role,
    subjectId,
    room: expectedRoom,
    channel: expectedChannel,
    event,
    data:
      value.data && typeof value.data === 'object' && !Array.isArray(value.data)
        ? { ...value.data }
        : {},
    ts,
  };
}

export function parseRidesRealtimePubSubMessage(
  raw: unknown,
): RidesRealtimePubSubMessage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const kind = (raw as any).kind;
  if (kind === 'ride_event') return parseRideRealtimeRideMessage(raw);
  if (kind === 'zone_ride_event') return parseRideRealtimeZoneMessage(raw);
  if (kind === 'subject_event') return parseRideRealtimeSubjectMessage(raw);
  return null;
}
