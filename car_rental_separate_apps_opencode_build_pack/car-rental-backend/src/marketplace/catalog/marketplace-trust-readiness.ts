import { BadRequestException } from '@nestjs/common';
import { normalizeCancellationPolicy } from '../bookings/cancellation-policy';

/**
 * Trust/readiness derivation + filter params (Chunk 1.7).
 *
 * Every readiness flag has an explicit data source (no fabricated badges):
 *  - rcVerified      : active (non-expired) RC + insurance documents on the listing
 *  - zeroDeposit     : depositAmount is 0 / unset
 *  - freeCancellation: seller policy (normalized) has freeHours > 0 (default policy is 48h)
 *  - liveGps         : explicit live-GPS source on the listing (trustFlags code or telematics snapshot flag)
 *  - instantBook     : listing.instantBook === true
 */
export const TRUST_READINESS_KEYS = ['rcVerified', 'zeroDeposit', 'freeCancellation', 'liveGps', 'instantBook'] as const;
export type TrustReadinessKey = (typeof TRUST_READINESS_KEYS)[number];

export interface TrustReadiness {
  rcVerified: boolean;
  zeroDeposit: boolean;
  freeCancellation: boolean;
  liveGps: boolean;
  instantBook: boolean;
}

export const TRUST_READINESS_CODES: Record<TrustReadinessKey, string> = {
  rcVerified: 'rc_insurance_verified',
  zeroDeposit: 'zero_deposit',
  freeCancellation: 'free_cancellation',
  liveGps: 'live_gps_tracked',
  instantBook: 'instant_book',
};

const LIVE_GPS_TRUST_FLAGS = ['live_gps_tracked', 'live_gps', 'gps_tracked', 'live_gps_tracking'];

export function trustFlagList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item || '').trim().toLowerCase()).filter(Boolean);
}

function validDocument(documents: any[], type: string, now: Date): boolean {
  const nowMs = now.getTime();
  return documents.some((doc) => {
    if (!doc || String(doc.type || '').trim().toLowerCase() !== type) return false;
    const rawExpiry = doc.expiry;
    if (rawExpiry === undefined || rawExpiry === null || rawExpiry === '') return true;
    const expiryMs = new Date(rawExpiry).getTime();
    return Number.isFinite(expiryMs) && expiryMs > nowMs;
  });
}

export function computeTrustReadiness(
  listing: Record<string, any> | null | undefined,
  seller: Record<string, any> | null | undefined,
  now: Date = new Date(),
): TrustReadiness {
  const row = listing ?? {};
  const documents = Array.isArray(row.documents) ? row.documents : [];
  const flags = trustFlagList(row.trustFlags);

  const rcVerified = validDocument(documents, 'rc', now) && validDocument(documents, 'insurance', now);

  const depositRaw = row.depositAmount;
  const depositNumber = depositRaw === undefined || depositRaw === null ? 0 : Number(depositRaw);
  const zeroDeposit = Number.isFinite(depositNumber) && depositNumber === 0;

  let freeCancellation = false;
  if (seller) {
    try {
      freeCancellation = normalizeCancellationPolicy(seller.cancellationPolicy).freeHours > 0;
    } catch {
      freeCancellation = false;
    }
  } else {
    freeCancellation = flags.includes('free_cancellation') || row.freeCancellation === true;
  }

  const telematics = row.vehicleSnapshot?.telematics ?? row.telematics;
  const liveGps =
    flags.some((flag) => LIVE_GPS_TRUST_FLAGS.includes(flag)) ||
    row.liveGpsTracked === true ||
    row.gpsTracked === true ||
    telematics?.enabled === true ||
    telematics?.liveGps === true ||
    telematics?.gps === true ||
    telematics?.status === 'active' ||
    telematics?.status === 'live';

  const instantBook = row.instantBook === true;
  return { rcVerified, zeroDeposit, freeCancellation, liveGps, instantBook };
}

export function readinessTrustFlags(readiness: TrustReadiness): string[] {
  const out: string[] = [];
  for (const key of TRUST_READINESS_KEYS) {
    if (readiness[key]) out.push(TRUST_READINESS_CODES[key]);
  }
  return out;
}

/** Parse a trust query flag; undefined when absent, true/false for accepted booleans, 400 otherwise. */
export function parseTrustFilterValue(value: unknown, name = 'trust filter'): boolean | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes'].includes(raw)) return true;
  if (['0', 'false', 'no'].includes(raw)) return false;
  throw new BadRequestException(`${name} must be true or false`);
}

export function hasActiveTrustFilters(query: Record<string, any> = {}): boolean {
  for (const key of TRUST_READINESS_KEYS) {
    if (parseTrustFilterValue(query[key], key) === true) return true;
  }
  return false;
}

export function matchesTrustFilters(readiness: TrustReadiness, query: Record<string, any> = {}): boolean {
  for (const key of TRUST_READINESS_KEYS) {
    if (parseTrustFilterValue(query[key], key) === true && readiness[key] !== true) return false;
  }
  return true;
}
