import { BadRequestException } from '@nestjs/common';

/**
 * Delivery realtime foundation contracts (Chunk 4.1, Plan Section 8).
 *
 * Rooms:
 *  - job:{jobId}    customer + assigned rider + authorized admin/support
 *  - rider:{riderId} private rider room
 *  - zone:{zoneId}  ops/admin only (verified against tenant service zones)
 *
 * Event envelope: monotonic `seq` per stream (job/rider/zone) + id/type/room/
 * stream/ts/data. Gateway publishes through the Redis Pub/Sub adapter so each
 * cluster node emits locally once (no duplicate delivery to a socket).
 */

export type DeliveryRealtimeRole = 'rider' | 'customer' | 'admin' | 'support' | 'tracking';
export type DeliveryStreamType = 'job' | 'rider' | 'zone';

export interface DeliveryRealtimePrincipal {
  role: DeliveryRealtimeRole;
  companyId: string;
  userId?: string;
  riderId?: string;
  customerId?: string;
  phone?: string;
  roles?: string[];
  permissions?: string[];
  /** Restricted job-scoped guest tracking token principal (Chunk 4.2). */
  trackingJobId?: string;
  trackingTokenHash?: string;
}

export interface DeliveryRealtimeEnvelope<T = any> {
  v: 1;
  id: string;
  type: string;
  room: string;
  stream: { type: DeliveryStreamType; id: string };
  seq: number;
  ts: string;
  data: T;
}

export interface DeliveryRealtimeTiming {
  heartbeatIntervalMs: number;
  presenceTimeoutMs: number;
}

export const DELIVERY_REALTIME_NAMESPACE = 'delivery';
export const DELIVERY_REALTIME_CHANNEL = 'delivery:realtime';
export const DELIVERY_REALTIME_EVENTS = {
  ready: 'realtime:ready',
  error: 'realtime:error',
  roomJoined: 'room:joined',
  roomLeft: 'room:left',
  roomError: 'room:error',
  presenceAck: 'presence:ack',
  presenceTimeout: 'presence:timeout',
  presenceOffline: 'presence:offline',
  jobSubscribe: 'job:subscribe',
  jobUnsubscribe: 'job:unsubscribe',
  zoneSubscribe: 'zone:subscribe',
  zoneUnsubscribe: 'zone:unsubscribe',
  presenceHeartbeat: 'presence:heartbeat',
} as const;

export const ROOM_NAMES = {
  job: (jobId: string) => `job:${requireRoomId(jobId, 'jobId')}`,
  rider: (riderId: string) => `rider:${requireRoomId(riderId, 'riderId')}`,
  zone: (zoneId: string) => `zone:${requireRoomId(zoneId, 'zoneId')}`,
};

function requireRoomId(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw new BadRequestException(`${label} is required`);
  const invalid = [...id].some((ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || /\s/.test(ch);
  });
  if (id.length > 160 || invalid) {
    throw new BadRequestException(`${label} is invalid`);
  }
  return id;
}

export function jobRoom(jobId: string): string {
  return ROOM_NAMES.job(jobId);
}

export function riderRoom(riderId: string): string {
  return ROOM_NAMES.rider(riderId);
}

export function zoneRoom(zoneId: string): string {
  return ROOM_NAMES.zone(zoneId);
}

export function parseDeliveryRoom(room: unknown): { type: DeliveryStreamType; id: string } | null {
  const value = typeof room === 'string' ? room.trim() : '';
  if (!value) return null;
  for (const type of ['job', 'rider', 'zone'] as const) {
    const prefix = `${type}:`;
    if (value.startsWith(prefix)) {
      const id = value.slice(prefix.length).trim();
      if (!id || id.length > 160) return null;
      return { type, id };
    }
  }
  return null;
}

export const DELIVERY_REALTIME_DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
export const DELIVERY_REALTIME_MIN_HEARTBEAT_INTERVAL_MS = 1_000;
export const DELIVERY_REALTIME_MAX_HEARTBEAT_INTERVAL_MS = 60_000;
export const DELIVERY_REALTIME_DEFAULT_PRESENCE_TIMEOUT_MS = 45_000;
export const DELIVERY_REALTIME_MIN_PRESENCE_TIMEOUT_MS = 5_000;
export const DELIVERY_REALTIME_MAX_PRESENCE_TIMEOUT_MS = 300_000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function intEnv(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveDeliveryRealtimeTiming(
  env: NodeJS.ProcessEnv = process.env,
): DeliveryRealtimeTiming {
  const heartbeatIntervalMs = clamp(
    intEnv(
      env,
      'DELIVERY_REALTIME_HEARTBEAT_INTERVAL_MS',
      DELIVERY_REALTIME_DEFAULT_HEARTBEAT_INTERVAL_MS,
    ),
    DELIVERY_REALTIME_MIN_HEARTBEAT_INTERVAL_MS,
    DELIVERY_REALTIME_MAX_HEARTBEAT_INTERVAL_MS,
  );
  const rawTimeout = intEnv(
    env,
    'DELIVERY_REALTIME_PRESENCE_TIMEOUT_MS',
    DELIVERY_REALTIME_DEFAULT_PRESENCE_TIMEOUT_MS,
  );
  const presenceTimeoutMs = clamp(
    Math.max(rawTimeout, heartbeatIntervalMs + 1_000),
    DELIVERY_REALTIME_MIN_PRESENCE_TIMEOUT_MS,
    DELIVERY_REALTIME_MAX_PRESENCE_TIMEOUT_MS,
  );
  return { heartbeatIntervalMs, presenceTimeoutMs };
}

const OPS_ROLES = new Set([
  'admin',
  'tenant_admin',
  'superadmin',
  'super_admin',
  'staff',
  'dispatcher',
  'dispatch',
  'manager',
  'operations',
  'ops',
  'delivery_ops',
  'delivery_admin',
]);
const SUPPORT_ROLES = new Set(['support', 'support_engineer', 'support_agent', 'csr']);

function normalizeRoleList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim().toLowerCase()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value.trim().toLowerCase()];
  return [];
}

function last10Phone(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '').slice(-10);
}

/**
 * Normalize verified JWT claims into a delivery realtime principal. Rider/customer
 * principals are deliberately separate from staff ops principals; unknown or
 * under-scoped tokens are rejected.
 */
export function normalizeDeliveryRealtimePrincipal(claims: Record<string, any>): DeliveryRealtimePrincipal {
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) {
    throw new Error('AUTH_INVALID: claims missing');
  }
  const companyId = String(claims.companyId || '').trim();
  if (!companyId) throw new Error('AUTH_INVALID: companyId missing');

  const roleRaw = String(claims.role || claims.userType || '').trim().toLowerCase();
  const roles = normalizeRoleList(claims.roles);
  const ifMissing = (list: string[]) => (list.length ? list : roleRaw ? [roleRaw] : []);
  const allRoles = [...new Set([...(roleRaw ? [roleRaw] : []), ...roles])];
  const kind = String(claims.kind || claims.tokenType || claims.type || '').trim().toLowerCase();
  const permissions = Array.isArray(claims.permissions)
    ? claims.permissions.map((p: any) => String(p ?? '').trim()).filter(Boolean)
    : [];
  const riderId = String(claims.riderId || claims.deliveryRiderId || '').trim();
  const customerId = String(claims.customerId || '').trim();
  const userId = String(claims.sub || claims.userId || claims.id || '').trim();
  const phone = String(claims.phone || '').trim();
  const explicitRider =
    kind === 'rider' ||
    kind === 'delivery_rider' ||
    roleRaw === 'rider' ||
    roleRaw === 'delivery_rider' ||
    roles.includes('rider') ||
    roles.includes('delivery_rider');
  const explicitCustomer =
    kind === 'customer' ||
    roleRaw === 'customer' ||
    roleRaw === 'user' ||
    roles.includes('customer');
  const explicitSupport = SUPPORT_ROLES.has(roleRaw) || roles.some((r) => SUPPORT_ROLES.has(r));
  const explicitOps =
    allRoles.some((r) => OPS_ROLES.has(r)) ||
    kind === 'admin' ||
    kind === 'support' ||
    permissions.includes('*') ||
    permissions.includes('delivery.ops') ||
    permissions.includes('delivery.admin') ||
    permissions.includes('settings.manage');

  if (explicitRider) {
    if (!riderId) throw new Error('AUTH_INVALID: riderId missing');
    return {
      role: 'rider',
      companyId,
      riderId,
      ...(userId ? { userId } : {}),
      ...(phone ? { phone } : {}),
      roles: ifMissing(allRoles),
      ...(permissions.length ? { permissions } : {}),
    };
  }
  if (explicitCustomer) {
    if (!customerId && !userId && !phone) {
      throw new Error('AUTH_INVALID: customer identity missing');
    }
    return {
      role: 'customer',
      companyId,
      ...(customerId ? { customerId } : {}),
      ...(userId ? { userId } : {}),
      ...(phone ? { phone } : {}),
      roles: ifMissing(allRoles),
    };
  }
  if (explicitSupport) {
    return {
      role: 'support',
      companyId,
      ...(userId ? { userId } : {}),
      roles: ifMissing(allRoles),
      permissions,
    };
  }
  if (explicitOps) {
    return {
      role: 'admin',
      companyId,
      ...(userId ? { userId } : {}),
      roles: ifMissing(allRoles),
      permissions,
    };
  }
  throw new Error(`AUTH_INVALID: role '${roleRaw || 'unknown'}' is not permitted on delivery realtime`);
}

export function isOpsPrincipal(principal: DeliveryRealtimePrincipal | null | undefined): boolean {
  return principal?.role === 'admin' || principal?.role === 'support';
}

export function parseDeliveryRealtimeCursor(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new BadRequestException('lastSeq must be a non-negative integer');
  }
  return parsed;
}

export function canSubscribeToJob(
  principal: DeliveryRealtimePrincipal | null | undefined,
  job: Record<string, any> | null | undefined,
  activeAssignmentRiderId?: string | null,
): boolean {
  if (!principal || !job) return false;
  if (String(job.companyId ?? '') !== principal.companyId) return false;
  if (principal.role === 'tracking') {
    if (!principal.trackingJobId || String(job.jobId ?? '') !== String(principal.trackingJobId)) {
      return false;
    }
    const tracking = job.tracking ?? {};
    if (tracking.revokedAt) return false;
    const storedHash = String(tracking.tokenHash ?? '');
    if (storedHash && storedHash !== String(principal.trackingTokenHash ?? '')) return false;
    return Boolean(storedHash && principal.trackingTokenHash);
  }
  if (isOpsPrincipal(principal)) return true;
  if (principal.role === 'rider') {
    const assigned = String(job.assignment?.riderId ?? activeAssignmentRiderId ?? '');
    return Boolean(principal.riderId && assigned && principal.riderId === assigned);
  }
  if (principal.role === 'customer') {
    if (principal.customerId && String(job.customerId ?? '') === principal.customerId) return true;
    if (
      principal.userId &&
      (String(job.customerUserId ?? '') === principal.userId ||
        String(job.customerId ?? '') === principal.userId)
    ) {
      return true;
    }
    const a = last10Phone(principal.phone);
    const b = last10Phone(job.customerContact?.phone);
    return Boolean(a && b && a === b);
  }
  return false;
}

export function canSubscribeToZone(principal: DeliveryRealtimePrincipal | null | undefined): boolean {
  return isOpsPrincipal(principal);
}
