import 'reflect-metadata';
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
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { model } from 'mongoose';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { RiderPlanUpsertDto } from '../contracts/admin.dto';
import { RiderPlanAdminController } from './rider-plan-admin.controller';
import { RiderPlanAdminService } from './rider-plan-admin.service';
import { RiderPlanCatalogController } from './rider-plan-catalog.controller';
import { RiderPlanCatalogService } from './rider-plan-catalog.service';
import {
  computeRiderPlanTotals,
  isValidRiderPlanCode,
  normalizeRiderPlanCode,
  resolveRiderPlanDurationHours,
} from './rider-plan.rules';
import { RiderInvoiceSchema } from './schemas/rider-invoice.schema';
import { RiderPlanSchema } from './schemas/rider-plan.schema';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const admin = {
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
const adminOther = { ...admin, sub: 'admin_2', companyId: 'comp_b' };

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
  return value instanceof Date ? value.getTime() : value;
}

function matchesFilter(doc: any, filter: any = {}): boolean {
  if (!filter || typeof filter !== 'object') return true;
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const actual = doc?.[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
      if ('$in' in expected) {
        if (!(expected as any).$in.some((entry: any) => comparable(entry) === comparable(actual))) return false;
        continue;
      }
      if ('$regex' in expected) {
        const re = new RegExp(String((expected as any).$regex), (expected as any).$options || '');
        if (!re.test(String(actual ?? ''))) return false;
        continue;
      }
    }
    if (Array.isArray(actual)) {
      if (!actual.map(String).includes(String(expected))) return false;
      continue;
    }
    if (comparable(actual) !== comparable(expected)) return false;
  }
  return true;
}

function queryOf(input: any[]) {
  let items = [...input];
  const q: any = {
    sort(spec?: Record<string, 1 | -1>) {
      if (spec) {
        const entries = Object.entries(spec);
        items.sort((a, b) => {
          for (const [key, dir] of entries) {
            const av = comparable(a?.[key]) ?? '';
            const bv = comparable(b?.[key]) ?? '';
            if (av < bv) return dir === 1 ? -1 : 1;
            if (av > bv) return dir === 1 ? 1 : -1;
          }
          return 0;
        });
      }
      return q;
    },
    skip(n: number) {
      items = items.slice(Math.max(0, n));
      return q;
    },
    limit(n: number) {
      items = items.slice(0, Math.max(0, n));
      return q;
    },
    select() {
      return q;
    },
    async lean() {
      return items.map((row) => (typeof row.toObject === 'function' ? row.toObject() : clone(row)));
    },
  };
  return q;
}

function fakeModel(prefix: string) {
  const docs: any[] = [];
  let seq = 0;
  const makeDoc = (data: Record<string, any>) => {
    seq += 1;
    const doc: any = {
      _id: `${prefix}_${seq}`,
      createdAt: new Date(Date.UTC(2026, 11, 19, 0, 0, seq)),
      updatedAt: new Date(Date.UTC(2026, 11, 19, 0, 0, seq)),
      ...clone(data),
    };
    doc.save = jest.fn(async () => {
      doc.updatedAt = new Date(Date.UTC(2026, 11, 19, 0, 1, seq));
      return doc;
    });
    doc.toObject = () => clone({ ...doc, save: undefined, toObject: undefined });
    return doc;
  };
  const model: any = {
    docs,
    find: jest.fn((filter: Record<string, any> = {}) =>
      queryOf(docs.filter((doc) => matchesFilter(doc, filter))),
    ),
    findOne: jest.fn((filter: Record<string, any> = {}) => {
      const found = docs.find((doc) => matchesFilter(doc, filter)) ?? null;
      const promise: any = Promise.resolve(found);
      promise.lean = async () => (found ? found.toObject() : null);
      return promise;
    }),
    create: jest.fn(async (data: Record<string, any>) => {
      const doc = makeDoc(data);
      docs.push(doc);
      return doc;
    }),
  };
  return model;
}

function makeHarness() {
  const plans = fakeModel('plan');
  const invoices = fakeModel('invoice');
  const zones = fakeModel('zone');
  zones.docs.push(
    {
      _id: 'zone_doc_1',
      companyId: 'comp_a',
      zoneId: 'zone_blr',
      name: 'Bengaluru',
      save: jest.fn(),
      toObject: () => ({ companyId: 'comp_a', zoneId: 'zone_blr' }),
    },
    {
      _id: 'zone_doc_2',
      companyId: 'comp_a',
      zoneId: 'zone_whitefield',
      name: 'Whitefield',
      save: jest.fn(),
      toObject: () => ({ companyId: 'comp_a', zoneId: 'zone_whitefield' }),
    },
    {
      _id: 'zone_doc_3',
      companyId: 'comp_b',
      zoneId: 'zone_blr',
      name: 'Bengaluru (other tenant)',
      save: jest.fn(),
      toObject: () => ({ companyId: 'comp_b', zoneId: 'zone_blr' }),
    },
  );
  const audit = { write: jest.fn(async () => undefined) };
  const adminService = new RiderPlanAdminService(plans as any, zones as any, audit as any);
  const catalogService = new RiderPlanCatalogService(plans as any);
  return { plans, invoices, zones, audit, adminService, catalogService };
}

const planInput = (overrides: Record<string, any> = {}) => ({
  code: 'WEEKLY',
  name: 'Weekly Saver',
  durationType: 'weekly',
  price: 499,
  gstPct: 18,
  vehicleClasses: ['2W', '3W'],
  zoneIds: ['zone_blr'],
  jobQuotaFairUse: 60,
  commissionRate: 12,
  priorityDispatchWeight: 7,
  autoRenewAllowed: true,
  gracePeriodHours: 12,
  refundPolicy: 'No refund after activation',
  ...overrides,
});

describe('rider plan rules + schema manifest (Chunk 5.5)', () => {
  it('computes duration hours, normalized codes, GST totals and rejects invalid DTO shapes', async () => {
    expect(resolveRiderPlanDurationHours('daily')).toBe(24);
    expect(resolveRiderPlanDurationHours('weekly')).toBe(168);
    expect(resolveRiderPlanDurationHours('monthly')).toBe(720);
    expect(resolveRiderPlanDurationHours('yearly')).toBe(0);
    expect(normalizeRiderPlanCode(' daily_saver ')).toBe('DAILY_SAVER');
    expect(isValidRiderPlanCode('DAILY_SAVER')).toBe(true);
    expect(isValidRiderPlanCode('BAD CODE')).toBe(false);
    expect(computeRiderPlanTotals(399, 18)).toEqual({
      baseAmount: 399,
      taxAmount: 71.82,
      totalAmount: 470.82,
    });
    expect(computeRiderPlanTotals(0, 18)).toEqual({ baseAmount: 0, taxAmount: 0, totalAmount: 0 });
    expect(computeRiderPlanTotals(123.456, 18).baseAmount).toBe(123.46);

    const valid = plainToInstance(RiderPlanUpsertDto, planInput());
    expect(await validate(valid)).toHaveLength(0);
    const invalidDuration = plainToInstance(RiderPlanUpsertDto, planInput({ durationType: 'yearly' }));
    const durationErrors = await validate(invalidDuration);
    expect(durationErrors.some((entry) => entry.property === 'durationType')).toBe(true);
    const invalidPrice = plainToInstance(RiderPlanUpsertDto, planInput({ price: -5 }));
    const priceErrors = await validate(invalidPrice);
    expect(priceErrors.some((entry) => entry.property === 'price')).toBe(true);
    const invalidGst = plainToInstance(RiderPlanUpsertDto, planInput({ gstPct: 120 }));
    const gstErrors = await validate(invalidGst);
    expect(gstErrors.some((entry) => entry.property === 'gstPct')).toBe(true);
  });

  it('keeps riderplans/riderinvoices/indexes in sync with the manifest and schema defaults/validation', async () => {
    const specs = buildDeliveryCollectionSpecs({});
    for (const [collection, schema] of [
      ['riderplans', RiderPlanSchema],
      ['riderinvoices', RiderInvoiceSchema],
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

    const OfflinePlan: any = model('Chunk55RiderPlanOffline', RiderPlanSchema);
    const OfflineInvoice: any = model('Chunk55RiderInvoiceOffline', RiderInvoiceSchema);
    const plan = new OfflinePlan({
      planId: 'plan_1',
      companyId: 'comp_a',
      code: ' daily ',
      name: 'Daily',
      durationType: 'daily',
      durationHours: 24,
      price: 399,
      gstPct: 18,
    });
    await expect(plan.validate()).resolves.toBeUndefined();
    expect(plan.code).toBe('DAILY');
    expect(plan.vehicleClasses).toEqual(['2W', '3W']);
    expect(plan.jobQuotaFairUse).toBe(50);
    expect(plan.priorityDispatchWeight).toBe(5);
    expect(plan.autoRenewAllowed).toBe(false);
    expect(plan.gracePeriodHours).toBe(0);
    expect(plan.active).toBe(true);

    const badPlan = new OfflinePlan({
      planId: 'plan_2',
      companyId: 'comp_a',
      code: 'BAD',
      name: 'Bad plan',
      durationType: 'yearly',
      durationHours: 1,
      price: 10,
      gstPct: 18,
    });
    await expect(badPlan.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({ durationType: expect.anything() }),
    });

    const invoice = new OfflineInvoice({
      invoiceId: 'inv_1',
      companyId: 'comp_a',
      riderId: 'rider_1',
      invoiceNumber: 'INV-1',
      planCode: 'DAILY',
      durationType: 'daily',
      durationHours: 24,
      baseAmount: 399,
      gstPct: 18,
      taxAmount: 71.82,
      totalAmount: 470.82,
      status: 'paid',
      paidAt: NOW,
    });
    await expect(invoice.validate()).resolves.toBeUndefined();
    expect(invoice.currency).toBe('INR');
    expect(invoice.issuedAt).toBeInstanceOf(Date);
    const badInvoice = new OfflineInvoice({
      invoiceId: 'inv_2',
      companyId: 'comp_a',
      riderId: 'rider_1',
      invoiceNumber: 'INV-2',
      planCode: 'DAILY',
      baseAmount: 10,
      gstPct: 18,
      taxAmount: 1.8,
      totalAmount: 11.8,
      status: 'bogus',
    });
    await expect(badInvoice.validate()).rejects.toMatchObject({
      errors: expect.objectContaining({ status: expect.anything() }),
    });
  });
});

describe('rider plan admin CRUD + catalog (Chunk 5.5)', () => {
  it('creates normalized plans with derived hours/GST totals, defaults and audit', async () => {
    const h = makeHarness();
    const created = await h.adminService.createPlan(
      admin,
      planInput({ code: '  weekly_saver ', name: ' Weekly Saver ' }) as any,
    );
    expect(created).toMatchObject({
      planId: expect.stringMatching(/^plan_/),
      companyId: 'comp_a',
      code: 'WEEKLY_SAVER',
      name: 'Weekly Saver',
      durationType: 'weekly',
      durationHours: 168,
      price: 499,
      gstPct: 18,
      taxAmount: 89.82,
      totalPrice: 588.82,
      vehicleClasses: ['2W', '3W'],
      zoneIds: ['zone_blr'],
      jobQuotaFairUse: 60,
      commissionRate: 12,
      priorityDispatchWeight: 7,
      autoRenewAllowed: true,
      gracePeriodHours: 12,
      refundPolicy: 'No refund after activation',
      active: true,
      createdAt: expect.any(String),
    });
    expect(h.plans.docs).toHaveLength(1);
    expect(h.plans.docs[0]).toMatchObject({
      companyId: 'comp_a',
      code: 'WEEKLY_SAVER',
      createdBy: 'admin_1',
      durationHours: 168,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'admin_1',
        action: 'delivery.riderPlan.create',
        entity: 'delivery.riderPlan',
        entityId: created.planId,
        after: expect.objectContaining({
          code: 'WEEKLY_SAVER',
          durationHours: 168,
          taxAmount: 89.82,
          totalPrice: 588.82,
          commissionRate: 12,
          priorityDispatchWeight: 7,
        }),
      }),
    );
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('9876543210');

    // Minimal create derives defaults and launch vehicle classes; empty zones = all.
    const minimal = await h.adminService.createPlan(admin, {
      code: 'daily',
      name: 'Daily Basic',
      durationType: 'daily',
      price: 99,
      gstPct: 0,
    } as any);
    expect(minimal).toMatchObject({
      code: 'DAILY',
      durationType: 'daily',
      durationHours: 24,
      price: 99,
      gstPct: 0,
      taxAmount: 0,
      totalPrice: 99,
      vehicleClasses: ['2W', '3W'],
      zoneIds: [],
      jobQuotaFairUse: 50,
      priorityDispatchWeight: 5,
      autoRenewAllowed: false,
      gracePeriodHours: 0,
      active: true,
    });

    // Same code in another company is allowed (tenant isolation).
    const other = await h.adminService.createPlan(adminOther, planInput() as any);
    expect(other).toMatchObject({ companyId: 'comp_b', code: 'WEEKLY' });
    expect((await h.adminService.listPlans(admin)).map((row) => row.code).sort()).toEqual([
      'DAILY',
      'WEEKLY_SAVER',
    ]);
    expect((await h.adminService.listPlans(adminOther)).map((row) => row.code)).toEqual(['WEEKLY']);
  });

  it('rejects invalid duration/price/GST/quota/code/zones/active windows and duplicate codes', async () => {
    const h = makeHarness();
    const reject = async (dto: Record<string, any>, pattern?: RegExp) => {
      await expect(h.adminService.createPlan(admin, dto as any)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      if (pattern) {
        await expect(h.adminService.createPlan(admin, dto as any)).rejects.toThrow(pattern);
      }
    };
    await reject(planInput({ durationType: 'yearly' }), /Invalid durationType/);
    await reject(planInput({ durationType: 'daily', price: -1 }), /price must be/);
    await reject(planInput({ price: 1_000_001 }), /price must be/);
    await reject(planInput({ price: Number.NaN }), /price must be/);
    await reject(planInput({ gstPct: -1 }), /gstPct must be/);
    await reject(planInput({ gstPct: 101 }), /gstPct must be/);
    await reject(planInput({ code: 'A' }), /code must be/);
    await reject(planInput({ code: 'BAD CODE!' }), /code must be/);
    await reject(planInput({ name: ' ' }), /name must be/);
    await reject(planInput({ vehicleClasses: [] }), /at least one vehicle class/);
    await reject(planInput({ vehicleClasses: ['JCB'] }), /Unknown vehicleClass/);
    await reject(planInput({ zoneIds: ['missing_zone'] }), /Unknown zoneId/);
    await reject(planInput({ jobQuotaFairUse: 1.5 }), /jobQuotaFairUse/);
    await reject(planInput({ jobQuotaFairUse: 1001 }), /jobQuotaFairUse/);
    await reject(planInput({ commissionRate: 101 }), /commissionRate must be/);
    await reject(planInput({ priorityDispatchWeight: 11 }), /priorityDispatchWeight must be/);
    await reject(planInput({ gracePeriodHours: 721 }), /gracePeriodHours/);
    await reject(
      planInput({ activeFrom: '2026-12-20T00:00:00.000Z', activeTo: '2026-12-20T00:00:00.000Z' }),
      /activeFrom must be before activeTo/,
    );
    await reject(planInput({ activeFrom: 'not-a-date' }), /activeFrom must be a valid ISO date/);
    expect(h.plans.docs).toHaveLength(0);
    expect(h.audit.write).not.toHaveBeenCalled();

    // Duplicate code is case-insensitive and returns 409 RIDER_PLAN_CODE_EXISTS.
    await h.adminService.createPlan(admin, planInput({ code: 'WEEKLY' }) as any);
    await expect(
      h.adminService.createPlan(admin, planInput({ code: ' weekly ' }) as any),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'RIDER_PLAN_CODE_EXISTS' }),
    });

    const noCompany = { ...admin, companyId: '' };
    await expect(h.adminService.listPlans(noCompany)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('updates plans with audit before/after, duration re-derivation, duplicate guard and tenant isolation', async () => {
    const h = makeHarness();
    const created = await h.adminService.createPlan(admin, planInput() as any);
    h.audit.write.mockClear();

    const updated = await h.adminService.updatePlan(
      admin,
      created.planId!,
      planInput({
        code: 'WEEKLY_PRO',
        name: 'Weekly Pro',
        durationType: 'monthly',
        price: 1499,
        gstPct: 18,
        zoneIds: ['zone_blr', 'zone_whitefield', 'zone_blr'],
        vehicleClasses: ['2W'],
        jobQuotaFairUse: 200,
        commissionRate: 10,
        priorityDispatchWeight: 9,
        autoRenewAllowed: false,
        gracePeriodHours: 24,
        refundPolicy: '',
        active: false,
      }) as any,
    );
    expect(updated).toMatchObject({
      planId: created.planId,
      code: 'WEEKLY_PRO',
      name: 'Weekly Pro',
      durationType: 'monthly',
      durationHours: 720,
      price: 1499,
      taxAmount: 269.82,
      totalPrice: 1768.82,
      zoneIds: ['zone_blr', 'zone_whitefield'],
      vehicleClasses: ['2W'],
      jobQuotaFairUse: 200,
      commissionRate: 10,
      priorityDispatchWeight: 9,
      autoRenewAllowed: false,
      gracePeriodHours: 24,
      active: false,
    });
    expect(updated.refundPolicy).toBeUndefined();
    expect(h.plans.docs[0].save).toHaveBeenCalled();
    expect(h.plans.docs[0].updatedBy).toBe('admin_1');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.riderPlan.update',
        entityId: created.planId,
        before: expect.objectContaining({ code: 'WEEKLY', durationHours: 168, active: true }),
        after: expect.objectContaining({
          code: 'WEEKLY_PRO',
          durationHours: 720,
          active: false,
          totalPrice: 1768.82,
        }),
      }),
    );

    // Omitting optional overrides keeps existing values; active can be re-enabled.
    const cleared = await h.adminService.updatePlan(admin, created.planId!, {
      code: 'WEEKLY_PRO',
      name: 'Weekly Pro',
      durationType: 'weekly',
      price: 499,
      gstPct: 18,
      active: true,
    } as any);
    expect(cleared.commissionRate).toBe(10);
    expect(cleared.jobQuotaFairUse).toBe(200);
    expect(cleared.active).toBe(true);

    // Another tenant cannot update this plan.
    await expect(
      h.adminService.updatePlan(adminOther, created.planId!, planInput() as any),
    ).rejects.toBeInstanceOf(NotFoundException);

    // Renaming to an existing code conflicts.
    await h.adminService.createPlan(admin, planInput({ code: 'MONTHLY', durationType: 'monthly' }) as any);
    await expect(
      h.adminService.updatePlan(admin, created.planId!, planInput({ code: 'monthly' }) as any),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'RIDER_PLAN_CODE_EXISTS' }),
    });
  });

  it('lists only active in-window plans in the rider catalog with deterministic ordering', async () => {
    const h = makeHarness();
    await h.adminService.createPlan(admin, planInput({ code: 'MONTHLY', durationType: 'monthly', price: 1299 }) as any);
    await h.adminService.createPlan(admin, planInput({ code: 'WEEKLY_B', durationType: 'weekly', price: 599 }) as any);
    await h.adminService.createPlan(admin, planInput({ code: 'WEEKLY_A', durationType: 'weekly', price: 599 }) as any);
    await h.adminService.createPlan(admin, planInput({ code: 'DAILY', durationType: 'daily', price: 399 }) as any);
    await h.adminService.createPlan(admin, planInput({ code: 'INACTIVE', durationType: 'daily', active: false }) as any);
    await h.adminService.createPlan(
      admin,
      planInput({
        code: 'FUTURE',
        durationType: 'daily',
        activeFrom: '2027-01-01T00:00:00.000Z',
        activeTo: '2027-02-01T00:00:00.000Z',
      }) as any,
    );
    await h.adminService.createPlan(
      admin,
      planInput({
        code: 'EXPIRED',
        durationType: 'daily',
        activeFrom: '2026-01-01T00:00:00.000Z',
        activeTo: '2026-02-01T00:00:00.000Z',
      }) as any,
    );
    await h.adminService.createPlan(adminOther, planInput({ code: 'OTHER_TENANT', durationType: 'daily' }) as any);

    const catalog = await h.catalogService.listPlans(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { now: NOW },
    );
    expect(catalog.map((row) => row.code)).toEqual(['DAILY', 'WEEKLY_A', 'WEEKLY_B', 'MONTHLY']);
    expect(catalog[0]).toMatchObject({
      planId: expect.stringMatching(/^plan_/),
      durationType: 'daily',
      durationHours: 24,
      price: 399,
      gstPct: 18,
      taxAmount: 71.82,
      totalPrice: 470.82,
      active: true,
    });
    expect(catalog.every((row) => row.companyId === 'comp_a')).toBe(true);

    const later = await h.catalogService.listPlans(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { now: new Date('2027-01-15T00:00:00.000Z') },
    );
    expect(later.map((row) => row.code)).toEqual([
      'DAILY',
      'FUTURE',
      'WEEKLY_A',
      'WEEKLY_B',
      'MONTHLY',
    ]);
    await expect(
      h.catalogService.listPlans({ companyId: '', riderId: 'rider_1' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('wires admin/catalog controller contracts, permissions, guards and required idempotency key', async () => {
    const adminProto = RiderPlanAdminController.prototype;
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.listPlans)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.createPlan)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, adminProto.createPlan)).toBe(201);
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.updatePlan)).toBe(RequestMethod.PATCH);
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.updatePlan)).toBe(':id');
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, adminProto.createPlan) ?? []).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, adminProto.updatePlan) ?? []).not.toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RiderPlanAdminController)).toContain(
      'settings.manage',
    );

    const fakeService = { createPlan: jest.fn(async () => ({ code: 'DAILY' })) };
    const controller = new RiderPlanAdminController(fakeService as any);
    expect(() => controller.createPlan(admin, planInput() as any, undefined)).toThrow(
      BadRequestException,
    );
    expect(() => controller.createPlan(admin, planInput() as any, 'short')).toThrow(
      BadRequestException,
    );
    await controller.createPlan(admin, planInput() as any, 'idem-plan-create-1');
    expect(fakeService.createPlan).toHaveBeenCalledWith(admin, expect.objectContaining({ code: 'WEEKLY' }));

    const catalogProto = RiderPlanCatalogController.prototype;
    expect(Reflect.getMetadata(PATH_METADATA, catalogProto.listPlans)).toBe('plans');
    expect(Reflect.getMetadata(METHOD_METADATA, catalogProto.listPlans)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderPlanCatalogController) ?? []).toContain(
      RiderBearerGuard,
    );
  });
});
