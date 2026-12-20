import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliverySellerController } from './delivery-seller.controller';
import { DeliverySellerService } from './delivery-seller.service';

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

function getPath(doc: any, path: string): any {
  return String(path)
    .split('.')
    .reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  return value;
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected instanceof RegExp) return expected.test(String(actual ?? ''));
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    if ('$regex' in expected) {
      return new RegExp(String(expected.$regex), String(expected.$options || '')).test(String(actual ?? ''));
    }
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$in') {
        if (!(value as any[]).some((entry) => String(entry) === String(actual))) return false;
      } else if (op === '$exists') {
        if ((actual !== undefined) !== Boolean(value)) return false;
      } else if (op === '$ne') {
        if (String(actual ?? '') === String(value ?? '')) return false;
      } else if (op === '$gte') {
        if (comparable(actual) < comparable(value)) return false;
      } else if (op === '$lte') {
        if (comparable(actual) > comparable(value)) return false;
      } else {
        return false;
      }
    }
    return true;
  }
  if (Array.isArray(actual)) return actual.map(String).includes(String(expected));
  if (actual instanceof Date || expected instanceof Date) {
    return new Date(actual).getTime() === new Date(expected).getTime();
  }
  return String(actual ?? '') === String(expected ?? '');
}

function matchesFilter(doc: any, filter: Record<string, any> = {}): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!(expected as any[]).every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (!matchesCondition(getPath(doc, key), expected)) return false;
  }
  return true;
}

class FakeModel {
  docs: any[];

  constructor(seed: any[] = []) {
    this.docs = seed.map(clone);
  }

  find(filter: Record<string, any> = {}) {
    let rows = this.docs.filter((doc) => matchesFilter(doc, filter)).map(clone);
    const q: any = {
      sort(spec: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          rows.sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = comparable(getPath(a, key));
              const bv = comparable(getPath(b, key));
              if (av === bv) continue;
              return (av > bv ? 1 : -1) * dir;
            }
            return 0;
          });
        }
        return q;
      },
      skip(n: number) {
        rows = rows.slice(n);
        return q;
      },
      limit(n: number) {
        rows = rows.slice(0, n);
        return q;
      },
      lean: async () => rows,
    };
    return q;
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.docs.find((doc) => matchesFilter(doc, filter)) ?? null;
    return { lean: async () => (row ? clone(row) : null) };
  }
}

function makeJob(jobId: string, overrides: Record<string, any> = {}): any {
  return {
    jobId,
    jobNumber: `DEL-${jobId}`,
    companyId: 'comp_a',
    status: 'searching_rider',
    vehicleClass: '2W',
    pickup: { zoneId: 'zone_blr', locality: 'Indiranagar' },
    pricingSnapshot: { total: 245.44, pricingRuleSnapshot: { zoneId: 'zone_blr' } },
    assignment: {},
    createdAt: new Date('2026-12-20T09:00:00.000Z'),
    ...overrides,
  };
}

function makeSeller(sellerId: string, overrides: Record<string, any> = {}): any {
  return {
    sellerId,
    slug: sellerId.toLowerCase(),
    displayName: `Seller ${sellerId}`,
    type: 'tenant',
    ownerCompanyId: 'comp_a',
    tenantId: 'comp_a',
    status: 'approved',
    marketplaceEnabled: true,
    vendorUserIds: [],
    ...overrides,
  };
}

function makeHarness() {
  const jobs = new FakeModel([
    makeJob('job_tenant_unassigned', { status: 'searching_rider', createdAt: new Date('2026-12-20T09:10:00.000Z') }),
    makeJob('job_seller_a', { sellerId: 'SEL-A', createdAt: new Date('2026-12-20T09:20:00.000Z') }),
    makeJob('job_seller_b', {
      sellerId: 'SEL-B',
      companyId: 'comp_a',
      createdAt: new Date('2026-12-20T09:30:00.000Z'),
    }),
    makeJob('job_other_tenant', {
      sellerId: 'SEL-A',
      companyId: 'comp_b',
      createdAt: new Date('2026-12-20T09:40:00.000Z'),
    }),
    makeJob('job_seller_c', {
      sellerId: 'SEL-C',
      companyId: 'comp_b',
      createdAt: new Date('2026-12-20T09:35:00.000Z'),
    }),
    makeJob('job_seller_a_delivered', {
      sellerId: 'SEL-A',
      status: 'delivered',
      createdAt: new Date('2026-12-20T09:50:00.000Z'),
    }),
  ]);
  const sellers = new FakeModel([
    makeSeller('SEL-A', { type: 'tenant', ownerCompanyId: 'comp_a', tenantId: 'comp_a', vendorUserIds: ['vendor_a'] }),
    makeSeller('SEL-B', { type: 'sub_vendor', ownerCompanyId: 'comp_a', tenantId: 'comp_a', vendorUserIds: ['vendor_b'] }),
    makeSeller('SEL-C', { type: 'independent', ownerCompanyId: 'comp_b', tenantId: undefined, vendorUserIds: ['vendor_c'] }),
  ]);
  const service = new DeliverySellerService(jobs as any, sellers as any);
  return { service, jobs, sellers };
}

const vendorA = {
  sub: 'vendor_a',
  companyId: 'comp_a',
  role: 'VENDOR_ADMIN',
  permissions: ['marketplace.listings.view'],
} as any;
const vendorB = {
  sub: 'vendor_b',
  companyId: 'comp_a',
  role: 'VENDOR_STAFF',
  permissions: ['marketplace.listings.view'],
} as any;
const vendorC = {
  sub: 'vendor_c',
  companyId: 'comp_b',
  role: 'VENDOR_ADMIN',
  permissions: ['marketplace.listings.view'],
} as any;

describe('delivery seller jobs scope + tenant isolation (Chunk 7.3)', () => {
  it('scopes tenant-type seller to its own tenant jobs only and supports filters', async () => {
    const h = makeHarness();
    const rows = await h.service.listJobs(vendorA, {});
    expect(rows.map((row) => row.jobId)).toEqual([
      'job_seller_a_delivered',
      'job_seller_a',
      'job_tenant_unassigned',
    ]);
    expect(rows[0]).toMatchObject({
      jobId: 'job_seller_a_delivered',
      jobNumber: 'DEL-job_seller_a_delivered',
      status: 'delivered',
      vehicleClass: '2W',
      total: 245.44,
    });
    expect(JSON.stringify(rows)).not.toContain('job_seller_b');
    expect(JSON.stringify(rows)).not.toContain('job_other_tenant');

    const filtered = await h.service.listJobs(vendorA, { status: 'searching_rider' });
    expect(filtered.map((row) => row.jobId)).toEqual(['job_seller_a', 'job_tenant_unassigned']);

    const byQ = await h.service.listJobs(vendorA, { q: 'job_seller_a', zoneId: 'zone_blr' });
    expect(byQ.map((row) => row.jobId)).toEqual(['job_seller_a_delivered', 'job_seller_a']);

    const page = await h.service.listJobs(vendorA, { page: 2, limit: 1 });
    expect(page.map((row) => row.jobId)).toEqual(['job_seller_a']);
  });

  it('sub-vendor seller sees only jobs explicitly assigned to its sellerId (no sibling/tenant leakage)', async () => {
    const h = makeHarness();
    const rows = await h.service.listJobs(vendorB, {});
    expect(rows.map((row) => row.jobId)).toEqual(['job_seller_b']);
  });

  it('denies unbound accounts, wrong workspace bindings, and gives independent seller only its company jobs', async () => {
    const h = makeHarness();
    const independent = await h.service.listJobs(vendorC, {});
    expect(independent.map((row) => row.jobId)).toEqual(['job_seller_c']);

    // vendor_a is bound to SEL-A in comp_a; using a comp_b workspace token fails closed.
    await expect(h.service.listJobs({ ...vendorA, companyId: 'comp_b' }, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // An account with no seller in its workspace is denied.
    await expect(
      h.service.listJobs({ sub: 'stranger', companyId: 'comp_x', role: 'VENDOR_ADMIN' } as any, {}),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'SELLER_ACCESS_DENIED' }) });
    await expect(
      h.service.listJobs({ ...vendorA, companyId: '' }, {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('wires seller controller with bearer auth, marketplace permission and manifest route', () => {
    expect(Reflect.getMetadata(PERMISSIONS_KEY, DeliverySellerController)).toEqual([
      'marketplace.listings.view',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, DeliverySellerController)).toBe('seller/delivery');
    expect(Reflect.getMetadata(PATH_METADATA, DeliverySellerController.prototype.listJobs)).toBe('jobs');
    expect(Reflect.getMetadata(METHOD_METADATA, DeliverySellerController.prototype.listJobs)).toBe(0);
    expect(Reflect.getMetadata(GUARDS_METADATA, DeliverySellerController.prototype.listJobs)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'RiderBearerGuard' })]),
    );

    const manifest = DELIVERY_ROUTES.find((route) => route.operationId === 'sellerDeliveryJobsList');
    expect(manifest).toMatchObject({
      method: 'GET',
      path: '/api/v1/seller/delivery/jobs',
      tag: 'delivery-seller',
      auth: 'bearerAuth',
    });

    const service = {
      listJobs: jest.fn(async () => []),
    } as any;
    const controller = new DeliverySellerController(service);
    expect(() => controller.listJobs(vendorA, { status: 'searching_rider' })).not.toThrow();
    expect(service.listJobs).toHaveBeenCalledWith(vendorA, { status: 'searching_rider' });
  });
});
