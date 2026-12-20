import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { assertMagicBytes } from '../../uploads/storage.provider';

export const PROOF_MEDIA_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ProofMediaMimeType = (typeof PROOF_MEDIA_ALLOWED_MIME_TYPES)[number];
export const PROOF_MEDIA_STAGES = ['pickup', 'drop', 'rto'] as const;
export type ProofMediaStage = (typeof PROOF_MEDIA_STAGES)[number];
export const PROOF_MEDIA_KINDS = ['photo', 'signature'] as const;
export type ProofMediaKind = (typeof PROOF_MEDIA_KINDS)[number];

export const DELIVERY_PROOF_DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
export const DELIVERY_PROOF_MIN_MAX_BYTES = 1024;
/** Capped below 7 MiB so base64 JSON stays within the 10 MiB express body limit. */
export const DELIVERY_PROOF_MAX_MAX_BYTES = 7 * 1024 * 1024;
export const DELIVERY_PROOF_DEFAULT_ORPHAN_TTL_HOURS = 24;
export const DELIVERY_PROOF_MIN_ORPHAN_TTL_HOURS = 1;
export const DELIVERY_PROOF_MAX_ORPHAN_TTL_HOURS = 720;
export const DELIVERY_PROOF_DEFAULT_URL_TTL_SEC = 900;
export const DELIVERY_PROOF_MIN_URL_TTL_SEC = 60;
export const DELIVERY_PROOF_MAX_URL_TTL_SEC = 86400;

const EXT_BY_MIME: Record<string, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveProofMaxBytes(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_PROOF_MAX_BYTES', DELIVERY_PROOF_DEFAULT_MAX_BYTES),
    DELIVERY_PROOF_MIN_MAX_BYTES,
    DELIVERY_PROOF_MAX_MAX_BYTES,
  );
}

export function resolveProofOrphanTtlHours(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_PROOF_ORPHAN_TTL_HOURS', DELIVERY_PROOF_DEFAULT_ORPHAN_TTL_HOURS),
    DELIVERY_PROOF_MIN_ORPHAN_TTL_HOURS,
    DELIVERY_PROOF_MAX_ORPHAN_TTL_HOURS,
  );
}

export function resolveProofUrlTtlSec(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_PROOF_URL_TTL_SEC', DELIVERY_PROOF_DEFAULT_URL_TTL_SEC),
    DELIVERY_PROOF_MIN_URL_TTL_SEC,
    DELIVERY_PROOF_MAX_URL_TTL_SEC,
  );
}

/** Decode a base64 (or data URL) upload with strict size/format checks. */
export function decodeProofMediaBase64(dataBase64: unknown, maxBytes: number): Buffer {
  let raw = String(dataBase64 ?? '').trim();
  const dataUrlMatch = /^data:([a-z0-9.+/-]+);base64,(.*)$/is.exec(raw);
  if (dataUrlMatch) raw = dataUrlMatch[2];
  if (!raw) {
    throw new BadRequestException({ code: 'PROOF_FILE_EMPTY', message: 'Proof media data is empty' });
  }
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) {
    throw new BadRequestException({ code: 'PROOF_DATA_INVALID', message: 'Proof media must be valid base64' });
  }
  let buffer: Buffer;
  try {
    buffer = Buffer.from(raw.replace(/\s+/g, ''), 'base64');
  } catch {
    throw new BadRequestException({ code: 'PROOF_DATA_INVALID', message: 'Proof media must be valid base64' });
  }
  if (!buffer.length) {
    throw new BadRequestException({ code: 'PROOF_FILE_EMPTY', message: 'Proof media data is empty' });
  }
  if (buffer.length > maxBytes) {
    throw new BadRequestException({
      code: 'PROOF_FILE_TOO_LARGE',
      message: `Proof media exceeds the maximum size of ${maxBytes} bytes`,
      maxBytes,
      sizeBytes: buffer.length,
    });
  }
  return buffer;
}

export function sanitizeProofFileName(fileName: unknown, mimeType: string): string {
  const base = String(fileName ?? '')
    .trim()
    .split(/[\\/]/)
    .pop() || '';
  const cleaned = base
    .split('')
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code > 0x1f && code !== 0x7f && char !== '"';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 120) {
    throw new BadRequestException({
      code: 'PROOF_FILE_NAME_INVALID',
      message: 'fileName must be 1-120 characters without control characters',
    });
  }
  const dot = cleaned.lastIndexOf('.');
  const ext = dot >= 0 ? cleaned.slice(dot + 1).toLowerCase() : '';
  const allowedExts = EXT_BY_MIME[mimeType] ?? [];
  if (!ext || !allowedExts.includes(ext)) {
    throw new BadRequestException({
      code: 'PROOF_FILE_NAME_INVALID',
      message: `File extension must match mimeType ${mimeType}`,
    });
  }
  return cleaned;
}

export function validateProofMediaBytes(buffer: Buffer, mimeType: unknown): ProofMediaMimeType {
  const mime = String(mimeType ?? '').trim().toLowerCase();
  if (!(PROOF_MEDIA_ALLOWED_MIME_TYPES as readonly string[]).includes(mime)) {
    throw new BadRequestException({
      code: 'PROOF_MIME_UNSUPPORTED',
      message: 'Only JPEG, PNG or WebP proof images are supported',
    });
  }
  try {
    assertMagicBytes(buffer, mime);
  } catch {
    throw new BadRequestException({
      code: 'PROOF_FILE_INVALID',
      message: 'Proof file content does not match its declared image type',
    });
  }
  return mime as ProofMediaMimeType;
}

export function computeImageSha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function validateProofGeo(geo: unknown): { lat: number; lng: number } | undefined {
  if (geo === undefined || geo === null) return undefined;
  if (typeof geo !== 'object' || Array.isArray(geo)) {
    throw new BadRequestException({ code: 'PROOF_GEO_INVALID', message: 'geo must contain lat/lng' });
  }
  const lat = Number((geo as any).lat);
  const lng = Number((geo as any).lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new BadRequestException({ code: 'PROOF_GEO_INVALID', message: 'geo.lat/lng must be valid coordinates' });
  }
  return { lat, lng };
}

export interface ProofWatermarkInput {
  jobId: string;
  stage: ProofMediaStage;
  kind: ProofMediaKind;
  capturedAt: Date;
  now: Date;
  geo?: { lat: number; lng: number };
  accuracyM?: number;
  deviceId?: string;
  imageHash: string;
}

export interface ProofWatermark {
  text: string;
  capturedAt: string;
  serverTimestamp: string;
  jobId: string;
  stage: ProofMediaStage;
  kind: ProofMediaKind;
  geo: { lat: number; lng: number } | null;
  accuracyM: number | null;
  deviceId: string | null;
  imageHash: string;
  source: string;
}

/** Deterministic GPS + timestamp watermark metadata embedded with every proof upload. */
export function buildProofWatermark(input: ProofWatermarkInput): ProofWatermark {
  const geo = input.geo ? { lat: input.geo.lat, lng: input.geo.lng } : null;
  const accuracyM =
    input.accuracyM !== undefined && input.accuracyM !== null && Number.isFinite(Number(input.accuracyM))
      ? Math.max(0, Math.round(Number(input.accuracyM)))
      : null;
  const geoText = geo
    ? `${geo.lat.toFixed(5)},${geo.lng.toFixed(5)}${accuracyM !== null ? ` (±${accuracyM}m)` : ''}`
    : 'unavailable';
  const deviceId = input.deviceId ? String(input.deviceId).slice(0, 120) : null;
  const text = [
    'WheelHouse',
    `job=${input.jobId}`,
    `stage=${input.stage}`,
    `kind=${input.kind}`,
    `captured=${input.capturedAt.toISOString()}`,
    `server=${input.now.toISOString()}`,
    `geo=${geoText}`,
    `sha256=${input.imageHash}`,
  ].join(' | ');
  return {
    text,
    capturedAt: input.capturedAt.toISOString(),
    serverTimestamp: input.now.toISOString(),
    jobId: input.jobId,
    stage: input.stage,
    kind: input.kind,
    geo,
    accuracyM,
    deviceId,
    imageHash: input.imageHash,
    source: 'delivery_proof_pipeline_v1',
  };
}

export function computeProofMediaHash(input: {
  companyId: string;
  jobId: string;
  stage: string;
  kind: string;
  imageHash: string;
  watermarkedAt: string;
  capturedAt: string;
  geo?: { lat: number; lng: number };
  accuracyM?: number;
  deviceId?: string;
}): string {
  const canonical = JSON.stringify({
    companyId: input.companyId,
    jobId: input.jobId,
    stage: input.stage,
    kind: input.kind,
    imageHash: input.imageHash,
    watermarkedAt: input.watermarkedAt,
    capturedAt: input.capturedAt,
    geo: input.geo ? { lat: input.geo.lat, lng: input.geo.lng } : null,
    accuracyM: input.accuracyM ?? null,
    deviceId: input.deviceId ?? null,
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export function isProofStageAllowedForJobStatus(stage: string, jobStatus: string): boolean {
  const status = String(jobStatus ?? '');
  if (stage === 'pickup') {
    return ['rider_assigned', 'en_route_pickup', 'arrived_pickup'].includes(status);
  }
  if (stage === 'drop') {
    return ['picked_up', 'in_transit', 'arrived_drop'].includes(status);
  }
  if (stage === 'rto') {
    return status === 'rto_in_progress';
  }
  return false;
}

export function proofOrphanCutoff(now: Date, ttlHours: number): Date {
  return new Date(now.getTime() - ttlHours * 60 * 60 * 1000);
}

export function isProofMediaOrphaned(
  media: { linkedProofId?: string | null; legalHold?: boolean; uploadedAt?: Date | string },
  cutoff: Date,
): boolean {
  if (media?.legalHold === true) return false;
  if (media?.linkedProofId) return false;
  const uploadedAt = media?.uploadedAt instanceof Date ? media.uploadedAt : new Date(String(media?.uploadedAt ?? ''));
  if (!Number.isFinite(uploadedAt.getTime())) return false;
  return uploadedAt.getTime() <= cutoff.getTime();
}
