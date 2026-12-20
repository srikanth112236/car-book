import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { createHash } from 'node:crypto';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { MAINTENANCE_JOBS } from '../../common/scheduler/maintenance-jobs';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import {
  DeliveryDisputeAdminController,
  DeliveryDisputePublicController,
  RiderDisputeController,
} from './delivery-dispute.controller';
import { DeliveryDisputeService } from './delivery-dispute.service';
import {
  canTransitionDispute,
  computeDisputeResolutionQuote,
  computeDisputeSlaDeadline,
  computeDisputeSlaRemainingMs,
  isDisputeSlaBreached,
  normalizeDisputeDescription,
  normalizeDisputeEvidenceRefs,
  normalizeDisputeResolutionNote,
  resolveDisputeEvidenceMaxBytes,
  resolveDisputeReservePct,
  resolveDisputeSlaHours,
} from './dispute.rules';
import { DeliveryDisputeSchema } from './schemas/delivery-dispute.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import {
  hashDeliveryTrackingToken,
  signDeliveryTrackingToken,
} from '../tracking/delivery-tracking-token.service';
import {
  resolveDeliveryNotificationRoute,
  resolveDeliveryNotificationRoutes,
} from '../notifications/delivery-notification-matrix';

const T0 = new Date('2026-12-19T10:00:00.000Z');
const T1H = new Date(T0.getTime() + 3600_000);
const T2D = new Date(T0.getTime() + 48 * 3600_000);
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RIDER = { companyId: 'comp_a', riderId: 'rider_2' } as any;
const ADMIN = {
  sub: 'admin_1',
  companyId: 'comp_a',
  role: 'TENANT_ADMIN',
  permissions: ['*'],
  isTenantAdmin: true,
  branchIds: [],
  allBranches: true,
} as any;
const ADMIN_B = { ...ADMIN, sub: 'admin_b', companyId: 'comp_b' } as any;
const ENV: NodeJS.ProcessEnv = {
  DELIVERY_TRACKING_SECRET: 'test-dispute-tracking-secret',
  DELIVERY_DISPUTE_SLA_HOURS: '48',
  DELIVERY_DISPUTE_RESERVE_PCT: '100',
  DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES: '5242880',
};
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function png(tag = 'a'): Buffer {
  return Buffer.concat([PNG_SIG, Buffer.from(`wheelhouse-dispute-evidence-${tag}`)]);
}
function jpeg(tag = 'a'): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`wheelhouse-dispute-jpeg-${tag}`)]);
}

function trackingToken(jobId = 'job_1', companyId = 'comp_a', now = T0): string {
  return signDeliveryTrackingToken(
    {
      jobId,
      companyId,
      issuedAt: new Date(now.getTime() - 60_000),
      expiresAt: new Date(now.getTime() + 24 * 3600_000),
    },
    ENV,
  );
}

function getPath(doc: any, key: string): any {
  if (doc && Object.prototype.hasOwnProperty.call(doc, key)) return doc[key];
  return key.split('.').reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed.getTime();
  }
  return value;
}

function matchValue(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$lte') {
        if (!(comparable(actual) <= comparable(value))) return false;
      } else if (op === '$gte') {
        if (!(comparable(actual) >= comparable(value))) return false;
      } else if (op === '$in') {
        if (!(value as any[]).some((entry) => comparable(actual) === comparable(entry))) return false;
      } else if (op === '$exists') {
        if (Boolean(value) !== (actual !== undefined)) return false;
      } else if (op === '$ne') {
        if (comparable(actual) === comparable(value)) return false;
      } else if (op === '$regex') {
        if (!new RegExp(String(value)).test(String(actual ?? ''))) return false;
      } else {
        return false;
      }
    }
    return true;
  }
  if (expected === null) return actual === null || actual === undefined;
  if (expected === undefined) return actual === undefined;
  return comparable(actual) === comparable(expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      const clauses = Array.isArray(expected) ? expected : [];
      if (!clauses.some((clause) => matchesFilter(doc, clause))) return false;
      continue;
    }
    if (key === '$and') {
      const clauses = Array.isArray(expected) ? expected : [];
      if (!clauses.every((clause) => matchesFilter(doc, clause))) return false;
      continue;
    }
    if (!matchValue(getPath(doc, key), expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: any) {
  for (const [key, value] of Object.entries(update.$set ?? {})) doc[key] = value;
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
  }
  for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
  for (const [key, value] of Object.entries(update.$push ?? {})) {
    const current = Array.isArray(doc[key]) ? doc[key] : [];
    if (Array.isArray(value)) doc[key] = [...current, ...value];
    else doc[key] = [...current, value];
  }
}

class FakeCollection {
  docs: any[] = [];
  createCalls: Array<{ input: any; options: any }> = [];
  updateCalls: Array<{ filter: any; update: any }> = [];
  private seq = 0;

  constructor(private readonly unique?: (doc: any, existing: any) => boolean) {}

  async create(input: any, options?: any) {
    this.createCalls.push({ input, options });
    const make = (raw: any) => {
      if (this.unique && this.docs.some((existing) => this.unique!(raw, existing))) {
        const err: any = new Error('E11000 duplicate key error');
        err.code = 11000;
        throw err;
      }
      const doc = {
        _id: `doc_${++this.seq}`,
        createdAt: raw.createdAt ?? new Date(),
        updatedAt: raw.updatedAt ?? new Date(),
        ...raw,
      };
      this.docs.push(doc);
      return { ...doc };
    };
    if (Array.isArray(input)) return input.map(make);
    return make(input);
  }

  private sortRows(rows: any[], sortBy: any): any[] {
    if (!sortBy) return rows;
    const out = [...rows];
    const [[field, dir]] = Object.entries(sortBy);
    out.sort((a, b) => {
      const av = comparable(getPath(a, field));
      const bv = comparable(getPath(b, field));
      if (av === bv) return 0;
      return av < bv ? -Number(dir) : Number(dir);
    });
    return out;
  }

  findOne(filter: Record<string, any>) {
    let sortBy: any = null;
    const chain: any = {
      sort(spec: any) {
        sortBy = spec;
        return chain;
      },
      lean: async () => {
        const rows = this.sortRows(
          this.docs.filter((row) => matchesFilter(row, filter)),
          sortBy,
        );
        const doc = rows[0];
        return doc ? { ...doc } : null;
      },
    };
    return chain;
  }

  find(filter: Record<string, any>) {
    const rows = this.docs.filter((row) => matchesFilter(row, filter));
    const state = { skipN: 0, limitN: undefined as number | undefined, sortBy: null as any };
    const chain: any = {
      sort(spec: any) {
        state.sortBy = spec;
        return chain;
      },
      skip(n: number) {
        state.skipN = n;
        return chain;
      },
      limit(n: number) {
        state.limitN = n;
        return chain;
      },
      lean: async () => {
        let out = this.sortRows(rows, state.sortBy);
        out = out.slice(
          state.skipN,
          state.limitN !== undefined ? state.skipN + state.limitN : undefined,
        );
        return out.map((row) => ({ ...row }));
      },
    };
    return chain;
  }

  async updateOne(filter: Record<string, any>, update: any) {
    this.updateCalls.push({ filter, update });
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(doc, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async findOneAndUpdate(filter: Record<string, any>, update: any) {
    this.updateCalls.push({ filter, update });
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return null;
    applyUpdate(doc, update);
    return { ...doc };
  }
}

function makeHarness() {
  const jobsModel = new FakeCollection(
    (doc, existing) => existing.companyId === doc.companyId && existing.jobNumber === doc.jobNumber,
  );
  const stopsModel = new FakeCollection();
  const parcelsModel = new FakeCollection();
  const eventsModel = new FakeCollection();
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const audits: any[] = [];
  const audit = {
    write: jest.fn(async (entry: any) => {
      audits.push(entry);
    }),
  };
  const jobsState = new DeliveryJobStateMachineService(
    jobsModel as any,
    stopsModel as any,
    parcelsModel as any,
    eventsModel as any,
    outbox as any,
    audit as any,
  );
  const disputesModel = new FakeCollection((doc, existing) => existing.disputeId === doc.disputeId);
  const files = new Map<string, Buffer>();
  let fileSeq = 0;
  const savePrivate = jest.fn(
    async (buffer: Buffer, originalName: string, mimeType: string, category: string, ttl: number, companyId: string) => {
      const ext = originalName.split('.').pop()!.toLowerCase();
      fileSeq += 1;
      const fileRef = `private/${category}/2026/12/file_${fileSeq}.${ext}`;
      files.set(fileRef, buffer);
      return {
        fileRef,
        url: `http://signed/${fileSeq}`,
        mime: mimeType,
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
      `/api/v1/media/private/${fileRef.replace(/^private\//, '')}?exp=${exp}&token=signed${companyId ? `&cid=${companyId}` : ''}`,
  );
  const storage = {
    savePrivate,
    deleteFile,
    signedPrivateUrl,
    getProviderName: () => 'local-dev',
  };
  const penalties = {
    createPenalty: jest.fn(async (_user: any, riderId: string, dto: any, options: any) => ({
      penaltyId: 'pen_1',
      riderId,
      type: dto.type,
      amount: dto.amount,
      status: 'applied',
      cooldownMinutes: dto.cooldownMinutes ?? 0,
      ledgerEntryId: 'rle_1',
      ...(dto.evidenceRefs ? { evidenceRefs: dto.evidenceRefs } : {}),
    })),
  };
  const notifications = {
    dispatch: jest.fn(async (input: any) => ({
      notificationId: input.notificationId,
      event: input.event,
      audience: input.recipient.audience,
      duplicate: false,
      channels: [],
      deliveredChannels: [],
      failedChannels: [],
      skippedChannels: [],
    })),
  };
  const service = new DeliveryDisputeService(
    disputesModel as any,
    jobsModel as any,
    jobsState,
    storage as any,
    penalties as any,
    notifications as any,
    audit as any,
  );
  return {
    jobsState,
    jobsModel,
    stopsModel,
    parcelsModel,
    eventsModel,
    outbox,
    audit,
    audits,
    disputesModel,
    storage,
    savePrivate,
    deleteFile,
    signedPrivateUrl,
    files,
    penalties,
    notifications,
    service,
  };
}

async function seedJob(h: ReturnType<typeof makeHarness>, overrides: Record<string, any> = {}) {
  const jobId = overrides.jobId ?? 'job_1';
  const companyId = overrides.companyId ?? 'comp_a';
  const token = overrides.token ?? trackingToken(jobId, companyId, overrides.now ?? T0);
  const now = overrides.now ?? T0;
  const created = await h.jobsState.createJob({
    jobId,
    jobNumber: overrides.jobNumber ?? `DEL-20261219-${jobId.toUpperCase()}`,
    companyId,
    status: overrides.status ?? 'delivered',
    vehicleClass: '2W',
    pickup: { pincode: '560001', locality: 'MG Road', geo: { lat: 12.9716, lng: 77.59 }, zoneId: 'zone_1' },
    drop: { pincode: '560034', locality: 'Koramangala', geo: { lat: 12.9352, lng: 77.62 } },
    parcel: { category: 'small_parcel', weightKg: 2, dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 } },
    pricingSnapshot: {
      subtotal: 118,
      taxPct: 18,
      tax: 21.24,
      total: 139.24,
      payoutPreview: 103.84,
      distanceKm: 6.5,
      pricingRuleSnapshot: { commissionPct: 12 },
    },
    payment: { mode: 'prepaid', status: 'paid', amount: 139.24 },
    customerId: overrides.customerId ?? 'cust_1',
    customerContact: { name: 'Asha', phone: '9876501234' },
    assignment: overrides.assignment ?? { assignmentId: 'asg_1', riderId: 'rider_1', status: 'delivered' },
    tracking: {
      issuedAt: new Date(now.getTime() - 60_000),
      expiresAt: new Date(now.getTime() + 24 * 3600_000),
      tokenHash: hashDeliveryTrackingToken(token),
      revokedAt: null,
    },
    actor: { type: 'system' },
    now,
  } as any);
  return { job: created, token };
}

function evidenceDto(overrides: Record<string, any> = {}) {
  return {
    fileName: 'damage-photo.png',
    mimeType: 'image/png',
    dataBase64: png('default').toString('base64'),
    capturedAt: new Date(T0.getTime() - 60_000).toISOString(),
    note: 'Crushed corner visible',
    ...overrides,
  };
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

describe('delivery dispute pure rules (Chunk 6.7)', () => {
  it('clamps SLA/reserve/evidence env and validates reason/description/refs/state transitions', () => {
    expect(resolveDisputeSlaHours({})).toBe(48);
    expect(resolveDisputeSlaHours({ DELIVERY_DISPUTE_SLA_HOURS: '1' })).toBe(1);
    expect(resolveDisputeSlaHours({ DELIVERY_DISPUTE_SLA_HOURS: '999' })).toBe(168);
    expect(resolveDisputeSlaHours({ DELIVERY_DISPUTE_SLA_HOURS: 'abc' })).toBe(48);
    expect(resolveDisputeReservePct({})).toBe(100);
    expect(resolveDisputeReservePct({ DELIVERY_DISPUTE_RESERVE_PCT: '-5' })).toBe(0);
    expect(resolveDisputeReservePct({ DELIVERY_DISPUTE_RESERVE_PCT: '150' })).toBe(100);
    expect(resolveDisputeEvidenceMaxBytes({})).toBe(5 * 1024 * 1024);
    expect(resolveDisputeEvidenceMaxBytes({ DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES: '10' })).toBe(1024);
    expect(resolveDisputeEvidenceMaxBytes({ DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES: '999999999' })).toBe(
      7 * 1024 * 1024,
    );

    expect(normalizeDisputeDescription('  damaged box corner  ')).toBe('damaged box corner');
    expect(() => normalizeDisputeDescription('tiny')).toThrow(BadRequestException);
    expect(normalizeDisputeResolutionNote('Refund approved after review')).toBe(
      'Refund approved after review',
    );
    expect(() => normalizeDisputeResolutionNote('no')).toThrow(BadRequestException);
    expect(
      normalizeDisputeEvidenceRefs([' ev_1 ', 'ev_2', 'ev_1']),
    ).toEqual(['ev_1', 'ev_2']);
    expect(() => normalizeDisputeEvidenceRefs('nope' as any)).toThrow(BadRequestException);
    expect(() => normalizeDisputeEvidenceRefs([''])).toThrow(BadRequestException);
    expect(() =>
      normalizeDisputeEvidenceRefs(Array.from({ length: 11 }, (_, i) => `ev_${i}`)),
    ).toThrow(BadRequestException);

    expect(canTransitionDispute('open', 'under_review')).toBe(true);
    expect(canTransitionDispute('open', 'resolved_refund')).toBe(true);
    expect(canTransitionDispute('under_review', 'resolved_rejected')).toBe(true);
    expect(canTransitionDispute('under_review', 'under_review')).toBe(true);
    expect(canTransitionDispute('resolved_refund', 'resolved_rejected')).toBe(false);
    expect(canTransitionDispute('resolved_rejected', 'under_review')).toBe(false);
    expect(canTransitionDispute('unknown', 'under_review')).toBe(false);
    expect(canTransitionDispute('open', 'open')).toBe(false);

    const deadline = computeDisputeSlaDeadline(T0, { DELIVERY_DISPUTE_SLA_HOURS: '5' });
    expect(deadline.toISOString()).toBe(new Date(T0.getTime() + 5 * 3600_000).toISOString());
    expect(computeDisputeSlaRemainingMs(deadline, T0)).toBe(5 * 3600_000);
    expect(computeDisputeSlaRemainingMs(deadline, T1H, true)).toBe(0);
    expect(isDisputeSlaBreached({ status: 'open', slaDeadline: deadline }, T0)).toBe(false);
    expect(isDisputeSlaBreached({ status: 'open', slaDeadline: deadline }, new Date(deadline.getTime() + 1))).toBe(
      true,
    );
    expect(isDisputeSlaBreached({ status: 'resolved_rejected', slaDeadline: deadline }, T2D)).toBe(false);
  });

  it('computes provisional refund/reserve quotes with validation bounds', () => {
    expect(
      computeDisputeResolutionQuote({ status: 'under_review', paidAmount: 139.24, env: ENV }),
    ).toMatchObject({
      status: 'under_review',
      paidAmount: 139.24,
      refundAmount: 0,
      reserveAmount: 0,
      provisional: true,
    });
    expect(
      computeDisputeResolutionQuote({
        status: 'resolved_rejected',
        paidAmount: 139.24,
        env: ENV,
      }),
    ).toMatchObject({ refundAmount: 0, reserveAmount: 0 });

    expect(
      computeDisputeResolutionQuote({
        status: 'resolved_refund',
        paidAmount: 139.24,
        refundAmount: 50,
        env: ENV,
      }),
    ).toMatchObject({
      status: 'resolved_refund',
      refundAmount: 50,
      reserveAmount: 50,
      reservePct: 100,
      provisional: true,
    });
    expect(
      computeDisputeResolutionQuote({
        status: 'resolved_refund',
        paidAmount: 139.24,
        refundAmount: 50,
        env: { ...ENV, DELIVERY_DISPUTE_RESERVE_PCT: '50' },
      }).reserveAmount,
    ).toBe(25);
    expect(
      computeDisputeResolutionQuote({
        status: 'resolved_refund',
        paidAmount: 139.24,
        refundAmount: 50,
        reserveAmount: 20,
        env: ENV,
      }).reserveAmount,
    ).toBe(20);

    for (const [input, code] of [
      [{ status: 'resolved_refund', paidAmount: 139.24, env: ENV }, 'DISPUTE_REFUND_REQUIRED'],
      [
        { status: 'resolved_refund', paidAmount: 139.24, refundAmount: 0, env: ENV },
        'DISPUTE_REFUND_REQUIRED',
      ],
      [
        { status: 'resolved_refund', paidAmount: 100, refundAmount: 101, env: ENV },
        'DISPUTE_REFUND_EXCEEDS_PAID',
      ],
      [
        { status: 'resolved_rejected', paidAmount: 100, refundAmount: 5, env: ENV },
        'DISPUTE_REFUND_NOT_ALLOWED',
      ],
      [
        { status: 'under_review', paidAmount: 100, reserveAmount: 5, env: ENV },
        'DISPUTE_REFUND_NOT_ALLOWED',
      ],
      [
        { status: 'resolved_refund', paidAmount: 100, refundAmount: 10, reserveAmount: -1, env: ENV },
        'DISPUTE_RESERVE_INVALID',
      ],
    ] as const) {
      const err: any = (() => {
        try {
          computeDisputeResolutionQuote(input as any);
        } catch (e) {
          return e;
        }
        throw new Error('expected error');
      })();
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toMatchObject({ code });
    }
  });
});

describe('dispute open, evidence upload, role-scoped access and SLA (Chunk 6.7)', () => {
  it('opens a customer dispute via tracking token, transitions job to disputed, redacts refs, audits + notifies', async () => {
    const h = makeHarness();
    const { token } = await seedJob(h);

    const missing = await captureError(() =>
      h.service.openPublicDispute(
        'job_1',
        undefined,
        { reason: 'damaged', description: 'Box was crushed at delivery' } as any,
        { now: T0, env: ENV },
      ),
    );
    expect(missing).toBeInstanceOf(BadRequestException);
    expect(missing.getResponse()).toMatchObject({ code: 'TRACKING_TOKEN_REQUIRED' });

    const bad = await captureError(() =>
      h.service.openPublicDispute(
        'job_1',
        'not-a-token',
        { reason: 'damaged', description: 'Box was crushed at delivery' } as any,
        { now: T0, env: ENV },
      ),
    );
    expect(bad).toBeInstanceOf(BadRequestException);
    expect(bad.getResponse()).toMatchObject({ code: 'TRACKING_TOKEN_INVALID' });

    const otherToken = trackingToken('job_other', 'comp_a');
    const wrongJob = await captureError(() =>
      h.service.openPublicDispute(
        'job_1',
        otherToken,
        { reason: 'damaged', description: 'Box was crushed at delivery' } as any,
        { now: T0, env: ENV },
      ),
    );
    expect(wrongJob).toBeInstanceOf(BadRequestException);
    expect(wrongJob.getResponse()).toMatchObject({ code: 'TRACKING_TOKEN_INVALID' });

    const invalidReason = await captureError(() =>
      h.service.openPublicDispute(
        'job_1',
        token,
        { reason: 'meteor' as any, description: 'Box was crushed at delivery' } as any,
        { now: T0, env: ENV },
      ),
    );
    expect(invalidReason).toBeInstanceOf(BadRequestException);
    expect(invalidReason.getResponse()).toMatchObject({ code: 'DISPUTE_REASON_INVALID' });

    const ack = await h.service.openPublicDispute(
      'job_1',
      token,
      {
        reason: 'damaged',
        description: 'Box was crushed at delivery; contents broken',
        evidenceIds: ['ev_ref_1', 'ev_ref_2', 'ev_ref_1'],
      } as any,
      { now: T0, env: ENV },
    );
    expect(ack).toMatchObject({
      ok: true,
      id: expect.stringMatching(/^disp_/),
      status: 'open',
      message: 'Dispute opened',
    });
    const disputeId = ack.id!;
    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('disputed');
    expect(job.version).toBe(1);
    expect(job.edgeCase.dispute).toMatchObject({
      latestDisputeId: disputeId,
      activeDisputeId: disputeId,
      status: 'open',
    });
    const row = h.disputesModel.docs[0];
    expect(row).toMatchObject({
      disputeId,
      companyId: 'comp_a',
      jobId: 'job_1',
      jobNumber: 'DEL-20261219-JOB_1',
      reason: 'damaged',
      status: 'open',
      openedByRole: 'customer',
      openedByActorId: 'cust_1',
      riderId: 'rider_1',
      slaHours: 48,
      slaBreached: false,
      refundAmount: 0,
      reserveAmount: 0,
    });
    expect(row.slaDeadline).toEqual(T2D);
    expect(row.evidence).toEqual([
      expect.objectContaining({ kind: 'reference', ref: 'ev_ref_1', sourceRole: 'customer' }),
      expect.objectContaining({ kind: 'reference', ref: 'ev_ref_2', sourceRole: 'customer' }),
    ]);
    expect(row.evidenceRefs).toEqual(['ev_ref_1', 'ev_ref_2']);
    expect(row.timeline).toEqual([
      expect.objectContaining({ action: 'opened', status: 'open', evidenceRefCount: 2 }),
    ]);
    expect(h.audits.filter((entry) => entry.action === 'delivery.dispute.opened')).toHaveLength(1);
    expect(h.audits.find((entry) => entry.action === 'delivery.dispute.opened')).toMatchObject({
      companyId: 'comp_a',
      actorId: 'cust_1',
      entity: 'delivery.dispute',
      entityId: disputeId,
      before: { jobStatus: 'delivered' },
      after: expect.objectContaining({
        status: 'open',
        jobStatusBefore: 'delivered',
        jobStatusAfter: 'disputed',
        slaDeadline: T2D.toISOString(),
        slaHours: 48,
        evidenceRefCount: 2,
      }),
    });
    expect(JSON.stringify(h.audits)).not.toContain(token);
    const dispatched = h.notifications.dispatch.mock.calls.map((call: any[]) => call[0]);
    expect(dispatched).toHaveLength(2);
    expect(dispatched.map((entry: any) => entry.event)).toEqual([
      'delivery.dispute.opened',
      'delivery.dispute.opened',
    ]);
    expect(dispatched[0]).toMatchObject({
      companyId: 'comp_a',
      recipient: { audience: 'customer', customerId: 'cust_1', phone: '9876501234' },
      payload: expect.objectContaining({ disputeId, jobId: 'job_1', status: 'open', slaDeadline: T2D.toISOString() }),
    });
    expect(dispatched[1]).toMatchObject({
      recipient: { audience: 'admin' },
      payload: expect.objectContaining({ disputeId, zoneId: 'zone_1' }),
    });
    expect(JSON.stringify(dispatched)).not.toContain(token);

    const duplicate = await captureError(() =>
      h.service.openPublicDispute(
        'job_1',
        token,
        { reason: 'damaged', description: 'Second dispute on same job' } as any,
        { now: T0, env: ENV },
      ),
    );
    expect(duplicate).toBeInstanceOf(ConflictException);
    expect(duplicate.getResponse()).toMatchObject({
      code: 'DISPUTE_ALREADY_OPEN',
      disputeId,
    });
    expect(h.disputesModel.docs).toHaveLength(1);
    expect(h.audits.filter((entry) => entry.action === 'delivery.dispute.opened')).toHaveLength(1);

    // Job status guard.
    const h2 = makeHarness();
    const { token: token2 } = await seedJob(h2, { status: 'booked', jobId: 'job_2' });
    const badStatus = await captureError(() =>
      h2.service.openPublicDispute(
        'job_2',
        token2,
        { reason: 'late_delivery', description: 'Not delivered yet' } as any,
        { now: T0, env: ENV },
      ),
    );
    expect(badStatus).toBeInstanceOf(ConflictException);
    expect(badStatus.getResponse()).toMatchObject({ code: 'DISPUTE_NOT_ALLOWED_FOR_STATUS' });

    // Revoked tracking token.
    h2.jobsModel.docs[0].tracking = { ...h2.jobsModel.docs[0].tracking, revokedAt: new Date() };
    const revoked = await captureError(() =>
      h2.service.openPublicDispute(
        'job_2',
        token2,
        { reason: 'late_delivery', description: 'Not delivered yet' } as any,
        { now: T0, env: ENV },
      ),
    );
    expect(revoked).toBeInstanceOf(BadRequestException);
    expect(revoked.getResponse()).toMatchObject({ code: 'TRACKING_TOKEN_REVOKED' });
  });

  it('uploads role-scoped private dispute evidence with hashing, duplicate guards, cleanup and audit', async () => {
    const h = makeHarness();
    const { token } = await seedJob(h);
    const opened = await h.service.openPublicDispute(
      'job_1',
      token,
      { reason: 'damaged', description: 'Box was crushed at delivery' } as any,
      { now: T0, env: ENV },
    );
    const disputeId = opened.id!;
    const bytes = png('customer-evidence');
    const imageHash = createHash('sha256').update(bytes).digest('hex');
    const uploaded = await h.service.uploadPublicEvidence(
      disputeId,
      token,
      evidenceDto({ dataBase64: bytes.toString('base64') }) as any,
      { now: T0, env: ENV },
    );
    expect(uploaded).toMatchObject({
      evidenceId: expect.stringMatching(/^devev_/),
      disputeId,
      jobId: 'job_1',
      sourceRole: 'customer',
      kind: 'photo',
      fileName: 'damage-photo.png',
      mimeType: 'image/png',
      sizeBytes: bytes.length,
      fileRef: 'private/dispute/2026/12/file_1.png',
      imageHash,
      uploadedBy: 'cust_1',
      note: 'Crushed corner visible',
    });
    expect(uploaded.url).toContain('/api/v1/media/private/dispute/2026/12/file_1.png?exp=');
    expect(JSON.stringify(uploaded)).not.toContain(bytes.toString('base64'));
    expect(h.savePrivate).toHaveBeenCalledWith(
      bytes,
      'damage-photo.png',
      'image/png',
      'dispute',
      7 * 24 * 3600,
      'comp_a',
    );
    expect(h.disputesModel.docs[0].evidence).toHaveLength(1);
    expect(h.disputesModel.docs[0].timeline.at(-1)).toMatchObject({
      action: 'evidence_added',
      evidenceId: uploaded.evidenceId,
      sourceRole: 'customer',
    });
    const evidenceAudit = h.audits.find((entry) => entry.action === 'delivery.dispute.evidence_uploaded');
    expect(evidenceAudit).toMatchObject({
      companyId: 'comp_a',
      actorId: 'cust_1',
      entity: 'delivery.dispute',
      entityId: disputeId,
      before: { evidenceCount: 0 },
      after: expect.objectContaining({
        evidenceId: uploaded.evidenceId,
        sourceRole: 'customer',
        imageHash,
        evidenceCount: 1,
      }),
    });
    expect(JSON.stringify(h.audits)).not.toContain(bytes.toString('base64'));

    const dupHash = createHash('sha256').update(bytes).digest('hex');
    expect(dupHash).toBe(imageHash);
    const saveCallsBefore = h.savePrivate.mock.calls.length;
    const duplicate = await captureError(() =>
      h.service.uploadPublicEvidence(
        disputeId,
        token,
        evidenceDto({ fileName: 'copy.png', dataBase64: bytes.toString('base64') }) as any,
        { now: T0, env: ENV },
      ),
    );
    expect(duplicate).toBeInstanceOf(ConflictException);
    expect(duplicate.getResponse()).toMatchObject({ code: 'DISPUTE_EVIDENCE_DUPLICATE', imageHash });
    expect(h.savePrivate.mock.calls.length).toBe(saveCallsBefore);
    expect(h.disputesModel.docs[0].evidence).toHaveLength(1);

    // Assigned rider can upload; other rider cannot.
    const riderEvidence = await h.service.uploadRiderEvidence(
      RIDER,
      'job_1',
      evidenceDto({
        fileName: 'rider-proof.jpg',
        mimeType: 'image/jpeg',
        dataBase64: jpeg('rider').toString('base64'),
        capturedAt: T0.toISOString(),
      }) as any,
      { now: T0, env: ENV },
    );
    expect(riderEvidence).toMatchObject({
      disputeId,
      sourceRole: 'rider',
      uploadedBy: 'rider_1',
      fileName: 'rider-proof.jpg',
      mimeType: 'image/jpeg',
    });
    const wrongRider = await captureError(() =>
      h.service.uploadRiderEvidence(OTHER_RIDER, 'job_1', evidenceDto() as any, { now: T0, env: ENV }),
    );
    expect(wrongRider).toBeInstanceOf(ForbiddenException);
    expect(wrongRider.getResponse()).toMatchObject({ code: 'DISPUTE_ACCESS_DENIED' });
    expect(h.savePrivate).toHaveBeenCalledTimes(2);

    // Admin upload + cross-tenant denial.
    const adminEvidence = await h.service.uploadAdminEvidence(
      ADMIN,
      disputeId,
      evidenceDto({ fileName: 'support.png', dataBase64: png('support').toString('base64') }) as any,
      { now: T0, env: ENV },
    );
    expect(adminEvidence).toMatchObject({ sourceRole: 'admin', uploadedBy: 'admin_1' });
    const crossTenant = await captureError(() =>
      h.service.uploadAdminEvidence(ADMIN_B, disputeId, evidenceDto() as any, { now: T0, env: ENV }),
    );
    expect(crossTenant).toBeInstanceOf(NotFoundException);
    expect(crossTenant.getResponse()).toMatchObject({ code: 'DISPUTE_NOT_FOUND' });

    // Storage failure returns 503 and mutates nothing.
    const beforeFailure = h.disputesModel.docs[0].evidence.length;
    h.savePrivate.mockRejectedValueOnce(new Error('storage offline'));
    const storageErr = await captureError(() =>
      h.service.uploadPublicEvidence(
        disputeId,
        token,
        evidenceDto({ fileName: 'offline.png', dataBase64: png('offline').toString('base64') }) as any,
        { now: T0, env: ENV },
      ),
    );
    expect(storageErr).toBeInstanceOf(ServiceUnavailableException);
    expect(storageErr.getResponse()).toMatchObject({ code: 'DISPUTE_EVIDENCE_STORAGE_UNAVAILABLE' });
    expect(h.disputesModel.docs[0].evidence).toHaveLength(beforeFailure);

    // DB failure after storing deletes the stored object.
    const beforeDbFail = h.savePrivate.mock.calls.length;
    const origFindOneAndUpdate = h.disputesModel.findOneAndUpdate.bind(h.disputesModel);
    const spy = jest
      .spyOn(h.disputesModel, 'findOneAndUpdate')
      .mockRejectedValueOnce(new Error('db write failed'));
    const dbErr = await captureError(() =>
      h.service.uploadPublicEvidence(
        disputeId,
        token,
        evidenceDto({ fileName: 'dbfail.png', dataBase64: png('dbfail').toString('base64') }) as any,
        { now: T0, env: ENV },
      ),
    );
    spy.mockRestore();
    expect(dbErr).toBeInstanceOf(Error);
    expect(h.savePrivate.mock.calls.length).toBe(beforeDbFail + 1);
    expect(h.deleteFile).toHaveBeenCalledWith(
      `private/dispute/2026/12/file_${beforeDbFail}.png`,
    );
    expect(typeof origFindOneAndUpdate).toBe('function');

    // Validation errors do not touch storage.
    const saveCallsBeforeValidation = h.savePrivate.mock.calls.length;
    for (const [dto, code] of [
      [{ ...evidenceDto(), capturedAt: new Date(T0.getTime() + 10 * 60_000).toISOString() }, 'DISPUTE_EVIDENCE_CAPTURED_AT_INVALID'],
      [{ ...evidenceDto(), fileName: 'photo.gif' }, 'PROOF_FILE_NAME_INVALID'],
      [{ ...evidenceDto({ mimeType: 'image/png', dataBase64: jpeg('wrong').toString('base64') }) }, 'PROOF_FILE_INVALID'],
      [{ ...evidenceDto(), dataBase64: '***bad***' }, 'PROOF_DATA_INVALID'],
    ] as const) {
      const err = await captureError(() =>
        h.service.uploadPublicEvidence(disputeId, token, dto as any, { now: T0, env: ENV }),
      );
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getResponse()).toMatchObject({ code });
    }
    expect(h.savePrivate.mock.calls.length).toBe(saveCallsBeforeValidation);

    // Bad token + wrong dispute-job token.
    const noToken = await captureError(() =>
      h.service.uploadPublicEvidence(disputeId, undefined, evidenceDto() as any, { now: T0, env: ENV }),
    );
    expect(noToken.getResponse()).toMatchObject({ code: 'TRACKING_TOKEN_REQUIRED' });
    const otherJob = await seedJob(h, { jobId: 'job_2', jobNumber: 'DEL-JOB_2' });
    await h.service.openPublicDispute(
      'job_2',
      otherJob.token,
      { reason: 'late_delivery', description: 'Late delivery complaint' } as any,
      { now: T0, env: ENV },
    );
    const wrongDispute = await captureError(() =>
      h.service.uploadPublicEvidence(
        opened.id!,
        otherJob.token,
        evidenceDto({ dataBase64: png('other-job').toString('base64') }) as any,
        { now: T0, env: ENV },
      ),
    );
    expect(wrongDispute).toBeInstanceOf(NotFoundException);
  });

  it('lists/filters/gets tenant-scoped disputes with SLA status; sweep escalates overdue cases with audit + notification', async () => {
    const h = makeHarness();
    const one = await seedJob(h, { jobId: 'job_1' });
    const two = await seedJob(h, { jobId: 'job_2', jobNumber: 'DEL-JOB_2' });
    const other = await seedJob(h, { jobId: 'job_3', companyId: 'comp_b', jobNumber: 'DEL-JOB_3' });
    const d1 = await h.service.openPublicDispute(
      'job_1',
      one.token,
      { reason: 'damaged', description: 'Box crushed' } as any,
      { now: T0, env: ENV },
    );
    const d2 = await h.service.openPublicDispute(
      'job_2',
      two.token,
      { reason: 'missing_item', description: 'Item missing from parcel' } as any,
      { now: T0, env: { ...ENV, DELIVERY_DISPUTE_SLA_HOURS: '1' } },
    );
    const d3 = await h.service.openPublicDispute(
      'job_3',
      other.token,
      { reason: 'other', description: 'Tenant B dispute test' } as any,
      { now: T0, env: ENV },
    );

    const all = await h.service.listAdminDisputes(ADMIN, {}, { now: T0, env: ENV });
    expect(all.map((row) => row.disputeId).sort()).toEqual([d1.id!, d2.id!].sort());
    expect(all.every((row) => row.companyId === 'comp_a')).toBe(true);
    expect(all.find((row) => row.disputeId === d2.id!)).toMatchObject({
      slaDeadline: T1H.toISOString(),
      slaBreached: false,
    });
    const filtered = await h.service.listAdminDisputes(
      ADMIN,
      { status: 'open', q: d2.id! } as any,
      { now: T0, env: ENV },
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0].disputeId).toBe(d2.id!);
    const paged = await h.service.listAdminDisputes(ADMIN, { page: 2, limit: 1 } as any, {
      now: T0,
      env: ENV,
    });
    expect(paged).toHaveLength(1);

    const detail = await h.service.getAdminDispute(ADMIN, d1.id!, { now: T0, env: ENV });
    expect(detail).toMatchObject({ disputeId: d1.id!, jobId: 'job_1', status: 'open', slaBreached: false });
    expect(detail.evidenceRefs).toEqual([]);
    expect(detail.timeline).toHaveLength(1);
    const cross = await captureError(() => h.service.getAdminDispute(ADMIN_B, d1.id!, { now: T0, env: ENV }));
    expect(cross).toBeInstanceOf(NotFoundException);
    await expect(h.service.listAdminDisputes(ADMIN_B, {}, { now: T0, env: ENV })).resolves.toHaveLength(1);

    // Before deadline sweep does nothing.
    const early = await h.service.sweepBreachedSla({
      now: new Date(T0.getTime() + 5 * 60_000),
      env: ENV,
    });
    expect(early.breached).toBe(0);

    // Resolved dispute must not be escalated later.
    await h.service.resolveDispute(
      ADMIN,
      d1.id!,
      { status: 'resolved_rejected', resolution: 'Insufficient evidence supplied' } as any,
      { now: T0, env: ENV },
    );

    const nowAfterSla = new Date(T1H.getTime() + 1000);
    const swept = await h.service.sweepBreachedSla({ now: nowAfterSla, env: ENV });
    expect(swept).toMatchObject({ breached: 1, escalated: 1, generatedAt: nowAfterSla.toISOString() });
    const row2 = h.disputesModel.docs.find((doc) => doc.disputeId === d2.id!);
    expect(row2).toMatchObject({
      slaBreached: true,
      slaBreachedAt: nowAfterSla,
      slaEscalatedAt: nowAfterSla,
    });
    expect(row2.timeline.at(-1)).toMatchObject({ action: 'sla_breached' });
    expect(h.audits.some((entry) => entry.action === 'delivery.dispute.sla_breached')).toBe(true);
    const slaNotif = h.notifications.dispatch.mock.calls
      .map((call: any[]) => call[0])
      .find((entry: any) => entry.event === 'delivery.dispute.sla_breached');
    expect(slaNotif).toMatchObject({
      companyId: 'comp_a',
      recipient: { audience: 'admin' },
      payload: expect.objectContaining({ disputeId: d2.id!, status: 'open' }),
    });
    const detailAfter = await h.service.getAdminDispute(ADMIN, d2.id!, { now: nowAfterSla, env: ENV });
    expect(detailAfter).toMatchObject({ slaBreached: true, slaRemainingMs: 0 });
    expect(detailAfter.slaBreachedAt).toBe(nowAfterSla.toISOString());

    const secondSweep = await h.service.sweepBreachedSla({ now: nowAfterSla, env: ENV });
    expect(secondSweep).toMatchObject({ breached: 0, escalated: 0 });

    expect(MAINTENANCE_JOBS.find((job) => job.name === 'delivery-dispute-sla')).toMatchObject({
      every: 15 * 60_000,
    });
  });
});

describe('dispute resolution, refund/reserve, penalty link + appeal path (Chunk 6.7)', () => {
  async function openDispute(h: ReturnType<typeof makeHarness>, jobId = 'job_1', overrides: Record<string, any> = {}) {
    const seeded = await seedJob(h, { jobId, jobNumber: overrides.jobNumber ?? `DEL-${jobId.toUpperCase()}`, ...overrides });
    const ack = await h.service.openPublicDispute(
      jobId,
      seeded.token,
      { reason: overrides.reason ?? 'damaged', description: overrides.description ?? 'Box damaged in transit', evidenceIds: overrides.evidenceIds ?? ['proof_ref_1'] } as any,
      { now: T0, env: ENV },
    );
    return { disputeId: ack.id!, token: seeded.token };
  }

  it('marks under_review then resolves refund with provisional reserve quote, job refunded, audit/notifications, and blocks replay/bad math', async () => {
    const h = makeHarness();
    const { disputeId } = await openDispute(h);

    const review = await h.service.resolveDispute(
      ADMIN,
      disputeId,
      { status: 'under_review', resolution: 'Support is reviewing the packaging photos' } as any,
      { now: new Date(T0.getTime() + 60_000), env: ENV },
    );
    expect(review).toMatchObject({
      disputeId,
      jobId: 'job_1',
      status: 'under_review',
      reviewNote: 'Support is reviewing the packaging photos',
    });
    expect(review.timeline.at(-1)).toMatchObject({ action: 'under_review', status: 'under_review' });
    expect(h.jobsModel.docs[0].status).toBe('disputed');
    expect(h.audits.some((entry) => entry.action === 'delivery.dispute.updated')).toBe(true);
    const updatedNotif = h.notifications.dispatch.mock.calls
      .map((call: any[]) => call[0])
      .find((entry: any) => entry.event === 'delivery.dispute.updated');
    expect(updatedNotif).toMatchObject({
      recipient: { audience: 'customer' },
      payload: expect.objectContaining({ disputeId, status: 'under_review' }),
    });

    const invalidRefund = await captureError(() =>
      h.service.resolveDispute(
        ADMIN,
        disputeId,
        { status: 'resolved_refund', resolution: 'Refund without amount' } as any,
        { now: new Date(T0.getTime() + 120_000), env: ENV },
      ),
    );
    expect(invalidRefund).toBeInstanceOf(BadRequestException);
    expect(invalidRefund.getResponse()).toMatchObject({ code: 'DISPUTE_REFUND_REQUIRED' });
    expect(h.disputesModel.docs[0].status).toBe('under_review');

    const exceeds = await captureError(() =>
      h.service.resolveDispute(
        ADMIN,
        disputeId,
        { status: 'resolved_refund', resolution: 'Refund too high', refundAmount: 500 } as any,
        { now: new Date(T0.getTime() + 120_000), env: ENV },
      ),
    );
    expect(exceeds).toBeInstanceOf(BadRequestException);
    expect(exceeds.getResponse()).toMatchObject({
      code: 'DISPUTE_REFUND_EXCEEDS_PAID',
      paidAmount: 139.24,
    });

    const resolvedAt = new Date(T0.getTime() + 180_000);
    const resolved = await h.service.resolveDispute(
      ADMIN,
      disputeId,
      {
        status: 'resolved_refund',
        resolution: 'Approved partial refund for damaged contents',
        refundAmount: 50,
        reserveAmount: 30,
      } as any,
      { now: resolvedAt, env: ENV },
    );
    expect(resolved).toMatchObject({
      disputeId,
      status: 'resolved_refund',
      resolution: 'Approved partial refund for damaged contents',
      resolvedBy: 'admin_1',
      resolvedAt: resolvedAt.toISOString(),
      refundAmount: 50,
      reserveAmount: 30,
      resolutionQuote: expect.objectContaining({
        status: 'resolved_refund',
        paidAmount: 139.24,
        refundAmount: 50,
        reserveAmount: 30,
        provisional: true,
      }),
      jobStatusBefore: 'disputed',
      jobStatusAfter: 'refunded',
    });
    expect(h.jobsModel.docs[0].status).toBe('refunded');
    expect(h.jobsModel.docs[0].edgeCase.dispute).toMatchObject({
      latestDisputeId: disputeId,
      activeDisputeId: null,
      status: 'resolved_refund',
      refundAmount: 50,
      reserveAmount: 30,
    });
    expect(h.disputesModel.docs[0].timeline.at(-1)).toMatchObject({
      action: 'resolved_refund',
      status: 'resolved_refund',
      refundAmount: 50,
      reserveAmount: 30,
    });
    const resolvedAudit = h.audits.find((entry) => entry.action === 'delivery.dispute.resolved');
    expect(resolvedAudit).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      entity: 'delivery.dispute',
      entityId: disputeId,
      before: { status: 'under_review', jobStatus: 'disputed' },
      after: expect.objectContaining({
        status: 'resolved_refund',
        refundAmount: 50,
        reserveAmount: 30,
        jobStatusBefore: 'disputed',
        jobStatusAfter: 'refunded',
        resolutionQuote: expect.objectContaining({ refundAmount: 50, reserveAmount: 30 }),
      }),
    });
    const resolvedNotifs = h.notifications.dispatch.mock.calls
      .map((call: any[]) => call[0])
      .filter((entry: any) => entry.event === 'delivery.dispute.resolved');
    expect(resolvedNotifs).toHaveLength(2);
    expect(resolvedNotifs[0]).toMatchObject({
      recipient: { audience: 'customer' },
      payload: expect.objectContaining({ disputeId, status: 'resolved_refund', refundAmount: 50 }),
    });
    expect(resolvedNotifs[1]).toMatchObject({ recipient: { audience: 'rider', riderId: 'rider_1' } });

    const replay = await captureError(() =>
      h.service.resolveDispute(
        ADMIN,
        disputeId,
        { status: 'resolved_rejected', resolution: 'Replay resolution attempt' } as any,
        { now: new Date(resolvedAt.getTime() + 60_000), env: ENV },
      ),
    );
    expect(replay).toBeInstanceOf(ConflictException);
    expect(replay.getResponse()).toMatchObject({ code: 'DISPUTE_ALREADY_RESOLVED' });

    const evidenceAfter = await captureError(() =>
      h.service.uploadPublicEvidence(
        disputeId,
        trackingToken('job_1', 'comp_a', T0),
        evidenceDto({ dataBase64: png('late').toString('base64') }) as any,
        { now: new Date(resolvedAt.getTime() + 60_000), env: ENV },
      ),
    );
    expect(evidenceAfter).toBeInstanceOf(ConflictException);
    expect(evidenceAfter.getResponse()).toMatchObject({ code: 'DISPUTE_ALREADY_RESOLVED' });
  });

  it('rejects a dispute (job closed, zero refund/reserve) and enforces rejected refund rule', async () => {
    const h = makeHarness();
    const { disputeId } = await openDispute(h, 'job_1');
    const bad = await captureError(() =>
      h.service.resolveDispute(
        ADMIN,
        disputeId,
        { status: 'resolved_rejected', resolution: 'Rejected with refund', refundAmount: 10 } as any,
        { now: T1H, env: ENV },
      ),
    );
    expect(bad).toBeInstanceOf(BadRequestException);
    expect(bad.getResponse()).toMatchObject({ code: 'DISPUTE_REFUND_NOT_ALLOWED' });
    expect(h.disputesModel.docs[0].status).toBe('open');

    const rejected = await h.service.resolveDispute(
      ADMIN,
      disputeId,
      { status: 'resolved_rejected', resolution: 'Evidence shows parcel was intact at handover' } as any,
      { now: T1H, env: ENV },
    );
    expect(rejected).toMatchObject({
      status: 'resolved_rejected',
      refundAmount: 0,
      reserveAmount: 0,
      jobStatusBefore: 'disputed',
      jobStatusAfter: 'closed',
      resolutionQuote: expect.objectContaining({ refundAmount: 0, reserveAmount: 0, provisional: true }),
    });
    expect(h.jobsModel.docs[0].status).toBe('closed');
    expect(h.penalties.createPenalty).not.toHaveBeenCalled();
  });

  it('resolves with rider penalty (append-only ledger service call + appeal workflow path) and validates rider presence/tenant', async () => {
    const h = makeHarness();
    const { disputeId } = await openDispute(h, 'job_1', {
      evidenceIds: ['proof_ref_1', 'proof_ref_2'],
    });
    await h.service.uploadPublicEvidence(
      disputeId,
      trackingToken('job_1', 'comp_a', T0),
      evidenceDto({ fileName: 'damage.png', dataBase64: png('penalty-linked').toString('base64') }) as any,
      { now: T0, env: ENV },
    );
    // Cross-tenant admin cannot resolve.
    const cross = await captureError(() =>
      h.service.resolveDispute(
        ADMIN_B,
        disputeId,
        { status: 'resolved_refund', resolution: 'Cross tenant attempt', refundAmount: 10 } as any,
        { now: T1H, env: ENV },
      ),
    );
    expect(cross).toBeInstanceOf(NotFoundException);
    expect(h.disputesModel.docs[0].status).toBe('open');
    expect(h.audits.some((entry) => entry.action === 'delivery.dispute.resolved')).toBe(false);

    const resolvedAt = new Date(T0.getTime() + 120_000);
    const resolved = await h.service.resolveDispute(
      ADMIN,
      disputeId,
      {
        status: 'resolved_refund',
        resolution: 'Rider mishandled parcel; refund and penalty approved',
        refundAmount: 40,
        penalizeRider: true,
        penaltyType: 'policy_violation',
        penaltyAmount: 100,
        penaltyCooldownMinutes: 60,
      } as any,
      { now: resolvedAt, env: { ...ENV, DELIVERY_DISPUTE_RESERVE_PCT: '50' } },
    );
    expect(resolved).toMatchObject({
      status: 'resolved_refund',
      refundAmount: 40,
      reserveAmount: 20,
      penaltyId: 'pen_1',
      resolutionQuote: expect.objectContaining({ reservePct: 50, reserveAmount: 20 }),
    });
    expect(h.penalties.createPenalty).toHaveBeenCalledTimes(1);
    const [userArg, riderArg, dtoArg, optsArg] = h.penalties.createPenalty.mock.calls[0];
    expect(userArg).toBe(ADMIN);
    expect(riderArg).toBe('rider_1');
    expect(dtoArg).toMatchObject({
      type: 'policy_violation',
      amount: 100,
      cooldownMinutes: 60,
    });
    expect(dtoArg.reason).toContain(`Dispute ${disputeId}`);
    expect(dtoArg.evidenceRefs).toEqual(
      expect.arrayContaining(['proof_ref_1', 'proof_ref_2', expect.stringMatching(/^devev_/)]),
    );
    expect(optsArg).toEqual({ now: resolvedAt });
    expect(h.disputesModel.docs[0]).toMatchObject({ penaltyId: 'pen_1' });
    expect(h.audits.find((entry) => entry.action === 'delivery.dispute.resolved')).toMatchObject({
      after: expect.objectContaining({ penaltyId: 'pen_1', refundAmount: 40, reserveAmount: 20 }),
    });

    // No assigned rider -> penalizeRider fails before any mutation.
    const h2 = makeHarness();
    const none = await openDispute(h2, 'job_1', { assignment: {} });
    const noRider = await captureError(() =>
      h2.service.resolveDispute(
        ADMIN,
        none.disputeId,
        {
          status: 'resolved_refund',
          resolution: 'Penalty without rider',
          refundAmount: 10,
          penalizeRider: true,
          penaltyAmount: 50,
        } as any,
        { now: T1H, env: ENV },
      ),
    );
    expect(noRider).toBeInstanceOf(BadRequestException);
    expect(noRider.getResponse()).toMatchObject({ code: 'DISPUTE_NO_RIDER_ASSIGNED' });
    expect(h2.penalties.createPenalty).not.toHaveBeenCalled();
    expect(h2.disputesModel.docs[0].status).toBe('open');
    expect(h2.jobsModel.docs[0].status).toBe('disputed');

    // Penalty service failure aborts resolution with dispute/job unchanged + no resolved audit.
    const h3 = makeHarness();
    const failing = await openDispute(h3, 'job_1');
    h3.penalties.createPenalty.mockRejectedValueOnce(new Error('ledger offline'));
    const failed = await captureError(() =>
      h3.service.resolveDispute(
        ADMIN,
        failing.disputeId,
        {
          status: 'resolved_refund',
          resolution: 'Penalty service failure test',
          refundAmount: 10,
          penalizeRider: true,
          penaltyAmount: 50,
        } as any,
        { now: T1H, env: ENV },
      ),
    );
    expect(failed).toBeInstanceOf(Error);
    expect(h3.disputesModel.docs[0].status).toBe('open');
    expect(h3.jobsModel.docs[0].status).toBe('disputed');
    expect(h3.audits.some((entry) => entry.action === 'delivery.dispute.resolved')).toBe(false);
  });
});

describe('dispute contract + controller wiring (Chunk 6.7)', () => {
  it('publishes routes, schema/index parity, maintenance job and notification matrix events', () => {
    const byOp = new Map(DELIVERY_ROUTES.map((route) => [route.operationId, route]));
    expect(byOp.get('deliveryPublicDispute')).toMatchObject({
      method: 'POST',
      path: '/api/v1/public/marketplace/delivery/bookings/{id}/dispute',
      auth: 'public',
      requestDto: 'DeliveryDisputeDto',
      responseDto: 'DeliveryActionAckDto',
      successStatus: 201,
      idempotency: 'required',
    });
    expect(byOp.get('deliveryPublicDisputeEvidence')).toMatchObject({
      method: 'POST',
      path: '/api/v1/public/marketplace/delivery/disputes/{id}/evidence',
      auth: 'public',
      requestDto: 'DisputeEvidenceUploadDto',
      responseDto: 'DisputeEvidenceDto',
      successStatus: 201,
      idempotency: 'required',
    });
    expect(byOp.get('riderJobDisputeEvidence')).toMatchObject({
      method: 'POST',
      path: '/api/v1/rider/jobs/{id}/dispute/evidence',
      auth: 'riderBearer',
      requestDto: 'DisputeEvidenceUploadDto',
      responseDto: 'DisputeEvidenceDto',
      successStatus: 201,
      idempotency: 'required',
    });
    expect(byOp.get('adminDeliveryDisputesList')).toMatchObject({
      method: 'GET',
      path: '/api/v1/admin/delivery/disputes',
      queryDto: 'AdminListQueryDto',
      responseDto: 'DeliveryDisputeViewDto[]',
    });
    expect(byOp.get('adminDeliveryDisputesGet')).toMatchObject({
      method: 'GET',
      path: '/api/v1/admin/delivery/disputes/{id}',
      responseDto: 'DeliveryDisputeViewDto',
    });
    expect(byOp.get('adminDeliveryDisputesResolve')).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/admin/delivery/disputes/{id}',
      requestDto: 'ResolveDisputeDto',
      responseDto: 'DeliveryDisputeViewDto',
      idempotency: 'required',
    });
    expect(byOp.get('adminDeliveryDisputesEvidence')).toMatchObject({
      method: 'POST',
      path: '/api/v1/admin/delivery/disputes/{id}/evidence',
      requestDto: 'DisputeEvidenceUploadDto',
      responseDto: 'DisputeEvidenceDto',
      successStatus: 201,
      idempotency: 'required',
    });

    const specs = buildDeliveryCollectionSpecs({});
    const disputesSpec = specs.find((spec) => spec.name === 'deliverydisputes')!;
    expect(disputesSpec).toBeTruthy();
    expect(disputesSpec.indexes.map((index) => index.name)).toEqual([
      'ux_deliverydisputes_dispute_id',
      'ix_deliverydisputes_company_status_sla',
      'ix_deliverydisputes_company_job_created',
    ]);
    expect(DeliveryDisputeSchema.get('collection')).toBe('deliverydisputes');
    const actual = new Map<string, any>();
    for (const [key, opts] of DeliveryDisputeSchema.indexes()) {
      if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
    }
    for (const index of disputesSpec.indexes) {
      expect(actual.get(index.name)).toEqual({ key: index.key, unique: Boolean(index.unique) });
    }
    expect(DeliveryDisputeSchema.path('evidence')).toBeTruthy();
    expect(DeliveryDisputeSchema.path('slaDeadline')).toBeTruthy();
    expect(DeliveryDisputeSchema.path('resolutionQuote')).toBeTruthy();
    expect(DeliveryDisputeSchema.path('penaltyId')).toBeTruthy();

    expect(MAINTENANCE_JOBS.some((job) => job.name === 'delivery-dispute-sla')).toBe(true);

    for (const event of [
      'delivery.dispute.opened',
      'delivery.dispute.updated',
      'delivery.dispute.resolved',
      'delivery.dispute.sla_breached',
      'delivery.rider.penalty_created',
      'delivery.rider.penalty_appealed',
      'delivery.rider.penalty_resolved',
    ]) {
      expect(resolveDeliveryNotificationRoutes(event, { jobId: 'job_1' }).length).toBeGreaterThan(0);
    }
    expect(
      resolveDeliveryNotificationRoute('delivery.dispute.resolved', 'customer', { jobId: 'job_1' }),
    ).toMatchObject({
      channels: ['push', 'ws', 'in_app'],
      priority: 'high',
      deepLink: '/delivery/track/job_1',
    });
    expect(resolveDeliveryNotificationRoute('delivery.rider.penalty_created', 'rider')?.channels).toEqual([
      'push',
      'ws',
      'in_app',
    ]);
  });

  it('wires controllers with guards, permissions, idempotency and delegates scope/token/payload correctly', async () => {
    const pubProto = DeliveryDisputePublicController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryDisputePublicController)).toBe(
      'public/marketplace/delivery',
    );
    expect(Reflect.getMetadata(PATH_METADATA, pubProto.openDispute)).toBe('bookings/:id/dispute');
    expect(Reflect.getMetadata(METHOD_METADATA, pubProto.openDispute)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, pubProto.openDispute)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, pubProto.openDispute)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, pubProto.uploadEvidence)).toBe('disputes/:id/evidence');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, pubProto.uploadEvidence)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, pubProto.uploadEvidence)).toContain(
      DeliveryIdempotencyInterceptor,
    );

    const riderProto = RiderDisputeController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, RiderDisputeController)).toBe('rider/jobs');
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.uploadEvidence)).toBe(':id/dispute/evidence');
    expect(Reflect.getMetadata(METHOD_METADATA, riderProto.uploadEvidence)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, riderProto.uploadEvidence)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, riderProto.uploadEvidence)).toContain(
      DeliveryIdempotencyInterceptor,
    );

    const adminProto = DeliveryDisputeAdminController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryDisputeAdminController)).toBe('admin/delivery');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, DeliveryDisputeAdminController)).toEqual([
      'settings.manage',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.listDisputes)).toBe('disputes');
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.listDisputes)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.getDispute)).toBe('disputes/:id');
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.resolveDispute)).toBe('disputes/:id');
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.resolveDispute)).toBe(RequestMethod.PATCH);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, adminProto.resolveDispute)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.uploadEvidence)).toBe(
      'disputes/:id/evidence',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, adminProto.uploadEvidence)).toBe(201);

    const service = {
      openPublicDispute: jest.fn(async () => ({ ok: true, id: 'disp_1', status: 'open' })),
      uploadPublicEvidence: jest.fn(async () => ({ evidenceId: 'devev_1' })),
      uploadRiderEvidence: jest.fn(async () => ({ evidenceId: 'devev_2' })),
      listAdminDisputes: jest.fn(async () => []),
      getAdminDispute: jest.fn(async () => ({ disputeId: 'disp_1' })),
      resolveDispute: jest.fn(async () => ({ disputeId: 'disp_1', status: 'under_review' })),
      uploadAdminEvidence: jest.fn(async () => ({ evidenceId: 'devev_3' })),
    };
    const publicController = new DeliveryDisputePublicController(service as any);
    await publicController.openDispute(
      'job_1',
      { reason: 'damaged', description: 'Damaged box' } as any,
      'tok_1',
    );
    expect(service.openPublicDispute).toHaveBeenCalledWith(
      'job_1',
      'tok_1',
      expect.objectContaining({ reason: 'damaged' }),
    );
    await publicController.uploadEvidence('disp_1', evidenceDto() as any, 'tok_1');
    expect(service.uploadPublicEvidence).toHaveBeenCalledWith(
      'disp_1',
      'tok_1',
      expect.objectContaining({ fileName: 'damage-photo.png' }),
    );

    const riderController = new RiderDisputeController(service as any);
    await riderController.uploadEvidence(RIDER, 'job_1', evidenceDto() as any);
    expect(service.uploadRiderEvidence).toHaveBeenCalledWith(
      RIDER,
      'job_1',
      expect.objectContaining({ fileName: 'damage-photo.png' }),
    );

    const adminController = new DeliveryDisputeAdminController(service as any);
    await adminController.listDisputes(ADMIN, { status: 'open' } as any);
    expect(service.listAdminDisputes).toHaveBeenCalledWith(ADMIN, { status: 'open' });
    await adminController.getDispute(ADMIN, 'disp_1');
    expect(service.getAdminDispute).toHaveBeenCalledWith(ADMIN, 'disp_1');
    await expect(
      adminController.resolveDispute(
        ADMIN,
        'disp_1',
        { status: 'under_review', resolution: 'Reviewing evidence' } as any,
        undefined,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      adminController.resolveDispute(
        ADMIN,
        'disp_1',
        { status: 'under_review', resolution: 'Reviewing evidence' } as any,
        'short',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await adminController.resolveDispute(
      ADMIN,
      'disp_1',
      { status: 'under_review', resolution: 'Reviewing evidence' } as any,
      'idem-dispute-1',
    );
    expect(service.resolveDispute).toHaveBeenCalledWith(
      ADMIN,
      'disp_1',
      expect.objectContaining({ status: 'under_review' }),
    );
    await expect(
      adminController.uploadEvidence(ADMIN, 'disp_1', evidenceDto() as any, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    await adminController.uploadEvidence(ADMIN, 'disp_1', evidenceDto() as any, 'idem-dispute-2');
    expect(service.uploadAdminEvidence).toHaveBeenCalledWith(
      ADMIN,
      'disp_1',
      expect.objectContaining({ fileName: 'damage-photo.png' }),
    );
  });
});
