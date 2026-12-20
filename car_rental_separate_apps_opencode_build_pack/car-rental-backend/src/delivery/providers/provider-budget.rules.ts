import { ServiceUnavailableException } from '@nestjs/common';

/**
 * Provider call budget / cost guard rules (Chunk 8.3).
 *
 * Server-side routing and geocoding calls are bounded per UTC day in-process
 * from env so a misconfigured retry loop cannot run up unbounded provider
 * spend. 0/unset means no in-process cap (production readiness flags missing
 * caps and the external maps budget approval reference). Counters reset on
 * process restart; real provider quotas/limits remain provider-account side.
 */

export const DELIVERY_MAPS_BUDGET_APPROVAL_REF = 'DELIVERY_MAPS_BUDGET_APPROVAL_REF';
export const DELIVERY_ROUTING_DAILY_CALL_BUDGET = 'DELIVERY_ROUTING_DAILY_CALL_BUDGET';
export const DELIVERY_GEOCODING_DAILY_CALL_BUDGET = 'DELIVERY_GEOCODING_DAILY_CALL_BUDGET';
export const MAX_DAILY_CALL_BUDGET = 10_000_000;

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function utcDayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Parse an integer daily call budget (0 = unset/unlimited in-process); invalid values clamp to 0. */
export function parseDailyCallBudget(value: unknown): number {
  const raw = clean(value);
  if (!raw) return 0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(MAX_DAILY_CALL_BUDGET, Math.trunc(parsed));
}

export function resolveRoutingDailyCallBudget(env: NodeJS.ProcessEnv = process.env): number {
  return parseDailyCallBudget(env?.DELIVERY_ROUTING_DAILY_CALL_BUDGET);
}

export function resolveGeocodingDailyCallBudget(env: NodeJS.ProcessEnv = process.env): number {
  return parseDailyCallBudget(env?.DELIVERY_GEOCODING_DAILY_CALL_BUDGET);
}

export interface ProviderBudgetSnapshot {
  day: string;
  used: number;
  limit: number;
  remaining: number | null;
  ratio: number;
  status: 'unconfigured' | 'ok' | 'warning' | 'exceeded';
}

export class ProviderDailyBudget {
  private day: string;
  private used = 0;

  constructor(
    readonly limit: number,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.day = utcDayKey(this.now());
  }

  private rollDay(): void {
    const current = utcDayKey(this.now());
    if (current !== this.day) {
      this.day = current;
      this.used = 0;
    }
  }

  snapshot(): ProviderBudgetSnapshot {
    this.rollDay();
    const limit = this.limit > 0 ? Math.trunc(this.limit) : 0;
    if (!limit) {
      return { day: this.day, used: this.used, limit: 0, remaining: null, ratio: 0, status: 'unconfigured' };
    }
    const ratio = Math.round((this.used / limit) * 10000) / 10000;
    const status =
      this.used >= limit ? 'exceeded' : ratio >= 0.8 ? 'warning' : 'ok';
    return {
      day: this.day,
      used: this.used,
      limit,
      remaining: Math.max(0, limit - this.used),
      ratio,
      status,
    };
  }

  consume(): ProviderBudgetSnapshot {
    this.rollDay();
    const before = this.snapshot();
    if (before.status === 'exceeded') return before;
    this.used += 1;
    return this.snapshot();
  }
}

export function providerBudgetExceeded(
  provider: 'routing' | 'geocoding',
  snapshot: ProviderBudgetSnapshot,
): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: 'PROVIDER_QUOTA_EXCEEDED',
    provider,
    reason: 'DAILY_CALL_BUDGET_EXCEEDED',
    used: snapshot.used,
    limit: snapshot.limit,
    day: snapshot.day,
    message: `${provider} provider daily call budget exceeded; request was not sent`,
  });
}

/** Alert threshold helper for dashboards/runbooks: warn at >=80%, alert at >=100%. */
export function evaluateProviderBudgetAlert(
  used: number,
  limit: number,
): { level: 'none' | 'warning' | 'critical'; ratio: number } {
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 0;
  if (!safeLimit) return { level: 'none', ratio: 0 };
  const safeUsed = Number.isFinite(used) && used > 0 ? used : 0;
  const ratio = Math.round((safeUsed / safeLimit) * 10000) / 10000;
  if (safeUsed >= safeLimit) return { level: 'critical', ratio };
  if (ratio >= 0.8) return { level: 'warning', ratio };
  return { level: 'none', ratio };
}
