import { MarketplacePoolService } from './marketplace-pool.service';

function chain(result: any) {
  const q: any = { sort: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const seller = { sellerId: 'SEL-1', ownerCompanyId: 'comp_tenant' };

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplacePoolService.prototype);
  svc.pools = {
    create: jest.fn(async (doc: any) => ({ _id: 'pool1', ...doc })),
    findOneAndUpdate: jest.fn(async () => null),
    findOne: jest.fn(() => chain(null)),
    find: jest.fn(() => chain([])),
    updateOne: jest.fn(async () => undefined),
    ...overrides.pools,
  };
  svc.sellers = { find: jest.fn(() => chain([seller])), findOne: jest.fn(() => chain(seller)), ...overrides.sellers };
  svc.listings = { findOne: jest.fn(() => chain({ listingId: 'LST-1', assetClass: 'car', status: 'live' })), ...overrides.listings };
  svc.audit = { write: jest.fn(async () => undefined) };
  return svc;
}

describe('marketplace pooling (P4)', () => {
  it('allows pools only for cars and bikes', async () => {
    const truck = service({ listings: { findOne: jest.fn(() => chain({ listingId: 'LST-2', assetClass: 'truck', status: 'live' })) } });
    await expect(
      truck.createPool({ sub: 'v1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any, {
        listingId: 'LST-2',
        departureAt: new Date(Date.now() + 86_400_000).toISOString(),
        seatsTotal: 4,
      }),
    ).rejects.toThrow('only available for cars and bikes');

    const car = service();
    const pool = await car.createPool({ sub: 'v1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any, {
      listingId: 'LST-1',
      departureAt: new Date(Date.now() + 86_400_000).toISOString(),
      seatsTotal: 4,
      pricePerSeat: 500,
    });
    expect(pool.seatsTotal).toBe(4);
    expect(pool.status).toBe('open');
  });

  it('never oversells the last seat (atomic guarded inc)', async () => {
    const full = service(); // findOneAndUpdate returns null -> guarded update matched nothing
    await expect(full.joinPool('pool1', { name: 'Ravi', phone: '9876543210', consent: true })).rejects.toThrow('full or no longer open');
    expect(full.pools.findOneAndUpdate).toHaveBeenCalledWith(
      { poolId: 'pool1', status: 'open', $expr: { $lt: ['$seatsTaken', '$seatsTotal'] } },
      expect.objectContaining({ $inc: { seatsTaken: 1 } }),
      { new: true },
    );

    const ok = service({
      pools: {
        findOneAndUpdate: jest.fn(async () => ({ _id: 'pool1', ownerCompanyId: 'comp_tenant', seatsTotal: 2, seatsTaken: 2 })),
      },
    });
    const result = await ok.joinPool('pool1', { name: 'Ravi', phone: '9876543210', consent: true });
    expect(result.seatsLeft).toBe(0);
    expect(ok.audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'marketplace.pool.seat-requested' }));
  });

  it('requires a valid phone and consent to join', async () => {
    const svc = service();
    await expect(svc.joinPool('pool1', { name: 'Ravi', phone: '12345', consent: true })).rejects.toThrow('valid name and Indian mobile');
    await expect(svc.joinPool('pool1', { name: 'Ravi', phone: '9876543210', consent: false })).rejects.toThrow('Consent');
  });

  it('keeps seat response inside the seller scope and frees a declined seat', async () => {
    const pool: any = {
      _id: 'pool1',
      poolId: 'pool1',
      sellerId: 'SEL-1',
      seats: [{ seatId: 'seat1', status: 'requested' }],
      markModified: jest.fn(),
      save: jest.fn(async () => undefined),
    };
    const svc = service({ pools: { findOne: jest.fn(async () => pool) } });
    await svc.respondSeat({ sub: 'v1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any, 'pool1', 'seat1', 'declined', 'No room');
    expect(pool.seats[0].status).toBe('declined');
    expect(svc.pools.updateOne).toHaveBeenCalledWith({ _id: 'pool1' }, { $inc: { seatsTaken: -1 } });

    const foreign = service({ pools: { findOne: jest.fn(async () => null) } });
    await expect(foreign.respondSeat({ sub: 'v9', companyId: 'comp_other', role: 'VENDOR_ADMIN' } as any, 'pool9', 'seat1', 'approved')).rejects.toThrow('Pool not found');
  });

  it('enforces the pool status machine', async () => {
    const pool: any = { _id: 'pool1', sellerId: 'SEL-1', status: 'open', save: jest.fn(async () => undefined) };
    const svc = service({ pools: { findOne: jest.fn(async () => pool) } });
    await expect(svc.setStatus({ sub: 'v1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any, 'pool1', 'completed')).rejects.toThrow('cannot move');
    await svc.setStatus({ sub: 'v1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any, 'pool1', 'cancelled');
    expect(pool.status).toBe('cancelled');
  });
});
