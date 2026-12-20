import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA, HTTP_CODE_METADATA, INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { hashDeliveryJobOtp } from '../jobs/delivery-job-otp';
import { DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { BookingPaymentIntentRecord, DeliveryPaymentService } from '../payments/delivery-payment.service';
import { DeliveryBookingService } from '../booking/delivery-booking.service';
import {
  hashDeliveryTrackingToken,
  signDeliveryTrackingToken,
} from '../tracking/delivery-tracking-token.service';
import {
  DevUpiQrAdapter,
  UnavailableUpiQrAdapter,
  resolveUpiQrAdapter,
} from './upi-qr.adapter';
import {
  DELIVERY_COD_DISCLOSURE,
  buildCodVarianceReport,
  computeCollectionVariance,
  isDeliveryCodEnabled,
  normalizeCodAmount,
  normalizeRemittancePeriod,
  resolveCodQrTtlSec,
  round2,
} from './cod.rules';
import { DeliveryCodService } from './delivery-cod.service';
import {
  DeliveryCodAdminController,
  DeliveryCodPublicController,
  RiderCodController,
} from './delivery-cod.controller';
import { CodCollectionSchema } from './schemas/cod-collection.schema';
import { CodRemittanceSchema } from './schemas/cod-remittance.schema';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const T1 = new Date('2026-12-19T11:00:00.000Z');
const LATER = new Date('2026-12-19T12:00:00.000Z');
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RIDER = { companyId: 'comp_a', riderId: 'rider_2' } as any;
const ADMIN = { sub: 'admin_1', companyId: 'comp_a', permissions: ['*'], branchIds: [], allBranches: true } as any;
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  DELIVERY_COD_ENABLED: 'true',
  DELIVERY_JOB_OTP_SECRET: 'test-cod-otp-secret',
  DELIVERY_DEV_JOB_OTP_CODE: '246802',
  DELIVERY_TRACKING_SECRET: 'test-cod-tracking-secret',
};
const COD_DISABLED_ENV: NodeJS.ProcessEnv = { ...ENV, DELIVERY_COD_ENABLED: 'false' };
const DROP_OTP = '246802';
const TRACKING_TOKEN = signDeliveryTrackingToken(
  {
    jobId: 'job_1',
    companyId: 'comp_a',
    issuedAt: new Date(NOW.getTime() - 60_000),
    expiresAt: new Date(NOW.getTime() + 24 * 3600_000),
  },
  ENV,
);

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) {
      if (typeof item === 'function') continue;
      out[key] = clone(item);
    }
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

function getPath(doc: any, path: string): any {
  return String(path)
    .split('.')
    .reduce((current, key) => (current === undefined || current === null ? undefined : current[key]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = String(path).split('.');
  let current = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!current[parts[i]] || typeof current[parts[i]] !== 'object') current[parts[i]] = {};
    current = current[parts[i]];
  }
  current[parts[parts.length - 1]] = clone(value);
}

function unsetPath(doc: any, path: string): void {
  const parts = String(path).split('.');
  let current = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!current[parts[i]] || typeof current[parts[i]] !== 'object') return;
    current = current[parts[i]];
  }
  delete current[parts[parts.length - 1]];
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      const clauses = Array.isArray(expected) ? expected : [];
      if (!clauses.some((clause) => matchesFilter(doc, clause))) return false;
      continue;
    }
    const actual = getPath(doc, key);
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
    if (!valuesEqual(getPath(doc, key), value)) changed = true;
    setPath(doc, key, value);
  }
  for (const key of Object.keys(update.$unset ?? {})) {
    unsetPath(doc, key);
    changed = true;
  }
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    setPath(doc, key, Number(getPath(doc, key) ?? 0) + Number(value));
    changed = true;
  }
  for (const [key, value] of Object.entries(update.$addToSet ?? {})) {
    const list: any[] = Array.isArray(getPath(doc, key)) ? [...getPath(doc, key)] : [];
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (!list.some((entry) => valuesEqual(entry, item))) {
        list.push(clone(item));
        changed = true;
      }
    }
    setPath(doc, key, list);
  }
  return changed;
}

class FakeModel {
  rows: any[];
  unique?: (doc: any, existing: any) => boolean;

  constructor(rows: any[] = [], unique?: (doc: any, existing: any) => boolean) {
    this.rows = rows.map(clone);
    this.unique = unique;
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter)) ?? null;
    return { lean: async () => (row ? clone(row) : null) };
  }

  find(filter: Record<string, any> = {}) {
    const state: { sort?: Record<string, number>; skip?: number; limit?: number } = {};
    const query: any = {
      sort(spec: Record<string, number>) {
        state.sort = spec;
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
            rows.sort((a, b) => {
              const left = comparable(getPath(a, field)) ?? 0;
              const right = comparable(getPath(b, field)) ?? 0;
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
    if (this.unique && this.rows.some((existing) => this.unique!(input, existing))) {
      const err: any = new Error('E11000 duplicate key error');
      err.code = 11000;
      throw err;
    }
    const doc = { _id: `row_${this.rows.length + 1}`, ...clone(input) };
    this.rows.push(doc);
    return clone(doc);
  }

  async findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>, _options?: any) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return null;
    applyUpdate(row, update);
    return clone(row);
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    const changed = applyUpdate(row, update);
    return { matchedCount: 1, modifiedCount: changed ? 1 : 0 };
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

function baseJob(overrides: Record<string, any> = {}) {
  const jobId = overrides.jobId ?? 'job_1';
  const token = overrides.__token ?? TRACKING_TOKEN;
  return {
    jobId,
    jobNumber: overrides.jobNumber ?? `DEL-${jobId}`,
    companyId: 'comp_a',
    status: 'arrived_drop',
    payment: {
      mode: 'cod',
      status: 'cod_pending',
      amount: 139.24,
      amountPaise: 13924,
      currency: 'INR',
      disclosure: DELIVERY_COD_DISCLOSURE,
    },
    assignment: { assignmentId: `asg_${jobId}`, riderId: 'rider_1', status: 'arrived_drop' },
    dropOtpHash: hashDeliveryJobOtp(
      { companyId: 'comp_a', jobId, stage: 'drop', otp: DROP_OTP },
      ENV,
    ),
    dropOtpExpiresAt: new Date(NOW.getTime() + 4 * 3600_000),
    dropOtpAttempts: 0,
    tracking: {
      issuedAt: new Date(NOW.getTime() - 60_000),
      expiresAt: new Date(NOW.getTime() + 24 * 3600_000),
      tokenHash: hashDeliveryTrackingToken(token),
      revokedAt: null,
    },
    ...overrides,
  };
}

function pendingCollection(overrides: Record<string, any> = {}) {
  return {
    collectionId: 'codcol_job_1',
    companyId: 'comp_a',
    jobId: 'job_1',
    jobNumber: 'DEL-job_1',
    amountDue: 139.24,
    amountCollected: 0,
    variance: 0,
    mismatch: false,
    currency: 'INR',
    status: 'pending',
    otpVerified: false,
    riskFlags: [],
    ...overrides,
  };
}

function makeHarness(
  options: {
    jobs?: any[];
    collections?: any[];
    remittances?: any[];
    adapter?: any;
  } = {},
) {
  const jobs = new FakeModel(options.jobs ?? [baseJob()]);
  const collections = new FakeModel(
    options.collections ?? [],
    (doc: any, existing: any) =>
      (doc.collectionId && existing.collectionId === doc.collectionId) || existing.jobId === doc.jobId,
  );
  const remittances = new FakeModel(
    options.remittances ?? [],
    (doc: any, existing: any) =>
      existing.remittanceId === doc.remittanceId ||
      (existing.companyId === doc.companyId && existing.remittanceRef === doc.remittanceRef),
  );
  const audit = { write: jest.fn(async () => undefined) };
  const service = new DeliveryCodService(
    collections as any,
    remittances as any,
    jobs as any,
    audit as any,
    options.adapter ?? new DevUpiQrAdapter(),
  );
  return { service, jobs, collections, remittances, audit };
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

function codeOf(error: any): string | undefined {
  const response = error?.getResponse?.();
  return response && typeof response === 'object' ? response.code : undefined;
}

describe('COD + UPI QR + remittance rules (Chunk 6.5)', () => {
  it('resolves COD flag/QR TTL, validates amounts/period and adapter behavior', async () => {
    expect(isDeliveryCodEnabled({})).toBe(false);
    expect(isDeliveryCodEnabled({ DELIVERY_COD_ENABLED: 'false' })).toBe(false);
    expect(isDeliveryCodEnabled({ DELIVERY_COD_ENABLED: 'true' })).toBe(true);
    expect(isDeliveryCodEnabled({ DELIVERY_COD_ENABLED: '1' })).toBe(true);
    expect(resolveCodQrTtlSec({})).toBe(900);
    expect(resolveCodQrTtlSec({ DELIVERY_COD_QR_TTL_SEC: '10' })).toBe(60);
    expect(resolveCodQrTtlSec({ DELIVERY_COD_QR_TTL_SEC: '99999' })).toBe(3600);
    expect(resolveCodQrTtlSec({ DELIVERY_COD_QR_TTL_SEC: 'nope' })).toBe(900);

    expect(normalizeCodAmount('139.245', 'amount')).toBe(139.25);
    expect(codeOf((() => { try { normalizeCodAmount(0, 'amount', { min: 1 }); } catch (e) { return e; } return null; })())).toBe(
      'COD_AMOUNT_INVALID',
    );
    expect(computeCollectionVariance(100, 100)).toEqual({
      amountDue: 100,
      amountCollected: 100,
      variance: 0,
      mismatch: false,
    });
    expect(computeCollectionVariance(100, 90)).toEqual({
      amountDue: 100,
      amountCollected: 90,
      variance: -10,
      mismatch: true,
    });
    expect(computeCollectionVariance(100, 110.5)).toEqual({
      amountDue: 100,
      amountCollected: 110.5,
      variance: 10.5,
      mismatch: true,
    });

    const period = normalizeRemittancePeriod('2026-12-19T00:00:00Z', '2026-12-20T00:00:00Z');
    expect(period.from.toISOString()).toBe('2026-12-19T00:00:00.000Z');
    expect(period.to.toISOString()).toBe('2026-12-20T00:00:00.000Z');
    const badPeriod = (() => {
      try {
        normalizeRemittancePeriod('2026-12-20T00:00:00Z', '2026-12-19T00:00:00Z');
      } catch (e) {
        return e;
      }
      return null;
    })();
    expect(codeOf(badPeriod)).toBe('COD_REMITTANCE_PERIOD_INVALID');

    // Pure report reconciles ledger sums/variances.
    const report = buildCodVarianceReport({
      companyId: 'comp_a',
      generatedAt: T1,
      collections: [
        { jobId: 'j1', riderId: 'r1', status: 'remitted', amountDue: 100, amountCollected: 100, variance: 0, mismatch: false },
        { jobId: 'j2', riderId: 'r1', status: 'collected', amountDue: 50, amountCollected: 45, variance: -5, mismatch: true },
        { jobId: 'j3', riderId: 'r1', status: 'pending', amountDue: 30, amountCollected: 0, variance: 0, mismatch: false },
      ],
      remittances: [
        { remittanceId: 'rm1', riderId: 'r1', amount: 100, expectedAmount: 100, variance: 0 },
      ],
    });
    expect(report.totals).toMatchObject({
      collectionsCount: 3,
      pendingCount: 1,
      collectedCount: 1,
      remittedCount: 1,
      mismatchCount: 1,
      amountDue: 180,
      amountCollected: 145,
      collectionVariance: -5,
      remittancesCount: 1,
      remittedAmount: 100,
      remittanceExpectedAmount: 100,
      remittanceVariance: 0,
      unremittedAmount: 45,
    });
    expect(report.riders).toEqual([
      expect.objectContaining({
        riderId: 'r1',
        collectionsCount: 3,
        amountCollected: 145,
        unremittedAmount: 45,
        remittancesCount: 1,
        remittedAmount: 100,
      }),
    ]);

    const dev = new DevUpiQrAdapter();
    const qr = await dev.createQr({
      companyId: 'comp_a',
      jobId: 'job_1',
      amountPaise: 13924,
      currency: 'INR',
      reference: 'COD-DEL-job_1',
      idempotencyKey: 'cod-qr:comp_a:job_1:13924',
      expiresInSec: 900,
      now: NOW,
    });
    expect(qr).toMatchObject({
      provider: 'dev-upi-qr',
      qrId: expect.stringMatching(/^devqr_[a-f0-9]{16}$/),
      amountPaise: 13924,
      currency: 'INR',
      devMode: true,
      live: false,
      expiresAt: new Date(NOW.getTime() + 900_000).toISOString(),
    });
    expect(qr.disclosure).toContain('Dev UPI QR adapter');
    expect(qr.upiUri).toBe(
      `upi://pay?pa=wheelhouse.dev@upi&pn=WheelHouse&am=139.24&cu=INR&tr=COD-DEL-job_1`,
    );
    expect(await dev.createQr({
      companyId: 'comp_a',
      jobId: 'job_1',
      amountPaise: 13924,
      currency: 'INR',
      reference: 'COD-DEL-job_1',
      idempotencyKey: 'cod-qr:comp_a:job_1:13924',
      now: NOW,
    })).toMatchObject({ qrId: qr.qrId, upiUri: qr.upiUri });
    const verified = await dev.verifyPayment({
      companyId: 'comp_a',
      jobId: 'job_1',
      amountPaise: 13924,
      upiRef: 'UPI-REF-1234',
      now: NOW,
    });
    expect(verified).toMatchObject({
      verified: true,
      provider: 'dev-upi-qr',
      upiRef: 'UPI-REF-1234',
      amountPaise: 13924,
      devMode: true,
      live: false,
    });
    expect(
      codeOf(await captureError(() => dev.verifyPayment({
        companyId: 'comp_a',
        jobId: 'job_1',
        amountPaise: 13924,
        upiRef: 'x',
      }))),
    ).toBe('COD_UPI_REF_INVALID');

    const prodAdapter = resolveUpiQrAdapter({ NODE_ENV: 'production', DELIVERY_UPI_QR_PROVIDER: 'dev' });
    expect(prodAdapter).toBeInstanceOf(UnavailableUpiQrAdapter);
    const prodError = await captureError(() =>
      prodAdapter.createQr({ companyId: 'comp_a', jobId: 'job_1', amountPaise: 100, currency: 'INR' }),
    );
    expect(prodError.status).toBe(503);
    expect(codeOf(prodError)).toBe('UPI_QR_UNAVAILABLE');
    const prodVerifyError = await captureError(() =>
      prodAdapter.verifyPayment({ companyId: 'comp_a', jobId: 'job_1', amountPaise: 100, upiRef: 'UPI-1234' }),
    );
    expect(prodVerifyError.status).toBe(503);
    expect(codeOf(prodVerifyError)).toBe('UPI_QR_UNAVAILABLE');
    expect(resolveUpiQrAdapter({ NODE_ENV: 'development', DELIVERY_UPI_QR_PROVIDER: 'dev' })).toBeInstanceOf(
      DevUpiQrAdapter,
    );
    expect(resolveUpiQrAdapter({ NODE_ENV: 'development', DELIVERY_UPI_QR_PROVIDER: 'weird' })).toBeInstanceOf(
      UnavailableUpiQrAdapter,
    );
  });

  it('keeps COD schemas/indexes, job fields, DTOs and controller routes aligned with manifest', async () => {
    const specs = buildDeliveryCollectionSpecs({});
    const checks: Array<[any, string, number]> = [
      [CodCollectionSchema, 'codcollections', 3],
      [CodRemittanceSchema, 'codremittances', 4],
    ];
    for (const [schema, collection, expectedCount] of checks) {
      expect(schema.get('collection')).toBe(collection);
      const spec = specs.find((entry) => entry.name === collection)!;
      expect(spec).toBeTruthy();
      expect(spec.indexes).toHaveLength(expectedCount);
      const actual = new Map(
        (schema as any).indexes().map(([key, opts]: any) => [opts?.name, { key, opts }]),
      );
      for (const index of spec.indexes) {
        const found: any = actual.get(index.name);
        expect(found).toBeTruthy();
        expect(found.key).toEqual(index.key);
        expect(Boolean(found.opts.unique)).toBe(Boolean(index.unique));
      }
    }
    expect(DeliveryJobSchema.path('codOtpConfirmedAt')).toBeTruthy();
    expect(DeliveryJobSchema.path('codCollectionStatus')).toBeTruthy();
    expect(DeliveryJobSchema.path('codCollectionId')).toBeTruthy();

    const riderProto = RiderCodController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, RiderCodController)).toBe('rider/jobs');
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.confirm)).toBe(':id/cod/confirm');
    expect(Reflect.getMetadata(METHOD_METADATA, riderProto.confirm)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, riderProto.confirm)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, riderProto.confirm)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.createUpiQr)).toBe(':id/cod/upi-qr');
    expect(Reflect.getMetadata(METHOD_METADATA, riderProto.createUpiQr)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, riderProto.createUpiQr)).toContain(
      DeliveryIdempotencyInterceptor,
    );

    const adminProto = DeliveryCodAdminController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryCodAdminController)).toBe('admin/delivery');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, DeliveryCodAdminController)).toEqual(['settings.manage']);
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.listCollections)).toBe('cod/collections');
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.listCollections)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.varianceReport)).toBe('cod/variance');
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.listRemittances)).toBe('cod/remittance');
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.createRemittance)).toBe('cod/remittance');
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.createRemittance)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, adminProto.createRemittance)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, adminProto.createRemittance)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    const adminController = new DeliveryCodAdminController({ createRemittance: jest.fn() } as any);
    expect(() => adminController.createRemittance(ADMIN, {} as any, undefined)).toThrow(BadRequestException);
    expect(() => adminController.createRemittance(ADMIN, {} as any, 'short')).toThrow(BadRequestException);

    const publicProto = DeliveryCodPublicController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryCodPublicController)).toBe('public/marketplace/delivery');
    expect(Reflect.getMetadata(PATH_METADATA, publicProto.confirmUpi)).toBe('bookings/:id/cod/upi-confirm');
    expect(Reflect.getMetadata(METHOD_METADATA, publicProto.confirmUpi)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, publicProto.confirmUpi)).toBe(200);

    const routeExpectations: Array<[string, string, string, string, string, string]> = [
      ['POST', '/api/v1/rider/jobs/{id}/cod/confirm', 'riderBearer', 'required', 'CodCollectDto', 'CodCollectionDto'],
      ['POST', '/api/v1/rider/jobs/{id}/cod/upi-qr', 'riderBearer', 'required', undefined as any, 'CodUpiQrDto'],
      ['POST', '/api/v1/public/marketplace/delivery/bookings/{id}/cod/upi-confirm', 'public', 'required', 'CodUpiConfirmDto', 'DeliveryActionAckDto'],
      ['GET', '/api/v1/admin/delivery/cod/collections', 'bearerAuth', 'none', 'AdminListQueryDto', 'CodCollectionDto[]'],
      ['GET', '/api/v1/admin/delivery/cod/variance', 'bearerAuth', 'none', 'AdminListQueryDto', 'CodVarianceReportDto'],
      ['GET', '/api/v1/admin/delivery/cod/remittance', 'bearerAuth', 'none', 'AdminListQueryDto', 'CodRemittanceDto[]'],
      ['POST', '/api/v1/admin/delivery/cod/remittance', 'bearerAuth', 'required', 'CodRemittanceCreateDto', 'CodRemittanceDto'],
    ];
    for (const [method, path, auth, idempotency, requestOrQueryDto, responseDto] of routeExpectations) {
      const route = DELIVERY_ROUTES.find((entry) => entry.method === method && entry.path === path);
      expect(route).toBeTruthy();
      expect(route!.auth).toBe(auth);
      expect(route!.idempotency).toBe(idempotency);
      expect(route!.responseDto).toBe(responseDto);
      expect(route!.featureFlag).toBe('DELIVERY_COD_ENABLED');
      if (method === 'GET') expect(route!.queryDto).toBe(requestOrQueryDto);
      else expect(route!.requestDto).toBe(requestOrQueryDto);
    }
  });
});

describe('COD collection + UPI fallback flow (Chunk 6.5)', () => {
  it('confirms cash collection with drop OTP, blocks duplicates, records mismatch variance and never consumes OTP', async () => {
    const hCreate = makeHarness({ jobs: [baseJob()] });
    const created = await hCreate.service.createPendingCollection({
      companyId: 'comp_a',
      jobId: 'job_1',
      jobNumber: 'DEL-job_1',
      amountDue: 139.24,
      now: NOW,
    });
    expect(created).toMatchObject({
      companyId: 'comp_a',
      jobId: 'job_1',
      amountDue: 139.24,
      amountCollected: 0,
      variance: 0,
      mismatch: false,
      status: 'pending',
      otpVerified: false,
      createdAt: NOW.toISOString(),
    });
    expect(created.collectionId).toMatch(/^codcol_/);
    const createdAgain = await hCreate.service.createPendingCollection({
      companyId: 'comp_a',
      jobId: 'job_1',
      amountDue: 139.24,
      now: NOW,
    });
    expect(createdAgain.collectionId).toBe(created.collectionId);
    expect(hCreate.collections.rows).toHaveLength(1);

    const h = makeHarness({ jobs: [baseJob()], collections: [pendingCollection()] });
    const result = await h.service.confirmCollection(
      RIDER,
      'job_1',
      { method: 'cash', amount: 139.24, otp: DROP_OTP },
      { now: T1, env: ENV },
    );
    expect(result).toMatchObject({
      collectionId: 'codcol_job_1',
      jobId: 'job_1',
      amountDue: 139.24,
      amountCollected: 139.24,
      variance: 0,
      mismatch: false,
      status: 'collected',
      method: 'cash',
      otpVerified: true,
      paymentVerified: true,
      collectedBy: 'rider_1',
      riderId: 'rider_1',
      collectedAt: T1.toISOString(),
      otpConfirmedAt: T1.toISOString(),
    });
    const job = h.jobs.rows[0];
    expect(job.payment).toMatchObject({
      mode: 'cod',
      status: 'cod_collected',
      collectedMethod: 'cash',
      amountCollected: 139.24,
      collectionId: 'codcol_job_1',
      variance: 0,
      mismatch: false,
    });
    expect(job.codCollectionStatus).toBe('collected');
    expect(job.codCollectionId).toBe('codcol_job_1');
    expect(job.codOtpConfirmedAt).toEqual(T1);
    // Drop OTP hash is preserved for deliver-verify to consume.
    expect(job.dropOtpHash).toBeTruthy();
    expect(job.dropOtpConsumedAt).toBeUndefined();
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.cod.collected',
        entity: 'delivery.job',
        entityId: 'job_1',
        after: expect.objectContaining({
          method: 'cash',
          amountDue: 139.24,
          amountCollected: 139.24,
          variance: 0,
          mismatch: false,
          otpVerified: true,
        }),
      }),
    );
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain(DROP_OTP);

    // Duplicate collection is blocked and changes nothing.
    const duplicate = await captureError(() =>
      h.service.confirmCollection(
        RIDER,
        'job_1',
        { method: 'cash', amount: 139.24, otp: DROP_OTP },
        { now: LATER, env: ENV },
      ),
    );
    expect(duplicate).toBeInstanceOf(ConflictException);
    expect(codeOf(duplicate)).toBe('COD_ALREADY_COLLECTED');
    expect(h.collections.rows).toHaveLength(1);
    expect(h.collections.rows[0].amountCollected).toBe(139.24);

    // Amount mismatch is recorded as variance + risk flag, not silently ignored.
    const hMismatch = makeHarness({ jobs: [baseJob()], collections: [pendingCollection()] });
    const mismatch = await hMismatch.service.confirmCollection(
      RIDER,
      'job_1',
      { method: 'cash', amount: 130, otp: DROP_OTP },
      { now: T1, env: ENV },
    );
    expect(mismatch).toMatchObject({
      amountDue: 139.24,
      amountCollected: 130,
      variance: -9.24,
      mismatch: true,
      riskFlags: ['cod_mismatch'],
    });
    expect(hMismatch.jobs.rows[0].riskFlags).toContain('cod_mismatch');
    expect(hMismatch.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.cod.collected',
        after: expect.objectContaining({ variance: -9.24, mismatch: true }),
      }),
    );

    // Wrong OTP increments attempts/audits (no raw OTP), then locks out.
    const hWrong = makeHarness({ jobs: [baseJob()], collections: [pendingCollection()] });
    const wrong = await captureError(() =>
      hWrong.service.confirmCollection(
        RIDER,
        'job_1',
        { method: 'cash', amount: 139.24, otp: '111111' },
        { now: T1, env: ENV },
      ),
    );
    expect(wrong).toBeInstanceOf(UnauthorizedException);
    expect(wrong.getResponse()).toMatchObject({ code: 'COD_OTP_INVALID', remainingAttempts: 4 });
    expect(hWrong.jobs.rows[0].dropOtpAttempts).toBe(1);
    expect(hWrong.collections.rows[0].status).toBe('pending');
    expect(hWrong.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.cod.otp_failed' }),
    );
    expect(JSON.stringify(hWrong.audit.write.mock.calls)).not.toContain('111111');
    for (let i = 0; i < 4; i += 1) {
      const locked = await captureError(() =>
        hWrong.service.confirmCollection(
          RIDER,
          'job_1',
          { method: 'cash', amount: 139.24, otp: '111111' },
          { now: T1, env: ENV },
        ),
      );
      if (i === 3) {
        expect(locked).toBeInstanceOf(HttpException);
        expect(locked.getStatus()).toBe(429);
        expect(codeOf(locked)).toBe('COD_OTP_ATTEMPTS_EXCEEDED');
      }
    }
    expect(hWrong.jobs.rows[0].dropOtpAttempts).toBe(5);
    const blockedCorrect = await captureError(() =>
      hWrong.service.confirmCollection(
        RIDER,
        'job_1',
        { method: 'cash', amount: 139.24, otp: DROP_OTP },
        { now: T1, env: ENV },
      ),
    );
    expect(blockedCorrect.getStatus()).toBe(429);

    // Expired/consumed OTP, disabled flag, wrong job mode/rider/status.
    const hExpired = makeHarness({
      jobs: [baseJob({ dropOtpExpiresAt: new Date(NOW.getTime() - 1) })],
      collections: [pendingCollection()],
    });
    const expired = await captureError(() =>
      hExpired.service.confirmCollection(
        RIDER,
        'job_1',
        { method: 'cash', amount: 139.24, otp: DROP_OTP },
        { now: T1, env: ENV },
      ),
    );
    expect(codeOf(expired)).toBe('COD_OTP_EXPIRED');
    const hConsumed = makeHarness({
      jobs: [baseJob({ dropOtpConsumedAt: T1 })],
      collections: [pendingCollection()],
    });
    const consumed = await captureError(() =>
      hConsumed.service.confirmCollection(
        RIDER,
        'job_1',
        { method: 'cash', amount: 139.24, otp: DROP_OTP },
        { now: T1, env: ENV },
      ),
    );
    expect(codeOf(consumed)).toBe('COD_OTP_ALREADY_USED');
    const disabled = await captureError(() =>
      h.service.confirmCollection(
        RIDER,
        'job_1',
        { method: 'cash', amount: 139.24, otp: DROP_OTP },
        { now: LATER, env: COD_DISABLED_ENV },
      ),
    );
    expect(disabled).toBeInstanceOf(ForbiddenException);
    expect(codeOf(disabled)).toBe('COD_DISABLED');
    const hPrepaid = makeHarness({
      jobs: [baseJob({ payment: { mode: 'prepaid', status: 'pending' } })],
      collections: [pendingCollection()],
    });
    expect(
      codeOf(await captureError(() =>
        hPrepaid.service.confirmCollection(
          RIDER,
          'job_1',
          { method: 'cash', amount: 139.24, otp: DROP_OTP },
          { now: T1, env: ENV },
        ),
      )),
    ).toBe('NOT_COD_JOB');
    expect(
      codeOf(await captureError(() =>
        h.service.confirmCollection(
          OTHER_RIDER,
          'job_1',
          { method: 'cash', amount: 139.24, otp: DROP_OTP },
          { now: LATER, env: ENV },
        ),
      )),
    ).toBe('COD_ACCESS_DENIED');
    const hBooked = makeHarness({ jobs: [baseJob({ status: 'booked' })], collections: [pendingCollection()] });
    expect(
      codeOf(await captureError(() =>
        hBooked.service.confirmCollection(
          RIDER,
          'job_1',
          { method: 'cash', amount: 139.24, otp: DROP_OTP },
          { now: T1, env: ENV },
        ),
      )),
    ).toBe('INVALID_JOB_STATUS');
  });

  it('generates a UPI QR fallback and confirms UPI collection via rider or public token', async () => {
    const h = makeHarness({ jobs: [baseJob()], collections: [pendingCollection()] });
    const qr = await h.service.createUpiQr(RIDER, 'job_1', { now: NOW, env: ENV });
    expect(qr).toMatchObject({
      qrId: expect.stringMatching(/^devqr_/),
      jobId: 'job_1',
      amountDue: 139.24,
      amountPaise: 13924,
      currency: 'INR',
      provider: 'dev-upi-qr',
      devMode: true,
      live: false,
      status: 'active',
      expiresAt: new Date(NOW.getTime() + 900_000).toISOString(),
    });
    expect(qr.disclosure).toContain('Dev UPI QR adapter');
    expect(qr.upiUri).toBe(qr.qrPayload);
    expect(h.collections.rows[0]).toMatchObject({
      qrId: qr.qrId,
      upiUri: qr.upiUri,
      qrProvider: 'dev-upi-qr',
      devMode: true,
      live: false,
      status: 'pending',
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.cod.upi_qr_created' }),
    );
    expect(
      codeOf(await captureError(() => h.service.createUpiQr(RIDER, 'job_1', { now: NOW, env: COD_DISABLED_ENV }))),
    ).toBe('COD_DISABLED');
    expect(
      codeOf(await captureError(() => h.service.createUpiQr(OTHER_RIDER, 'job_1', { now: NOW, env: ENV }))),
    ).toBe('COD_ACCESS_DENIED');

    // Confirming UPI requires a valid upiRef and OTP.
    expect(
      codeOf(await captureError(() =>
        h.service.confirmCollection(
          RIDER,
          'job_1',
          { method: 'upi_qr', amount: 139.24, otp: DROP_OTP, upiRef: 'x' },
          { now: T1, env: ENV },
        ),
      )),
    ).toBe('COD_UPI_REF_INVALID');
    const confirmed = await h.service.confirmCollection(
      RIDER,
      'job_1',
      { method: 'upi_qr', amount: 139.24, otp: DROP_OTP, upiRef: 'UPI-REF-1234' },
      { now: T1, env: ENV },
    );
    expect(confirmed).toMatchObject({
      status: 'collected',
      method: 'upi_qr',
      amountCollected: 139.24,
      variance: 0,
      mismatch: false,
      upiRef: 'UPI-REF-1234',
      upiProvider: 'dev-upi-qr',
      paymentVerified: true,
      devMode: true,
      live: false,
      otpVerified: true,
    });
    expect(confirmed.disclosure).toContain('Dev UPI QR adapter');

    // Adapter unavailable fails closed before mutating collection/job.
    const hNoAdapter = makeHarness({
      jobs: [baseJob()],
      collections: [pendingCollection()],
      adapter: new UnavailableUpiQrAdapter(),
    });
    const qrFail = await captureError(() => hNoAdapter.service.createUpiQr(RIDER, 'job_1', { now: NOW, env: ENV }));
    expect(qrFail.status).toBe(503);
    expect(codeOf(qrFail)).toBe('UPI_QR_UNAVAILABLE');
    expect(hNoAdapter.collections.rows[0].qrId).toBeUndefined();
    const confirmFail = await captureError(() =>
      hNoAdapter.service.confirmCollection(
        RIDER,
        'job_1',
        { method: 'upi_qr', amount: 139.24, otp: DROP_OTP, upiRef: 'UPI-REF-9999' },
        { now: T1, env: ENV },
      ),
    );
    expect(confirmFail.status).toBe(503);
    expect(codeOf(confirmFail)).toBe('UPI_QR_UNAVAILABLE');
    expect(hNoAdapter.collections.rows[0].status).toBe('pending');
    expect(hNoAdapter.jobs.rows[0].dropOtpHash).toBeTruthy();

    // Public tracking-token UPI confirmation.
    const hPub = makeHarness({ jobs: [baseJob()], collections: [pendingCollection()] });
    const ack = await hPub.service.confirmPublicUpi(
      'job_1',
      TRACKING_TOKEN,
      { upiRef: 'UPI-PUB-12345', amount: 139.24 },
      { now: T1, env: ENV },
    );
    expect(ack).toEqual({
      ok: true,
      id: 'codcol_job_1',
      status: 'collected',
      message: 'COD UPI payment confirmed',
    });
    expect(hPub.collections.rows[0]).toMatchObject({
      status: 'collected',
      method: 'upi_qr',
      amountCollected: 139.24,
      variance: 0,
      mismatch: false,
      upiRef: 'UPI-PUB-12345',
      paymentVerified: true,
      collectedBy: 'public_upi',
      otpVerified: false,
    });
    expect(hPub.jobs.rows[0]).toMatchObject({
      codCollectionStatus: 'collected',
      payment: expect.objectContaining({
        status: 'cod_collected',
        collectedMethod: 'upi_qr',
        amountCollected: 139.24,
      }),
    });
    expect(hPub.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.cod.upi_confirmed', entityId: 'job_1' }),
    );

    const hPub2 = makeHarness({ jobs: [baseJob()], collections: [pendingCollection()] });
    expect(
      codeOf(await captureError(() =>
        hPub2.service.confirmPublicUpi('job_1', TRACKING_TOKEN, { upiRef: 'UPI-1', amount: 100 }, { now: T1, env: ENV }),
      )),
    ).toBe('COD_AMOUNT_MISMATCH');
    expect(
      codeOf(await captureError(() =>
        hPub2.service.confirmPublicUpi('job_1', undefined, { upiRef: 'UPI-1', amount: 139.24 }, { now: T1, env: ENV }),
      )),
    ).toBe('TRACKING_TOKEN_REQUIRED');
    expect(
      codeOf(await captureError(() =>
        hPub2.service.confirmPublicUpi('job_1', 'bad.token', { upiRef: 'UPI-1', amount: 139.24 }, { now: T1, env: ENV }),
      )),
    ).toBe('TRACKING_TOKEN_INVALID');
    const otherJobToken = signDeliveryTrackingToken(
      {
        jobId: 'job_other',
        companyId: 'comp_a',
        issuedAt: new Date(NOW.getTime() - 60_000),
        expiresAt: new Date(NOW.getTime() + 3600_000),
      },
      ENV,
    );
    expect(
      codeOf(await captureError(() =>
        hPub2.service.confirmPublicUpi('job_1', otherJobToken, { upiRef: 'UPI-1', amount: 139.24 }, { now: T1, env: ENV }),
      )),
    ).toBe('TRACKING_TOKEN_INVALID');
    const hRevoked = makeHarness({
      jobs: [baseJob({ tracking: { ...baseJob().tracking, revokedAt: T1 } })],
      collections: [pendingCollection()],
    });
    expect(
      codeOf(await captureError(() =>
        hRevoked.service.confirmPublicUpi('job_1', TRACKING_TOKEN, { upiRef: 'UPI-1', amount: 139.24 }, { now: T1, env: ENV }),
      )),
    ).toBe('TRACKING_TOKEN_REVOKED');
    expect(
      codeOf(await captureError(() =>
        hPub2.service.confirmPublicUpi('job_1', TRACKING_TOKEN, { upiRef: 'U', amount: 139.24 }, { now: T1, env: ENV }),
      )),
    ).toBe('COD_UPI_REF_INVALID');
    expect(
      codeOf(await captureError(() =>
        hPub2.service.confirmPublicUpi('job_1', TRACKING_TOKEN, { upiRef: 'UPI-1', amount: 139.24 }, { now: T1, env: COD_DISABLED_ENV }),
      )),
    ).toBe('COD_DISABLED');
    expect(
      codeOf(await captureError(() =>
        hPub2.service.confirmPublicUpi('missing_job', TRACKING_TOKEN, { upiRef: 'UPI-1', amount: 139.24 }, { now: T1, env: ENV }),
      )),
    ).toBe('TRACKING_TOKEN_INVALID');
    // Duplicate public confirmation blocked.
    const hPubDup = makeHarness({ jobs: [baseJob()], collections: [pendingCollection()] });
    await hPubDup.service.confirmPublicUpi('job_1', TRACKING_TOKEN, { upiRef: 'UPI-DUP-1', amount: 139.24 }, { now: T1, env: ENV });
    const dup = await captureError(() =>
      hPubDup.service.confirmPublicUpi('job_1', TRACKING_TOKEN, { upiRef: 'UPI-DUP-2', amount: 139.24 }, { now: LATER, env: ENV }),
    );
    expect(codeOf(dup)).toBe('COD_ALREADY_COLLECTED');
  });

  it('blocks delivery completion until COD is collected', async () => {
    const h = makeHarness({ jobs: [baseJob()], collections: [pendingCollection()] });
    const pending = await captureError(() => h.service.assertCollectedForDelivery('comp_a', 'job_1'));
    expect(pending).toBeInstanceOf(ConflictException);
    expect(codeOf(pending)).toBe('COD_COLLECTION_REQUIRED');
    const missing = await captureError(() => h.service.assertCollectedForDelivery('comp_a', 'missing_job'));
    expect(codeOf(missing)).toBe('COD_COLLECTION_REQUIRED');
    await h.service.confirmCollection(
      RIDER,
      'job_1',
      { method: 'cash', amount: 139.24, otp: DROP_OTP },
      { now: T1, env: ENV },
    );
    const collected = await h.service.assertCollectedForDelivery('comp_a', 'job_1');
    expect(collected.status).toBe('collected');
  });
});

describe('COD remittance reconciliation + variance report (Chunk 6.5)', () => {
  it('reconciles remittance batches against the collection ledger, blocks duplicates and reports variance', async () => {
    const collected = (n: number, riderId: string, amountDue: number, amountCollected: number, collectedAt: Date) =>
      pendingCollection({
        collectionId: `codcol_${n}`,
        jobId: `job_${n}`,
        jobNumber: `DEL-job_${n}`,
        riderId,
        status: 'collected',
        method: 'cash',
        amountDue,
        amountCollected,
        variance: round2(amountCollected - amountDue),
        mismatch: Math.abs(amountCollected - amountDue) >= 0.005,
        collectedAt,
        collectedBy: riderId,
        otpVerified: true,
      });
    const rows = [
      collected(1, 'rider_1', 100, 100, new Date(NOW.getTime() + 3600_000)),
      collected(2, 'rider_1', 150.5, 150.5, new Date(NOW.getTime() + 7200_000)),
      collected(3, 'rider_1', 80, 70, new Date(NOW.getTime() + 5400_000)),
      pendingCollection({ collectionId: 'codcol_4', jobId: 'job_4', riderId: 'rider_1', amountDue: 50 }),
      collected(5, 'rider_2', 60, 60, new Date(NOW.getTime() + 1800_000)),
    ];
    const h = makeHarness({ collections: rows });
    const batch = await h.service.createRemittance(
      ADMIN,
      {
        riderId: 'rider_1',
        periodFrom: NOW.toISOString(),
        periodTo: LATER.toISOString(),
        amount: 320.5,
        remittanceRef: 'BANK-REF-001',
        method: 'bank',
      },
      { now: LATER, env: ENV },
    );
    expect(batch).toMatchObject({
      riderId: 'rider_1',
      amount: 320.5,
      expectedAmount: 320.5,
      variance: 0,
      collectionCount: 3,
      status: 'matched',
      method: 'bank',
      remittanceRef: 'BANK-REF-001',
      remittedAt: LATER.toISOString(),
      recordedAt: LATER.toISOString(),
      currency: 'INR',
      collectionIds: ['codcol_1', 'codcol_2', 'codcol_3'],
    });
    expect(batch.remittanceId).toMatch(/^codrem_/);
    expect(h.remittances.rows).toHaveLength(1);
    const remitted = h.collections.rows.filter((row) => row.status === 'remitted');
    expect(remitted).toHaveLength(3);
    for (const row of remitted) {
      expect(row).toMatchObject({
        remittedAt: LATER,
        remittanceId: batch.remittanceId,
        remittanceRef: 'BANK-REF-001',
      });
    }
    const pending = h.collections.rows.find((row) => row.jobId === 'job_4')!;
    expect(pending.status).toBe('pending');
    const otherRider = h.collections.rows.find((row) => row.jobId === 'job_5')!;
    expect(otherRider.status).toBe('collected');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.cod.remittance.recorded',
        entity: 'cod.remittance',
        entityId: batch.remittanceId,
        after: expect.objectContaining({
          amount: 320.5,
          expectedAmount: 320.5,
          variance: 0,
          status: 'matched',
          collectionCount: 3,
        }),
      }),
    );

    // Duplicate remittanceRef is blocked and does not move other collections.
    const dup = await captureError(() =>
      h.service.createRemittance(
        ADMIN,
        {
          riderId: 'rider_2',
          periodFrom: NOW.toISOString(),
          periodTo: LATER.toISOString(),
          amount: 60,
          remittanceRef: 'BANK-REF-001',
        },
        { now: LATER, env: ENV },
      ),
    );
    expect(dup).toBeInstanceOf(ConflictException);
    expect(codeOf(dup)).toBe('COD_REMITTANCE_DUPLICATE');
    expect(h.collections.rows.find((row) => row.jobId === 'job_5')!.status).toBe('collected');
    expect(h.remittances.rows).toHaveLength(1);

    // Second batch with mismatch -> variance status.
    const varianceBatch = await h.service.createRemittance(
      ADMIN,
      {
        riderId: 'rider_2',
        periodFrom: NOW.toISOString(),
        periodTo: LATER.toISOString(),
        amount: 55,
        remittanceRef: 'BANK-REF-002',
        method: 'cash',
      },
      { now: LATER, env: ENV },
    );
    expect(varianceBatch).toMatchObject({
      riderId: 'rider_2',
      amount: 55,
      expectedAmount: 60,
      variance: -5,
      collectionCount: 1,
      status: 'variance',
      method: 'cash',
    });

    const listed = await h.service.listRemittances(ADMIN, {}, { env: ENV });
    expect(listed).toHaveLength(2);
    expect(listed.map((entry: any) => entry.remittanceRef).sort()).toEqual(['BANK-REF-001', 'BANK-REF-002']);
    const ledger = await h.service.listCollections(ADMIN, {}, { env: ENV });
    expect(ledger).toHaveLength(5);
    expect(ledger.find((row: any) => row.jobId === 'job_1')).toMatchObject({
      status: 'remitted',
      remittanceRef: 'BANK-REF-001',
      amountCollected: 100,
    });
    const filtered = await h.service.listCollections(ADMIN, { status: 'pending' }, { env: ENV });
    expect(filtered.map((row: any) => row.jobId)).toEqual(['job_4']);
    const remittanceFiltered = await h.service.listRemittances(ADMIN, { status: 'variance' }, { env: ENV });
    expect(remittanceFiltered).toHaveLength(1);
    expect(remittanceFiltered[0].remittanceRef).toBe('BANK-REF-002');

    // Variance report matches the ledger exactly.
    const report = await h.service.getVarianceReport(ADMIN, {}, { now: LATER, env: ENV });
    expect(report).toMatchObject({
      generatedAt: LATER.toISOString(),
      companyId: 'comp_a',
      currency: 'INR',
      totals: {
        collectionsCount: 5,
        pendingCount: 1,
        collectedCount: 0,
        remittedCount: 4,
        mismatchCount: 1,
        amountDue: 440.5,
        amountCollected: 380.5,
        collectionVariance: -10,
        remittancesCount: 2,
        remittedAmount: 375.5,
        remittanceExpectedAmount: 380.5,
        remittanceVariance: -5,
        unremittedAmount: 0,
      },
    });
    expect(report.collections).toHaveLength(5);
    expect(report.remittances).toHaveLength(2);
    const ledgerCollected = round2(
      report.collections.reduce((sum: number, row: any) => sum + Number(row.amountCollected), 0),
    );
    const ledgerDue = round2(
      report.collections.reduce((sum: number, row: any) => sum + Number(row.amountDue), 0),
    );
    const remittedSum = round2(
      report.remittances.reduce((sum: number, row: any) => sum + Number(row.amount), 0),
    );
    const expectedSum = round2(
      report.remittances.reduce((sum: number, row: any) => sum + Number(row.expectedAmount), 0),
    );
    expect(ledgerCollected).toBe(report.totals.amountCollected);
    expect(ledgerDue).toBe(report.totals.amountDue);
    expect(remittedSum).toBe(report.totals.remittedAmount);
    expect(expectedSum).toBe(report.totals.remittanceExpectedAmount);
    expect(round2(remittedSum - expectedSum)).toBe(report.totals.remittanceVariance);
    expect(report.riders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ riderId: 'rider_1', remittedAmount: 320.5, amountCollected: 320.5 }),
        expect.objectContaining({ riderId: 'rider_2', remittedAmount: 55, remittanceVariance: -5 }),
      ]),
    );

    // Guards: no collections in period, invalid period/method, COD disabled.
    const noRows = await captureError(() =>
      h.service.createRemittance(
        ADMIN,
        {
          riderId: 'rider_9',
          periodFrom: NOW.toISOString(),
          periodTo: LATER.toISOString(),
          amount: 10,
          remittanceRef: 'BANK-REF-003',
        },
        { now: LATER, env: ENV },
      ),
    );
    expect(codeOf(noRows)).toBe('COD_NO_COLLECTIONS');
    expect(
      codeOf(await captureError(() =>
        h.service.createRemittance(
          ADMIN,
          {
            riderId: 'rider_1',
            periodFrom: LATER.toISOString(),
            periodTo: NOW.toISOString(),
            amount: 10,
            remittanceRef: 'BANK-REF-004',
          },
          { now: LATER, env: ENV },
        ),
      )),
    ).toBe('COD_REMITTANCE_PERIOD_INVALID');
    expect(
      codeOf(await captureError(() =>
        h.service.createRemittance(
          ADMIN,
          {
            riderId: 'rider_1',
            periodFrom: NOW.toISOString(),
            periodTo: LATER.toISOString(),
            amount: 10,
            remittanceRef: 'BANK-REF-005',
            method: 'crypto',
          },
          { now: LATER, env: ENV },
        ),
      )),
    ).toBe('COD_REMITTANCE_METHOD_INVALID');
    expect(
      codeOf(await captureError(() =>
        h.service.listRemittances(ADMIN, {}, { now: LATER, env: COD_DISABLED_ENV }),
      )),
    ).toBe('COD_DISABLED');
    expect(
      codeOf(await captureError(() =>
        h.service.listCollections(ADMIN, {}, { now: LATER, env: COD_DISABLED_ENV }),
      )),
    ).toBe('COD_DISABLED');
    expect(
      codeOf(await captureError(() =>
        h.service.getVarianceReport(ADMIN, {}, { now: LATER, env: COD_DISABLED_ENV }),
      )),
    ).toBe('COD_DISABLED');
    expect(
      codeOf(await captureError(() =>
        h.service.createRemittance(
          ADMIN,
          {
            riderId: 'rider_1',
            periodFrom: NOW.toISOString(),
            periodTo: LATER.toISOString(),
            amount: 10,
            remittanceRef: 'BANK-REF-006',
          },
          { now: LATER, env: COD_DISABLED_ENV },
        ),
      )),
    ).toBe('COD_DISABLED');

    // Concurrent remittance conflict rolls back the created remittance row.
    const hRace = makeHarness({ collections: [collected(1, 'rider_1', 100, 100, new Date(NOW.getTime() + 3600_000))] });
    hRace.collections.updateMany = jest.fn(async () => ({ matchedCount: 1, modifiedCount: 0 }));
    const conflict = await captureError(() =>
      hRace.service.createRemittance(
        ADMIN,
        {
          riderId: 'rider_1',
          periodFrom: NOW.toISOString(),
          periodTo: LATER.toISOString(),
          amount: 100,
          remittanceRef: 'BANK-REF-007',
        },
        { now: LATER, env: ENV },
      ),
    );
    expect(conflict).toBeInstanceOf(ConflictException);
    expect(codeOf(conflict)).toBe('COD_REMITTANCE_CONFLICT');
    expect(hRace.remittances.rows).toHaveLength(0);
    expect(hRace.collections.rows[0].status).toBe('collected');
  });

  it('accepts COD bookings only when DELIVERY_COD_ENABLED=true and skips prepaid intent/ledger', async () => {
    const quote: any = {
      companyId: 'comp_a',
      quoteId: 'dq_cod_1',
      vehicleClass: '2W',
      distanceKm: 5,
      durationMin: 20,
      approximate: true,
      distanceSource: 'haversine-dev',
      lineItems: [],
      subtotal: 118,
      taxPct: 18,
      tax: 21.24,
      total: 139.24,
      payoutPreview: 100,
      pricingRuleSnapshot: {},
      cancellationSchedule: [],
      insurance: { active: false, disclosure: 'not active' },
      capacityFitConfirmed: true,
      pickup: { pincode: '560001', locality: 'MG Road' },
      drop: { pincode: '560034', locality: 'Koramangala' },
      parcel: { category: 'parcel', weightKg: 1 },
      pickupSlotAt: null,
    };
    const quotes = {
      verifyQuoteToken: jest.fn(async () => quote),
      consumeQuoteToken: jest.fn(async () => ({ ...quote })),
    };
    const createJob = jest.fn(async (input: any) => ({
      ...input,
      status: 'booked',
      createdAt: input.now,
    }));
    const jobs = { createJob };
    const locks = {
      withBookingLock: jest.fn(async (_components: any, fn: any) => fn()),
      runInTransaction: jest.fn(async (fn: any) => fn(undefined)),
    };
    const payments = {
      createBookingPaymentIntent: jest.fn(async () => {
        throw new Error('prepaid intent should not be created for COD');
      }),
      createLedgerStub: jest.fn(async () => {
        throw new Error('prepaid ledger should not be created for COD');
      }),
    };
    const tracking = {
      issue: jest.fn(() => ({
        token: TRACKING_TOKEN,
        tokenHash: hashDeliveryTrackingToken(TRACKING_TOKEN),
        issuedAt: NOW,
        expiresAt: new Date(NOW.getTime() + 600_000),
        trackingUrl: `https://track.example.test/delivery/track/${TRACKING_TOKEN}`,
      })),
    };
    const cod = {
      createPendingCollection: jest.fn(async (input: any) => ({
        collectionId: 'codcol_created',
        ...input,
      })),
    };
    const service = new DeliveryBookingService(
      quotes as any,
      jobs as any,
      locks as any,
      payments as any,
      tracking as any,
      cod as any,
    );
    const dto = {
      quoteToken: 'q'.repeat(24),
      contact: { name: 'Asha Rao', phone: '9876543210' },
      termsAccepted: true,
      paymentMode: 'cod',
    };
    const response: any = await service.book(dto, {
      idempotencyKey: 'idem-cod-0001',
      now: NOW,
      env: ENV,
    });
    expect(response).toMatchObject({
      jobId: expect.stringMatching(/^job_/),
      jobNumber: expect.stringMatching(/^DEL-/),
      status: 'booked',
      paymentStatus: 'cod_pending',
      payment: expect.objectContaining({
        mode: 'cod',
        status: 'cod_pending',
        provider: 'cod',
        amount: 139.24,
        amountPaise: 13924,
        currency: 'INR',
        disclosure: DELIVERY_COD_DISCLOSURE,
      }),
    });
    expect(response.paymentDisclosure).toBe(DELIVERY_COD_DISCLOSURE);
    expect(payments.createBookingPaymentIntent).not.toHaveBeenCalled();
    expect(payments.createLedgerStub).not.toHaveBeenCalled();
    expect(cod.createPendingCollection).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        jobId: response.jobId,
        amountDue: 139.24,
        now: NOW,
      }),
    );
    expect(createJob).toHaveBeenCalledWith(
      expect.objectContaining({
        payment: expect.objectContaining({ mode: 'cod', status: 'cod_pending' }),
      }),
    );

    // Flag off -> COD rejected with explicit prepaid guidance and nothing created.
    const payments2 = {
      createBookingPaymentIntent: jest.fn(),
      createLedgerStub: jest.fn(),
    };
    const cod2 = { createPendingCollection: jest.fn() };
    const service2 = new DeliveryBookingService(
      quotes as any,
      jobs as any,
      locks as any,
      payments2 as any,
      tracking as any,
      cod2 as any,
    );
    const rejected = await captureError(() =>
      service2.book(dto, { idempotencyKey: 'idem-cod-0002', now: NOW, env: COD_DISABLED_ENV }),
    );
    expect(rejected).toBeInstanceOf(BadRequestException);
    expect(String(rejected.message)).toMatch(/prepaid/);
    expect(payments2.createBookingPaymentIntent).not.toHaveBeenCalled();
    expect(cod2.createPendingCollection).not.toHaveBeenCalled();
    expect(createJob).toHaveBeenCalledTimes(1);

    // Flag on but service missing -> fail closed 503.
    const serviceNoCod = new DeliveryBookingService(
      quotes as any,
      jobs as any,
      locks as any,
      payments2 as any,
      tracking as any,
    );
    const unavailable = await captureError(() =>
      serviceNoCod.book(dto, { idempotencyKey: 'idem-cod-0003', now: NOW, env: ENV }),
    );
    expect(unavailable.status).toBe(503);
    expect(codeOf(unavailable)).toBe('COD_UNAVAILABLE');
  });
});
