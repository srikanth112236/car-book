import { resolveRiderPlanDurationHours } from './rider-plan.rules';

export const SUBSCRIPTION_RENEWAL_LEAD_DEFAULT_HOURS = 1;
export const SUBSCRIPTION_RENEWAL_LEAD_MIN_HOURS = 1;
export const SUBSCRIPTION_RENEWAL_LEAD_MAX_HOURS = 24;
export const SUBSCRIPTION_PENDING_PAYMENT_DEFAULT_MIN = 30;
export const SUBSCRIPTION_PENDING_PAYMENT_MIN_MIN = 5;
export const SUBSCRIPTION_PENDING_PAYMENT_MAX_MIN = 1440;

export interface SubscriptionLifecyclePolicy {
  renewalLeadHours: number;
  pendingPaymentTtlMinutes: number;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const raw = value === undefined || value === null || String(value).trim() === '' ? NaN : Number.parseInt(String(value), 10);
  const parsed = Number.isFinite(raw) ? raw : fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveSubscriptionLifecyclePolicy(
  env: NodeJS.ProcessEnv = process.env,
): SubscriptionLifecyclePolicy {
  return {
    renewalLeadHours: clampInt(
      env?.DELIVERY_SUBSCRIPTION_RENEWAL_LEAD_HOURS,
      SUBSCRIPTION_RENEWAL_LEAD_DEFAULT_HOURS,
      SUBSCRIPTION_RENEWAL_LEAD_MIN_HOURS,
      SUBSCRIPTION_RENEWAL_LEAD_MAX_HOURS,
    ),
    pendingPaymentTtlMinutes: clampInt(
      env?.DELIVERY_SUBSCRIPTION_PENDING_PAYMENT_TTL_MINUTES,
      SUBSCRIPTION_PENDING_PAYMENT_DEFAULT_MIN,
      SUBSCRIPTION_PENDING_PAYMENT_MIN_MIN,
      SUBSCRIPTION_PENDING_PAYMENT_MAX_MIN,
    ),
  };
}

export function parseSubscriptionDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

export function subscriptionIso(value: unknown): string | undefined {
  const date = parseSubscriptionDate(value);
  return date ? date.toISOString() : undefined;
}

export function subscriptionDurationMs(row: {
  durationHours?: number | null;
  durationType?: string | null;
}): number {
  const hours = Number(
    row?.durationHours ?? resolveRiderPlanDurationHours(String(row?.durationType ?? '')),
  );
  return (Number.isFinite(hours) && hours > 0 ? hours : 24) * 3_600_000;
}

export function isSubscriptionActiveLike(status: unknown): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  return ['active', 'renewal_due', 'grace', 'cancelled_at_period_end'].includes(value);
}

export function isSubscriptionCancellable(status: unknown): boolean {
  const value = String(status ?? '').trim().toLowerCase();
  return ['active', 'renewal_due', 'cancelled_at_period_end'].includes(value);
}

export interface SubscriptionLifecycleInput {
  status?: string | null;
  autoRenew?: boolean | null;
  endsAt?: Date | string | null;
  graceEndsAt?: Date | string | null;
  gracePeriodHours?: number | null;
  paymentPendingExpiresAt?: Date | string | null;
}

export interface SubscriptionLifecycleResult {
  status: string;
  changed: boolean;
  graceEndsAt?: Date;
  reason?: string;
}

/**
 * Pure time-based lifecycle evaluation (Chunk 5.6, D5 rolling UTC hours).
 *
 * - rolling duration is stored in UTC; IST is display/invoice only.
 * - active -> renewal_due inside the configurable lead window when autoRenew.
 * - at endsAt: autoRenew with a grace window -> grace; otherwise -> expired.
 * - grace/past_due stay until graceEndsAt, then -> expired.
 * - cancelled_at_period_end -> expired at endsAt (no auto-renew).
 * - pending scheduled payment expires at paymentPendingExpiresAt.
 */
export function evaluateSubscriptionLifecycle(
  sub: SubscriptionLifecycleInput | null | undefined,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): SubscriptionLifecycleResult {
  const status = String(sub?.status ?? '').trim().toLowerCase();
  const policy = resolveSubscriptionLifecyclePolicy(env);
  if (!sub || !status) return { status: 'expired', changed: true, reason: 'INVALID_SUBSCRIPTION' };
  const nowMs = now.getTime();
  const endsAt = parseSubscriptionDate(sub.endsAt);
  const gracePeriodHours = Math.max(0, Number(sub.gracePeriodHours ?? 0) || 0);
  const graceMs = gracePeriodHours * 3_600_000;
  const deriveGraceEnds = (): Date | undefined => {
    const explicit = parseSubscriptionDate(sub.graceEndsAt);
    if (explicit) return explicit;
    if (endsAt && graceMs > 0) return new Date(endsAt.getTime() + graceMs);
    return undefined;
  };

  if (status === 'scheduled') {
    const pendingExpires = parseSubscriptionDate(sub.paymentPendingExpiresAt);
    if (pendingExpires && nowMs >= pendingExpires.getTime()) {
      return { status: 'expired', changed: true, reason: 'PAYMENT_PENDING_EXPIRED' };
    }
    return { status: 'scheduled', changed: false };
  }

  if (status === 'cancelled_at_period_end') {
    if (endsAt && nowMs >= endsAt.getTime()) {
      return {
        status: 'expired',
        changed: true,
        reason: 'CANCELLED_PERIOD_ENDED',
        ...(parseSubscriptionDate(sub.graceEndsAt) ? { graceEndsAt: parseSubscriptionDate(sub.graceEndsAt)! } : {}),
      };
    }
    return { status: 'cancelled_at_period_end', changed: false };
  }

  if (status === 'active' || status === 'renewal_due') {
    if (!endsAt) return { status: 'expired', changed: true, reason: 'INVALID_PERIOD' };
    if (nowMs < endsAt.getTime()) {
      const autoRenew = sub.autoRenew === true;
      const leadMs = policy.renewalLeadHours * 3_600_000;
      if (autoRenew && endsAt.getTime() - nowMs <= leadMs) {
        return {
          status: 'renewal_due',
          changed: status !== 'renewal_due',
          ...(parseSubscriptionDate(sub.graceEndsAt) ? { graceEndsAt: parseSubscriptionDate(sub.graceEndsAt)! } : {}),
        };
      }
      return {
        status: autoRenew ? status === 'renewal_due' ? 'renewal_due' : 'active' : 'active',
        changed: status === 'renewal_due' && !autoRenew,
        ...(parseSubscriptionDate(sub.graceEndsAt) ? { graceEndsAt: parseSubscriptionDate(sub.graceEndsAt)! } : {}),
      };
    }
    // Period ended.
    if (sub.autoRenew === true && gracePeriodHours > 0) {
      const graceEndsAt = deriveGraceEnds();
      if (graceEndsAt && nowMs < graceEndsAt.getTime()) {
        return { status: 'grace', changed: true, reason: 'GRACE_STARTED', graceEndsAt };
      }
      return {
        status: 'expired',
        changed: true,
        reason: graceEndsAt && nowMs >= graceEndsAt.getTime() ? 'GRACE_ENDED' : 'PERIOD_ENDED',
        ...(graceEndsAt ? { graceEndsAt } : {}),
      };
    }
    return { status: 'expired', changed: true, reason: 'PERIOD_ENDED' };
  }

  if (status === 'grace' || status === 'past_due') {
    const graceEndsAt = deriveGraceEnds();
    if (graceEndsAt && nowMs >= graceEndsAt.getTime()) {
      return { status: 'expired', changed: true, reason: 'GRACE_ENDED', graceEndsAt };
    }
    return {
      status,
      changed: false,
      ...(graceEndsAt ? { graceEndsAt } : {}),
    };
  }

  return { status, changed: false };
}

export interface SubscriptionPeriodDates {
  startsAt: Date;
  endsAt: Date;
  graceEndsAt?: Date;
}

export function computeSubscriptionPeriod(
  row: {
    durationHours?: number | null;
    durationType?: string | null;
    gracePeriodHours?: number | null;
  },
  baseStart: Date,
): SubscriptionPeriodDates {
  const durationMs = subscriptionDurationMs(row);
  const endsAt = new Date(baseStart.getTime() + durationMs);
  const graceHours = Math.max(0, Number(row.gracePeriodHours ?? 0) || 0);
  return {
    startsAt: baseStart,
    endsAt,
    ...(graceHours > 0
      ? { graceEndsAt: new Date(endsAt.getTime() + graceHours * 3_600_000) }
      : {}),
  };
}

/** Renewal extends from the current endsAt when early; otherwise from payment time. */
export function computeRenewalStart(
  current: { status?: string | null; endsAt?: Date | string | null },
  now: Date,
): Date {
  const status = String(current?.status ?? '').trim().toLowerCase();
  const endsAt = parseSubscriptionDate(current?.endsAt);
  const earlyLike = ['active', 'renewal_due', 'cancelled_at_period_end'].includes(status);
  if (earlyLike && endsAt && endsAt.getTime() > now.getTime()) return endsAt;
  return now;
}

export function buildRiderInvoiceNumber(now: Date, randomSuffix: string): string {
  // IST is used for invoice display/numbering; period math stays UTC (D5).
  const istDate = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10).replace(/-/g, '');
  const stamp = now.getTime().toString(36).toUpperCase();
  const suffix = String(randomSuffix ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return `RPI-${istDate}-${stamp}-${suffix}`;
}
