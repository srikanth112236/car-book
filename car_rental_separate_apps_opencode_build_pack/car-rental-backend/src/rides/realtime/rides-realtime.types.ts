import { BadRequestException } from '@nestjs/common';

/**
 * Local Rides realtime WebSocket contracts (Phase 7.4).
 *
 * Namespace: /rides
 * Rooms: ride:{rideId} (customer, assigned rider, ops/admin, token-scoped share tracking)
 * Events are replayed from persisted `ride.events` (monotonic `seq`) so a
 * reconnecting client resumes missed events on any gateway instance without a
 * separate in-memory buffer. P8.3 adds Redis Pub/Sub channel fan-out at scale.
 */
export type RideRealtimeRole = 'rider' | 'customer' | 'admin' | 'support' | 'tracking';

export interface RideRealtimePrincipal {
  role: RideRealtimeRole;
  companyId: string;
  userId?: string;
  riderId?: string;
  customerId?: string;
  phone?: string;
  roles?: string[];
  permissions?: string[];
  trackingRideId?: string;
  trackingTokenHash?: string;
}

export interface RideRealtimeEnvelope<T = any> {
  v: 1;
  id: string;
  type: string;
  rideId: string;
  room: string;
  stream: { type: 'ride'; id: string };
  seq: number;
  ts: string;
  data: T;
}

export interface RidesRealtimeTiming {
  pollIntervalMs: number;
}

export const RIDE_REALTIME_NAMESPACE = 'rides';
export const RIDE_REALTIME_DEFAULT_POLL_INTERVAL_MS = 1_000;
export const RIDE_REALTIME_MIN_POLL_INTERVAL_MS = 250;
export const RIDE_REALTIME_MAX_POLL_INTERVAL_MS = 10_000;
export const RIDE_REALTIME_REPLAY_LIMIT = 500;
export const RIDE_REALTIME_MAX_SUBSCRIPTIONS_PER_SOCKET = 5;

export const RIDE_REALTIME_EVENTS = {
  ready: 'realtime:ready',
  error: 'realtime:error',
  roomJoined: 'room:joined',
  roomLeft: 'room:left',
  roomError: 'room:error',
  rideEvent: 'ride:event',
  rideSubscribe: 'ride:subscribe',
  rideUnsubscribe: 'ride:unsubscribe',
  ridePing: 'ride:ping',
  ridePong: 'ride:pong',
  zoneSubscribe: 'zone:subscribe',
  zoneUnsubscribe: 'zone:unsubscribe',
  zoneEvent: 'zone:event',
  subjectSubscribe: 'subject:subscribe',
  subjectUnsubscribe: 'subject:unsubscribe',
  realtimeAck: 'realtime:ack',
} as const;

/** Reward/realtime hint events (hints only; REST snapshot remains authoritative). */
export const RIDE_REWARDS_REALTIME_EVENTS = [
  'milestone.progress',
  'milestone.unlocked',
  'commission.slab_changed',
  'commission.free_day_activated',
  'savings.progress',
  'savings.unlocked',
  'savings.cashback_applied',
  'savings.discount_applied',
  'inbox.updated',
] as const;
export type RideRewardsRealtimeEvent = (typeof RIDE_REWARDS_REALTIME_EVENTS)[number];

export function isRideRewardsRealtimeEvent(value: unknown): value is RideRewardsRealtimeEvent {
  return (RIDE_REWARDS_REALTIME_EVENTS as readonly string[]).includes(String(value ?? '').trim());
}

function requireRoomId(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw new BadRequestException(`${label} is required`);
  const invalid = [...id].some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || /\s/.test(ch);
  });
  if (id.length > 160 || invalid) throw new BadRequestException(`${label} is invalid`);
  return id;
}

export function rideRoom(rideId: string): string {
  return `ride:${requireRoomId(rideId, 'rideId')}`;
}

/** Authenticated subject room for a captain (rider token subject). */
export function captainRoom(riderId: string): string {
  return `captain:${requireRoomId(riderId, 'riderId')}`;
}

/** Authenticated subject room for a customer (customer token subject). */
export function customerRoom(customerId: string): string {
  return `customer:${requireRoomId(customerId, 'customerId')}`;
}

export function parseRideSubjectRoom(
  room: unknown,
): { type: 'captain' | 'customer'; id: string } | null {
  const value = typeof room === 'string' ? room.trim() : '';
  if (value.startsWith('captain:')) {
    const id = value.slice('captain:'.length).trim();
    if (!id || id.length > 160) return null;
    return { type: 'captain', id };
  }
  if (value.startsWith('customer:')) {
    const id = value.slice('customer:'.length).trim();
    if (!id || id.length > 160) return null;
    return { type: 'customer', id };
  }
  return null;
}

export function parseRideRealtimeRoom(room: unknown): { type: 'ride'; id: string } | null {
  const value = typeof room === 'string' ? room.trim() : '';
  if (!value.startsWith('ride:')) return null;
  const id = value.slice('ride:'.length).trim();
  if (!id || id.length > 160) return null;
  return { type: 'ride', id };
}

export function parseRidesRealtimeCursor(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new BadRequestException('lastSeq must be a non-negative integer');
  }
  return parsed;
}

function intEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export function resolveRidesRealtimeTiming(
  env: NodeJS.ProcessEnv = process.env,
): RidesRealtimeTiming {
  return {
    pollIntervalMs: clamp(
      intEnv(env, 'RIDES_REALTIME_POLL_INTERVAL_MS', RIDE_REALTIME_DEFAULT_POLL_INTERVAL_MS),
      RIDE_REALTIME_MIN_POLL_INTERVAL_MS,
      RIDE_REALTIME_MAX_POLL_INTERVAL_MS,
    ),
  };
}

/**
 * Build the public realtime envelope for a persisted `ride.events` row.
 * Only sanitized event type/seq/ts/data are exposed; OTP hashes, lease tokens
 * and raw GPS/evidence never live in `ride.events` rows.
 */
export function toRideRealtimeEnvelope(
  rideIdInput: string,
  event: { seq?: number | string; type?: string; data?: Record<string, any>; sentAt?: string | Date },
): RideRealtimeEnvelope | null {
  const rideId = requireRoomId(rideIdInput, 'rideId');
  const seq = Number(event?.seq);
  if (!Number.isFinite(seq) || seq < 1 || !Number.isInteger(seq)) return null;
  const sentAt = event?.sentAt instanceof Date ? event.sentAt : new Date(String(event?.sentAt ?? ''));
  const ts = Number.isFinite(sentAt.getTime()) ? sentAt.toISOString() : new Date().toISOString();
  return {
    v: 1,
    id: `rre_${rideId}_${seq}`,
    type: String(event?.type || 'ride.state_changed').slice(0, 120),
    rideId,
    room: rideRoom(rideId),
    stream: { type: 'ride', id: rideId },
    seq,
    ts,
    data: event?.data && typeof event.data === 'object' && !Array.isArray(event.data) ? { ...event.data } : {},
  };
}
