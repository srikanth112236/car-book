import 'reflect-metadata';
import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  RequestMethod,
} from '@nestjs/common';
import { GUARDS_METADATA, INTERCEPTORS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { CustomerPortalGuard } from './customer-portal.guard';
import { DeliveryCustomerController } from './delivery-customer.controller';
import { DeliveryCustomerService } from './delivery-customer.service';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';

function context(req: any) {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => () => undefined,
    getClass: () => class Test {},
  } as any;
}

function makeGuard(options: { payload?: any; verifyError?: boolean } = {}) {
  const jwt: any = {
    verifyAsync: jest.fn(async () => {
      if (options.verifyError) throw new Error('invalid');
      return options.payload ?? { sub: 'user_c1', role: 'CUSTOMER', companyId: 'comp_a', customerId: 'cust_1' };
    }),
  };
  const config: any = { get: jest.fn(() => 'secret') };
  const portal: any = {
    assertPortalSession: jest.fn(async () => ({ user: {}, tenant: {}, companyId: 'comp_a' })),
    customerForUser: jest.fn(async () => ({
      _id: 'cust_1',
      companyId: 'comp_a',
      name: 'Asha Rao',
      email: 'asha@example.com',
      phone: '9876543210',
    })),
  };
  return { guard: new CustomerPortalGuard(jwt, config, portal), jwt, portal };
}

describe('CustomerPortalGuard + DeliveryCustomerController (Phase 2 login-to-book)', () => {
  it('rejects missing/invalid tokens and non-customer staff/rider tokens', async () => {
    const { guard } = makeGuard();
    await expect(guard.canActivate(context({ headers: {}, method: 'GET' }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    const invalid = makeGuard({ verifyError: true });
    await expect(
      invalid.guard.canActivate(context({ headers: { authorization: 'Bearer x' }, method: 'GET' })),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    for (const payload of [
      { sub: 'u1', role: 'TENANT_ADMIN', companyId: 'comp_a' },
      { sub: 'r1', role: 'RIDER', riderId: 'rider_1', companyId: 'comp_a' },
      { sub: 'u2', role: 'CUSTOMER', kind: 'rider', companyId: 'comp_a' },
    ]) {
      const nonCustomer = makeGuard({ payload });
      await expect(
        nonCustomer.guard.canActivate(
          context({ headers: { authorization: 'Bearer x' }, method: 'GET' }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(nonCustomer.portal.assertPortalSession).not.toHaveBeenCalled();
    }
  });

  it('validates the portal session and attaches the customer principal + request user for idempotency scoping', async () => {
    const h = makeGuard();
    const req: any = { headers: { authorization: 'Bearer customer-token' }, method: 'POST' };
    await expect(h.guard.canActivate(context(req))).resolves.toBe(true);
    expect(h.portal.assertPortalSession).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'user_c1', role: 'CUSTOMER' }),
      { write: true },
    );
    expect(req.user).toMatchObject({ sub: 'user_c1', role: 'CUSTOMER', customerId: 'cust_1' });
    expect(req.portalCustomer).toMatchObject({
      customerId: 'cust_1',
      companyId: 'comp_a',
      name: 'Asha Rao',
      email: 'asha@example.com',
      phone: '9876543210',
    });

    const read = makeGuard();
    const getReq: any = { headers: { authorization: 'Bearer customer-token' }, method: 'GET' };
    await read.guard.canActivate(context(getReq));
    expect(read.portal.assertPortalSession).toHaveBeenCalledWith(expect.anything(), { write: false });
  });

  it('wires portal delivery controller metadata (customer guard, idempotent booking, own-list/detail routes)', () => {
    const proto = DeliveryCustomerController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryCustomerController)).toBe('portal/marketplace/delivery');
    expect(Reflect.getMetadata(GUARDS_METADATA, DeliveryCustomerController) ?? []).toContain(CustomerPortalGuard);
    expect(Reflect.getMetadata(PATH_METADATA, proto.me)).toBe('me');
    expect(Reflect.getMetadata(PATH_METADATA, proto.book)).toBe('book');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.book)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.book) ?? []).toContain(DeliveryIdempotencyInterceptor);
    expect(Reflect.getMetadata(PATH_METADATA, proto.list)).toBe('bookings');
    expect(Reflect.getMetadata(PATH_METADATA, proto.detail)).toBe('bookings/:id');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.detail)).toBe(RequestMethod.GET);
  });
});

function listQuery(rows: any[], total = rows.length) {
  const query: any = {
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => rows,
    countDocuments: async () => total,
  };
  return query;
}

describe('DeliveryCustomerService ownership + booking linkage', () => {
  const NOW = new Date('2026-12-21T10:00:00.000Z');
  const job = {
    jobId: 'job_1',
    jobNumber: 'DEL-20261221-ABC123',
    companyId: 'comp_a',
    customerId: 'cust_1',
    customerUserId: 'user_c1',
    status: 'booked',
    vehicleClass: '2W',
    pricingSnapshot: { total: 139.24 },
    payment: { status: 'pending' },
    createdAt: NOW,
    pickup: { pincode: '560001', locality: 'MG Road', city: 'Bengaluru', contact: { phone: '9999999999' } },
    drop: { pincode: '560034', locality: 'Koramangala', city: 'Bengaluru' },
    tracking: { issuedAt: NOW, expiresAt: new Date(NOW.getTime() + 3600_000), tokenHash: 'hash', revokedAt: null },
    timeline: [{ status: 'booked', at: NOW, actor: { id: 'internal' }, note: 'created' }],
  };

  it('lists only own tenant bookings with safe address/timeline projections and no raw contact/tracking hash', async () => {
    const filterSpy = jest.fn();
    const jobs: any = {
      find: (filter: any) => {
        filterSpy(filter);
        return listQuery([job]);
      },
      countDocuments: jest.fn(async () => 1),
    };
    const bookings: any = { book: jest.fn() };
    const tracking: any = {
      reissueFromStored: jest.fn(() => ({
        token: 'reissued-token',
        tokenHash: 'hash',
        trackingUrl: 'https://track/delivery/track/reissued-token',
      })),
    };
    const service = new DeliveryCustomerService(bookings, jobs, tracking);
    const result = await service.list(
      { userId: 'user_c1', customerId: 'cust_1', companyId: 'comp_a' },
      { page: 1, limit: 20 },
      { now: NOW, env: process.env },
    );
    expect(filterSpy).toHaveBeenCalledWith({
      companyId: 'comp_a',
      $or: [{ customerUserId: 'user_c1' }, { customerId: 'cust_1' }],
    });
    expect(result).toMatchObject({ page: 1, limit: 20, total: 1 });
    expect(result.items[0]).toMatchObject({
      jobId: 'job_1',
      jobNumber: 'DEL-20261221-ABC123',
      status: 'booked',
      total: 139.24,
      paymentStatus: 'pending',
      trackingToken: 'reissued-token',
      trackingUrl: 'https://track/delivery/track/reissued-token',
      pickup: { pincode: '560001', locality: 'MG Road', city: 'Bengaluru' },
      drop: { pincode: '560034', locality: 'Koramangala', city: 'Bengaluru' },
    });
    expect(result.items[0].timeline).toBeUndefined();
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('9999999999');
    expect(serialized).not.toContain('tokenHash');
    expect(serialized).not.toContain('internal');
    expect(serialized).not.toContain('customerContact');
  });

  it('returns 404 for a detail outside the caller ownership scope and includes a safe timeline for own detail', async () => {
    const jobs: any = {
      findOne: jest.fn((filter: any) => ({
        lean: async () =>
          String(filter.companyId) === 'comp_a' &&
          filter.$and?.[0]?.$or?.some((row: any) => row.customerUserId === 'user_c1') &&
          filter.$and?.[1]?.$or?.some((row: any) => row.jobId === 'job_1')
            ? job
            : null,
      })),
    };
    const service = new DeliveryCustomerService({ book: jest.fn() } as any, jobs, {
      reissueFromStored: () => ({ token: 't', tokenHash: 'hash', trackingUrl: 'u' }),
    } as any);
    const own = await service.detail(
      { userId: 'user_c1', customerId: 'cust_1', companyId: 'comp_a' },
      'job_1',
      { now: NOW, env: process.env },
    );
    expect(own.timeline).toEqual([{ status: 'booked', at: NOW.toISOString(), note: 'created' }]);
    let crossError: any = null;
    try {
      await service.detail(
        { userId: 'user_c2', customerId: 'cust_2', companyId: 'comp_a' },
        'job_1',
        { now: NOW, env: process.env },
      );
    } catch (err) {
      crossError = err;
    }
    expect(crossError).toBeInstanceOf(NotFoundException);
    let missingError: any = null;
    try {
      await service.detail(
        { userId: 'user_c1', customerId: 'cust_1', companyId: 'comp_a' },
        'job_missing',
        { now: NOW, env: process.env },
      );
    } catch (err) {
      missingError = err;
    }
    expect(missingError).toBeInstanceOf(NotFoundException);
  });

  it('delegates book with the authenticated customer company + CRM customer + user ids', async () => {
    const bookings: any = { book: jest.fn(async () => ({ jobId: 'job_1' })) };
    const service = new DeliveryCustomerService(bookings, {} as any, {} as any);
    const dto: any = { quoteToken: 'q'.repeat(20) };
    await expect(
      service.book(
        { userId: 'user_c1', customerId: 'cust_1', companyId: 'comp_a' },
        dto,
        'idem-key-0001',
        { now: NOW, env: { NODE_ENV: 'test' } as any },
      ),
    ).resolves.toEqual({ jobId: 'job_1' });
    expect(bookings.book).toHaveBeenCalledWith(dto, {
      idempotencyKey: 'idem-key-0001',
      companyId: 'comp_a',
      actorId: 'cust_1',
      actorUserId: 'user_c1',
      now: NOW,
      env: { NODE_ENV: 'test' },
    });
  });
});
