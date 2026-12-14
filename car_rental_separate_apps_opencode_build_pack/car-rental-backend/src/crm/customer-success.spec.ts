import { BadRequestException } from '@nestjs/common';
import {
  CustomerSuccessService,
  bandFor,
  scoreHealth,
  type HealthFactors,
} from './customer-success.service';

const base: HealthFactors = {
  recencyDays: 10,
  completedTrips: 8,
  totalBookings: 10,
  lifetimeValue: 250_000,
  failedPayments: 0,
  openTickets: 0,
  avgRating: 4.8,
};

describe('customer health scoring', () => {
  it('scores an active, high-value customer as healthy', () => {
    const score = scoreHealth(base);
    expect(score).toBeGreaterThanOrEqual(75);
    expect(bandFor(score)).toBe('healthy');
  });

  it('scores an inactive customer with failures as at-risk', () => {
    const score = scoreHealth({
      recencyDays: 300,
      completedTrips: 0,
      totalBookings: 1,
      lifetimeValue: 0,
      failedPayments: 3,
      openTickets: 3,
      avgRating: 2,
    });
    expect(score).toBeLessThan(50);
    expect(bandFor(score)).toBe('at-risk');
  });

  it('places mid scores in watch and explicit churn overrides the score', () => {
    expect(bandFor(60)).toBe('watch');
    expect(bandFor(0, true)).toBe('churned');
    expect(bandFor(100, true)).toBe('churned');
  });

  it('treats a new customer with no rating as neutral, not punished twice', () => {
    const score = scoreHealth({
      recencyDays: null,
      completedTrips: 0,
      totalBookings: 0,
      lifetimeValue: 0,
      failedPayments: 0,
      openTickets: 0,
      avgRating: null,
    });
    expect(score).toBe(28); // payment 15 + support 10 + neutral rating 3
  });
});

function chain(value: any) {
  const query: any = {
    select: () => query,
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => value,
  };
  return query;
}

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(CustomerSuccessService.prototype);
  Object.assign(svc, {
    customers: {
      find: jest.fn(() => chain([])),
      countDocuments: jest.fn(async () => 0),
      aggregate: jest.fn(async () => []),
      bulkWrite: jest.fn(async () => ({})),
      findOne: jest.fn(),
    },
    snapshots: { find: jest.fn(() => chain([])), bulkWrite: jest.fn(async () => ({})) },
    bookings: { aggregate: jest.fn(async () => []) },
    payments: { aggregate: jest.fn(async () => []) },
    tickets: { aggregate: jest.fn(async () => []) },
    reviews: { aggregate: jest.fn(async () => []) },
    campaigns: { dispatchCampaign: jest.fn(async () => ({ success: true })) },
    ...overrides,
  });
  return svc;
}

describe('CustomerSuccessService', () => {
  it('upserts one daily snapshot per customer during recompute', async () => {
    const svc = service({
      customers: {
        find: jest.fn(() =>
          chain([
            { _id: 'c1', churnedAt: null, lastCompletedAt: null, lastBookingAt: null, createdAt: new Date() },
          ]),
        ),
        aggregate: jest.fn(async () => []),
        bulkWrite: jest.fn(async () => ({})),
        findOne: jest.fn(),
      },
    });
    svc.bookings.aggregate = jest.fn(async () => [
      { _id: 'c1', total: 4, completed: 4, spend: 120_000, lastCompleted: new Date(), lastCreated: new Date() },
    ]);
    svc.payments.aggregate = jest.fn(async () => [{ _id: 'c1', failed: 0 }]);
    svc.tickets.aggregate = jest.fn(async () => [{ _id: 'c1', open: 0 }]);
    svc.reviews.aggregate = jest.fn(async () => [{ _id: 'c1', avgRating: 4.6 }]);

    const stats = await svc.recomputeCompany('comp1');
    expect(stats.customers).toBe(1);
    expect(stats.healthy + stats.watch + stats.atRisk).toBe(1);
    expect(svc.customers.bulkWrite).toHaveBeenCalledTimes(1);
    const snapshotOp = svc.snapshots.bulkWrite.mock.calls[0][0][0];
    expect(snapshotOp.updateOne.filter).toMatchObject({ companyId: 'comp1', customerId: 'c1' });
    expect(snapshotOp.updateOne.upsert).toBe(true);
  });

  it('deduplicates the lifecycle audience', async () => {
    const svc = service({
      customers: {
        find: jest.fn(() =>
          chain([
            { _id: 'c1', name: 'A', healthScore: 20, healthBand: 'at-risk' },
            { _id: 'c1', name: 'A', healthScore: 20, healthBand: 'at-risk' },
            { _id: 'c2', name: 'B', healthScore: 30, healthBand: 'at-risk' },
          ]),
        ),
        aggregate: jest.fn(async () => []),
        bulkWrite: jest.fn(async () => ({})),
        findOne: jest.fn(),
      },
    });
    const result = await svc.audience(
      { companyId: 'comp1', permissions: [], branchIds: [], allBranches: true } as any,
      'at-risk',
    );
    expect(result.total).toBe(2);
  });

  it('captures a churn reason and marks the customer churned', async () => {
    const customer: any = {
      _id: 'c1',
      companyId: 'comp1',
      branchId: 'br1',
      save: jest.fn(async () => undefined),
    };
    const svc = service({
      customers: {
        find: jest.fn(() => chain([])),
        aggregate: jest.fn(async () => []),
        bulkWrite: jest.fn(async () => ({})),
        findOne: jest.fn(async () => customer),
      },
    });
    svc.recomputeCustomer = jest.fn(async () => ({ customer: { healthBand: 'churned' } }));
    await svc.setChurnReason(
      { companyId: 'comp1', permissions: [], branchIds: [], allBranches: true } as any,
      'c1',
      { reason: 'price', note: 'Found a cheaper option' },
    );
    expect(customer.churnReason).toBe('price');
    expect(customer.churnNote).toBe('Found a cheaper option');
    expect(customer.churnedAt).toBeInstanceOf(Date);
    expect(customer.save).toHaveBeenCalled();
  });

  it('rejects an empty lifecycle campaign audience', async () => {
    const svc = service();
    svc.audience = jest.fn(async () => ({ segment: 'at-risk', total: 0, customers: [] }));
    await expect(
      svc.dispatchCampaign(
        { companyId: 'comp1', permissions: [], branchIds: [], allBranches: true } as any,
        {
          segment: 'at-risk',
          title: 'We miss you',
          subject: 'Come back',
          htmlContent: '<p>Hello</p>',
          discountCode: 'BACK10',
          discountValue: 10,
        } as any,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
