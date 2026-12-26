import { BadRequestException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';

/**
 * Pure Local Rides split-fare rules (P2.1).
 *
 * - Splits a ride's locked payable into invitee shares + the inviter's
 *   remainder; only phone hashes are stored (`inviteePhoneHash`), never raw
 *   phone numbers.
 * - Failure policy `inviter_covers` (default/only v1 policy): an unpaid
 *   expired/failed invitee share moves to the inviter so total collection
 *   always equals the ride fare.
 * - Refunds/reversals are allocated proportionally across paid shares with
 *   deterministic largest-remainder rounding.
 * - Invites expire at `expiresAt`; invite capabilities are stateless HMAC
 *   tokens so an invitee can pay without exposing raw contact details.
 */

export const RIDE_SPLIT_PLAN_STATUSES = ['pending', 'paid', 'cancelled', 'failed'] as const;
export type RideSplitPlanStatus = (typeof RIDE_SPLIT_PLAN_STATUSES)[number];

export const RIDE_SPLIT_INVITE_STATUSES = [
  'pending',
  'paid',
  'expired',
  'failed',
  'cancelled',
  'refunded',
] as const;
export type RideSplitInviteStatus = (typeof RIDE_SPLIT_INVITE_STATUSES)[number];

export const RIDE_SPLIT_FAILURE_POLICIES = ['inviter_covers'] as const;
export type RideSplitFailurePolicy = (typeof RIDE_SPLIT_FAILURE_POLICIES)[number];
export const RIDE_SPLIT_DEFAULT_FAILURE_POLICY: RideSplitFailurePolicy = 'inviter_covers';

export const RIDE_SPLIT_DISCLOSURE =
  'Split fare: the ride fare is divided between you and your invitees. Each person pays their own share to Kwiqdo through the app; the split completes only when the full fare is collected. Unpaid shares after the invite expiry move to the inviter under the inviter-covers policy. The pilot payout is always settled by Kwiqdo and never depends on how the fare was split. Refunds are shared proportionally across the amounts each person paid.';

export interface RideSplitConfig {
  maxInvites: number;
  minSharePaise: number;
  inviteTtlMinutes: number;
  failurePolicy: RideSplitFailurePolicy;
  disclosure: string;
}

export const RIDE_SPLIT_ENV = {
  maxInvites: 'RIDE_SPLIT_MAX_INVITES',
  minSharePaise: 'RIDE_SPLIT_MIN_SHARE_PAISE',
  inviteTtlMinutes: 'RIDE_SPLIT_INVITE_TTL_MINUTES',
  failurePolicy: 'RIDE_SPLIT_FAILURE_POLICY',
} as const;

const SPLIT_BOUNDS = {
  maxInvites: { min: 1, max: 10 },
  minSharePaise: { min: 100, max: 1_000_000 },
  inviteTtlMinutes: { min: 5, max: 10_080 },
} as const;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(bounds.max, Math.max(bounds.min, Math.trunc(parsed)));
}

export function resolveRideSplitConfig(env: NodeJS.ProcessEnv = process.env): RideSplitConfig {
  const rawPolicy = clean(env?.[RIDE_SPLIT_ENV.failurePolicy]).toLowerCase();
  const failurePolicy = (RIDE_SPLIT_FAILURE_POLICIES as readonly string[]).includes(rawPolicy)
    ? (rawPolicy as RideSplitFailurePolicy)
    : RIDE_SPLIT_DEFAULT_FAILURE_POLICY;
  return {
    maxInvites: envInt(env, RIDE_SPLIT_ENV.maxInvites, 5, SPLIT_BOUNDS.maxInvites),
    minSharePaise: envInt(env, RIDE_SPLIT_ENV.minSharePaise, 1000, SPLIT_BOUNDS.minSharePaise),
    inviteTtlMinutes: envInt(
      env,
      RIDE_SPLIT_ENV.inviteTtlMinutes,
      1440,
      SPLIT_BOUNDS.inviteTtlMinutes,
    ),
    failurePolicy,
    disclosure: RIDE_SPLIT_DISCLOSURE,
  };
}

function splitError(code: string, reasonCode: string, message: string): BadRequestException {
  return new BadRequestException({ code, reasonCode, message });
}

/** Normalize an Indian mobile number to 10 digits (strips +91/0 prefixes). */
export function normalizeRideSplitPhone(value: unknown): string | null {
  const digits = String(value ?? '').replace(/\D+/g, '');
  let local = digits;
  if (local.length === 12 && local.startsWith('91')) local = local.slice(2);
  if (local.length === 11 && local.startsWith('0')) local = local.slice(1);
  if (local.length !== 10 || !/^[6-9]\d{9}$/.test(local)) return null;
  return local;
}

/** SHA-256 hash only — raw invitee phone numbers are never stored. */
export function hashRideSplitPhone(
  companyIdInput: string,
  phoneInput: unknown,
): string {
  const companyId = clean(companyIdInput);
  const local = normalizeRideSplitPhone(phoneInput);
  if (!companyId || !local) {
    throw splitError('RIDE_SPLIT_INVALID', 'INVALID_PHONE', 'A valid 10-digit mobile number is required for each invitee');
  }
  return createHash('sha256')
    .update(JSON.stringify(['ride_split_invitee_v1', companyId, local]))
    .digest('hex');
}

export interface RideSplitInviteDraftInput {
  phone?: unknown;
  phoneHash?: unknown;
  sharePaise?: unknown;
}

export interface NormalizedRideSplitInvite {
  inviteePhoneHash: string;
  sharePaise: number;
  inviteId: string;
}

export interface RideSplitPlanDraft {
  totalPayablePaise: number;
  invitedTotalPaise: number;
  inviterSharePaise: number;
  invites: NormalizedRideSplitInvite[];
}

/**
 * Validate + normalize split invite drafts against the locked ride payable.
 * Returns hashed invite descriptors with deterministic ids and the inviter's
 * remainder share (total - invited). Raw phones are accepted only here for
 * hashing and are never returned.
 */
export function validateRideSplitInvites(input: {
  companyId: string;
  splitId: string;
  totalPayablePaise: number;
  invites: unknown;
  config: RideSplitConfig;
}): RideSplitPlanDraft {
  const config = input.config;
  const total = Number(input.totalPayablePaise);
  if (!Number.isSafeInteger(total) || total <= 0) {
    throw splitError('RIDE_SPLIT_INVALID', 'INVALID_TOTAL', 'Ride payable must be a positive integer paise amount');
  }
  const rawInvites = Array.isArray(input.invites) ? input.invites : [];
  if (rawInvites.length === 0) {
    throw splitError('RIDE_SPLIT_INVALID', 'NO_INVITES', 'At least one invitee is required to split a fare');
  }
  if (rawInvites.length > config.maxInvites) {
    throw splitError(
      'RIDE_SPLIT_INVALID',
      'TOO_MANY_INVITES',
      `A split can include at most ${config.maxInvites} invitees`,
    );
  }
  const seen = new Set<string>();
  const normalized: NormalizedRideSplitInvite[] = [];
  let invitedTotal = 0;
  for (const raw of rawInvites as RideSplitInviteDraftInput[]) {
    const src = raw && typeof raw === 'object' ? raw : ({} as RideSplitInviteDraftInput);
    let phoneHash = clean(src.phoneHash).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(phoneHash)) {
      phoneHash = hashRideSplitPhone(input.companyId, src.phone);
    }
    if (seen.has(phoneHash)) {
      throw splitError('RIDE_SPLIT_INVALID', 'DUPLICATE_INVITEE', 'Each invitee can only appear once in a split');
    }
    seen.add(phoneHash);
    const share = Number(src.sharePaise);
    if (!Number.isSafeInteger(share) || share <= 0) {
      throw splitError('RIDE_SPLIT_INVALID', 'INVALID_SHARE', 'Each invitee share must be a positive integer paise amount');
    }
    if (share < config.minSharePaise) {
      throw splitError(
        'RIDE_SPLIT_INVALID',
        'SHARE_BELOW_MIN',
        `Each invitee share must be at least ${config.minSharePaise} paise`,
      );
    }
    invitedTotal += share;
    if (invitedTotal > total) {
      throw splitError(
        'RIDE_SPLIT_INVALID',
        'EXCEEDS_TOTAL',
        'Invitee shares cannot exceed the total ride payable',
      );
    }
    normalized.push({
      inviteePhoneHash: phoneHash,
      sharePaise: share,
      inviteId: deterministicRideSplitInviteId(input.splitId, phoneHash),
    });
  }
  if (invitedTotal > total) {
    throw splitError('RIDE_SPLIT_INVALID', 'EXCEEDS_TOTAL', 'Invitee shares exceed the total ride payable');
  }
  return {
    totalPayablePaise: total,
    invitedTotalPaise: invitedTotal,
    inviterSharePaise: total - invitedTotal,
    invites: normalized,
  };
}

export function deterministicRideSplitId(companyId: string, rideId: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(['ride_split_v1', clean(companyId), clean(rideId)]))
    .digest('hex');
  return `rsp_${digest.slice(0, 20)}`;
}

export function deterministicRideSplitInviteId(splitId: string, phoneHash: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(['ride_split_invite_v1', clean(splitId), clean(phoneHash)]))
    .digest('hex');
  return `rsi_${digest.slice(0, 20)}`;
}

export function deterministicRideSplitPaymentId(input: {
  splitId: string;
  role: 'inviter' | 'invitee';
  inviteId?: string;
  sequence: number;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_split_payment_v1',
        clean(input.splitId),
        input.role,
        clean(input.inviteId),
        Math.max(0, Math.trunc(Number(input.sequence) || 0)),
      ]),
    )
    .digest('hex');
  return `rspt_${digest.slice(0, 20)}`;
}

/** Deterministic per-payment receipt id for an invitee/inviter split capture. */
export function buildRideSplitReceiptId(input: {
  splitId: string;
  paymentId: string;
  providerPaymentId: string;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_split_receipt_v1',
        clean(input.splitId),
        clean(input.paymentId),
        clean(input.providerPaymentId),
      ]),
    )
    .digest('hex');
  return `rsrc_${digest.slice(0, 20)}`;
}

/** Stateless capability token for an invite payment link (expires with invite). */
export function buildRideSplitInviteToken(input: {
  rideId: string;
  inviteId: string;
  expiresAt: Date | string;
  secret: string;
}): string {
  const exp = new Date(input.expiresAt).getTime();
  const payload = `${clean(input.rideId)}.${clean(input.inviteId)}.${Math.trunc(exp)}`;
  const sig = createHmac('sha256', clean(input.secret) || 'rides-dev-split-secret')
    .update(payload)
    .digest('base64url');
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${sig}`;
}

export function verifyRideSplitInviteToken(input: {
  token: string;
  rideId: string;
  inviteId: string;
  now?: Date;
  secret: string;
}): boolean {
  const token = clean(input?.token);
  if (!token || !token.includes('.')) return false;
  const [encoded, givenSig] = token.split('.');
  const payload = Buffer.from(encoded || '', 'base64url').toString('utf8');
  const expectedSig = createHmac('sha256', clean(input.secret) || 'rides-dev-split-secret')
    .update(payload)
    .digest('base64url');
  const left = Buffer.from(givenSig || '', 'utf8');
  const right = Buffer.from(expectedSig, 'utf8');
  if (!left.length || left.length !== right.length) return false;
  if (!timingSafeEqual(left, right)) return false;
  const [rideId, inviteId, expRaw] = payload.split('.');
  if (rideId !== clean(input.rideId) || inviteId !== clean(input.inviteId)) return false;
  const exp = Number(expRaw);
  const now = input.now instanceof Date ? input.now.getTime() : Date.now();
  return Number.isFinite(exp) && exp > now;
}

/** Unpaid share moves to the inviter (inviter-covers policy) on expiry/failure. */
export function applyRideSplitInviteShortfall(input: {
  inviterSharePaise: number;
  invitedTotalPaise: number;
  sharePaise: number;
}): {
  inviterSharePaise: number;
  invitedTotalPaise: number;
  coveredPaise: number;
} {
  const share = Math.max(0, Math.trunc(Number(input.sharePaise) || 0));
  return {
    inviterSharePaise: Math.max(0, Math.trunc(Number(input.inviterSharePaise) || 0)) + share,
    invitedTotalPaise: Math.max(
      0,
      Math.trunc(Number(input.invitedTotalPaise) || 0) - share,
    ),
    coveredPaise: share,
  };
}

export interface SplitRefundPart {
  key: string;
  paidPaise: number;
}

/**
 * Allocate a refund/reversal amount across paid shares proportionally to what
 * each payer paid, with deterministic largest-remainder rounding (tie broken
 * by input order) and never refunding a payer more than they paid.
 */
export function allocateRideSplitRefund(input: {
  parts: SplitRefundPart[];
  refundPaise: number;
}): Array<{ key: string; refundPaise: number }> {
  const parts = (Array.isArray(input.parts) ? input.parts : [])
    .map((part) => ({
      key: clean(part?.key),
      paidPaise: Math.max(0, Math.trunc(Number(part?.paidPaise) || 0)),
    }))
    .filter((part) => part.key && part.paidPaise > 0);
  const totalPaid = parts.reduce((sum, part) => sum + part.paidPaise, 0);
  const requested = Math.max(0, Math.trunc(Number(input.refundPaise) || 0));
  if (totalPaid <= 0 || requested <= 0) {
    return parts.map((part) => ({ key: part.key, refundPaise: 0 }));
  }
  const target = Math.min(requested, totalPaid);
  const base: Array<{ key: string; paidPaise: number; refundPaise: number; remainder: number }> = [];
  let allocated = 0;
  for (const part of parts) {
    const exact = (target * part.paidPaise) / totalPaid;
    const floor = Math.floor(exact);
    base.push({
      key: part.key,
      paidPaise: part.paidPaise,
      refundPaise: floor,
      remainder: exact - floor,
    });
    allocated += floor;
  }
  let remaining = target - allocated;
  const order = base
    .map((part, index) => ({ index, remainder: part.remainder, paidPaise: part.paidPaise }))
    .sort((a, b) => b.remainder - a.remainder || b.paidPaise - a.paidPaise || a.index - b.index);
  for (const entry of order) {
    if (remaining <= 0) break;
    const part = base[entry.index];
    if (part.refundPaise < part.paidPaise) {
      part.refundPaise += 1;
      remaining -= 1;
    }
  }
  return base.map((part) => ({ key: part.key, refundPaise: part.refundPaise }));
}
