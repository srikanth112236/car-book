import { BadRequestException } from '@nestjs/common';
import { h3CellsForRadius } from '../../delivery/geo/geo.util';

/**
 * Shared dispatch candidate search primitives (Phase 2.1).
 * Extracted/generalized from delivery rider matching candidate bucket filter.
 */
export interface LatLngPoint {
  lat: number;
  lng: number;
}

/** Accept `{lat,lng}` or GeoJSON `{type:'Point',coordinates:[lng,lat]}`. */
export function extractLatLngPoint(value: any): LatLngPoint | null {
  if (!value || typeof value !== 'object') return null;
  if (
    value.type === 'Point' &&
    Array.isArray(value.coordinates) &&
    value.coordinates.length >= 2 &&
    Number.isFinite(Number(value.coordinates[0])) &&
    Number.isFinite(Number(value.coordinates[1]))
  ) {
    const lng = Number(value.coordinates[0]);
    const lat = Number(value.coordinates[1]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
    return null;
  }
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return { lat, lng };
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export interface H3CandidateFilterOptions {
  companyId: string;
  pickupLocation: LatLngPoint | { type: 'Point'; coordinates: [number, number] } | null | undefined;
  radiusKm: number;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  heartbeatMaxAgeSec?: number;
  /** Optional domain resolver (e.g. delivery heartbeat env policy); clamped 5..300. */
  resolveHeartbeatMaxAgeSec?: (env?: NodeJS.ProcessEnv) => number;
  heartbeatMaxAgeDefault?: number;
  allowBatching?: boolean;
  openStatuses?: string[];
  batchingStatuses?: string[];
  fields?: {
    status?: string;
    acceptingJobs?: string;
    heartbeat?: string;
    h3?: string;
    acceptingJobsValue?: boolean | null;
  };
  h3Resolution?: number;
}

export interface H3CandidateFilterResult {
  filter: Record<string, any>;
  h3Cells: string[];
  heartbeatMaxAgeSec: number;
  radiusKm: number;
  pickup: LatLngPoint;
}

/**
 * Build the H3 bucket + freshness query for dispatch candidates.
 * Defaults match delivery rider availability (status/acceptingJobs/h3r9/
 * lastHeartbeatAt); field names are configurable for other collections.
 */
export function buildH3CandidateFilter(input: H3CandidateFilterOptions): H3CandidateFilterResult {
  const companyId = String(input?.companyId || '').trim();
  if (!companyId) throw new BadRequestException('companyId is required');
  const pickup = extractLatLngPoint(input?.pickupLocation);
  if (!pickup) throw new BadRequestException('pickupLocation with valid lat/lng is required');
  const radiusKm = Number(input?.radiusKm);
  if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 50) {
    throw new BadRequestException('radiusKm must be between 0 and 50');
  }
  const now = input.now instanceof Date ? input.now : new Date();
  const defaultAge = input.heartbeatMaxAgeDefault ?? 45;
  const rawHeartbeat =
    input.heartbeatMaxAgeSec !== undefined
      ? Number(input.heartbeatMaxAgeSec)
      : input.resolveHeartbeatMaxAgeSec
        ? input.resolveHeartbeatMaxAgeSec(input.env ?? process.env)
        : defaultAge;
  const heartbeatMaxAgeSec = clamp(Number.isFinite(rawHeartbeat) ? rawHeartbeat : defaultAge, 5, 300);
  const h3Cells = h3CellsForRadius(pickup.lat, pickup.lng, radiusKm, input.h3Resolution ?? 9);
  const openStatuses = input.openStatuses ?? ['ONLINE', 'IDLE'];
  const batchingStatuses = input.batchingStatuses ?? ['ONLINE', 'IDLE', 'BUSY'];
  const allowedStatuses = input.allowBatching === true ? batchingStatuses : openStatuses;
  const fields = input.fields ?? {};
  const statusField = fields.status ?? 'status';
  const acceptingJobsField = fields.acceptingJobs ?? 'acceptingJobs';
  const heartbeatField = fields.heartbeat ?? 'lastHeartbeatAt';
  const h3Field = fields.h3 ?? 'h3r9';
  const acceptingJobsValue = fields.acceptingJobsValue === undefined ? true : fields.acceptingJobsValue;

  const filter: Record<string, any> = {
    companyId,
    [statusField]: { $in: allowedStatuses },
    [h3Field]: { $in: h3Cells },
    [heartbeatField]: { $gte: new Date(now.getTime() - heartbeatMaxAgeSec * 1000) },
  };
  if (acceptingJobsValue !== null) filter[acceptingJobsField] = acceptingJobsValue;

  return { filter, h3Cells, heartbeatMaxAgeSec, radiusKm, pickup };
}
