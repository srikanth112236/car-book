import { MarketplaceTrustService } from './marketplace-trust.service';

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const completedBooking = {
  _id: 'bk1',
  bookingNumber: 'BK-1',
  companyId: 'comp_tenant',
  sellerId: 'SEL-1',
  marketplaceListingId: 'LST-1',
  marketplace: true,
  customerId: 'cust1',
  status: 'Completed',
};

const customer = { _id: 'cust1', companyId: 'comp_tenant', phone: '9876543210' };

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceTrustService.prototype);
  svc.bookings = { findOne: jest.fn(() => chain(completedBooking)), ...overrides.bookings };
  svc.customers = { findOne: jest.fn(() => chain(customer)), ...overrides.customers };
  svc.reviews = {
    findOne: jest.fn(() => chain(null)),
    create: jest.fn(async (doc: any) => ({ _id: 'rev1', ...doc })),
    findById: jest.fn(async () => null),
    find: jest.fn(() => chain([])),
    aggregate: jest.fn(async () => []),
    ...overrides.reviews,
  };
  svc.sellers = { findOne: jest.fn(() => chain({ sellerId: 'SEL-1', ownerCompanyId: 'comp_tenant' })), find: jest.fn(() => chain([])), updateOne: jest.fn(async () => undefined), ...overrides.sellers };
  svc.disputes = {
    create: jest.fn(async (doc: any) => ({ _id: 'case1', ...doc })),
    countDocuments: jest.fn(async () => 0),
    findById: jest.fn(async () => null),
    findOne: jest.fn(() => chain(null)),
    find: jest.fn(() => chain([])),
    aggregate: jest.fn(async () => []),
    ...overrides.disputes,
  };
  svc.listings = { aggregate: jest.fn(async () => []), ...overrides.listings };
  svc.ledger = { postAdjustment: jest.fn(async () => ({ _id: 'adj1' })), ...overrides.ledger };
  svc.audit = { write: jest.fn(async () => undefined) };
  return svc;
}

const platform = { sub: 'u1', companyId: 'platform_global', role: 'SUPERADMIN', isPlatformSuperAdmin: true } as any;
const vendor = { sub: 'v1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN', isPlatformSuperAdmin: false } as any;

describe('marketplace trust (Wave F)', () => {
  it('accepts a review only for a completed marketplace booking with a matching phone', async () => {
    const svc = service();
    const result = await svc.submitPublicReview({ bookingNumber: 'BK-1', phone: '9876543210', rating: 5, comment: 'Great car' });
    expect(result.status).toBe('pending');
    expect(svc.reviews.create).toHaveBeenCalledWith(
      expect.objectContaining({ sellerId: 'SEL-1', marketplace: true, status: 'pending', rating: 5 }),
    );

    const wrongPhone = service({ customers: { findOne: jest.fn(() => chain({ ...customer, phone: '9000000000' })) } });
    await expect(wrongPhone.submitPublicReview({ bookingNumber: 'BK-1', phone: '9876543210', rating: 5 })).rejects.toThrow(
      'Booking not found',
    );

    const notCompleted = service({ bookings: { findOne: jest.fn(() => chain({ ...completedBooking, status: 'Confirmed' })) } });
    await expect(notCompleted.submitPublicReview({ bookingNumber: 'BK-1', phone: '9876543210', rating: 5 })).rejects.toThrow(
      'needs a booking in',
    );
  });

  it('rejects a second review for the same booking', async () => {
    const svc = service({ reviews: { findOne: jest.fn(() => chain({ _id: 'existing' })) } });
    await expect(svc.submitPublicReview({ bookingNumber: 'BK-1', phone: '9876543210', rating: 4 })).rejects.toThrow(
      'already been reviewed',
    );
  });

  it('publishes a pending review and recomputes the seller rating from published rows', async () => {
    const review: any = { _id: 'rev1', sellerId: 'SEL-1', marketplace: true, status: 'pending', save: jest.fn(async () => undefined) };
    const svc = service({
      reviews: {
        findById: jest.fn(async () => review),
        aggregate: jest.fn(async () => [{ _id: null, avg: 4.666, count: 3 }]),
      },
    });
    await svc.moderateReview(platform, 'rev1', 'publish');
    expect(review.status).toBe('published');
    expect(svc.sellers.updateOne).toHaveBeenCalledWith({ sellerId: 'SEL-1' }, { $set: { rating: 4.7 } });
  });

  it('raises a dispute with an SLA and refuses duplicates', async () => {
    const svc = service();
    const result = await svc.raisePublicDispute({ bookingNumber: 'BK-1', phone: '9876543210', type: 'damage', description: 'Scratch on door' });
    expect(result.status).toBe('open');
    expect(result.slaDueAt).toBeInstanceOf(Date);

    const dup = service({ disputes: { countDocuments: jest.fn(async () => 1) } });
    await expect(
      dup.raisePublicDispute({ bookingNumber: 'BK-1', phone: '9876543210', type: 'damage', description: 'Again' }),
    ).rejects.toThrow('open case already exists');
  });

  it('resolves a case with a seller deduction and a customer refund as opposite ledger entries', async () => {
    const dispute: any = {
      _id: 'case1',
      caseId: 'DC-1',
      sellerId: 'SEL-1',
      bookingId: 'bk1',
      ownerCompanyId: 'comp_tenant',
      status: 'response',
      timeline: [],
      save: jest.fn(async () => undefined),
    };
    const svc = service({ disputes: { findById: jest.fn(async () => dispute) } });
    await svc.decideDispute(platform, 'case1', { decision: 'deduct', deductionAmount: 2000, refundAmount: 500, resolution: 'Partial damage' });

    expect(dispute.status).toBe('resolved');
    expect(svc.ledger.postAdjustment).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ direction: 'credit', amount: 2000, type: 'adjustment' }),
    );
    expect(svc.ledger.postAdjustment).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ direction: 'debit', amount: 500, type: 'refund' }),
    );
  });

  it('blocks a decision on a closed case and a tenant reading another company\'s case', async () => {
    const closed: any = { _id: 'case2', ownerCompanyId: 'comp_tenant', status: 'closed', save: jest.fn() };
    const svc = service({ disputes: { findById: jest.fn(async () => closed) } });
    await expect(svc.decideDispute(platform, 'case2', { decision: 'reject', resolution: 'No fault' })).rejects.toThrow('already closed');

    const other: any = { _id: 'case3', ownerCompanyId: 'comp_other', status: 'open', save: jest.fn() };
    svc.disputes.findById = jest.fn(async () => other);
    await expect(
      svc.decideDispute({ ...vendor, companyId: 'comp_tenant' }, 'case3', { decision: 'reject', resolution: 'x' }),
    ).rejects.toThrow('Case not found');
  });

  it('surfaces duplicate registrations and sellers with open disputes in the risk view', async () => {
    const svc = service({
      listings: { aggregate: jest.fn(async () => [{ _id: 'TS09AB1234', count: 2, sellers: ['SEL-1', 'SEL-2'], listingIds: ['L1', 'L2'] }]) },
      disputes: { aggregate: jest.fn(async () => [{ _id: 'SEL-1', openCases: 3, claimed: 9000 }]) },
    });
    const risk = await svc.riskOverview(platform);
    expect(risk.duplicateRegistrations[0]._id).toBe('TS09AB1234');
    expect(risk.sellersWithOpenDisputes[0]).toEqual({ _id: 'SEL-1', openCases: 3, claimed: 9000 });
    expect(risk.rules.length).toBeGreaterThan(0);
  });
});
