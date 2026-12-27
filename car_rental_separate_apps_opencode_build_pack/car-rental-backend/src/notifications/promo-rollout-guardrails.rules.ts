import { createHash } from 'node:crypto';

const RESERVED_CRITICAL_CHANNELS = new Set([
  'sos_critical_v3',
  'ride_alerts_v3',
  'sos_critical',
  'ride_alerts',
]);

/**
 * Prevent promotional/engagement pushes from hijacking critical SOS or ride-alert
 * notification channels; always rewrite those to `promos_v3`.
 */
export function enforcePromoChannel(channelId: string): string {
  const clean = String(channelId || '').trim();
  if (!clean || RESERVED_CRITICAL_CHANNELS.has(clean)) {
    return 'promos_v3';
  }
  return clean;
}

/** Deterministic SHA-256 holdout bucket check (default 10% holdout). */
export function isInPromoHoldout(userId: string, holdoutPercent = 10): boolean {
  const pct = Math.max(0, Math.min(100, Number(holdoutPercent) || 0));
  if (pct <= 0) return false;
  if (pct >= 100) return true;
  const digest = createHash('sha256').update(`promo_holdout:${String(userId || '').trim()}`).digest();
  const bucket = digest.readUInt32BE(0) % 100;
  return bucket < pct;
}

export interface PromoHealthInput {
  sent: number;
  opened: number;
  optedOut: number;
}

export interface PromoHealthResult {
  openRate: number;
  optOutRate: number;
  healthy: boolean;
  action: 'ok' | 'pause_or_slow';
}

/** Evaluate promo campaign health; pause/slow when opt-out rate exceeds 1.5%. */
export function evaluatePromoHealth(input: PromoHealthInput): PromoHealthResult {
  const sent = Math.max(0, Number(input?.sent) || 0);
  const opened = Math.max(0, Number(input?.opened) || 0);
  const optedOut = Math.max(0, Number(input?.optedOut) || 0);
  const openRate = sent > 0 ? Number((opened / sent).toFixed(4)) : 0;
  const optOutRate = sent > 0 ? Number((optedOut / sent).toFixed(4)) : 0;
  const healthy = optOutRate <= 0.015;
  return {
    openRate,
    optOutRate,
    healthy,
    action: healthy ? 'ok' : 'pause_or_slow',
  };
}
