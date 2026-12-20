import { haversineKm, roundKm } from '../../delivery/providers/geo.util';
import type { RoutingProvider } from '../../delivery/providers/provider.interfaces';

/**
 * Geo / road-ETA ranking primitives (Chunk 1.9).
 *
 * Honesty rules:
 *  - Straight-line Haversine is NEVER presented as road distance. The fallback
 *    multiplies straight-line km by a configurable road factor (default 1.25)
 *    and labels every result `approximate: true`, `source: haversine-road-estimate`.
 *  - A live routing provider may refine the nearest top-N candidates; any
 *    provider failure keeps the labelled fallback instead of failing search.
 *  - Tenant-configurable weights are env-overridable and normalised to sum 1.
 */

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface GeoMetrics {
  /** Road-estimate distance in km (or provider road distance). */
  roadKm: number;
  /** Great-circle distance in km (always available for fallback calculations). */
  straightLineKm: number;
  etaMinutes: number;
  approximate: boolean;
  source: string;
  basis: 'road-estimate' | 'provider-road';
}

export interface RankingWeights {
  eta: number;
  priceFit: number;
  availability: number;
  rating: number;
  trust: number;
  instantBook: number;
  responseSla: number;
}

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  eta: 0.3,
  priceFit: 0.2,
  availability: 0.15,
  rating: 0.15,
  trust: 0.1,
  instantBook: 0.05,
  responseSla: 0.05,
};

export const DEFAULT_ROAD_FACTOR = 1.25;
export const DEFAULT_AVG_SPEED_KPH = 22;
export const MAX_PROVIDER_ROUTE_CANDIDATES = 24;

function envNumber(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Env keys: MARKETPLACE_RANK_WEIGHT_{ETA,PRICE_FIT,AVAILABILITY,RATING,TRUST,INSTANT_BOOK,RESPONSE_SLA}. */
export function rankingWeights(env: NodeJS.ProcessEnv = process.env): RankingWeights {
  const raw: RankingWeights = {
    eta: envNumber(env, 'MARKETPLACE_RANK_WEIGHT_ETA', DEFAULT_RANKING_WEIGHTS.eta),
    priceFit: envNumber(env, 'MARKETPLACE_RANK_WEIGHT_PRICE_FIT', DEFAULT_RANKING_WEIGHTS.priceFit),
    availability: envNumber(env, 'MARKETPLACE_RANK_WEIGHT_AVAILABILITY', DEFAULT_RANKING_WEIGHTS.availability),
    rating: envNumber(env, 'MARKETPLACE_RANK_WEIGHT_RATING', DEFAULT_RANKING_WEIGHTS.rating),
    trust: envNumber(env, 'MARKETPLACE_RANK_WEIGHT_TRUST', DEFAULT_RANKING_WEIGHTS.trust),
    instantBook: envNumber(env, 'MARKETPLACE_RANK_WEIGHT_INSTANT_BOOK', DEFAULT_RANKING_WEIGHTS.instantBook),
    responseSla: envNumber(env, 'MARKETPLACE_RANK_WEIGHT_RESPONSE_SLA', DEFAULT_RANKING_WEIGHTS.responseSla),
  };
  const safe = Object.fromEntries(
    Object.entries(raw).map(([key, value]) => [key, Number.isFinite(value) && value > 0 ? value : 0]),
  ) as unknown as RankingWeights;
  const total = Object.values(safe).reduce((sum, value) => sum + value, 0);
  if (total <= 0) return { ...DEFAULT_RANKING_WEIGHTS };
  return {
    eta: safe.eta / total,
    priceFit: safe.priceFit / total,
    availability: safe.availability / total,
    rating: safe.rating / total,
    trust: safe.trust / total,
    instantBook: safe.instantBook / total,
    responseSla: safe.responseSla / total,
  };
}

export interface RoadFallbackOptions {
  roadFactor?: number;
  avgSpeedKph?: number;
}

export function roadFallbackOptions(env: NodeJS.ProcessEnv = process.env): Required<RoadFallbackOptions> {
  const factor = envNumber(env, 'MARKETPLACE_ROAD_ETA_FACTOR', DEFAULT_ROAD_FACTOR);
  const speed = envNumber(env, 'MARKETPLACE_ROAD_ETA_SPEED_KPH', DEFAULT_AVG_SPEED_KPH);
  return {
    roadFactor: factor >= 1 && factor <= 3 ? factor : DEFAULT_ROAD_FACTOR,
    avgSpeedKph: speed >= 5 && speed <= 120 ? speed : DEFAULT_AVG_SPEED_KPH,
  };
}

/** Deterministic Haversine-derived road estimate (explicitly approximate). */
export function fallbackGeoMetrics(
  origin: LatLngPoint,
  target: LatLngPoint,
  options: RoadFallbackOptions = roadFallbackOptions(),
): GeoMetrics {
  const straightLineKm = roundKm(haversineKm(origin, target), 2);
  const roadFactor = options.roadFactor ?? DEFAULT_ROAD_FACTOR;
  const avgSpeedKph = options.avgSpeedKph ?? DEFAULT_AVG_SPEED_KPH;
  const roadKm = roundKm(straightLineKm * roadFactor, 2);
  const etaMinutes = roadKm === 0 ? 0 : Math.max(3, Math.round((roadKm / avgSpeedKph) * 60));
  return {
    roadKm,
    straightLineKm,
    etaMinutes,
    approximate: true,
    source: 'haversine-road-estimate',
    basis: 'road-estimate',
  };
}

export function listingCoordinates(row: any): LatLngPoint | null {
  const candidates: Array<[unknown, unknown]> = [
    [row?.lat, row?.lng],
    [row?.geo?.coordinates?.[1], row?.geo?.coordinates?.[0]],
    [row?.location?.lat, row?.location?.lng],
  ];
  for (const [rawLat, rawLng] of candidates) {
    if (rawLat === undefined || rawLat === null || rawLng === undefined || rawLng === null) continue;
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }
  return null;
}

/**
 * Resolve metrics for a set of candidate rows. Computes the honest fallback
 * for every row synchronously, then (only when a live provider is ready)
 * refines the nearest top 24 candidates with real road ETA. Provider errors
 * are swallowed per-candidate; fallback remains authoritative.
 */
export async function resolveGeoMetrics(
  origin: LatLngPoint,
  rows: Array<{ id: string; coords: LatLngPoint | null }>,
  routingProvider?: RoutingProvider | null,
  options: { env?: NodeJS.ProcessEnv; roadOptions?: RoadFallbackOptions } = {},
): Promise<Map<string, GeoMetrics>> {
  const roadOptions = options.roadOptions ?? roadFallbackOptions(options.env ?? process.env);
  const metrics = new Map<string, GeoMetrics>();
  for (const row of rows) {
    if (!row.coords) continue;
    metrics.set(row.id, fallbackGeoMetrics(origin, row.coords, roadOptions));
  }
  const provider = routingProvider;
  if (!provider || !provider.live) return metrics;
  const nearest = [...rows]
    .filter((row) => row.coords && metrics.has(row.id))
    .sort((a, b) => (metrics.get(a.id)?.roadKm ?? Infinity) - (metrics.get(b.id)?.roadKm ?? Infinity) || a.id.localeCompare(b.id))
    .slice(0, MAX_PROVIDER_ROUTE_CANDIDATES);
  await Promise.all(
    nearest.map(async (row) => {
      const fallback = metrics.get(row.id);
      if (!fallback || !row.coords) return;
      try {
        const result = await provider.route({ origin, destination: row.coords });
        if (!result || !Number.isFinite(result.distanceKm) || !Number.isFinite(result.durationMin)) return;
        metrics.set(row.id, {
          roadKm: roundKm(Math.max(0, result.distanceKm), 2),
          straightLineKm: fallback.straightLineKm,
          etaMinutes: Math.max(0, Math.round(result.durationMin)),
          approximate: Boolean(result.approximate),
          source: result.provider || provider.name,
          basis: 'provider-road',
        });
      } catch {
        /* provider failure -> keep labelled straight-line fallback */
      }
    }),
  );
  return metrics;
}

export interface RankingFactors {
  eta: number;
  priceFit: number;
  availability: number;
  rating: number;
  trust: number;
  instantBook: number;
  responseSla: number;
}

export interface RankingScore {
  score: number;
  factors: RankingFactors;
}

export function responseSlaScore(seller: any): number {
  const stats = seller?.stats;
  if (!stats || typeof stats !== 'object') return 0;
  if (Number.isFinite(Number(stats.responseSlaScore))) return clamp01(Number(stats.responseSlaScore));
  if (Number.isFinite(Number(stats.responseMinutes))) {
    return clamp01(1 - Number(stats.responseMinutes) / 60);
  }
  return 0;
}

export function computeRankingScore(input: {
  price: number;
  priceMin: number;
  priceMax: number;
  geo?: GeoMetrics | null;
  radiusKm?: number;
  available: number;
  rating?: number;
  trustCount?: number;
  instantBook?: boolean;
  responseSla?: number;
  weights?: RankingWeights;
}): RankingScore {
  const weights = input.weights ?? DEFAULT_RANKING_WEIGHTS;
  const radius = Math.max(1, Number(input.radiusKm) || 40);
  const eta = input.geo ? clamp01(1 - input.geo.roadKm / radius) : 0;
  const spread = input.priceMax - input.priceMin;
  const priceFit = spread > 0 ? clamp01(1 - (input.price - input.priceMin) / spread) : 1;
  const factors: RankingFactors = {
    eta: Number(eta.toFixed(4)),
    priceFit: Number(priceFit.toFixed(4)),
    availability: clamp01(Number(input.available) || 0),
    rating: clamp01(Number(input.rating ?? 0) / 5),
    trust: clamp01(Number(input.trustCount ?? 0) / 5),
    instantBook: input.instantBook ? 1 : 0,
    responseSla: clamp01(Number(input.responseSla ?? 0)),
  };
  const score =
    weights.eta * factors.eta +
    weights.priceFit * factors.priceFit +
    weights.availability * factors.availability +
    weights.rating * factors.rating +
    weights.trust * factors.trust +
    weights.instantBook * factors.instantBook +
    weights.responseSla * factors.responseSla;
  return { score: Number(clamp01(score).toFixed(4)), factors };
}

export interface DistanceBandDef {
  id: string;
  label: string;
  minKm: number;
  maxKm: number;
}

export const DISTANCE_BAND_DEFS: DistanceBandDef[] = [
  { id: '0-2', label: '0–2 km', minKm: 0, maxKm: 2 },
  { id: '2-5', label: '2–5 km', minKm: 2, maxKm: 5 },
  { id: '5-10', label: '5–10 km', minKm: 5, maxKm: 10 },
  { id: '10-20', label: '10–20 km', minKm: 10, maxKm: 20 },
  { id: '20-40', label: '20–40 km', minKm: 20, maxKm: 40 },
];

export function buildDistanceBands(distancesKm: number[]): Array<{
  id: string;
  label: string;
  minKm: number;
  maxKm: number;
  count: number;
  approximate: true;
}> {
  return DISTANCE_BAND_DEFS.map((band) => ({
    ...band,
    count: distancesKm.filter((distance) =>
      band.id === '20-40' ? distance >= band.minKm && distance <= band.maxKm : distance >= band.minKm && distance < band.maxKm,
    ).length,
    approximate: true as const,
  }));
}
