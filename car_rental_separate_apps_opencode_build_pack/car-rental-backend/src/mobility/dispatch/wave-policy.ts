/**
 * Shared wave dispatch + offer lifecycle policy (Phase 2.1).
 * Generalizes delivery's wave-dispatch-policy with configurable env keys so
 * rides dispatch can reuse identical clamping/wave/offer TTL semantics.
 */
export type DispatchMode = 'sequential' | 'micro_batch';

export interface WaveDefinition {
  wave: number;
  startSec: number;
  endSec: number;
  radiusKm: number;
  maxEtaMin: number;
  maxOffers: number;
}

export interface WaveDispatchPolicy {
  mode: DispatchMode;
  offerTtlSeconds: number;
  microBatchSize: number;
  maxCandidates: number;
  waves: WaveDefinition[];
  allowBackhaul: boolean;
  backhaulMaxDistanceKm: number;
  backhaulMaxEtaMin: number;
  backhaulRequireCustomerConfirmation: boolean;
}

export interface WaveDispatchPolicyOverrides {
  mode?: DispatchMode;
  offerTtlSeconds?: number;
  microBatchSize?: number;
  maxCandidates?: number;
  waves?: Array<Partial<Pick<WaveDefinition, 'radiusKm' | 'maxEtaMin' | 'maxOffers'>> & { wave: number }>;
  allowBackhaul?: boolean;
  backhaulMaxDistanceKm?: number;
  backhaulMaxEtaMin?: number;
  backhaulRequireCustomerConfirmation?: boolean;
}

export const DEFAULT_DISPATCH_MODE: DispatchMode = 'sequential';
export const DEFAULT_OFFER_TTL_SECONDS = 15;
export const MIN_OFFER_TTL_SECONDS = 3;
export const MAX_OFFER_TTL_SECONDS = 120;
export const DEFAULT_MICRO_BATCH_SIZE = 2;
export const MIN_MICRO_BATCH_SIZE = 2;
export const MAX_MICRO_BATCH_SIZE = 3;
export const DEFAULT_DISPATCH_MAX_CANDIDATES = 100;
export const MIN_DISPATCH_MAX_CANDIDATES = 1;
export const MAX_DISPATCH_MAX_CANDIDATES = 500;
export const DEFAULT_MAX_OFFERS_PER_WAVE = 3;
export const MIN_MAX_OFFERS_PER_WAVE = 1;
export const MAX_MAX_OFFERS_PER_WAVE = 10;
export const DEFAULT_WAVE_END_SECONDS = { 1: 15, 2: 35, 3: 60 } as const;
export const MIN_WAVE1_END_SECONDS = 5;
export const MAX_WAVE1_END_SECONDS = 300;
export const MIN_WAVE_WINDOW_SECONDS = 1;
export const MAX_WAVE_END_SECONDS = 900;
export const DEFAULT_BACKHAUL_MAX_DISTANCE_KM = 0.5;
export const MIN_BACKHAUL_MAX_DISTANCE_KM = 0.05;
export const MAX_BACKHAUL_MAX_DISTANCE_KM = 5;
export const DEFAULT_BACKHAUL_MAX_ETA_MIN = 2;
export const MIN_BACKHAUL_MAX_ETA_MIN = 0.5;
export const MAX_BACKHAUL_MAX_ETA_MIN = 30;
export const DEFAULT_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION = true;

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseEnvNumber(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseEnvBool(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return fallback;
}

function normalizeMode(raw: unknown): DispatchMode {
  const value = String(raw ?? '').trim().toLowerCase();
  return value === 'micro_batch' || value === 'micro-batch' ? 'micro_batch' : 'sequential';
}

function overrideOrEnvNumber(
  override: number | undefined,
  env: NodeJS.ProcessEnv,
  envKey: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = override !== undefined && override !== null ? Number(override) : parseEnvNumber(env?.[envKey], fallback);
  if (!Number.isFinite(raw)) return clampNumber(fallback, min, max);
  return clampNumber(raw, min, max);
}

export interface WavePolicyEnvKeys {
  wave1End: string;
  wave2End: string;
  wave3End: string;
  mode: string;
  offerTtlSeconds: string;
  microBatchSize: string;
  maxCandidates: string;
  backhaulCustomerConfirmation: string;
}

export interface ResolveWavePolicyConfig {
  envKeys: WavePolicyEnvKeys;
  defaultWaveEnds?: { 1: number; 2: number; 3: number };
  allowBackhaulDefault: boolean;
  backhaulMaxDistanceDefault?: number;
  backhaulMaxEtaDefault?: number;
  backhaulRequireCustomerConfirmationDefault?: boolean;
}

/** Generic wave dispatch policy resolver (all values clamped, deterministic). */
export function resolveWavePolicy(
  env: NodeJS.ProcessEnv = process.env,
  overrides: WaveDispatchPolicyOverrides = {},
  config: ResolveWavePolicyConfig,
): WaveDispatchPolicy {
  const keys = config.envKeys;
  const defaultEnds = config.defaultWaveEnds ?? DEFAULT_WAVE_END_SECONDS;
  const wave1End = overrideOrEnvNumber(
    undefined,
    env,
    keys.wave1End,
    defaultEnds[1],
    MIN_WAVE1_END_SECONDS,
    MAX_WAVE1_END_SECONDS,
  );
  const wave2Raw = parseEnvNumber(env?.[keys.wave2End], Math.max(defaultEnds[2], wave1End + MIN_WAVE_WINDOW_SECONDS));
  const wave2End = clampNumber(
    Math.max(wave2Raw, wave1End + MIN_WAVE_WINDOW_SECONDS),
    wave1End + MIN_WAVE_WINDOW_SECONDS,
    MAX_WAVE_END_SECONDS,
  );
  const wave3Raw = parseEnvNumber(env?.[keys.wave3End], Math.max(defaultEnds[3], wave2End + MIN_WAVE_WINDOW_SECONDS));
  const wave3End = clampNumber(
    Math.max(wave3Raw, wave2End + MIN_WAVE_WINDOW_SECONDS),
    wave2End + MIN_WAVE_WINDOW_SECONDS,
    MAX_WAVE_END_SECONDS,
  );

  const waves: WaveDefinition[] = [
    { wave: 1, startSec: 0, endSec: wave1End, radiusKm: 2, maxEtaMin: 8, maxOffers: DEFAULT_MAX_OFFERS_PER_WAVE },
    { wave: 2, startSec: wave1End, endSec: wave2End, radiusKm: 5, maxEtaMin: 20, maxOffers: DEFAULT_MAX_OFFERS_PER_WAVE },
    { wave: 3, startSec: wave2End, endSec: wave3End, radiusKm: 10, maxEtaMin: 40, maxOffers: DEFAULT_MAX_OFFERS_PER_WAVE },
  ];

  if (Array.isArray(overrides.waves)) {
    for (const patch of overrides.waves) {
      if (!patch || !Number.isFinite(Number(patch.wave))) continue;
      const target = waves.find((wave) => wave.wave === Number(patch.wave));
      if (!target) continue;
      if (patch.radiusKm !== undefined) target.radiusKm = clampNumber(Number(patch.radiusKm), 0.05, 50);
      if (patch.maxEtaMin !== undefined) target.maxEtaMin = clampNumber(Number(patch.maxEtaMin), 0.5, 240);
      if (patch.maxOffers !== undefined) {
        target.maxOffers = clampNumber(Math.trunc(Number(patch.maxOffers)), MIN_MAX_OFFERS_PER_WAVE, MAX_MAX_OFFERS_PER_WAVE);
      }
    }
  }

  const mode = overrides.mode !== undefined ? normalizeMode(overrides.mode) : normalizeMode(env?.[keys.mode]);
  const offerTtlSeconds = overrideOrEnvNumber(
    overrides.offerTtlSeconds,
    env,
    keys.offerTtlSeconds,
    DEFAULT_OFFER_TTL_SECONDS,
    MIN_OFFER_TTL_SECONDS,
    MAX_OFFER_TTL_SECONDS,
  );
  const microBatchSize = Math.trunc(
    overrideOrEnvNumber(
      overrides.microBatchSize,
      env,
      keys.microBatchSize,
      DEFAULT_MICRO_BATCH_SIZE,
      MIN_MICRO_BATCH_SIZE,
      MAX_MICRO_BATCH_SIZE,
    ),
  );
  const maxCandidates = Math.trunc(
    overrideOrEnvNumber(
      overrides.maxCandidates,
      env,
      keys.maxCandidates,
      DEFAULT_DISPATCH_MAX_CANDIDATES,
      MIN_DISPATCH_MAX_CANDIDATES,
      MAX_DISPATCH_MAX_CANDIDATES,
    ),
  );
  const allowBackhaul = overrides.allowBackhaul !== undefined ? overrides.allowBackhaul === true : config.allowBackhaulDefault;
  const backhaulMaxDistanceKm = clampNumber(
    overrides.backhaulMaxDistanceKm !== undefined
      ? Number(overrides.backhaulMaxDistanceKm)
      : config.backhaulMaxDistanceDefault ?? DEFAULT_BACKHAUL_MAX_DISTANCE_KM,
    MIN_BACKHAUL_MAX_DISTANCE_KM,
    MAX_BACKHAUL_MAX_DISTANCE_KM,
  );
  const backhaulMaxEtaMin = clampNumber(
    overrides.backhaulMaxEtaMin !== undefined
      ? Number(overrides.backhaulMaxEtaMin)
      : config.backhaulMaxEtaDefault ?? DEFAULT_BACKHAUL_MAX_ETA_MIN,
    MIN_BACKHAUL_MAX_ETA_MIN,
    MAX_BACKHAUL_MAX_ETA_MIN,
  );
  const backhaulRequireCustomerConfirmation =
    overrides.backhaulRequireCustomerConfirmation !== undefined
      ? overrides.backhaulRequireCustomerConfirmation === true
      : parseEnvBool(
          env?.[keys.backhaulCustomerConfirmation],
          config.backhaulRequireCustomerConfirmationDefault ?? DEFAULT_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION,
        );

  return {
    mode,
    offerTtlSeconds,
    microBatchSize,
    maxCandidates,
    waves,
    allowBackhaul,
    backhaulMaxDistanceKm,
    backhaulMaxEtaMin,
    backhaulRequireCustomerConfirmation,
  };
}

export function effectiveDispatchBatchSize(policy: WaveDispatchPolicy): number {
  if (policy.mode !== 'micro_batch') return 1;
  return clampNumber(
    Math.trunc(Number(policy.microBatchSize) || DEFAULT_MICRO_BATCH_SIZE),
    MIN_MICRO_BATCH_SIZE,
    MAX_MICRO_BATCH_SIZE,
  );
}

export function getWaveDefinition(policy: WaveDispatchPolicy, wave: number): WaveDefinition | null {
  return policy.waves.find((entry) => entry.wave === Number(wave)) ?? null;
}

/** Resolve the active wave from elapsed dispatch seconds; null = exhausted. */
export function resolveWaveAtElapsed(
  elapsedSeconds: number,
  policy: WaveDispatchPolicy,
): { wave: WaveDefinition | null; elapsedSec: number } {
  const elapsed = Number.isFinite(Number(elapsedSeconds)) ? Math.max(0, Number(elapsedSeconds)) : 0;
  const wave = policy.waves.find((entry) => elapsed >= entry.startSec && elapsed < entry.endSec) ?? null;
  return { wave, elapsedSec: Math.round(elapsed * 1000) / 1000 };
}

export function computeOfferExpiresAt(now: Date, ttlSeconds: number): Date {
  const ttl = clampNumber(Math.trunc(Number(ttlSeconds)), MIN_OFFER_TTL_SECONDS, MAX_OFFER_TTL_SECONDS);
  return new Date(now.getTime() + ttl * 1000);
}

export function isOfferExpired(expiresAt: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!expiresAt) return true;
  const date = expiresAt instanceof Date ? expiresAt : new Date(String(expiresAt));
  if (!Number.isFinite(date.getTime())) return true;
  return date.getTime() <= now.getTime();
}
