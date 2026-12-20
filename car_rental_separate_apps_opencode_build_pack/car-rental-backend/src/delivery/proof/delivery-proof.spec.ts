import 'reflect-metadata';
import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { MAINTENANCE_JOBS } from '../../common/scheduler/maintenance-jobs';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { RiderJobFlowService } from '../rider-flow/rider-job-flow.service';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import {
  DeliveryProofAdminController,
  RiderProofController,
} from './delivery-proof.controller';
import { DeliveryProofService } from './delivery-proof.service';
import {
  DELIVERY_PROOF_DEFAULT_MAX_BYTES,
  DELIVERY_PROOF_DEFAULT_ORPHAN_TTL_HOURS,
  DELIVERY_PROOF_DEFAULT_URL_TTL_SEC,
  DELIVERY_PROOF_MAX_MAX_BYTES,
  DELIVERY_PROOF_MAX_ORPHAN_TTL_HOURS,
  DELIVERY_PROOF_MIN_MAX_BYTES,
  DELIVERY_PROOF_MIN_ORPHAN_TTL_HOURS,
  buildProofWatermark,
  computeImageSha256,
  computeProofMediaHash,
  decodeProofMediaBase64,
  isProofMediaOrphaned,
  isProofStageAllowedForJobStatus,
  proofOrphanCutoff,
  resolveProofMaxBytes,
  resolveProofOrphanTtlHours,
  resolveProofUrlTtlSec,
  sanitizeProofFileName,
  validateProofGeo,
  validateProofMediaBytes,
} from './proof-media.rules';
import { ProofMediaSchema } from './schemas/proof-media.schema';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const HOUR = 3600_000;
const ENV = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;
const RIDER_1 = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const RIDER_2 = { companyId: 'comp_a', riderId: 'rider_2' } as any;
const ADMIN_A = { companyId: 'comp_a', sub: 'admin_1' } as any;
const ADMIN_B = { companyId: 'comp_b', sub: 'admin_2' } as any;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function png(tag = 'a'): Buffer {
  return Buffer.concat([PNG_SIG, Buffer.from(`wheelhouse-proof-image-${tag}`)]);
}
function jpeg(tag = 'a'): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`wheelhouse-proof-${tag}`)]);
}

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed.getTime();
  }
  return value;
}

function valuesEqual(actual: any, expected: any): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (expected instanceof Date || actual instanceof Date) {
    return comparable(actual) === comparable(expected);
  }
  if (typeof expected === 'number' || typeof actual === 'number') return Number(actual) === Number(expected);
  return actual === expected || String(actual) === String(expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      const clauses = Array.isArray(expected) ? expected : [];
      if (!clauses.some((clause) => matchesFilter(doc, clause))) return false;
      continue;
    }
    const actual = doc?.[key];
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !Array.isArray(expected)
    ) {
      for (const [op, value] of Object.entries(expected)) {
        if (op === '$exists') {
          if (Boolean(value) !== (actual !== undefined)) return false;
        } else if (op === '$in') {
          if (!(value as any[]).some((entry) => valuesEqual(actual, entry))) return false;
        } else if (op === '$gte') {
          if (!(comparable(actual) >= comparable(value))) return false;
        } else if (op === '$lte') {
          if (!(comparable(actual) <= comparable(value))) return false;
        } else if (op === '$ne') {
          if (valuesEqual(actual, value)) return false;
        } else {
          return false;
        }
      }
      continue;
    }
    if (!valuesEqual(actual, expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): boolean {
  let changed = false;
  for (const [key, value] of Object.entries(update.$set ?? {})) {
    if (!valuesEqual(doc[key], value)) changed = true;
    doc[key] = clone(value);
  }
  for (const key of Object.keys(update.$unset ?? {})) {
    if (doc[key] !== undefined) changed = true;
    delete doc[key];
  }
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
    changed = true;
  }
  for (const [key, value] of Object.entries(update.$addToSet ?? {})) {
    const list: any[] = Array.isArray(doc[key]) ? [...doc[key]] : [];
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (!list.some((entry) => valuesEqual(entry, item))) {
        list.push(clone(item));
        changed = true;
      }
    }
    doc[key] = list;
  }
  return changed;
}

class FakeJobModel {
  rows: any[];

  constructor(seed: any[]) {
    this.rows = seed.map(clone);
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter)) ?? null;
    return { lean: async () => (row ? clone(row) : null) };
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    const changed = applyUpdate(row, update);
    return { matchedCount: 1, modifiedCount: changed ? 1 : 0 };
  }
}

class FakeProofMediaModel {
  rows: any[];
  failCreate?: any;

  constructor(seed: any[] = []) {
    this.rows = seed.map(clone);
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter)) ?? null;
    return { lean: async () => (row ? clone(row) : null) };
  }

  find(filter: Record<string, any> = {}) {
    const state: { sort?: Record<string, number>; skip?: number; limit?: number } = {};
    const query: any = {
      sort(sortSpec: Record<string, number>) {
        state.sort = sortSpec;
        return query;
      },
      skip(count: number) {
        state.skip = count;
        return query;
      },
      limit(count: number) {
        state.limit = count;
        return query;
      },
      lean: async () => {
        let rows = this.rows.filter((entry) => matchesFilter(entry, filter)).map(clone);
        if (state.sort) {
          const [field, direction] = Object.entries(state.sort)[0] ?? [];
          if (field) {
            rows = rows.sort((a, b) => {
              const left = comparable(a[field]);
              const right = comparable(b[field]);
              if (left === right) return 0;
              return (left < right ? -1 : 1) * (direction === -1 ? -1 : 1);
            });
          }
        }
        if (state.skip) rows = rows.slice(state.skip);
        if (state.limit !== undefined) rows = rows.slice(0, state.limit);
        return rows;
      },
    };
    return query;
  }

  async create(input: any) {
    if (this.failCreate) throw this.failCreate;
    if (
      this.rows.some(
        (row) => row.companyId === input.companyId && row.imageHash === input.imageHash,
      )
    ) {
      const err: any = new Error('E11000 duplicate key error');
      err.code = 11000;
      throw err;
    }
    this.rows.push(clone(input));
    return clone(input);
  }

  async updateMany(filter: Record<string, any>, update: Record<string, any>) {
    let matchedCount = 0;
    let modifiedCount = 0;
    for (const row of this.rows) {
      if (!matchesFilter(row, filter)) continue;
      matchedCount += 1;
      if (applyUpdate(row, update)) modifiedCount += 1;
    }
    return { matchedCount, modifiedCount };
  }

  async deleteOne(filter: Record<string, any>) {
    const index = this.rows.findIndex((row) => matchesFilter(row, filter));
    if (index < 0) return { deletedCount: 0 };
    this.rows.splice(index, 1);
    return { deletedCount: 1 };
  }
}

class FakeProofModel {
  rows: any[] = [];
  async create(input: any) {
    this.rows.push(clone(input));
    return clone(input);
  }
}

function baseJob(overrides: Record<string, any> = {}) {
  const jobId = overrides.jobId ?? 'job_1';
  const riderId = overrides.riderId ?? 'rider_1';
  return {
    jobId,
    companyId: 'comp_a',
    status: 'arrived_pickup',
    assignment: {
      assignmentId: `asg_${jobId}`,
      riderId,
      status: 'arrived_pickup',
      leaseExpiresAt: new Date(NOW.getTime() + HOUR),
    },
    riskFlags: [],
    ...overrides,
  };
}

function uploadDto(overrides: Record<string, any> = {}) {
  return {
    stage: 'pickup',
    kind: 'photo',
    fileName: 'pickup-seal.png',
    mimeType: 'image/png',
    dataBase64: png('default').toString('base64'),
    capturedAt: new Date(NOW.getTime() - 60_000).toISOString(),
    geo: { lat: 12.9716, lng: 77.5946 },
    accuracyM: 12,
    deviceId: 'rider-device-1',
    ...overrides,
  } as any;
}

function makeHarness(
  jobs: any[] = [baseJob()],
  options: { media?: any[]; storage?: any; fraud?: any } = {},
) {
  const jobModel = new FakeJobModel(jobs);
  const proofMedia = new FakeProofMediaModel(options.media ?? []);
  const files = new Map<string, any>();
  let seq = 0;
  const savePrivate = jest.fn(
    async (
      buffer: Buffer,
      originalName: string,
      mime: string,
      category: string,
      ttlSeconds: number,
      companyId?: string,
    ) => {
      seq += 1;
      const ext = String(originalName).split('.').pop();
      const fileRef = `private/${category}/2026/12/media_${seq}.${ext}`;
      files.set(fileRef, { buffer: Buffer.from(buffer), mime, companyId, ttlSeconds });
      return {
        fileRef,
        url: `/unsigned/${fileRef}`,
        mime,
        size: buffer.length,
        originalName,
      };
    },
  );
  const deleteFile = jest.fn(async (fileRef: string) => {
    files.delete(fileRef);
  });
  const signedPrivateUrl = jest.fn(
    (fileRef: string, exp?: number, companyId?: string) =>
      `/api/v1/media/private/${fileRef.replace(/^private\//, '')}?exp=${exp}&token=signed-token${
        companyId ? `&cid=${encodeURIComponent(companyId)}` : ''
      }`,
  );
  const storage =
    options.storage ??
    ({
      savePrivate,
      deleteFile,
      signedPrivateUrl,
      getProviderName: () => 'local-dev',
    } as any);
  const audits: any[] = [];
  const audit = {
    write: jest.fn(async (entry: any) => {
      audits.push(clone(entry));
    }),
  };
  const service = new DeliveryProofService(proofMedia as any, jobModel as any, storage, audit as any, options.fraud);
  return { jobs: jobModel, proofMedia, storage, savePrivate, deleteFile, signedPrivateUrl, files, audits, audit, service };
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

describe('proof media rules + manifest (Chunk 6.2)', () => {
  it('resolves env bounds and validates upload bytes/names/watermarks deterministically', async () => {
    expect(DELIVERY_PROOF_DEFAULT_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(DELIVERY_PROOF_MIN_MAX_BYTES).toBe(1024);
    expect(DELIVERY_PROOF_MAX_MAX_BYTES).toBe(7 * 1024 * 1024);
    expect(resolveProofMaxBytes({})).toBe(DELIVERY_PROOF_DEFAULT_MAX_BYTES);
    expect(resolveProofMaxBytes({ DELIVERY_PROOF_MAX_BYTES: '10' })).toBe(DELIVERY_PROOF_MIN_MAX_BYTES);
    expect(resolveProofMaxBytes({ DELIVERY_PROOF_MAX_BYTES: '999999999' })).toBe(DELIVERY_PROOF_MAX_MAX_BYTES);
    expect(resolveProofMaxBytes({ DELIVERY_PROOF_MAX_BYTES: 'nope' })).toBe(DELIVERY_PROOF_DEFAULT_MAX_BYTES);

    expect(resolveProofOrphanTtlHours({})).toBe(DELIVERY_PROOF_DEFAULT_ORPHAN_TTL_HOURS);
    expect(resolveProofOrphanTtlHours({ DELIVERY_PROOF_ORPHAN_TTL_HOURS: '0' })).toBe(DELIVERY_PROOF_MIN_ORPHAN_TTL_HOURS);
    expect(resolveProofOrphanTtlHours({ DELIVERY_PROOF_ORPHAN_TTL_HOURS: '9999' })).toBe(DELIVERY_PROOF_MAX_ORPHAN_TTL_HOURS);

    expect(resolveProofUrlTtlSec({})).toBe(DELIVERY_PROOF_DEFAULT_URL_TTL_SEC);
    expect(resolveProofUrlTtlSec({ DELIVERY_PROOF_URL_TTL_SEC: '5' })).toBe(60);
    expect(resolveProofUrlTtlSec({ DELIVERY_PROOF_URL_TTL_SEC: '999999' })).toBe(86400);

    // Base64 / data URL decoding + strict validation.
    const bytes = png('rules');
    expect(decodeProofMediaBase64(bytes.toString('base64'), 1024 * 1024).equals(bytes)).toBe(true);
    expect(
      decodeProofMediaBase64(`data:image/png;base64,${bytes.toString('base64')}`, 1024 * 1024).equals(bytes),
    ).toBe(true);
    expect(() => decodeProofMediaBase64('', 1024)).toThrow(BadRequestException);
    expect(() => decodeProofMediaBase64('not base64 !!!', 1024)).toThrow(BadRequestException);
    const tooLarge = await captureError(async () => decodeProofMediaBase64(bytes.toString('base64'), 8));
    expect(tooLarge).toBeInstanceOf(BadRequestException);

    expect(validateProofMediaBytes(bytes, 'image/png')).toBe('image/png');
    expect(validateProofMediaBytes(jpeg('x'), 'image/jpeg')).toBe('image/jpeg');
    const webp = Buffer.concat([
      Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]),
      Buffer.from('WEBP'),
      Buffer.from('payload'),
    ]);
    expect(validateProofMediaBytes(webp, 'image/webp')).toBe('image/webp');
    const badMime = await captureError(async () => validateProofMediaBytes(bytes, 'image/gif'));
    expect(badMime).toBeInstanceOf(BadRequestException);
    const badMagic = await captureError(async () => validateProofMediaBytes(jpeg('x'), 'image/png'));
    expect(badMagic).toBeInstanceOf(BadRequestException);

    expect(sanitizeProofFileName('C:\\tmp\\pickup seal.PNG', 'image/png')).toBe('pickup seal.PNG');
    const badExt = await captureError(async () => sanitizeProofFileName('photo.gif', 'image/png'));
    expect(badExt).toBeInstanceOf(BadRequestException);
    const badName = await captureError(async () => sanitizeProofFileName('../escape', 'image/png'));
    expect(badName).toBeInstanceOf(BadRequestException);

    expect(validateProofGeo({ lat: '12.9', lng: '77.6' })).toEqual({ lat: 12.9, lng: 77.6 });
    expect(validateProofGeo(undefined)).toBeUndefined();
    const badGeo = await captureError(async () => validateProofGeo({ lat: 200, lng: 0 }));
    expect(badGeo).toBeInstanceOf(BadRequestException);

    const imageHash = computeImageSha256(bytes);
    expect(imageHash).toBe(createHash('sha256').update(bytes).digest('hex'));

    const watermarkArgs = {
      jobId: 'job_1',
      stage: 'pickup' as const,
      kind: 'photo' as const,
      capturedAt: new Date(NOW.getTime() - 60_000),
      now: NOW,
      geo: { lat: 12.9716, lng: 77.5946 },
      accuracyM: 12,
      deviceId: 'rider-device-1',
      imageHash,
    };
    const watermark = buildProofWatermark(watermarkArgs);
    expect(watermark).toEqual(buildProofWatermark(watermarkArgs));
    expect(watermark.text).toContain('WheelHouse');
    expect(watermark.text).toContain('job=job_1');
    expect(watermark.text).toContain('stage=pickup');
    expect(watermark.text).toContain('captured=2026-12-19T09:59:00.000Z');
    expect(watermark.text).toContain('server=2026-12-19T10:00:00.000Z');
    expect(watermark.text).toContain('geo=12.97160,77.59460');
    expect(watermark.text).toContain('sha256=' + imageHash);
    expect(buildProofWatermark({ ...watermarkArgs, geo: undefined }).text).toContain('geo=unavailable');

    const hashInput = {
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'pickup',
      kind: 'photo',
      imageHash,
      watermarkedAt: NOW.toISOString(),
      capturedAt: new Date(NOW.getTime() - 60_000).toISOString(),
      geo: { lat: 12.9716, lng: 77.5946 },
      accuracyM: 12,
      deviceId: 'rider-device-1',
    };
    const proofHash = computeProofMediaHash(hashInput);
    expect(proofHash).toMatch(/^[a-f0-9]{64}$/);
    expect(computeProofMediaHash({ ...hashInput })).toBe(proofHash);
    expect(computeProofMediaHash({ ...hashInput, imageHash: computeImageSha256(png('other')) })).not.toBe(proofHash);
    expect(computeProofMediaHash({ ...hashInput, calibration: 1 } as any)).toBe(proofHash);
    expect(computeProofMediaHash({ ...hashInput, geo: { lat: 12.9, lng: 77.6 } })).not.toBe(proofHash);

    expect(isProofStageAllowedForJobStatus('pickup', 'arrived_pickup')).toBe(true);
    expect(isProofStageAllowedForJobStatus('pickup', 'picked_up')).toBe(false);
    expect(isProofStageAllowedForJobStatus('drop', 'in_transit')).toBe(true);
    expect(isProofStageAllowedForJobStatus('rto', 'rto_in_progress')).toBe(true);
    expect(isProofStageAllowedForJobStatus('drop', 'rto_in_progress')).toBe(false);

    const cutoff = proofOrphanCutoff(NOW, 24);
    expect(cutoff).toEqual(new Date(NOW.getTime() - 24 * HOUR));
    expect(isProofMediaOrphaned({ uploadedAt: new Date(NOW.getTime() - 25 * HOUR) }, cutoff)).toBe(true);
    expect(isProofMediaOrphaned({ uploadedAt: new Date(NOW.getTime() - 25 * HOUR), linkedProofId: 'prf' }, cutoff)).toBe(false);
    expect(isProofMediaOrphaned({ uploadedAt: new Date(NOW.getTime() - 25 * HOUR), legalHold: true }, cutoff)).toBe(false);
    expect(isProofMediaOrphaned({ uploadedAt: new Date(NOW.getTime() - HOUR) }, cutoff)).toBe(false);
  });

  it('registers the proofmedia schema/indexes to match the delivery manifest and 6.2 route contracts', async () => {
    expect(ProofMediaSchema.get('collection')).toBe('proofmedia');
    const spec = buildDeliveryCollectionSpecs({}).find((entry) => entry.name === 'proofmedia')!;
    expect(spec).toBeTruthy();
    expect(spec.tenantScoped).toBe(true);
    const schemaIndexes = new Map(
      (ProofMediaSchema as any).indexes().map(([key, opts]: any) => [opts?.name, { key, opts }]),
    );
    for (const index of spec.indexes) {
      const found: any = schemaIndexes.get(index.name);
      expect(found).toBeTruthy();
      expect(found.key).toEqual(index.key);
      expect(Boolean(found.opts.unique)).toBe(Boolean(index.unique));
    }
    expect(spec.indexes.map((index) => index.name)).toEqual(
      expect.arrayContaining([
        'ux_proofmedia_media_id',
        'ix_proofmedia_company_job_stage_uploaded',
        'ux_proofmedia_company_image_hash',
        'ix_proofmedia_uploaded_at',
      ]),
    );

    const riderProto = RiderProofController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, RiderProofController)).toBe('rider/jobs');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RiderProofController)).toBe(true);
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderProofController)).toContain(RiderBearerGuard);
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.upload)).toBe(':id/proof/media');
    expect(Reflect.getMetadata(METHOD_METADATA, riderProto.upload)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, riderProto.upload)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, riderProto.upload)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.list)).toBe(':id/proof/media');
    expect(Reflect.getMetadata(METHOD_METADATA, riderProto.list)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.get)).toBe(':id/proof/media/:mediaId');
    expect(Reflect.getMetadata(METHOD_METADATA, riderProto.get)).toBe(RequestMethod.GET);

    const adminProto = DeliveryProofAdminController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryProofAdminController)).toBe('admin/delivery');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, DeliveryProofAdminController)).toContain('settings.manage');
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.list)).toBe('jobs/:id/proof/media');
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.get)).toBe('jobs/:id/proof/media/:mediaId');
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.cleanup)).toBe('proof-media/cleanup');
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.cleanup)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, adminProto.cleanup)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, adminProto.cleanup)).toContain(
      DeliveryIdempotencyInterceptor,
    );

    const expectedRoutes: Array<[string, string, string, string, string, string | undefined]> = [
      ['POST', '/api/v1/rider/jobs/{id}/proof/media', 'riderBearer', 'required', 'ProofMediaDto', 'ProofMediaUploadDto'],
      ['GET', '/api/v1/rider/jobs/{id}/proof/media', 'riderBearer', 'none', 'ProofMediaDto[]', undefined],
      ['GET', '/api/v1/rider/jobs/{id}/proof/media/{mediaId}', 'riderBearer', 'none', 'ProofMediaDto', undefined],
      ['GET', '/api/v1/admin/delivery/jobs/{id}/proof/media', 'bearerAuth', 'none', 'ProofMediaDto[]', undefined],
      ['GET', '/api/v1/admin/delivery/jobs/{id}/proof/media/{mediaId}', 'bearerAuth', 'none', 'ProofMediaDto', undefined],
      ['POST', '/api/v1/admin/delivery/proof-media/cleanup', 'bearerAuth', 'required', 'ProofMediaCleanupResultDto', 'ProofMediaCleanupDto'],
    ];
    for (const [method, path, auth, idempotency, responseDto, requestDto] of expectedRoutes) {
      const route = DELIVERY_ROUTES.find((entry) => entry.method === method && entry.path === path);
      expect(route).toBeTruthy();
      expect(route!.auth).toBe(auth);
      expect(route!.idempotency).toBe(idempotency);
      expect(route!.responseDto).toBe(responseDto);
      expect(route!.requestDto).toBe(requestDto);
    }
    const cleanupRoute = DELIVERY_ROUTES.find(
      (entry) => entry.path === '/api/v1/admin/delivery/proof-media/cleanup',
    )!;
    expect(cleanupRoute.successStatus).toBe(200);
    const uploadRoute = DELIVERY_ROUTES.find(
      (entry) => entry.path === '/api/v1/rider/jobs/{id}/proof/media' && entry.method === 'POST',
    )!;
    expect(uploadRoute.successStatus).toBe(201);
    expect(uploadRoute.requestDto).toBe('ProofMediaUploadDto');
    const listRoute = DELIVERY_ROUTES.find(
      (entry) => entry.path === '/api/v1/rider/jobs/{id}/proof/media' && entry.method === 'GET',
    )!;
    expect(listRoute.queryDto).toBe('PageQueryDto');

    const cleanupJob = MAINTENANCE_JOBS.find((entry) => entry.name === 'delivery-proof-cleanup');
    expect(cleanupJob).toBeTruthy();
    expect(cleanupJob!.every).toBe(6 * HOUR);

    // Admin cleanup controller enforces the Idempotency-Key contract.
    const cleanupService = {
      cleanupForAdmin: jest.fn(async () => ({
        scanned: 0,
        deleted: 0,
        filesDeleted: 0,
        failed: 0,
        generatedAt: NOW.toISOString(),
      })),
    };
    const adminController = new DeliveryProofAdminController(cleanupService as any);
    expect(() => adminController.cleanup(ADMIN_A, {}, undefined)).toThrow(BadRequestException);
    expect(() => adminController.cleanup(ADMIN_A, {}, 'short')).toThrow(BadRequestException);
    await expect(
      adminController.cleanup(ADMIN_A, { olderThanHours: 24 }, 'cleanup-key-0001'),
    ).resolves.toMatchObject({ scanned: 0 });
    expect(cleanupService.cleanupForAdmin).toHaveBeenCalledWith(ADMIN_A, { olderThanHours: 24 });
  });
});

describe('proof media upload pipeline (Chunk 6.2)', () => {
  it('uploads a photo with GPS/timestamp watermark, hashes, audit link and signed URL', async () => {
    const h = makeHarness();
    const bytes = png('upload-1');
    const dto = uploadDto({ dataBase64: bytes.toString('base64') });
    const result = await h.service.uploadProofMedia(RIDER_1, 'job_1', dto, { now: NOW, env: ENV });
    const imageHash = createHash('sha256').update(bytes).digest('hex');

    expect(result).toMatchObject({
      jobId: 'job_1',
      stage: 'pickup',
      kind: 'photo',
      mimeType: 'image/png',
      sizeBytes: bytes.length,
      fileName: 'pickup-seal.png',
      imageHash,
      uploadedBy: 'rider_1',
      capturedAt: '2026-12-19T09:59:00.000Z',
      clientCapturedAt: '2026-12-19T09:59:00.000Z',
      uploadedAt: '2026-12-19T10:00:00.000Z',
      accuracyM: 12,
      deviceId: 'rider-device-1',
      auditAction: 'delivery.proof.media_uploaded',
      storageProvider: 'local-dev',
    });
    expect(result.mediaId).toMatch(/^pmedia_/);
    expect(result.proofHash).toBe(
      computeProofMediaHash({
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        kind: 'photo',
        imageHash,
        watermarkedAt: NOW.toISOString(),
        capturedAt: '2026-12-19T09:59:00.000Z',
        geo: { lat: 12.9716, lng: 77.5946 },
        accuracyM: 12,
        deviceId: 'rider-device-1',
      }),
    );
    expect(result.watermark).toMatchObject({
      jobId: 'job_1',
      stage: 'pickup',
      kind: 'photo',
      capturedAt: '2026-12-19T09:59:00.000Z',
      serverTimestamp: NOW.toISOString(),
      geo: { lat: 12.9716, lng: 77.5946 },
      accuracyM: 12,
      deviceId: 'rider-device-1',
      imageHash,
    });
    expect(String(result.watermark.text)).toContain('geo=12.97160,77.59460');
    expect(String(result.watermark.text)).toContain('captured=2026-12-19T09:59:00.000Z');
    expect(result.fileRef).toBe('private/handover/2026/12/media_1.png');
    expect(result.url).toBe(
      `/api/v1/media/private/handover/2026/12/media_1.png?exp=${Math.floor(NOW.getTime() / 1000) + 900}&token=signed-token&cid=comp_a`,
    );
    expect(h.savePrivate).toHaveBeenCalledTimes(1);
    expect(h.savePrivate.mock.calls[0].slice(1)).toEqual([
      'pickup-seal.png',
      'image/png',
      'handover',
      7 * 24 * 3600,
      'comp_a',
    ]);
    const stored = h.proofMedia.rows[0];
    expect(stored).toMatchObject({
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      stage: 'pickup',
      kind: 'photo',
      imageHash,
      legalHold: false,
      auditAction: 'delivery.proof.media_uploaded',
    });
    expect(stored.linkedProofId).toBeUndefined();
    // Raw bytes are never persisted in metadata/audit/response.
    expect(JSON.stringify(stored)).not.toContain(bytes.toString('base64'));
    expect(JSON.stringify(result)).not.toContain(bytes.toString('base64'));
    expect(h.audits).toHaveLength(1);
    expect(h.audits[0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'rider_1',
      action: 'delivery.proof.media_uploaded',
      entity: 'proof.media',
      entityId: result.mediaId,
    });
    expect(h.audits[0].after).toMatchObject({
      mediaId: result.mediaId,
      jobId: 'job_1',
      riderId: 'rider_1',
      imageHash,
      proofHash: result.proofHash,
      auditAction: 'delivery.proof.media_uploaded',
      hasGeo: true,
    });
    expect(JSON.stringify(h.audits)).not.toContain(bytes.toString('base64'));

    // Signatures are stored under the dedicated private `signature` category.
    const signature = await h.service.uploadProofMedia(
      RIDER_1,
      'job_1',
      uploadDto({
        kind: 'signature',
        fileName: 'receiver-sign.png',
        dataBase64: png('signature-1').toString('base64'),
      }),
      { now: NOW, env: ENV },
    );
    expect(signature.kind).toBe('signature');
    expect(h.savePrivate.mock.calls[1][3]).toBe('signature');
    expect(signature.fileRef).toBe('private/signature/2026/12/media_2.png');

    // Audit failures are best-effort and never fail a stored upload.
    const failingHarness = makeHarness();
    failingHarness.audit.write.mockRejectedValueOnce(new Error('audit offline'));
    await expect(
      failingHarness.service.uploadProofMedia(RIDER_1, 'job_1', dto, { now: NOW, env: ENV }),
    ).resolves.toMatchObject({ jobId: 'job_1' });
  });

  it('detects duplicate image hashes tenant-wide, flags risk and audits without storing a second file', async () => {
    const jobs = [
      baseJob(),
      baseJob({
        jobId: 'job_2',
        assignment: {
          assignmentId: 'asg_job_2',
          riderId: 'rider_1',
          status: 'arrived_pickup',
          leaseExpiresAt: new Date(NOW.getTime() + HOUR),
        },
      }),
    ];
    const h = makeHarness(jobs);
    const bytes = png('duplicate');
    const first = await h.service.uploadProofMedia(
      RIDER_1,
      'job_1',
      uploadDto({ dataBase64: bytes.toString('base64') }),
      { now: NOW, env: ENV },
    );
    expect(h.savePrivate).toHaveBeenCalledTimes(1);

    // Same bytes on another job (even with a different filename) are rejected.
    const duplicate = await captureError(() =>
      h.service.uploadProofMedia(
        RIDER_1,
        'job_2',
        uploadDto({ fileName: 'copy.png', dataBase64: bytes.toString('base64') }),
        { now: NOW, env: ENV },
      ),
    );
    expect(duplicate).toBeInstanceOf(ConflictException);
    expect(duplicate.getResponse()).toMatchObject({
      code: 'PROOF_MEDIA_DUPLICATE',
      jobId: 'job_2',
      existingMediaId: first.mediaId,
    });
    expect(h.savePrivate).toHaveBeenCalledTimes(1);
    expect(h.proofMedia.rows).toHaveLength(1);
    expect(h.jobs.rows.find((job) => job.jobId === 'job_2')!.riskFlags).toContain(
      'duplicate_proof_image',
    );
    const dupAudit = h.audits.find((entry) => entry.action === 'delivery.proof.duplicate_image');
    expect(dupAudit).toMatchObject({
      companyId: 'comp_a',
      actorId: 'rider_1',
      entity: 'proof.media',
      entityId: first.mediaId,
    });
    expect(dupAudit.after).toMatchObject({
      jobId: 'job_2',
      existingMediaId: first.mediaId,
      existingJobId: 'job_1',
      reason: 'DUPLICATE_PROOF_IMAGE_HASH',
    });

    // A concurrent duplicate that slips past the read check hits the unique
    // index: storage is cleaned up and the request still returns 409.
    const hRace = makeHarness();
    const err11000: any = new Error('E11000 duplicate key error');
    err11000.code = 11000;
    hRace.proofMedia.failCreate = err11000;
    const race = await captureError(() =>
      hRace.service.uploadProofMedia(
        RIDER_1,
        'job_1',
        uploadDto({ dataBase64: png('race').toString('base64') }),
        { now: NOW, env: ENV },
      ),
    );
    expect(race).toBeInstanceOf(ConflictException);
    expect(race.getResponse()).toMatchObject({ code: 'PROOF_MEDIA_DUPLICATE' });
    expect(hRace.savePrivate).toHaveBeenCalledTimes(1);
    expect(hRace.deleteFile).toHaveBeenCalledWith('private/handover/2026/12/media_1.png');
    expect(hRace.files.size).toBe(0);
    expect(hRace.proofMedia.rows).toHaveLength(0);
    expect(hRace.jobs.rows[0].riskFlags).toContain('duplicate_proof_image');
    expect(hRace.audits.some((entry) => entry.action === 'delivery.proof.duplicate_image')).toBe(true);
  });

  it('cleans up the stored object when proof metadata persistence fails', async () => {
    const h = makeHarness();
    h.proofMedia.failCreate = new Error('db write failed');
    const failure = await captureError(() =>
      h.service.uploadProofMedia(
        RIDER_1,
        'job_1',
        uploadDto({ dataBase64: png('db-failure').toString('base64') }),
        { now: NOW, env: ENV },
      ),
    );
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure.message)).toContain('db write failed');
    expect(h.savePrivate).toHaveBeenCalledTimes(1);
    expect(h.deleteFile).toHaveBeenCalledWith('private/handover/2026/12/media_1.png');
    expect(h.files.size).toBe(0);
    expect(h.proofMedia.rows).toHaveLength(0);
    expect(h.audits).toHaveLength(0);
  });

  it('rejects invalid payloads before touching storage', async () => {
    const h = makeHarness();
    const cases: Array<[Record<string, any>, string]> = [
      [{ mimeType: 'image/gif' }, 'PROOF_MIME_UNSUPPORTED'],
      [{ mimeType: 'image/png', dataBase64: jpeg('wrong').toString('base64') }, 'PROOF_FILE_INVALID'],
      [{ fileName: 'pickup-seal.gif' }, 'PROOF_FILE_NAME_INVALID'],
      [{ dataBase64: '***not-base64***' }, 'PROOF_DATA_INVALID'],
      [{ capturedAt: new Date(NOW.getTime() + 30 * 60_000).toISOString() }, 'PROOF_CAPTURED_AT_INVALID'],
      [{ geo: { lat: 200, lng: 0 } }, 'PROOF_GEO_INVALID'],
      [{ stage: 'pickup', kind: 'video' }, 'Bad Request'],
    ];
    for (const [override, expected] of cases) {
      const error = await captureError(() =>
        h.service.uploadProofMedia(RIDER_1, 'job_1', uploadDto(override), { now: NOW, env: ENV }),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      const response = error.getResponse();
      const code = typeof response === 'object' ? response.code : undefined;
      if (expected === 'Bad Request') {
        expect(error.getStatus()).toBe(400);
      } else {
        expect(code).toBe(expected);
      }
    }
    const tooLarge = await captureError(() =>
      h.service.uploadProofMedia(
        RIDER_1,
        'job_1',
        uploadDto({ dataBase64: Buffer.concat([png('large'), Buffer.alloc(2048)]).toString('base64') }),
        { now: NOW, env: { DELIVERY_PROOF_MAX_BYTES: '1024' } as NodeJS.ProcessEnv },
      ),
    );
    expect(tooLarge).toBeInstanceOf(BadRequestException);
    expect(tooLarge.getResponse()).toMatchObject({ code: 'PROOF_FILE_TOO_LARGE', maxBytes: 1024 });
    expect(h.savePrivate).not.toHaveBeenCalled();
  });

  it('enforces job ownership, lease validity and stage/status rules on upload', async () => {
    const revokedJob = baseJob({
      jobId: 'job_revoked',
      assignment: {
        assignmentId: 'asg_revoked',
        riderId: 'rider_1',
        leaseRevokedAt: new Date(NOW.getTime() - 1000),
        leaseExpiresAt: new Date(NOW.getTime() + HOUR),
      },
    });
    const expiredJob = baseJob({
      jobId: 'job_expired',
      assignment: {
        assignmentId: 'asg_expired',
        riderId: 'rider_1',
        leaseExpiresAt: new Date(NOW.getTime() - 1000),
      },
    });
    const pickedUpJob = baseJob({ jobId: 'job_picked', status: 'picked_up' });
    const h = makeHarness([baseJob(), revokedJob, expiredJob, pickedUpJob]);

    const otherRider = await captureError(() =>
      h.service.uploadProofMedia(RIDER_2, 'job_1', uploadDto(), { now: NOW, env: ENV }),
    );
    expect(otherRider).toBeInstanceOf(ForbiddenException);
    expect(otherRider.getResponse()).toMatchObject({ code: 'PROOF_ACCESS_DENIED' });

    const otherTenant = await captureError(() =>
      h.service.uploadProofMedia({ companyId: 'comp_b', riderId: 'rider_1' } as any, 'job_1', uploadDto(), {
        now: NOW,
        env: ENV,
      }),
    );
    expect(otherTenant).toBeInstanceOf(NotFoundException);
    expect(otherTenant.getResponse()).toMatchObject({ code: 'JOB_NOT_FOUND' });

    const revoked = await captureError(() =>
      h.service.uploadProofMedia(RIDER_1, 'job_revoked', uploadDto(), { now: NOW, env: ENV }),
    );
    expect(revoked).toBeInstanceOf(ConflictException);
    expect(revoked.getResponse()).toMatchObject({ code: 'ASSIGNMENT_LEASE_REVOKED' });

    const expired = await captureError(() =>
      h.service.uploadProofMedia(RIDER_1, 'job_expired', uploadDto(), { now: NOW, env: ENV }),
    );
    expect(expired).toBeInstanceOf(ConflictException);
    expect(expired.getResponse()).toMatchObject({ code: 'ASSIGNMENT_LEASE_EXPIRED' });

    const wrongStage = await captureError(() =>
      h.service.uploadProofMedia(RIDER_1, 'job_picked', uploadDto({ stage: 'pickup' }), {
        now: NOW,
        env: ENV,
      }),
    );
    expect(wrongStage).toBeInstanceOf(ConflictException);
    expect(wrongStage.getResponse()).toMatchObject({
      code: 'PROOF_STAGE_NOT_ALLOWED',
      stage: 'pickup',
      status: 'picked_up',
    });

    // Wrong rider identity (missing company/rider) and invalid job id.
    const anonymous = await captureError(() =>
      h.service.uploadProofMedia({} as any, 'job_1', uploadDto(), { now: NOW, env: ENV }),
    );
    expect(anonymous).toBeInstanceOf(ForbiddenException);
    const badJobId = await captureError(() =>
      h.service.uploadProofMedia(RIDER_1, '   ', uploadDto(), { now: NOW, env: ENV }),
    );
    expect(badJobId).toBeInstanceOf(BadRequestException);
    const storageFailHarness = makeHarness();
    storageFailHarness.savePrivate.mockRejectedValueOnce(new Error('storage offline'));
    const storageFail = await captureError(() =>
      storageFailHarness.service.uploadProofMedia(RIDER_1, 'job_1', uploadDto(), { now: NOW, env: ENV }),
    );
    expect(storageFail.status).toBe(503);
    expect(storageFail.getResponse()).toMatchObject({ code: 'PROOF_STORAGE_UNAVAILABLE' });
    expect(h.savePrivate).not.toHaveBeenCalled();
  });
});

describe('proof media role-scoped access (Chunk 6.2)', () => {
  it('scopes rider reads to assigned jobs and admin reads to the tenant, denying cross-job/cross-tenant ids', async () => {
    const jobs = [
      baseJob(),
      baseJob({
        jobId: 'job_2',
        riderId: 'rider_2',
        assignment: {
          assignmentId: 'asg_job_2',
          riderId: 'rider_2',
          status: 'arrived_pickup',
          leaseExpiresAt: new Date(NOW.getTime() + HOUR),
        },
      }),
    ];
    const h = makeHarness(jobs);
    const media1 = await h.service.uploadProofMedia(
      RIDER_1,
      'job_1',
      uploadDto({ dataBase64: png('media-1').toString('base64') }),
      { now: NOW, env: ENV },
    );
    const media2 = await h.service.uploadProofMedia(
      RIDER_2,
      'job_2',
      uploadDto({ dataBase64: png('media-2').toString('base64') }),
      { now: NOW, env: ENV },
    );

    const riderList = await h.service.listRiderProofMedia(RIDER_1, 'job_1', {}, { now: NOW, env: ENV });
    expect(riderList.map((entry) => entry.mediaId)).toEqual([media1.mediaId]);
    expect(riderList[0].url).toContain('cid=comp_a');
    expect(riderList[0].url).toContain('token=signed-token');
    expect((await h.service.getRiderProofMedia(RIDER_1, 'job_1', media1.mediaId, { now: NOW, env: ENV })).mediaId).toBe(
      media1.mediaId,
    );

    // A rider cannot list/read another rider's job at all.
    const crossRiderList = await captureError(() =>
      h.service.listRiderProofMedia(RIDER_2, 'job_1', {}, { now: NOW, env: ENV }),
    );
    expect(crossRiderList).toBeInstanceOf(ForbiddenException);
    expect(crossRiderList.getResponse()).toMatchObject({ code: 'PROOF_ACCESS_DENIED' });
    const crossRiderGet = await captureError(() =>
      h.service.getRiderProofMedia(RIDER_2, 'job_1', media1.mediaId, { now: NOW, env: ENV }),
    );
    expect(crossRiderGet).toBeInstanceOf(ForbiddenException);

    // Using a media id from another job under the rider's own job id is a 404,
    // not a leak of the other job's media.
    const crossJob = await captureError(() =>
      h.service.getRiderProofMedia(RIDER_1, 'job_1', media2.mediaId, { now: NOW, env: ENV }),
    );
    expect(crossJob).toBeInstanceOf(NotFoundException);
    expect(crossJob.getResponse()).toMatchObject({ code: 'PROOF_MEDIA_NOT_FOUND' });

    // Admin reads are tenant-scoped and still job-scoped for media ids.
    const adminList = await h.service.listAdminProofMedia(ADMIN_A, 'job_1', {}, { now: NOW, env: ENV });
    expect(adminList.map((entry) => entry.mediaId)).toEqual([media1.mediaId]);
    expect((await h.service.getAdminProofMedia(ADMIN_A, 'job_1', media1.mediaId, { now: NOW, env: ENV })).mediaId).toBe(
      media1.mediaId,
    );
    const adminCrossJob = await captureError(() =>
      h.service.getAdminProofMedia(ADMIN_A, 'job_1', media2.mediaId, { now: NOW, env: ENV }),
    );
    expect(adminCrossJob).toBeInstanceOf(NotFoundException);
    expect(adminCrossJob.getResponse()).toMatchObject({ code: 'PROOF_MEDIA_NOT_FOUND' });
    const adminCrossTenant = await captureError(() =>
      h.service.listAdminProofMedia(ADMIN_B, 'job_1', {}, { now: NOW, env: ENV }),
    );
    expect(adminCrossTenant).toBeInstanceOf(NotFoundException);
    expect(adminCrossTenant.getResponse()).toMatchObject({ code: 'JOB_NOT_FOUND' });
    const adminCrossTenantGet = await captureError(() =>
      h.service.getAdminProofMedia(ADMIN_B, 'job_1', media1.mediaId, { now: NOW, env: ENV }),
    );
    expect(adminCrossTenantGet).toBeInstanceOf(NotFoundException);
    const adminNoCompany = await captureError(() =>
      h.service.listAdminProofMedia({ sub: 'root' } as any, 'job_1', {}, { now: NOW, env: ENV }),
    );
    expect(adminNoCompany).toBeInstanceOf(ForbiddenException);

    // Pagination is clamped and never returns rows from other jobs/tenants.
    const paged = await h.service.listRiderProofMedia(RIDER_1, 'job_1', { page: '5', limit: '1' } as any, {
      now: NOW,
      env: ENV,
    });
    expect(paged).toEqual([]);
  });

  it('links verified proof media to proofofdelivery records including imageHash', async () => {
    const proofs = new FakeProofModel();
    const proofMediaModel = new FakeProofMediaModel([
      {
        mediaId: 'pmedia_photo_1',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        kind: 'photo',
        imageHash: 'img_hash_photo',
      },
      {
        mediaId: 'pmedia_sig_1',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        kind: 'signature',
        imageHash: 'img_hash_sig',
      },
      {
        mediaId: 'pmedia_other_stage',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'drop',
        kind: 'photo',
        imageHash: 'img_hash_drop',
      },
    ]);
    const svc: any = Object.create(RiderJobFlowService.prototype);
    svc.proofs = proofs;
    svc.proofMediaModel = proofMediaModel;
    svc.logger = { warn: jest.fn() };
    const record = await svc.createProofRecord({
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      stage: 'pickup',
      photoIds: ['pmedia_photo_1'],
      signatureId: 'pmedia_sig_1',
      otpVerified: true,
      capturedAt: NOW,
      geo: { lat: 12.9716, lng: 77.5946 },
    });
    expect(record).toMatchObject({
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'pickup',
      otpVerified: true,
      imageHash: 'img_hash_photo',
    });
    expect(record.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(proofs.rows[0].imageHash).toBe('img_hash_photo');
    const rows = proofMediaModel.rows;
    expect(rows.find((row) => row.mediaId === 'pmedia_photo_1')!.linkedProofId).toBe(record.proofId);
    expect(rows.find((row) => row.mediaId === 'pmedia_photo_1')!.linkedAt).toEqual(NOW);
    expect(rows.find((row) => row.mediaId === 'pmedia_sig_1')!.linkedProofId).toBe(record.proofId);
    expect(rows.find((row) => row.mediaId === 'pmedia_other_stage')!.linkedProofId).toBeUndefined();

    // Legacy reference-only flow (no proof media model) still works unchanged.
    const legacy: any = Object.create(RiderJobFlowService.prototype);
    legacy.proofs = new FakeProofModel();
    legacy.proofMediaModel = undefined;
    legacy.logger = { warn: jest.fn() };
    const legacyRecord = await legacy.createProofRecord({
      companyId: 'comp_a',
      jobId: 'job_legacy',
      riderId: 'rider_1',
      stage: 'drop',
      photoIds: ['legacy-photo-ref'],
      otpVerified: true,
      capturedAt: NOW,
    });
    expect(legacyRecord).toMatchObject({ jobId: 'job_legacy', stage: 'drop' });
    expect(legacyRecord.imageHash).toBeUndefined();
  });
});

describe('proof media storage cleanup (Chunk 6.2)', () => {
  it('links media to proofs and purges only old unlinked, non-legal-hold rows', async () => {
    const old = new Date(NOW.getTime() - 48 * HOUR);
    const rows = [
      {
        mediaId: 'm_link',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        fileRef: 'private/handover/m_link.png',
        uploadedAt: old,
      },
      {
        mediaId: 'm_other_stage',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'drop',
        fileRef: 'private/handover/m_other_stage.png',
        uploadedAt: new Date(NOW.getTime() - 30 * 60_000),
      },
      {
        mediaId: 'm_orphan_a',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        fileRef: 'private/handover/m_orphan_a.png',
        uploadedAt: old,
      },
      {
        mediaId: 'm_linked_old',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        fileRef: 'private/handover/m_linked_old.png',
        uploadedAt: old,
        linkedProofId: 'prf_existing',
      },
      {
        mediaId: 'm_legal_hold',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        fileRef: 'private/handover/m_legal_hold.png',
        uploadedAt: old,
        legalHold: true,
      },
      {
        mediaId: 'm_fresh',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        fileRef: 'private/handover/m_fresh.png',
        uploadedAt: new Date(NOW.getTime() - 30 * 60_000),
      },
      {
        mediaId: 'm_fail_delete',
        companyId: 'comp_a',
        jobId: 'job_1',
        stage: 'pickup',
        fileRef: 'private/handover/m_fail_delete.png',
        uploadedAt: old,
      },
      {
        mediaId: 'm_orphan_b',
        companyId: 'comp_b',
        jobId: 'job_2',
        stage: 'pickup',
        fileRef: 'private/handover/m_orphan_b.png',
        uploadedAt: old,
      },
    ];
    const h = makeHarness([baseJob()], { media: rows });
    for (const row of rows) h.files.set(row.fileRef, { buffer: Buffer.from('x') });
    const baseDelete = h.deleteFile.getMockImplementation()!;
    h.deleteFile.mockImplementation(async (fileRef: string) => {
      if (fileRef.includes('m_fail_delete')) throw new Error('storage delete failed');
      return baseDelete(fileRef);
    });

    const linked = await h.service.linkMediaToProof({
      companyId: 'comp_a',
      jobId: 'job_1',
      stage: 'pickup',
      proofId: 'prf_new',
      refs: ['m_link'],
      now: NOW,
    });
    expect(linked).toBe(1);
    const linkRow = h.proofMedia.rows.find((row) => row.mediaId === 'm_link')!;
    expect(linkRow.linkedProofId).toBe('prf_new');
    expect(linkRow.linkedAt).toEqual(NOW);
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_other_stage')!.linkedProofId).toBeUndefined();

    // Tenant-scoped admin cleanup only scans/purges that tenant.
    const tenantResult = await h.service.cleanupForAdmin(
      ADMIN_A,
      { olderThanHours: 24 },
      { now: NOW, env: ENV },
    );
    expect(tenantResult).toMatchObject({
      scanned: 2,
      deleted: 1,
      filesDeleted: 1,
      failed: 1,
      generatedAt: NOW.toISOString(),
    });
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_orphan_a')).toBeUndefined();
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_link')).toBeDefined();
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_linked_old')).toBeDefined();
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_legal_hold')).toBeDefined();
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_fresh')).toBeDefined();
    // Failed storage deletion keeps the row so the next sweep can retry.
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_fail_delete')).toBeDefined();
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_orphan_b')).toBeDefined();
    expect(h.files.has('private/handover/m_orphan_a.png')).toBe(false);
    expect(h.files.has('private/handover/m_linked_old.png')).toBe(true);
    const tenantAudit = h.audits.find((entry) => entry.action === 'delivery.proof.media_cleanup');
    expect(tenantAudit).toMatchObject({
      companyId: 'comp_a',
      entity: 'proof.media',
      entityId: 'comp_a',
    });
    expect(tenantAudit.after).toMatchObject({
      scanned: 2,
      deleted: 1,
      filesDeleted: 1,
      failed: 1,
      orphanTtlHours: 24,
    });

    // Global cleanup uses the env orphan TTL and can purge other tenants.
    const globalResult = await h.service.cleanupOrphanedMedia({
      now: NOW,
      env: { DELIVERY_PROOF_ORPHAN_TTL_HOURS: '24' } as NodeJS.ProcessEnv,
    });
    expect(globalResult).toMatchObject({ scanned: 2, deleted: 1, filesDeleted: 1, failed: 1 });
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_orphan_b')).toBeUndefined();
    expect(h.proofMedia.rows.find((row) => row.mediaId === 'm_fail_delete')).toBeDefined();
    expect(h.audits.filter((entry) => entry.action === 'delivery.proof.media_cleanup')).toHaveLength(2);

    // Invalid/NaN TTL falls back to env (24h default) instead of deleting fresh rows.
    const freshOnly: any[] = h.proofMedia.rows.filter((row) => row.mediaId === 'm_fresh');
    const hFresh = makeHarness([baseJob()], { media: freshOnly });
    const fallbackResult = await hFresh.service.cleanupOrphanedMedia({
      now: NOW,
      env: ENV,
      olderThanHours: Number.NaN,
    });
    expect(fallbackResult).toMatchObject({ scanned: 0, deleted: 0, filesDeleted: 0, failed: 0 });
    expect(hFresh.deleteFile).not.toHaveBeenCalled();
    expect(hFresh.proofMedia.rows).toHaveLength(1);
  });
});

describe('proof media duplicate fraud evidence hook (Chunk 7.4)', () => {
  it('forwards duplicate proof uploads to FraudAbuseService with masked evidence context', async () => {
    const jobs = [
      baseJob(),
      baseJob({
        jobId: 'job_2',
        assignment: {
          assignmentId: 'asg_job_2_fraud',
          riderId: 'rider_1',
          status: 'arrived_pickup',
          leaseExpiresAt: new Date(NOW.getTime() + HOUR),
        },
      }),
    ];
    const recordDuplicateProof = jest.fn(async () => ({ eventId: 'fevt_dup_1' }));
    const h = makeHarness(jobs, { fraud: { recordDuplicateProof } });
    const bytes = png('fraud-duplicate');
    const first = await h.service.uploadProofMedia(
      RIDER_1,
      'job_1',
      uploadDto({ dataBase64: bytes.toString('base64') }),
      { now: NOW, env: ENV },
    );
    const duplicate = await captureError(() =>
      h.service.uploadProofMedia(
        RIDER_1,
        'job_2',
        uploadDto({ fileName: 'fraud-copy.png', dataBase64: bytes.toString('base64') }),
        { now: NOW, env: ENV },
      ),
    );
    expect(duplicate).toBeInstanceOf(ConflictException);
    expect(recordDuplicateProof).toHaveBeenCalledTimes(1);
    expect(recordDuplicateProof).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        jobId: 'job_2',
        stage: 'pickup',
        existingMediaId: first.mediaId,
        existingJobId: 'job_1',
        imageHash: computeImageSha256(bytes),
        now: NOW,
        env: ENV,
      }),
    );
  });
});
