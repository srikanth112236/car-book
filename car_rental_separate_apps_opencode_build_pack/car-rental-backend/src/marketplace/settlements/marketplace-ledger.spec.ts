import { MarketplaceLedgerService } from './marketplace-ledger.service';

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const marketplaceBooking = {
  _id: 'bk1',
  bookingNumber: 'BK-1',
  companyId: 'comp_tenant',
  sellerId: 'SEL-1',
  marketplace: true,
  pricingSnapshot: { subtotal: 6000, tax: 1080, total: 7080 },
  commissionSnapshot: { commissionAmount: 600 },
};

const seller = { sellerId: 'SEL-1', ownerCompanyId: 'comp_tenant', displayName: 'Fleet Co' };

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceLedgerService.prototype);
  svc.bookings = { findById: jest.fn(() => chain(marketplaceBooking)), ...overrides.bookings };
  svc.sellers = { findOne: jest.fn(() => chain(seller)), find: jest.fn(() => chain([])), ...overrides.sellers };
  svc.ledger = {
    find: jest.fn(() => chain([])),
    insertMany: jest.fn(async () => undefined),
    create: jest.fn(async (doc: any) => doc),
    updateMany: jest.fn(async () => undefined),
    aggregate: jest.fn(async () => []),
    ...overrides.ledger,
  };
  svc.settlements = {
    find: jest.fn(() => chain([])),
    create: jest.fn(async (doc: any) => ({ _id: 'set1', ...doc })),
    findById: jest.fn(async () => null),
    ...overrides.settlements,
  };
  svc.rules = { findById: jest.fn(async () => null), create: jest.fn(async (doc: any) => ({ _id: 'rule1', ...doc })), ...overrides.rules };
  svc.disputes = { countDocuments: jest.fn(async () => 0), ...overrides.disputes };
  svc.audit = { write: jest.fn(async () => undefined) };
  return svc;
}

const platform = { sub: 'u1', companyId: 'platform_global', role: 'SUPERADMIN', isPlatformSuperAdmin: true, permissions: ['*'] } as any;
const tenant = { sub: 'u2', companyId: 'comp_tenant', role: 'TENANT_ADMIN', permissions: ['*'] } as any;

describe('marketplace ledger (Wave E)', () => {
  it('posts rental + tax + commission rows on completion with net = rental - commission', async () => {
    const svc = service();
    const result = await svc.postBookingEntries('bk1', 'complete', 'u2');
    expect(result.posted).toBe(4);
    expect(result.net).toBe(5400); // 6000 rental + 1080 tax - 600 commission - 1080 tax
    const rows = svc.ledger.insertMany.mock.calls[0][0];
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'rental', direction: 'credit', amount: 6000 }),
        expect.objectContaining({ type: 'commission', direction: 'debit', amount: 600 }),
        expect.objectContaining({ type: 'tax', direction: 'credit', amount: 1080 }),
        expect.objectContaining({ type: 'tax', direction: 'debit', amount: 1080 }),
      ]),
    );
    expect(rows.every((r: any) => r.entryId && r.bookingId === 'bk1' && r.sellerId === 'SEL-1')).toBe(true);
  });

  it('is idempotent: a replay posts nothing', async () => {
    const svc = service({ ledger: { find: jest.fn(() => chain([{ entryId: 'le_1', direction: 'credit', amount: 6000, type: 'rental' }])) } });
    const result = await svc.postBookingEntries('bk1', 'complete');
    expect(result).toEqual({ posted: 0, reason: 'already-posted' });
    expect(svc.ledger.insertMany).not.toHaveBeenCalled();
  });

  it('reverses the current net on cancellation, once', async () => {
    const svc = service({
      ledger: { find: jest.fn(() => chain([{ entryId: 'le_1', direction: 'credit', amount: 6000, type: 'rental' }])) },
    });
    const result = await svc.postBookingEntries('bk1', 'cancel', 'u2');
    expect(result).toEqual({ posted: 1, net: 0 });
    expect(svc.ledger.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'refund', direction: 'debit', amount: 6000 }),
    );

    const replay = service({
      ledger: {
        find: jest.fn(() => chain([{ entryId: 'le_1', direction: 'credit', amount: 6000 }])),
        create: jest.fn(async () => {
          const err: any = new Error('duplicate');
          err.code = 11000;
          throw err;
        }),
      },
    });
    await expect(replay.postBookingEntries('bk1', 'cancel')).resolves.toEqual({ posted: 0, reason: 'already-reversed' });
  });

  it('ignores non-marketplace bookings', async () => {
    const svc = service({ bookings: { findById: jest.fn(() => chain({ _id: 'bk2', marketplace: false })) } });
    await expect(svc.postBookingEntries('bk2', 'complete')).resolves.toEqual({ posted: 0, reason: 'not-marketplace' });
  });

  it('generates a settlement from unsettled entries and claims them', async () => {
    const entries = [
      { _id: 'e1', type: 'rental', direction: 'credit', amount: 6000 },
      { _id: 'e2', type: 'tax', direction: 'credit', amount: 1080 },
      { _id: 'e3', type: 'commission', direction: 'debit', amount: 600 },
      { _id: 'e4', type: 'tax', direction: 'debit', amount: 1080 },
    ];
    const svc = service({ ledger: { find: jest.fn(() => chain(entries)) } });
    const settlement = await svc.generateSettlement(platform, {
      sellerId: 'SEL-1',
      from: '2026-12-01T00:00:00Z',
      to: '2026-12-31T23:59:59Z',
    });
    expect(settlement).toEqual(
      expect.objectContaining({ grossAmount: 6000, platformFee: 600, netPayout: 5400, status: 'pending', entryCount: 4 }),
    );
    expect(svc.ledger.updateMany).toHaveBeenCalledWith(
      { _id: { $in: ['e1', 'e2', 'e3', 'e4'] } },
      { $set: { settlementId: settlement.settlementId } },
    );
    expect(svc.audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'marketplace.settlement.generate' }));
  });

  it('refuses to generate an empty settlement', async () => {
    const svc = service();
    await expect(
      svc.generateSettlement(platform, { sellerId: 'SEL-1', from: '2026-12-01T00:00:00Z', to: '2026-12-31T23:59:59Z' }),
    ).rejects.toThrow('No unsettled ledger entries');
  });

  it('holds settlement while the seller has open disputes', async () => {
    const svc = service({ disputes: { countDocuments: jest.fn(async () => 2) } });
    await expect(
      svc.generateSettlement(platform, { sellerId: 'SEL-1', from: '2026-12-01T00:00:00Z', to: '2026-12-31T23:59:59Z' }),
    ).rejects.toThrow('2 open dispute(s)');
  });

  it('approves only pending settlements and never claims the transfer happened', async () => {
    const pending: any = { _id: 'set1', sellerId: 'SEL-1', status: 'pending', netPayout: 5400, save: jest.fn(async () => undefined) };
    const svc = service({ settlements: { findById: jest.fn(async () => pending) } });
    const result = await svc.approveSettlement(platform, 'set1');
    expect(pending.status).toBe('approved');
    expect(pending.approvedBy).toBe('u1');
    expect(result.providerTransfer).toBe('external');

    const approved: any = { _id: 'set2', sellerId: 'SEL-1', status: 'approved', save: jest.fn() };
    svc.settlements.findById = jest.fn(async () => approved);
    await expect(svc.approveSettlement(platform, 'set2')).rejects.toThrow("Settlement is 'approved'");
  });

  it('validates commission rules and blocks cross-tenant edits', async () => {
    const svc = service();
    await expect(svc.createCommissionRule(platform, { type: 'percent', value: 150 })).rejects.toThrow('cannot exceed 100');

    const rule: any = { _id: 'r1', ownerCompanyId: 'comp_other', type: 'percent', value: 10, save: jest.fn() };
    const tenantSvc = service({ rules: { findById: jest.fn(async () => rule) } });
    await expect(tenantSvc.updateCommissionRule(tenant, 'r1', { value: 5 })).rejects.toThrow('Commission rule not found');
  });

  it('reports reconciliation exceptions when settlement net differs from ledger net', async () => {
    const svc = service({
      ledger: {
        aggregate: jest.fn(async () => [
          { _id: { sellerId: 'SEL-1', direction: 'credit' }, amount: 7080 },
          { _id: { sellerId: 'SEL-1', direction: 'debit' }, amount: 1680 },
        ]),
      },
      settlements: { find: jest.fn(() => chain([{ sellerId: 'SEL-1', status: 'approved', netPayout: 5000 }])) },
    });
    const result = await svc.reconciliation(platform);
    expect(result.rows[0]).toEqual(expect.objectContaining({ sellerId: 'SEL-1', ledgerNet: 5400, settledNet: 5000, difference: 400, ok: false }));
    expect(result.exceptions).toBe(1);
  });

  it('scopes a vendor earnings read to its own seller only (G2)', async () => {    const vendor = { sub: 'v1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN', isPlatformSuperAdmin: false } as any;
    const svc = service({
      sellers: { find: jest.fn(() => chain([{ sellerId: 'SEL-A', displayName: 'A', status: 'approved', payoutMethod: 'bank' }])) },
    });
    await svc.sellerEarnings(vendor);
    expect(svc.ledger.find).toHaveBeenCalledWith({ sellerId: 'SEL-A' });
    expect(svc.settlements.find).toHaveBeenCalledWith({ sellerId: 'SEL-A' });
  });

  it('aggregates the marketplace report with take rate (H1)', async () => {
    const svc = service({
      ledger: {
        aggregate: jest.fn(async () => [
          { _id: { type: 'rental', direction: 'credit' }, amount: 10000 },
          { _id: { type: 'commission', direction: 'debit' }, amount: 1000 },
          { _id: { type: 'tax', direction: 'credit' }, amount: 1800 },
        ]),
      },
    });
    svc.sellers.aggregate = jest.fn(async () => [{ _id: 'independent', count: 2 }]);
    svc.settlements.find = jest.fn(() => chain([{ status: 'pending', netPayout: 9000 }]));
    svc.bookings.countDocuments = jest.fn(async () => 7);

    const report = await svc.marketplaceReport(platform);
    expect(report.gmv).toBe(10000);
    expect(report.commission).toBe(1000);
    expect(report.takeRatePct).toBe(10);
    expect(report.sellerPayable).toBe(10800);
    expect(report.sellersByType).toEqual({ independent: 2 });
    expect(report.settlements).toEqual(expect.objectContaining({ pendingCount: 1, pendingAmount: 9000 }));
    expect(report.marketplaceBookings).toBe(7);
  });
});
