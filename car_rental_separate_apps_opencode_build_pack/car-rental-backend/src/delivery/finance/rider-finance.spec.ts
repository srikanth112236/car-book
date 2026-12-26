import 'reflect-metadata';
import { BadRequestException, ConflictException, ForbiddenException, RequestMethod, ServiceUnavailableException } from '@nestjs/common';
import { GUARDS_METADATA, HTTP_CODE_METADATA, INTERCEPTORS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { RiderIncentiveCreateDto, RiderPenaltyCreateDto, RiderPenaltyResolveDto, RiderPayoutBatchCreateDto } from '../contracts/admin.dto';
import { RiderPenaltyAppealDto } from '../contracts/rider.dto';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { RiderSchema } from '../riders/schemas/rider.schema';
import { RiderFinanceController } from './rider-finance.controller';
import { RiderPayoutAdminController, RiderPenaltyAdminController } from './rider-finance-admin.controller';
import { RiderLedgerService } from './rider-ledger.service';
import { RiderPayoutService } from './rider-payout.service';
import { RiderPenaltyService } from './rider-penalty.service';
import { DevRiderPayoutAdapter, UnavailableRiderPayoutAdapter, resolveRiderPayoutAdapter } from './rider-payout.adapter';
import {
  computeIstPeriodBoundaries,
  computeJobEarning,
  computePeriodLedgerNet,
  computePayoutItemAmount,
  formatPayoutBatchCsv,
  reconcilePayoutBatchData,
  summarizeRiderEarnings,
  computePenaltyHoldUntil,
  canFilePenaltyAppeal,
  canResolvePenaltyAppeal,
} from './rider-finance.rules';
import { RiderLedgerEntrySchema } from './schemas/rider-ledger-entry.schema';
import { RiderPenaltySchema } from './schemas/rider-penalty.schema';
import { RiderPayoutSchema } from './schemas/rider-payout.schema';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const SESSION = { id: 'fake-session' } as any;
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const ADMIN = {
  sub: 'admin_1',
  email: 'admin@example.test',
  companyId: 'comp_a',
  role: 'TENANT_ADMIN',
  isTenantAdmin: true,
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['*'],
} as any;
const ADMIN_OTHER = { ...ADMIN, sub: 'admin_2', companyId: 'comp_b' };

function offsetSec(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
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
  if (typeof value === 'string') {
    const date = new Date(value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(date.getTime())) return date.getTime();
    return value;
  }
  return value;
}

function getPath(doc: any, path: string): any {
  return String(path)
    .split('.')
    .reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

function deletePath(doc: any, path: string): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target || typeof target !== 'object') return;
    target = target[parts[i]];
  }
  if (target && typeof target === 'object') delete target[parts[parts.length - 1]];
}

function valuesEqual(actual: any, expected: any): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (expected instanceof Date || actual instanceof Date) {
    const a = actual instanceof Date ? actual : new Date(actual);
    const b = expected instanceof Date ? expected : new Date(expected);
    return Number.isFinite(a.getTime()) && Number.isFinite(b.getTime()) && a.getTime() === b.getTime();
  }
  if (typeof expected === 'boolean' || typeof actual === 'boolean') return Boolean(actual) === Boolean(expected);
  if (typeof expected === 'number' || typeof actual === 'number') return Number(actual) === Number(expected);
  if (expected instanceof RegExp) return expected.test(String(actual ?? ''));
  return actual === expected || String(actual) === String(expected);
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected instanceof RegExp) return expected.test(String(actual ?? ''));
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$in') {
        if (!(value as any[]).some((entry) => valuesEqual(actual, entry))) return false;
      } else if (op === '$lte') {
        if (!(comparable(actual) <= comparable(value))) return false;
      } else if (op === '$gte') {
        if (!(comparable(actual) >= comparable(value))) return false;
      } else if (op === '$gt') {
        if (!(comparable(actual) > comparable(value))) return false;
      } else if (op === '$lt') {
        if (!(comparable(actual) < comparable(value))) return false;
      } else if (op === '$ne') {
        if (Array.isArray(actual)) {
          if (actual.map(String).includes(String(value))) return false;
        } else if (valuesEqual(actual, value)) return false;
      } else if (op === '$exists') {
        if (Boolean(value) !== (actual !== undefined)) return false;
      } else if (op === '$regex') {
        const flags = String((expected as any).$options ?? '');
        if (!new RegExp(String(value), flags).test(String(actual ?? ''))) return false;
      } else if (op === '$options') {
        continue;
      } else {
        return false;
      }
    }
    return true;
  }
  return valuesEqual(actual, expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$and') {
      if (!(expected as any[]).every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const parts = String(key).split('.');
    let candidates: any[] = [doc];
    for (const part of parts) {
      candidates = candidates.flatMap((value) => {
        if (Array.isArray(value)) return value.map((item) => item?.[part]);
        return [value?.[part]];
      });
    }
    if (!candidates.some((candidate) => matchesCondition(candidate, expected))) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set ?? {})) setPath(doc, key, clone(value));
  for (const key of Object.keys(update.$unset ?? {})) deletePath(doc, key);
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    setPath(doc, key, Number(getPath(doc, key) ?? 0) + Number(value));
  }
  for (const [key, value] of Object.entries(update.$push ?? {})) {
    const current = getPath(doc, key);
    const arr = Array.isArray(current) ? current : [];
    arr.push(clone(value));
    setPath(doc, key, arr);
  }
}

interface UniqueIndex {
  name: string;
  fields: string[];
}

class FakeModel {
  rows: any[] = [];
  uniqueIndexes: UniqueIndex[];
  private seq = 0;

  constructor(seed: any[] = [], options: { uniqueIndexes?: UniqueIndex[] } = {}) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
    this.uniqueIndexes = options.uniqueIndexes ?? [];
  }

  private query(items: any[]) {
    let list = [...items];
    const q: any = {
      sort(spec?: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          list.sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = comparable(getPath(a, key));
              const bv = comparable(getPath(b, key));
              if (av === bv) continue;
              if (av === undefined) return 1;
              if (bv === undefined) return -1;
              return (av < bv ? -1 : 1) * dir;
            }
            return 0;
          });
        }
        return q;
      },
      skip(n: number) {
        list = list.slice(Math.max(0, n));
        return q;
      },
      limit(n: number) {
        list = list.slice(0, Math.max(0, n));
        return q;
      },
      session() {
        return q;
      },
      lean: async () => list.map(clone),
    };
    q.then = (resolve: any, reject: any) => Promise.resolve(list.map(clone)).then(resolve, reject);
    return q;
  }

  find(filter: Record<string, any> = {}) {
    return this.query(this.rows.filter((row) => matchesFilter(row, filter)));
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter)) ?? null;
    const q: any = {
      session() {
        return q;
      },
      lean: async () => (row ? clone(row) : null),
      then(resolve: any, reject: any) {
        return Promise.resolve(row ? clone(row) : null).then(resolve, reject);
      },
    };
    return q;
  }

  async create(input: any, _options?: any) {
    const make = (doc: any) => {
      const stored = clone(doc);
      for (const index of this.uniqueIndexes) {
        const conflict = this.rows.find((existing) =>
          index.fields.every((field) => valuesEqual(getPath(existing, field), getPath(stored, field))),
        );
        if (conflict) {
          const err: any = new Error(`E11000 duplicate key error index: ${index.name}`);
          err.code = 11000;
          err.keyPattern = Object.fromEntries(index.fields.map((field) => [field, 1]));
          throw err;
        }
      }
      this.seq += 1;
      const row = { _id: stored._id || `doc_${this.seq}`, ...stored };
      this.rows.push(row);
      return clone(row);
    };
    if (Array.isArray(input)) return input.map(make);
    return make(input);
  }

  async findOneAndUpdate(filter: Record<string, any>, update: any, _options?: any) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return null;
    applyUpdate(row, update);
    return clone(row);
  }

  async updateOne(filter: Record<string, any>, update: any, _options?: any) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(row, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }
}

const LEDGER_UNIQUE: UniqueIndex[] = [
  { name: 'ux_riderledgerentries_entry_id', fields: ['entryId'] },
  { name: 'ux_riderledgerentries_idempotency', fields: ['riderId', 'referenceType', 'referenceId', 'type'] },
];

function baseRider(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    phone: '9876543210',
    fullName: 'Asha Rider',
    status: 'active',
    rating: 4.8,
    ratingCount: 20,
    acceptanceRate: 92,
    completionRate: 97,
    completedJobs: 0,
    ledgerBalance: 0,
    lifetimeEarnings: 0,
    lifetimePenalties: 0,
    totalPaidOut: 0,
    activeWarnings: 0,
    subscriptionStatus: 'active',
    subscriptionPlanCode: 'WEEKLY',
    subscriptionExpiresAt: offsetSec(NOW, 24 * 3600),
    payoutMethod: 'upi',
    payoutDestinationMasked: 'asha***@upi',
    ...overrides,
  };
}

function jobDoc(overrides: Record<string, any> = {}) {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261219-0001',
    companyId: 'comp_a',
    quoteId: 'dq_1',
    vehicleClass: '2W',
    status: 'delivered',
    pricingSnapshot: {
      subtotal: 118,
      taxPct: 18,
      tax: 21.24,
      total: 139.24,
      payoutPreview: 103.84,
      distanceKm: 6.5,
      pricingRuleSnapshot: { commissionPct: 12 },
    },
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', status: 'delivered' },
    ...overrides,
  };
}

function makeHarness(
  seed: { riders?: any[]; ledger?: any[]; penalties?: any[]; payouts?: any[] } = {},
  captainKyc?: any,
) {
  const riders = new FakeModel(seed.riders ?? [baseRider()]);
  const ledger = new FakeModel(seed.ledger ?? [], { uniqueIndexes: LEDGER_UNIQUE });
  const penalties = new FakeModel(seed.penalties ?? [], {
    uniqueIndexes: [{ name: 'ux_riderpenalties_penalty_id', fields: ['penaltyId'] }],
  });
  const payouts = new FakeModel(seed.payouts ?? [], {
    uniqueIndexes: [{ name: 'ux_riderpayouts_payout_id', fields: ['payoutId'] }],
  });
  const audits: any[] = [];
  const audit = {
    write: jest.fn(async (entry: any) => {
      audits.push(entry);
      return entry;
    }),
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
  const ledgerService = new RiderLedgerService(ledger as any, riders as any, audit as any);
  const penaltyService = new RiderPenaltyService(
    penalties as any,
    riders as any,
    ledgerService,
    audit as any,
    notifications as any,
  );
  const payoutService = new RiderPayoutService(
    payouts as any,
    riders as any,
    ledgerService,
    audit as any,
    undefined,
    captainKyc,
  );
  return {
    riders,
    ledger,
    penalties,
    payouts,
    audits,
    audit,
    notifications,
    ledgerService,
    penaltyService,
    payoutService,
  };
}

describe('rider finance rules + schema manifest (Chunk 5.9)', () => {
  it('computes net job earning snapshot, IST windows, payout payable/reconciliation and CSV safely', () => {
    const earning = computeJobEarning(jobDoc({ jobId: 'job_x' }));
    expect(earning.amount).toBe(103.84);
    expect(earning.snapshot).toMatchObject({
      jobId: 'job_x',
      jobNumber: 'DEL-20261219-0001',
      quoteId: 'dq_1',
      vehicleClass: '2W',
      assignmentId: 'asg_1',
      subtotal: 118,
      total: 139.24,
      payoutPreview: 103.84,
      commissionPct: 12,
      commissionAmount: 14.16,
      distanceKm: 6.5,
    });
    const fallback = computeJobEarning({
      jobId: 'job_y',
      pricingSnapshot: { subtotal: 200, total: 236, pricingRuleSnapshot: { commissionPct: 10 } },
    });
    expect(fallback.amount).toBe(180);
    expect(fallback.snapshot.commissionAmount).toBe(20);

    const bounds = computeIstPeriodBoundaries(NOW);
    expect(bounds.dayStart.toISOString()).toBe('2026-12-18T18:30:00.000Z');
    expect(bounds.weekStart.toISOString()).toBe('2026-12-12T18:30:00.000Z');
    expect(bounds.monthStart.toISOString()).toBe('2026-11-19T18:30:00.000Z');

    const entries = [
      { type: 'job_earning', amount: 100, createdAt: '2026-12-19T05:00:00.000Z' },
      { type: 'penalty', amount: -50, createdAt: '2026-12-19T06:00:00.000Z' },
      { type: 'job_earning', amount: 200, createdAt: '2026-12-15T10:00:00.000Z' },
      { type: 'incentive', amount: 25, createdAt: '2026-12-15T11:00:00.000Z' },
      { type: 'job_earning', amount: 300, createdAt: '2026-12-01T10:00:00.000Z' },
      { type: 'reversal', amount: 15, createdAt: '2026-12-02T10:00:00.000Z' },
      { type: 'job_earning', amount: 400, createdAt: '2026-11-01T10:00:00.000Z' },
      { type: 'payout', amount: -500, createdAt: '2026-12-19T07:00:00.000Z' },
    ];
    const summary = summarizeRiderEarnings(
      entries,
      baseRider({ completedJobs: 4, ledgerBalance: 640, lifetimeEarnings: 1025, lifetimePenalties: 50, totalPaidOut: 500 }),
      NOW,
    );
    expect(summary.today).toBe(50);
    expect(summary.week).toBe(275);
    expect(summary.month).toBe(590);
    expect(summary.completedJobs).toBe(4);
    expect(summary.availableBalance).toBe(640);
    expect(summary.lifetimeEarnings).toBe(1025);
    expect(summary.planStatus).toBe('active');
    expect(summary.nextRenewalAt).toBe(offsetSec(NOW, 24 * 3600).toISOString());
    expect(summary.rating).toBe(4.8);
    expect(summary.acceptanceRate).toBe(92);
    expect(summary.completionRate).toBe(97);
    expect(summary.currency).toBe('INR');

    expect(computePayoutItemAmount({ ledgerBalance: 500, periodNet: 200 })).toBe(200);
    expect(computePayoutItemAmount({ ledgerBalance: 120, periodNet: 200 })).toBe(120);
    expect(computePayoutItemAmount({ ledgerBalance: -50, periodNet: 200 })).toBe(0);
    expect(computePayoutItemAmount({ ledgerBalance: 100, periodNet: 0 })).toBe(0);
    expect(
      computePeriodLedgerNet(
        entries,
        new Date('2026-12-01T00:00:00.000Z'),
        new Date('2026-12-31T23:59:59.000Z'),
      ),
    ).toBe(590);

    const batch = {
      payoutId: 'rpay_1',
      status: 'pending',
      totalAmount: 100,
      riderCount: 1,
      periodFrom: new Date('2026-12-01T00:00:00.000Z'),
      periodTo: new Date('2026-12-31T23:59:59.000Z'),
      providerReference: 'dev_payout_abc',
      disclosure: 'Dev payout adapter (no-op)',
      items: [
        {
          payoutId: 'rpi_1',
          itemId: 'rpi_1',
          riderId: 'rider_1',
          amount: 100,
          status: 'pending',
          ledgerEntryId: 'rle_1',
          balanceAfter: 0,
        },
      ],
    };
    const payoutEntries = [
      { entryId: 'rle_1', riderId: 'rider_1', type: 'payout', referenceType: 'payout_batch', referenceId: 'rpay_1', amount: -100, balanceAfter: 0 },
      { entryId: 'rle_0', riderId: 'rider_1', type: 'job_earning', referenceType: 'job', referenceId: 'job_1', amount: 100, balanceAfter: 100 },
    ];
    const report = reconcilePayoutBatchData({
      batch,
      entries: payoutEntries,
      riderBalances: { rider_1: 0 },
      now: NOW,
    });
    expect(report).toMatchObject({
      batchId: 'rpay_1',
      totalAmount: 100,
      riderCount: 1,
      ledgerEntryCount: 1,
      matchedCount: 1,
      mismatchCount: 0,
      balanced: true,
      providerReference: 'dev_payout_abc',
    });
    const bad = reconcilePayoutBatchData({
      batch: { ...batch, totalAmount: 110 },
      entries: [
        { ...payoutEntries[0], amount: -90 },
        payoutEntries[1],
      ],
      riderBalances: { rider_1: 10 },
      now: NOW,
    });
    expect(bad.balanced).toBe(false);
    expect(bad.mismatchCount).toBeGreaterThanOrEqual(2);
    expect(bad.mismatches.join(' ')).toContain('amount');
    expect(bad.mismatches.join(' ')).toContain('Batch total');

    const csvBatch = {
      ...batch,
      items: [
        { ...batch.items[0], amount: 100, destinationMasked: '=cmd' },
        { payoutId: 'rpi_2', itemId: 'rpi_2', riderId: 'rider_2', amount: 50, status: 'pending' },
      ],
      riderCount: 2,
      totalAmount: 150,
    };
    const csv = formatPayoutBatchCsv(csvBatch);
    expect(csv.rowCount).toBe(2);
    expect(csv.csv.split('\n')[0]).toContain('batchId,payoutId,itemId,riderId,amount,status');
    expect(csv.csv).toContain('rpay_1,rpi_1,rpi_1,rider_1,100,pending');
    expect(formatPayoutBatchCsv({ ...csvBatch, notes: 'a,"b"\nc' }).csv).toContain('Dev payout adapter');
    expect(formatPayoutBatchCsv({ payoutId: 'b', status: 'pending', items: [] }).rowCount).toBe(0);

    expect(canFilePenaltyAppeal('applied')).toBe(true);
    expect(canFilePenaltyAppeal('appealed')).toBe(false);
    expect(canResolvePenaltyAppeal('appealed')).toBe(true);
    expect(canResolvePenaltyAppeal('applied')).toBe(false);
    expect(computePenaltyHoldUntil(NOW, 60)?.toISOString()).toBe(offsetSec(NOW, 3600).toISOString());
    expect(computePenaltyHoldUntil(NOW, 0)).toBeUndefined();
    expect(computePenaltyHoldUntil(NOW, 999999)?.toISOString()).toBe(offsetSec(NOW, 10080 * 60).toISOString());
  });

  it('keeps ledger, penalty and payout schemas in sync with the manifest (no new collections/indexes)', () => {
    const specs = buildDeliveryCollectionSpecs({});
    for (const [collection, schema] of [
      ['riderledgerentries', RiderLedgerEntrySchema],
      ['riderpenalties', RiderPenaltySchema],
      ['riderpayouts', RiderPayoutSchema],
    ] as const) {
      const expected = specs.find((spec) => spec.name === collection);
      expect(expected).toBeTruthy();
      expect(schema.get('collection')).toBe(collection);
      const actual = new Map<string, any>();
      for (const [key, opts] of schema.indexes()) {
        if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
      }
      for (const index of expected!.indexes) {
        expect(actual.get(index.name)).toEqual({ key: index.key, unique: Boolean(index.unique) });
      }
      expect(actual.size).toBe(expected!.indexes.length);
    }
    const riderPaths = Object.keys((RiderSchema as any).paths);
    expect(riderPaths).toEqual(expect.arrayContaining([
      'ledgerBalance',
      'lifetimeEarnings',
      'lifetimePenalties',
      'totalPaidOut',
      'lastPayoutAt',
      'payoutMethod',
      'payoutDestinationMasked',
    ]));
  });

  it('resolves the payout adapter dev-only with production fail-closed', async () => {
    const dev = resolveRiderPayoutAdapter({ NODE_ENV: 'test' } as any);
    expect(dev).toBeInstanceOf(DevRiderPayoutAdapter);
    const input = {
      batchId: 'rpay_1',
      companyId: 'comp_a',
      method: 'upi' as const,
      totalAmount: 150,
      riderCount: 2,
      periodFrom: new Date('2026-12-01T00:00:00.000Z'),
      periodTo: new Date('2026-12-31T23:59:59.000Z'),
    };
    const first = await dev.createPayout(input);
    const second = await dev.createPayout(input);
    expect(first.reference).toBe(second.reference);
    expect(first.reference).toMatch(/^dev_payout_[a-f0-9]{20}$/);
    expect(first).toMatchObject({ provider: 'dev-payout', status: 'pending', live: false, devMode: true });
    expect(first.disclosure).toContain('no real bank/UPI transfer');
    expect(resolveRiderPayoutAdapter({ NODE_ENV: 'production' } as any)).toBeInstanceOf(
      UnavailableRiderPayoutAdapter,
    );
    expect(
      resolveRiderPayoutAdapter({ NODE_ENV: 'test', DELIVERY_PAYOUT_PROVIDER: 'razorpay' } as any),
    ).toBeInstanceOf(UnavailableRiderPayoutAdapter);
    await expect(dev.createPayout(input)).resolves.toBeTruthy();
    await expect(
      resolveRiderPayoutAdapter({ NODE_ENV: 'production' } as any).createPayout(input),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('rider ledger, earning, incentives and earnings summary (Chunk 5.9)', () => {
  it('credits net job earning once, survives duplicate completion, and appends incentives idempotently', async () => {
    const h = makeHarness();
    const job = jobDoc();
    const first = await h.ledgerService.recordJobEarning({
      companyId: 'comp_a',
      job,
      riderId: 'rider_1',
      completedAt: NOW,
      actorId: 'rider_1',
    });
    expect(first.created).toBe(true);
    expect(first.duplicate).toBe(false);
    expect(first.entry).toMatchObject({
      entryId: expect.stringMatching(/^rle_[a-f0-9]{24}$/),
      type: 'job_earning',
      direction: 'credit',
      amount: 103.84,
      balanceAfter: 103.84,
      referenceType: 'job',
      referenceId: 'job_1',
      jobId: 'job_1',
      currency: 'INR',
    });
    expect(first.entry.snapshot).toMatchObject({ payoutPreview: 103.84, commissionPct: 12, jobNumber: 'DEL-20261219-0001' });
    expect(h.ledger.rows).toHaveLength(1);
    expect(h.riders.rows[0]).toMatchObject({
      ledgerBalance: 103.84,
      lifetimeEarnings: 103.84,
      completedJobs: 1,
      lastJobCompletedAt: NOW,
    });

    // Duplicate delivered/completion callback: same reference returns existing, no double credit.
    const replay = await h.ledgerService.recordJobEarning({
      companyId: 'comp_a',
      job,
      riderId: 'rider_1',
      completedAt: offsetSec(NOW, 5),
    });
    expect(replay.created).toBe(false);
    expect(replay.duplicate).toBe(true);
    expect(replay.entry.entryId).toBe(first.entry.entryId);
    expect(h.ledger.rows).toHaveLength(1);
    expect(h.riders.rows[0]).toMatchObject({
      ledgerBalance: 103.84,
      lifetimeEarnings: 103.84,
      completedJobs: 1,
    });

    // A different job credits again.
    const secondJob = await h.ledgerService.recordJobEarning({
      companyId: 'comp_a',
      job: jobDoc({ jobId: 'job_2', jobNumber: 'DEL-20261219-0002' }),
      riderId: 'rider_1',
      completedAt: offsetSec(NOW, 60),
    });
    expect(secondJob.created).toBe(true);
    expect(secondJob.entry.balanceAfter).toBe(207.68);
    expect(h.riders.rows[0]).toMatchObject({ ledgerBalance: 207.68, lifetimeEarnings: 207.68, completedJobs: 2 });

    // Incentive credit + idempotent reference.
    const incentive = await h.ledgerService.recordIncentive({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'peak',
      amount: 25.5,
      reason: 'Evening peak incentive',
      referenceId: 'peak_2026_12_19',
      actorId: 'admin_1',
      now: offsetSec(NOW, 120),
    });
    expect(incentive.created).toBe(true);
    expect(incentive.entry).toMatchObject({
      type: 'incentive',
      amount: 25.5,
      balanceAfter: 233.18,
      referenceType: 'incentive',
      referenceId: 'peak_2026_12_19',
    });
    const dupIncentive = await h.ledgerService.recordIncentive({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'peak',
      amount: 25.5,
      reason: 'Evening peak incentive',
      referenceId: 'peak_2026_12_19',
      actorId: 'admin_1',
      now: offsetSec(NOW, 130),
    });
    expect(dupIncentive.created).toBe(false);
    expect(h.ledger.rows).toHaveLength(3);
    expect(h.riders.rows[0].ledgerBalance).toBe(233.18);

    // Append-only: service exposes no edit/delete methods.
    expect((h.ledgerService as any).updateEntry).toBeUndefined();
    expect((h.ledgerService as any).deleteEntry).toBeUndefined();
    expect((h.ledgerService as any).update).toBeUndefined();
    expect((h.ledgerService as any).remove).toBeUndefined();

    // Ledger list is rider-scoped, newest first and paginated; another rider cannot see it.
    h.riders.rows.push(...[baseRider({ riderId: 'rider_2' })]);
    const page = await h.ledgerService.listEntries(RIDER, { page: 1, limit: 2 } as any);
    expect(page).toHaveLength(2);
    expect(page[0].type).toBe('incentive');
    expect(page[1].type).toBe('job_earning');
    const page2 = await h.ledgerService.listEntries(RIDER, { page: 2, limit: 2 } as any);
    expect(page2).toHaveLength(1);
    expect(page2[0].type).toBe('job_earning');
    // Incentives endpoint reads only real type:'incentive' ledger rows for the same rider.
    const incentives = await h.ledgerService.listIncentives(RIDER, { page: 1, limit: 20 } as any);
    expect(incentives).toHaveLength(1);
    expect(incentives[0]).toMatchObject({
      type: 'incentive',
      amount: 25.5,
      referenceId: 'peak_2026_12_19',
    });
    expect(incentives[0].description).toContain('Evening peak incentive');
    await expect(
      h.ledgerService.listIncentives({ companyId: 'comp_b', riderId: 'rider_1' } as any, {}),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDER_NOT_FOUND' }) });
    await expect(
      h.ledgerService.listEntries({ companyId: 'comp_b', riderId: 'rider_1' } as any, {}),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDER_NOT_FOUND' }) });

    // Audit trail captured ledger inserts without PII.
    expect(h.audits.filter((a) => a.action === 'delivery.rider.ledger.entry')).toHaveLength(3);
    expect(JSON.stringify(h.audits)).not.toContain('9876543210');
  });

  it('summarizes IST today/week/month earnings, jobs, plan and lifetime totals from the ledger', async () => {
    const h = makeHarness();
    const jobAt = async (jobId: string, at: Date, payout = 103.84) => {
      await h.ledgerService.recordJobEarning({
        companyId: 'comp_a',
        job: jobDoc({
          jobId,
          jobNumber: `DEL-${jobId}`,
          pricingSnapshot: { ...jobDoc().pricingSnapshot, payoutPreview: payout },
        }),
        riderId: 'rider_1',
        completedAt: at,
      });
    };
    await jobAt('job_today', new Date('2026-12-19T05:00:00.000Z'));
    await jobAt('job_week', new Date('2026-12-15T10:00:00.000Z'), 200);
    await jobAt('job_month', new Date('2026-12-01T10:00:00.000Z'), 300);
    // Older than 30 IST days: must not affect windows (but snapshot totals unaffected).
    await h.ledgerService.appendEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'adjustment',
      amount: 400,
      referenceType: 'legacy',
      referenceId: 'old_1',
      now: new Date('2026-11-01T10:00:00.000Z'),
    });
    const summary = await h.ledgerService.getEarningsSummary(RIDER, { now: NOW });
    expect(summary.today).toBe(103.84);
    expect(summary.week).toBe(303.84);
    expect(summary.month).toBe(603.84);
    expect(summary.completedJobs).toBe(3);
    expect(summary.availableBalance).toBe(1003.84);
    expect(summary.lifetimeEarnings).toBe(603.84);
    expect(summary.planStatus).toBe('active');
    expect(summary.planCode).toBe('WEEKLY');
    expect(summary.nextRenewalAt).toBe(offsetSec(NOW, 24 * 3600).toISOString());
  });

  it('publishes a commission.slab_changed hint for delivery job earnings when slab resolution applies', async () => {
    const riders = new FakeModel([baseRider()]);
    const ledger = new FakeModel([], { uniqueIndexes: LEDGER_UNIQUE });
    const commissionSlabs = {
      resolveForDeliveryJob: jest.fn(async () => ({
        tripNumber: 4,
        slabNumber: 1,
        rateBps: 1500,
        baseRateBps: 1500,
        freeDayActive: false,
        mode: 'marginal_per_ride',
        configId: 'cslab_1',
        configVersion: 1,
      })),
    };
    const rewardsRealtime = { publishCaptain: jest.fn(async () => ({ published: true })) };
    const service = new RiderLedgerService(
      ledger as any,
      riders as any,
      undefined,
      undefined,
      commissionSlabs as any,
      rewardsRealtime as any,
    );
    const result = await service.recordJobEarning({
      companyId: 'comp_a',
      job: jobDoc(),
      riderId: 'rider_1',
      completedAt: NOW,
    });
    expect(result.created).toBe(true);
    expect(rewardsRealtime.publishCaptain).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      'commission.slab_changed',
      expect.objectContaining({
        jobId: 'job_1',
        service: 'delivery',
        tripNumber: 4,
        slabNumber: 1,
        rateBps: 1500,
        freeDayActive: false,
        asOf: NOW.toISOString(),
      }),
      NOW,
    );
    // Duplicate completion replay does not republish the hint.
    await service.recordJobEarning({
      companyId: 'comp_a',
      job: jobDoc(),
      riderId: 'rider_1',
      completedAt: offsetSec(NOW, 5),
    });
    expect(rewardsRealtime.publishCaptain).toHaveBeenCalledTimes(1);
  });
});

describe('delivery job delivered hook credits ledger once (Chunk 5.9)', () => {
  it('calls ledger.recordJobEarning inside the delivered transition and never on duplicate delivered', async () => {
    const job = {
      ...jobDoc({ jobId: 'job_hook', jobNumber: 'DEL-HOOK' }),
      status: 'arrived_drop',
      version: 2,
      eventSequence: 5,
      timeline: [],
      assignment: {
        assignmentId: 'asg_hook',
        riderId: 'rider_1',
        status: 'arrived_drop',
        leaseToken: 'lease_hook',
        leaseExpiresAt: offsetSec(NOW, 3600),
      },
    };
    const jobs = new FakeModel([job]);
    const events = new FakeModel();
    const outbox = { enqueue: jest.fn(async () => undefined) };
    const audit = { write: jest.fn(async () => undefined) };
    const usage = { recordJobCompletionUsage: jest.fn(async () => undefined) };
    const riderLedger = { recordJobEarning: jest.fn(async () => ({ created: true, duplicate: false, entry: { entryId: 'rle_x' } })) };
    const service = new DeliveryJobStateMachineService(
      jobs as any,
      new FakeModel() as any,
      new FakeModel() as any,
      events as any,
      outbox as any,
      audit as any,
      usage as any,
      riderLedger as any,
    );
    (service as any).runInTransaction = jest.fn(async (fn: any) => fn(SESSION));

    const delivered = await service.transitionJob({
      jobId: 'job_hook',
      companyId: 'comp_a',
      from: 'arrived_drop',
      to: 'delivered',
      actor: { type: 'rider', id: 'rider_1' },
      leaseToken: 'lease_hook',
      now: NOW,
      patch: { proofOfDrop: { otpVerified: true } },
    });
    expect(delivered.status).toBe('delivered');
    expect(usage.recordJobCompletionUsage).toHaveBeenCalledTimes(1);
    expect(riderLedger.recordJobEarning).toHaveBeenCalledTimes(1);
    expect(riderLedger.recordJobEarning).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        job: expect.objectContaining({ jobId: 'job_hook', status: 'delivered' }),
        completedAt: NOW,
        actorId: 'rider_1',
        session: SESSION,
      }),
    );

    await expect(
      service.transitionJob({
        jobId: 'job_hook',
        companyId: 'comp_a',
        from: 'arrived_drop',
        to: 'delivered',
        actor: { type: 'rider', id: 'rider_1' },
        leaseToken: 'lease_hook',
        now: offsetSec(NOW, 10),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(riderLedger.recordJobEarning).toHaveBeenCalledTimes(1);
  });
});

describe('rider penalties and appeal workflow (Chunk 5.9)', () => {
  it('creates a penalty debit with gates, allows one appeal, and waives via appended reversal without editing the debit', async () => {
    const h = makeHarness();
    await h.ledgerService.recordJobEarning({
      companyId: 'comp_a',
      job: jobDoc(),
      riderId: 'rider_1',
      completedAt: offsetSec(NOW, -3600),
    });
    const created = await h.penaltyService.createPenalty(
      ADMIN,
      'rider_1',
      {
        type: 'post_accept_cancel',
        amount: 30,
        reason: 'Rider cancelled after accept',
        evidenceRefs: ['job:job_1', 'chat:thread_1'],
        cooldownMinutes: 60,
      } as RiderPenaltyCreateDto,
      { now: NOW },
    );
    expect(created).toMatchObject({
      penaltyId: expect.stringMatching(/^pen_/),
      riderId: 'rider_1',
      type: 'post_accept_cancel',
      amount: 30,
      status: 'applied',
      cooldownMinutes: 60,
      cooldownUntil: offsetSec(NOW, 3600).toISOString(),
      ledgerEntryId: expect.stringMatching(/^rle_/),
    });
    expect(h.ledger.rows.find((r) => r.type === 'penalty')).toMatchObject({
      amount: -30,
      direction: 'debit',
      balanceAfter: 73.84,
      referenceType: 'penalty',
      referenceId: created.penaltyId,
      penaltyId: created.penaltyId,
    });
    expect(h.riders.rows[0]).toMatchObject({
      ledgerBalance: 73.84,
      lifetimeEarnings: 103.84,
      lifetimePenalties: 30,
      activeWarnings: 1,
      cooldownUntil: offsetSec(NOW, 3600),
      penaltyHoldUntil: offsetSec(NOW, 3600),
    });
    // Another rider/tenant cannot read this penalty.
    h.riders.rows.push(baseRider({ riderId: 'rider_2' }));
    await expect(h.penaltyService.listAdminPenalties(ADMIN_OTHER, 'rider_1')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'RIDER_NOT_FOUND' }),
    });
    expect((await h.penaltyService.listAdminPenalties(ADMIN, 'rider_1'))).toHaveLength(1);
    expect((await h.penaltyService.listRiderPenalties(RIDER)).map((p) => p.penaltyId)).toEqual([
      created.penaltyId,
    ]);
    expect(await h.penaltyService.listRiderPenalties({ companyId: 'comp_a', riderId: 'rider_2' } as any)).toEqual([]);

    // File appeal (rider-owned penalty only).
    const appeal = await h.penaltyService.submitAppeal(
      RIDER,
      created.penaltyId,
      { reason: 'Customer changed drop address after I arrived', evidenceRefs: ['photo:1'] } as RiderPenaltyAppealDto,
      { now: offsetSec(NOW, 60) },
    );
    expect(appeal).toMatchObject({
      status: 'appealed',
      appealReason: 'Customer changed drop address after I arrived',
      appealSubmittedAt: offsetSec(NOW, 60).toISOString(),
    });
    await expect(
      h.penaltyService.submitAppeal(
        RIDER,
        created.penaltyId,
        { reason: 'Duplicate appeal should not be accepted' } as RiderPenaltyAppealDto,
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PENALTY_APPEAL_ALREADY_FILED' }) });
    await expect(
      h.penaltyService.submitAppeal(
        { companyId: 'comp_a', riderId: 'rider_2' } as any,
        created.penaltyId,
        { reason: 'Not my penalty so should be hidden' } as RiderPenaltyAppealDto,
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PENALTY_NOT_FOUND' }) });

    // Resolve waive: appends a reversal credit and releases gates; original debit entry is unchanged.
    const waived = await h.penaltyService.resolveAppeal(
      ADMIN,
      'rider_1',
      created.penaltyId,
      { decision: 'waive', note: 'Customer address changed; evidence verified' } as RiderPenaltyResolveDto,
      { now: offsetSec(NOW, 120) },
    );
    expect(waived).toMatchObject({
      status: 'waived',
      reversalEntryId: expect.stringMatching(/^rle_/),
      appealResolvedBy: 'admin_1',
      appealResolutionNote: 'Customer address changed; evidence verified',
    });
    const ledgerRows = h.ledger.rows.filter((r) => r.penaltyId === created.penaltyId);
    expect(ledgerRows).toHaveLength(2);
    const debit = ledgerRows.find((r) => r.type === 'penalty')!;
    const reversal = ledgerRows.find((r) => r.type === 'reversal')!;
    expect(debit.amount).toBe(-30);
    expect(debit.entryId).toBe(created.ledgerEntryId);
    expect(reversal).toMatchObject({
      amount: 30,
      direction: 'credit',
      referenceType: 'penalty',
      referenceId: created.penaltyId,
      reversalOfEntryId: debit.entryId,
      balanceAfter: 103.84,
    });
    expect(h.riders.rows.find((r) => r.riderId === 'rider_1')).toMatchObject({
      ledgerBalance: 103.84,
      activeWarnings: 0,
    });
    expect(h.riders.rows.find((r) => r.riderId === 'rider_1')!.cooldownUntil).toBeUndefined();
    expect(h.riders.rows.find((r) => r.riderId === 'rider_1')!.penaltyHoldUntil).toBeUndefined();
    // Re-resolving or re-appealing is rejected.
    await expect(
      h.penaltyService.resolveAppeal(
        ADMIN,
        'rider_1',
        created.penaltyId,
        { decision: 'waive', note: 'Duplicate waiver attempt' } as RiderPenaltyResolveDto,
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PENALTY_APPEAL_ALREADY_RESOLVED' }) });
    await expect(
      h.penaltyService.submitAppeal(
        RIDER,
        created.penaltyId,
        { reason: 'Appeal after waiver should be rejected' } as RiderPenaltyAppealDto,
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PENALTY_NOT_APPEALABLE' }) });
    expect(h.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'delivery.rider.penalty.created',
        'delivery.rider.penalty.appealed',
        'delivery.rider.penalty.resolved',
        'delivery.rider.ledger.entry',
      ]),
    );
    const penaltyNotifications = h.notifications.dispatch.mock.calls.map((call: any[]) => call[0]);
    expect(penaltyNotifications.map((entry: any) => entry.event)).toEqual([
      'delivery.rider.penalty_created',
      'delivery.rider.penalty_appealed',
      'delivery.rider.penalty_resolved',
    ]);
    expect(penaltyNotifications[0]).toMatchObject({
      companyId: 'comp_a',
      recipient: { audience: 'rider', riderId: 'rider_1' },
      payload: expect.objectContaining({ penaltyId: created.penaltyId, amount: 30, status: 'applied' }),
    });
    expect(penaltyNotifications[1]).toMatchObject({
      recipient: { audience: 'admin' },
      payload: expect.objectContaining({ penaltyId: created.penaltyId, status: 'appealed' }),
    });
    expect(penaltyNotifications[2]).toMatchObject({
      recipient: { audience: 'rider', riderId: 'rider_1' },
      payload: expect.objectContaining({
        penaltyId: created.penaltyId,
        decision: 'waive',
        status: 'waived',
        reversalEntryId: expect.stringMatching(/^rle_/),
      }),
    });
  });

  it('upholds an appealed penalty without reversing the debit and validates admin incentive credits', async () => {
    const h = makeHarness();
    const penalty = await h.penaltyService.createPenalty(
      ADMIN,
      'rider_1',
      { type: 'no_show', amount: 20, reason: 'Rider did not show up' } as RiderPenaltyCreateDto,
      { now: NOW },
    );
    await expect(
      h.penaltyService.resolveAppeal(
        ADMIN,
        'rider_1',
        penalty.penaltyId,
        { decision: 'uphold', note: 'No evidence provided' } as RiderPenaltyResolveDto,
      ),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PENALTY_NOT_APPEALED' }) });
    await h.penaltyService.submitAppeal(
      RIDER,
      penalty.penaltyId,
      { reason: 'I was stuck in traffic due to an accident' } as RiderPenaltyAppealDto,
      { now: offsetSec(NOW, 30) },
    );
    const upheld = await h.penaltyService.resolveAppeal(
      ADMIN,
      'rider_1',
      penalty.penaltyId,
      { decision: 'uphold', note: 'No supporting evidence; policy stands' } as RiderPenaltyResolveDto,
      { now: offsetSec(NOW, 60) },
    );
    expect(upheld.status).toBe('upheld');
    expect(upheld.reversalEntryId).toBeUndefined();
    expect(h.ledger.rows.filter((r) => r.penaltyId === penalty.penaltyId)).toHaveLength(1);
    expect(h.riders.rows[0]).toMatchObject({ ledgerBalance: -20, lifetimePenalties: 20 });

    const incentive = await h.penaltyService.createIncentive(
      ADMIN,
      'rider_1',
      {
        type: 'streak',
        amount: 50,
        reason: '10 job streak bonus',
        referenceId: 'streak_week_51',
      } as RiderIncentiveCreateDto,
      { now: offsetSec(NOW, 90) },
    );
    expect(incentive).toMatchObject({
      type: 'incentive',
      direction: 'credit',
      amount: 50,
      balanceAfter: 30,
      referenceId: 'streak_week_51',
    });
    const replay = await h.penaltyService.createIncentive(
      ADMIN,
      'rider_1',
      {
        type: 'streak',
        amount: 50,
        reason: '10 job streak bonus',
        referenceId: 'streak_week_51',
      } as RiderIncentiveCreateDto,
    );
    expect(replay.entryId).toBe(incentive.entryId);
    expect(h.ledger.rows.filter((r) => r.type === 'incentive')).toHaveLength(1);
    expect(h.audits.filter((a) => a.action === 'delivery.rider.incentive.created')).toHaveLength(1);
  });
});

describe('rider payout batches, reconciliation and CSV (Chunk 5.9)', () => {
  async function setupPayoutHarness(captainKyc?: any) {
    const h = makeHarness(
      {
        riders: [
          baseRider(),
          baseRider({ riderId: 'rider_2', payoutDestinationMasked: 'ravi***@upi' }),
          baseRider({ riderId: 'rider_3' }),
        ],
      },
      captainKyc,
    );
    const earn = async (jobId: string, riderId: string, amount: number, at: Date) => {
      await h.ledgerService.recordJobEarning({
        companyId: 'comp_a',
        job: jobDoc({
          jobId,
          jobNumber: `DEL-${jobId}`,
          assignment: { assignmentId: `asg_${jobId}`, riderId, status: 'delivered' },
          pricingSnapshot: { ...jobDoc().pricingSnapshot, payoutPreview: amount },
        }),
        riderId,
        completedAt: at,
      });
    };
    await earn('job_a', 'rider_1', 100, new Date('2026-12-10T10:00:00.000Z'));
    await earn('job_b', 'rider_2', 80, new Date('2026-12-10T11:00:00.000Z'));
    await h.penaltyService.createPenalty(
      ADMIN,
      'rider_2',
      { type: 'policy_violation', amount: 30, reason: 'Policy violation penalty' } as RiderPenaltyCreateDto,
      { now: new Date('2026-12-11T10:00:00.000Z') },
    );
    return h;
  }

  const batchInput = (overrides: Record<string, any> = {}) =>
    ({
      riderIds: ['rider_1', 'rider_2', 'rider_3'],
      periodFrom: '2026-12-01T00:00:00.000Z',
      periodTo: '2026-12-31T23:59:59.000Z',
      method: 'upi',
      notes: 'Weekly payout',
      ...overrides,
    }) as RiderPayoutBatchCreateDto;

  it('blocks payout release for riders failing KYC/bank gate and skips them from the batch', async () => {
    const captainKyc = {
      ensureBankVerifiedForPayout: jest.fn(async (riderId: string) => {
        if (riderId === 'rider_1') {
          throw new ForbiddenException({
            code: 'BANK_VERIFICATION_REQUIRED',
            reasonCode: 'BANK_DETAILS_MISSING',
            message: 'Bank verification required',
          });
        }
        return { ok: true, bankVerified: true, cached: true, record: {} };
      }),
    };
    const h = await setupPayoutHarness(captainKyc);
    const batch = await h.payoutService.createPayoutBatch(ADMIN, batchInput(), { now: NOW });
    expect(batch.riderCount).toBe(1);
    expect((batch.items as any[]).map((item) => item.riderId)).toEqual(['rider_2']);
    expect(captainKyc.ensureBankVerifiedForPayout).toHaveBeenCalledTimes(2);

    const allBlocked = {
      ensureBankVerifiedForPayout: jest.fn(async () => {
        throw new ForbiddenException({ code: 'KYC_INCOMPLETE', message: 'KYC incomplete' });
      }),
    };
    const blockedHarness = await setupPayoutHarness(allBlocked);
    const error: any = await blockedHarness.payoutService
      .createPayoutBatch(ADMIN, batchInput(), { now: NOW })
      .then(() => null)
      .catch((err) => err);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toMatchObject({ code: 'KYC_INCOMPLETE' });
    expect(blockedHarness.payouts.rows).toHaveLength(0);
  });

  it('creates a payout batch with dev provider reference, appends ledger debits, reconciles and exports CSV', async () => {
    const h = await setupPayoutHarness();
    const batch = await h.payoutService.createPayoutBatch(ADMIN, batchInput(), { now: NOW });
    expect(batch).toMatchObject({
      batchId: expect.stringMatching(/^rpay_/),
      payoutId: expect.stringMatching(/^rpay_/),
      status: 'pending',
      totalAmount: 150,
      riderCount: 2,
      method: 'upi',
      provider: 'dev-payout',
      providerReference: expect.stringMatching(/^dev_payout_[a-f0-9]{20}$/),
      devMode: true,
      live: false,
      notes: 'Weekly payout',
    });
    expect(batch.disclosure).toContain('no real bank/UPI transfer');
    expect(batch.items).toHaveLength(2);
    expect(batch.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ riderId: 'rider_1', amount: 100, destinationMasked: 'asha***@upi', ledgerEntryId: expect.stringMatching(/^rle_/) }),
        expect.objectContaining({ riderId: 'rider_2', amount: 50, destinationMasked: 'ravi***@upi', ledgerEntryId: expect.stringMatching(/^rle_/) }),
      ]),
    );
    // rider_3 had zero payable and is not included.
    expect((batch.items as any[]).some((item) => item.riderId === 'rider_3')).toBe(false);

    // Ledger debit entries exist for each item; balances zeroed.
    const payoutEntries = h.ledger.rows.filter((r) => r.type === 'payout');
    expect(payoutEntries).toHaveLength(2);
    expect(payoutEntries.map((r) => r.amount).sort((a, b) => a - b)).toEqual([-100, -50]);
    expect(payoutEntries.every((r) => r.referenceType === 'payout_batch' && r.referenceId === batch.batchId)).toBe(true);
    expect(h.riders.rows.find((r) => r.riderId === 'rider_1')).toMatchObject({
      ledgerBalance: 0,
      totalPaidOut: 100,
      lastPayoutAt: NOW,
    });
    expect(h.riders.rows.find((r) => r.riderId === 'rider_2')).toMatchObject({
      ledgerBalance: 0,
      totalPaidOut: 50,
      lifetimePenalties: 30,
    });

    // Re-running the batch for the same period finds nothing payable (no double payout).
    await expect(
      h.payoutService.createPayoutBatch(ADMIN, batchInput(), { now: offsetSec(NOW, 60) }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'NO_PAYOUT_DUE' }) });
    expect(h.payouts.rows).toHaveLength(1);

    // Reconciliation matches ledger entries, item balances and rider snapshots.
    const report = await h.payoutService.reconcileOne(ADMIN, batch.batchId, { now: NOW });
    expect(report).toMatchObject({
      batchId: batch.batchId,
      status: 'pending',
      totalAmount: 150,
      riderCount: 2,
      ledgerEntryCount: 2,
      matchedCount: 2,
      mismatchCount: 0,
      balanced: true,
      mismatches: [],
    });
    expect((await h.payoutService.reconcileAll(ADMIN, { status: 'pending' }))).toHaveLength(1);

    // Tampering with one payout ledger amount is detected by reconciliation.
    const payoutRow = h.ledger.rows.find((r) => r.type === 'payout' && r.riderId === 'rider_1')!;
    const originalAmount = payoutRow.amount;
    payoutRow.amount = -90;
    const tampered = await h.payoutService.reconcileOne(ADMIN, batch.batchId, { now: NOW });
    expect(tampered.balanced).toBe(false);
    expect(tampered.mismatchCount).toBeGreaterThan(0);
    expect(tampered.mismatches.join(' ')).toContain('payout ledger amount');
    payoutRow.amount = originalAmount;

    // CSV export has one row per item + header.
    const csv = await h.payoutService.exportBatchCsv(ADMIN, batch.batchId);
    expect(csv).toMatchObject({
      batchId: batch.batchId,
      contentType: 'text/csv',
      rowCount: 2,
      filename: `rider-payout-${batch.batchId}.csv`,
    });
    const lines = csv.csv.trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('batchId,payoutId,itemId,riderId,amount,status');
    expect(csv.csv).toContain('rider_1,100,pending,upi,dev-payout');
    expect(csv.csv).toContain('rider_2,50,pending');

    // Rider payout list shows only own flattened items.
    const rider1Payouts = await h.payoutService.listRiderPayouts(RIDER);
    expect(rider1Payouts).toHaveLength(1);
    expect(rider1Payouts[0]).toMatchObject({
      amount: 100,
      status: 'pending',
      batchId: batch.batchId,
      method: 'upi',
      reference: batch.providerReference,
      devMode: true,
    });
    expect(await h.payoutService.listRiderPayouts({ companyId: 'comp_a', riderId: 'rider_3' } as any)).toEqual([]);
    expect((await h.payoutService.listAdminPayouts(ADMIN, { q: 'rider_2' }))).toHaveLength(1);
    expect(await h.payoutService.listAdminPayouts(ADMIN_OTHER, {})).toEqual([]);
    await expect(h.payoutService.exportBatchCsv(ADMIN_OTHER, batch.batchId)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PAYOUT_BATCH_NOT_FOUND' }),
    });
    expect(h.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['delivery.rider.payoutBatch.create', 'delivery.rider.payoutBatch.csv']),
    );
  });

  it('validates payout periods/riders and fails closed in production before any batch or ledger write', async () => {
    const h = await setupPayoutHarness();
    await expect(
      h.payoutService.createPayoutBatch(ADMIN, batchInput({ periodFrom: '2026-12-31T00:00:00.000Z', periodTo: '2026-12-01T00:00:00.000Z' })),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'PAYOUT_PERIOD_INVALID' }) });
    await expect(
      h.payoutService.createPayoutBatch(ADMIN, batchInput({ riderIds: ['missing_rider'] })),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'RIDER_NOT_FOUND' }) });
    await expect(
      h.payoutService.createPayoutBatch(ADMIN, batchInput({ method: 'cash' as any })),
    ).rejects.toBeInstanceOf(BadRequestException);

    const payoutCountBefore = h.payouts.rows.length;
    const ledgerCountBefore = h.ledger.rows.length;
    const riderBalanceBefore = h.riders.rows.find((r) => r.riderId === 'rider_1')!.ledgerBalance;
    await expect(
      h.payoutService.createPayoutBatch(ADMIN, batchInput(), {
        now: NOW,
        env: { NODE_ENV: 'production' } as any,
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PAYOUT_PROVIDER_UNAVAILABLE' }),
    });
    expect(h.payouts.rows).toHaveLength(payoutCountBefore);
    expect(h.ledger.rows).toHaveLength(ledgerCountBefore);
    expect(h.riders.rows.find((r) => r.riderId === 'rider_1')!.ledgerBalance).toBe(riderBalanceBefore);
  });

  it('submits live HTTP payouts with decrypted destinations and fails closed when a destination is missing', async () => {
    const h = makeHarness({
      riders: [
        baseRider({
          payoutMethod: 'upi',
          payoutDestinationMasked: 'as***@okaxis',
          payoutDetails: {
            method: 'upi',
            accountHolderName: 'Asha Rao',
            upiId: 'asha@okaxis',
          },
        }),
      ],
    });
    await h.ledgerService.recordJobEarning({
      companyId: 'comp_a',
      job: jobDoc({
        jobId: 'job_live',
        assignment: { assignmentId: 'asg_live', riderId: 'rider_1', status: 'delivered' },
      }),
      riderId: 'rider_1',
      completedAt: new Date('2026-12-10T10:00:00.000Z'),
    });
    const calls: Array<{ url: string; init: any }> = [];
    const originalFetch = global.fetch;
    (global as any).fetch = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: 'pout_live_1',
            status: 'processing',
            items: [{ riderId: 'rider_1', reference: 'transfer_live_1' }],
          }),
      };
    });
    try {
      const batch = await h.payoutService.createPayoutBatch(
        ADMIN,
        batchInput({ riderIds: ['rider_1'] }),
        {
          now: NOW,
          env: {
            NODE_ENV: 'production',
            DELIVERY_PAYOUT_PROVIDER: 'http',
            DELIVERY_PAYOUT_BASE_URL: 'https://payout.example.test',
            DELIVERY_PAYOUT_API_KEY: 'payout-key-live',
          } as any,
        },
      );
      expect(batch).toMatchObject({
        provider: 'http-payout',
        providerReference: 'pout_live_1',
        status: 'processing',
        live: true,
        devMode: false,
        method: 'upi',
      });
      expect(batch.items?.[0]).toMatchObject({
        riderId: 'rider_1',
        reference: 'transfer_live_1',
        destinationMasked: 'as***@okaxis',
      });
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://payout.example.test/payouts');
      expect(calls[0].init.headers.authorization).toBe('Bearer payout-key-live');
      const body = JSON.parse(calls[0].init.body);
      expect(body.items[0]).toMatchObject({
        riderId: 'rider_1',
        amountPaise: 10384,
        method: 'upi',
        destination: { accountHolderName: 'Asha Rao', upiId: 'asha@okaxis' },
        destinationMasked: 'as***@okaxis',
      });
    } finally {
      global.fetch = originalFetch;
    }

    const noDestination = makeHarness({
      riders: [
        baseRider({
          riderId: 'rider_nodest',
          payoutMethod: undefined,
          payoutDestinationMasked: undefined,
          payoutDetails: undefined,
        }),
      ],
    });
    await noDestination.ledgerService.recordJobEarning({
      companyId: 'comp_a',
      job: jobDoc({
        jobId: 'job_nodest',
        assignment: { assignmentId: 'asg_nodest', riderId: 'rider_nodest', status: 'delivered' },
      }),
      riderId: 'rider_nodest',
      completedAt: new Date('2026-12-10T10:00:00.000Z'),
    });
    await expect(
      noDestination.payoutService.createPayoutBatch(ADMIN, batchInput({ riderIds: ['rider_nodest'] }), {
        now: NOW,
        env: {
          NODE_ENV: 'production',
          DELIVERY_PAYOUT_PROVIDER: 'http',
          DELIVERY_PAYOUT_BASE_URL: 'https://payout.example.test',
          DELIVERY_PAYOUT_API_KEY: 'payout-key-live',
        } as any,
      }),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'PAYOUT_DESTINATION_REQUIRED' }),
    });
    expect(noDestination.payouts.rows).toHaveLength(0);
    expect(noDestination.ledger.rows.filter((row) => row.type === 'payout')).toHaveLength(0);
  });
});

describe('rider finance controllers + manifest contracts (Chunk 5.9)', () => {
  it('exposes rider and admin routes with auth, permissions, idempotency and contract interceptors', async () => {
    expect(Reflect.getMetadata(PATH_METADATA, RiderFinanceController)).toBe('rider');
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderFinanceController)).toContain(RiderBearerGuard);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, RiderFinanceController)).toContain(
      DeliveryContractHeadersInterceptor,
    );
    const proto = RiderFinanceController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, proto.earningsSummary)).toBe('earnings/summary');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.earningsSummary)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.listLedger)).toBe('ledger');
    expect(Reflect.getMetadata(PATH_METADATA, proto.getMilestones)).toBe('milestones');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.getMilestones)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.listIncentives)).toBe('incentives');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.listIncentives)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.listPayouts)).toBe('payouts');
    expect(Reflect.getMetadata(PATH_METADATA, proto.listPenalties)).toBe('penalties');
    expect(Reflect.getMetadata(PATH_METADATA, proto.appealPenalty)).toBe('penalties/:id/appeal');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.appealPenalty)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.appealPenalty)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.appealPenalty)).toContain(
      DeliveryIdempotencyInterceptor,
    );

    for (const [controller, prefix] of [
      [RiderPenaltyAdminController, 'admin/riders'],
      [RiderPayoutAdminController, 'admin/rider-payouts'],
    ] as const) {
      expect(Reflect.getMetadata(PATH_METADATA, controller)).toBe(prefix);
      expect(Reflect.getMetadata(PERMISSIONS_KEY, controller)).toContain('settings.manage');
      expect(Reflect.getMetadata(INTERCEPTORS_METADATA, controller)).toContain(
        DeliveryContractHeadersInterceptor,
      );
    }
    const penaltyProto = RiderPenaltyAdminController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, penaltyProto.createPenalty)).toBe(':id/penalties');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, penaltyProto.createPenalty)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, penaltyProto.createPenalty)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, penaltyProto.resolveAppeal)).toBe(
      ':id/penalties/:penaltyId/resolve',
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, penaltyProto.resolveAppeal)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, penaltyProto.resolveAppeal)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, penaltyProto.createIncentive)).toBe(':id/incentives');
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, penaltyProto.createIncentive)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    const payoutProto = RiderPayoutAdminController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, payoutProto.createPayoutBatch)).toBe('/');
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, payoutProto.createPayoutBatch)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, payoutProto.reconciliation)).toBe('reconciliation');
    expect(Reflect.getMetadata(PATH_METADATA, payoutProto.exportCsv)).toBe(':id/csv');

    // Admin mutations fail fast without an Idempotency-Key.
    const h = makeHarness();
    expect(() =>
      new RiderPenaltyAdminController(h.penaltyService as any).createPenalty(ADMIN, 'rider_1', {} as any),
    ).toThrow(BadRequestException);
    expect(() =>
      new RiderPayoutAdminController(h.payoutService as any).createPayoutBatch(ADMIN, {} as any, 'short'),
    ).toThrow(BadRequestException);

    // New routes are all declared in the manifest with the right auth/idempotency.
    const expectedRoutes: Array<[string, string, string, string]> = [
      ['GET', '/api/v1/rider/penalties', 'riderBearer', 'none'],
      ['POST', '/api/v1/rider/penalties/{id}/appeal', 'riderBearer', 'required'],
      ['POST', '/api/v1/admin/riders/{id}/penalties/{penaltyId}/resolve', 'bearerAuth', 'required'],
      ['POST', '/api/v1/admin/riders/{id}/incentives', 'bearerAuth', 'required'],
      ['GET', '/api/v1/admin/rider-payouts/reconciliation', 'bearerAuth', 'none'],
      ['GET', '/api/v1/admin/rider-payouts/{id}/csv', 'bearerAuth', 'none'],
    ];
    for (const [method, path, auth, idempotency] of expectedRoutes) {
      const route = DELIVERY_ROUTES.find((entry) => entry.method === method && entry.path === path);
      expect(route).toBeTruthy();
      expect(route!.auth).toBe(auth);
      expect(route!.idempotency).toBe(idempotency);
    }
  });
});
