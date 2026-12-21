/**
 * Rides offline action scopes, enqueue helpers and replay executors (Phase 7.4).
 *
 * Tokens are never persisted in queued actions: replay uses the current rider
 * or customer session only for the matching scoped queue. Scope ids are derived
 * from verified identity claims (or a stable token fingerprint fallback for
 * non-JWT test/session tokens).
 */

import { getCustomerAccessToken } from '@/lib/session-memory';
import {
  enqueueRidesOfflineAction,
  flushRidesOfflineQueue,
  isRidesOfflineNetworkError,
  type RidesOfflineAction,
  type RidesOfflineActionKind,
  type RidesOfflineFlushResult,
} from './rides-offline-queue';
import { readRiderToken } from '@/features/rider/lib/rider-app-view';
import { riderRidesApi } from '@/features/rider/api/rider-rides.api';
import { ridesCustomerApi } from '@/features/rides-customer/api/rides-customer.api';

function decodeJwtPayload(token: string): Record<string, any> | null {
  const clean = String(token ?? '').trim();
  const parts = clean.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    let raw: string | null = null;
    if (typeof atob === 'function') {
      raw = atob(padded);
    } else if ((globalThis as any).Buffer) {
      raw = (globalThis as any).Buffer.from(padded, 'base64').toString('utf8');
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function stableFingerprint(value: string): string {
  let hash = 2166136261;
  const text = String(value ?? '');
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function resolveRiderOfflineScopeFromToken(tokenInput?: string | null): string | null {
  const token = String(tokenInput ?? readRiderToken() ?? '').trim();
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  const riderId = String(
    payload?.riderId || payload?.deliveryRiderId || payload?.sub || '',
  ).trim();
  if (riderId && /^[A-Za-z0-9._:-]{1,120}$/.test(riderId)) return `rider:${riderId}`;
  return `rider:token:${stableFingerprint(token)}`;
}

export function readCustomerIdentity(): Record<string, any> | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem('wh-customer-identity');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function resolveCustomerOfflineScopeFromIdentity(
  identity?: Record<string, any> | null,
  token?: string | null,
): string | null {
  let source = identity !== undefined ? identity : readCustomerIdentity();
  if (!source) {
    const payload = decodeJwtPayload(String(token ?? getCustomerAccessToken() ?? ''));
    if (payload) source = payload;
  }
  if (source) {
    const companyId = String(
      source.companyId || source.user?.companyId || source.activeCompanyId || '',
    ).trim();
    const customerId = String(
      source.customerId || source.user?.customerId || source.user?._id || source.sub || '',
    ).trim();
    if (companyId && customerId && /^[A-Za-z0-9._:-]{1,120}$/.test(customerId)) {
      return `customer:${companyId.replace(/[^A-Za-z0-9._:-]/g, '-')}:${customerId}`;
    }
  }
  const tokenValue = String(token ?? getCustomerAccessToken() ?? '').trim();
  if (tokenValue) return `customer:token:${stableFingerprint(tokenValue)}`;
  return null;
}

export function resolveCustomerOfflineScope(): string | null {
  return resolveCustomerOfflineScopeFromIdentity();
}

const RIDER_KIND_TO_COALESCE: Partial<Record<RidesOfflineActionKind, string>> = {
  'rider-arrive-pickup': 'rider-arrive-pickup',
  'rider-arrive-drop': 'rider-arrive-drop',
  'rider-pickup-verify': 'rider-pickup-verify',
  'rider-drop-verify': 'rider-drop-verify',
  'rider-cancel': 'rider-cancel',
};

export function enqueueRiderRideAction(
  kind: Exclude<RidesOfflineActionKind, 'customer-cancel'>,
  rideId: string,
  body: Record<string, any> = {},
  options: { idempotencyKey?: string } = {},
): RidesOfflineAction {
  const scope = resolveRiderOfflineScopeFromToken();
  if (!scope) throw new Error('Rider sign-in is required to save this ride action offline.');
  return enqueueRidesOfflineAction({
    scope,
    role: 'rider',
    kind,
    rideId,
    body,
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    coalesceKey: `${RIDER_KIND_TO_COALESCE[kind] ?? kind}:${String(rideId ?? '').trim()}`,
  });
}

export function enqueueCustomerCancelRideAction(
  rideId: string,
  body: Record<string, any> = {},
  idempotencyKey?: string,
): RidesOfflineAction {
  const scope = resolveCustomerOfflineScope();
  if (!scope) throw new Error('Customer sign-in is required to save this cancellation offline.');
  return enqueueRidesOfflineAction({
    scope,
    role: 'customer',
    kind: 'customer-cancel',
    rideId,
    body,
    ...(idempotencyKey ? { idempotencyKey } : {}),
    coalesceKey: `customer-cancel:${String(rideId ?? '').trim()}`,
  });
}

export function isRideOfflineNetworkFailure(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return isRidesOfflineNetworkError(error);
}

export function ridesBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

function emptyFlush(scope?: string): RidesOfflineFlushResult {
  return {
    ...(scope ? { scope } : {}),
    online: ridesBrowserOnline(),
    attempted: 0,
    synced: 0,
    failed: 0,
    pending: 0,
    failedQueued: 0,
  };
}

async function executeRiderAction(action: RidesOfflineAction, token: string): Promise<unknown> {
  switch (action.kind) {
    case 'rider-arrive-pickup':
      return riderRidesApi.arrivePickup(token, action.rideId, action.body as any, action.idempotencyKey);
    case 'rider-arrive-drop':
      return riderRidesApi.arriveDrop(token, action.rideId, action.body as any, action.idempotencyKey);
    case 'rider-pickup-verify':
      return riderRidesApi.pickupVerify(token, action.rideId, action.body as any, action.idempotencyKey);
    case 'rider-drop-verify':
      return riderRidesApi.dropVerify(token, action.rideId, action.body as any, action.idempotencyKey);
    case 'rider-cancel':
      return riderRidesApi.cancelRide(token, action.rideId, action.body as any, action.idempotencyKey);
    default: {
      const error: any = new Error(`Unsupported rider offline action '${action.kind}'`);
      error.status = 400;
      throw error;
    }
  }
}

export async function flushRiderRideOfflineActions(): Promise<RidesOfflineFlushResult> {
  const token = readRiderToken();
  const scope = resolveRiderOfflineScopeFromToken(token);
  if (!token || !scope) return emptyFlush();
  return flushRidesOfflineQueue({
    scope,
    execute: (action) => executeRiderAction(action, token),
  });
}

export async function flushCustomerRideOfflineActions(): Promise<RidesOfflineFlushResult> {
  const scope = resolveCustomerOfflineScope();
  if (!scope) return emptyFlush();
  return flushRidesOfflineQueue({
    scope,
    execute: async (action) => {
      if (action.kind !== 'customer-cancel') {
        const error: any = new Error(`Unsupported customer offline action '${action.kind}'`);
        error.status = 400;
        throw error;
      }
      return ridesCustomerApi.cancelRide(action.rideId, action.body as any, action.idempotencyKey);
    },
  });
}

export interface RidesOfflineSyncSummary {
  synced: number;
  failed: number;
  pending: number;
  failedQueued: number;
  firstError?: string;
}

function mergeFlush(
  left: RidesOfflineSyncSummary,
  right: RidesOfflineFlushResult,
): RidesOfflineSyncSummary {
  return {
    synced: left.synced + right.synced,
    failed: left.failed + right.failed,
    pending: left.pending + right.pending,
    failedQueued: left.failedQueued + right.failedQueued,
    ...(left.firstError || right.firstError
      ? { firstError: left.firstError || right.firstError }
      : {}),
  };
}

/** Flush any queued rider + customer ride actions for the active sessions. */
export async function flushRidesOfflineActions(): Promise<RidesOfflineSyncSummary> {
  let summary: RidesOfflineSyncSummary = {
    synced: 0,
    failed: 0,
    pending: 0,
    failedQueued: 0,
  };
  try {
    summary = mergeFlush(summary, await flushRiderRideOfflineActions());
  } catch (error: any) {
    summary.firstError = summary.firstError || String(error?.message || 'Rider sync failed');
  }
  try {
    summary = mergeFlush(summary, await flushCustomerRideOfflineActions());
  } catch (error: any) {
    summary.firstError = summary.firstError || String(error?.message || 'Customer sync failed');
  }
  return summary;
}
