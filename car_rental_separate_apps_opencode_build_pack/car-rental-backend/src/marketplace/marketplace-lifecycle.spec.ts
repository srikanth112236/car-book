import { MarketplaceService } from './marketplace.service';

const vendorUser = {
  sub: 'user-vendor-1',
  companyId: 'comp_tenant',
  role: 'VENDOR_ADMIN',
  isPlatformSuperAdmin: false,
  permissions: [],
  branchIds: [],
  allBranches: true,
} as any;

const platformUser = {
  sub: 'user-super-1',
  companyId: 'platform_global',
  role: 'SUPERADMIN',
  isPlatformSuperAdmin: true,
  permissions: ['*'],
  branchIds: [],
  allBranches: true,
} as any;

function chain(result: any) {
  const q: any = {
    sort: () => q,
    skip: () => q,
    limit: () => q,
    select: () => q,
    lean: async () => result,
  };
  return q;
}

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceService.prototype);
  svc.sellers = {
    findOne: jest.fn(() => chain(null)),
    findById: jest.fn(async () => null),
    find: jest.fn(() => chain([])),
    create: jest.fn(async (doc: any) => ({ _id: 'created', ...doc })),
    updateOne: jest.fn(async () => undefined),
    ...overrides.sellers,
  };
  svc.listings = {
    find: jest.fn(() => chain([])),
    aggregate: jest.fn(async () => []),
    ...overrides.listings,
  };
  svc.users = { updateOne: jest.fn(async () => undefined), db: { collection: () => ({ updateOne: jest.fn(async () => undefined) }) }, ...overrides.users };
  svc.superadmin = { registerTenant: jest.fn(async () => ({ tenant: { companyId: 'comp_new' }, adminUser: { id: 'u-new' } })), ...overrides.superadmin };
  svc.usersService = { create: jest.fn(async () => ({ _id: 'invited-user' })), ...overrides.usersService };
  svc.rolesService = {
    ensureVendorAdminRole: jest.fn(async () => ({ _id: 'role-vendor-admin' })),
    ensureVendorStaffRole: jest.fn(async () => ({ _id: 'role-vendor-staff' })),
    ...overrides.rolesService,
  };
  svc.audit = { write: jest.fn(async () => undefined), ...overrides.audit };
  return svc;
}

describe('marketplace seller lifecycle', () => {
  it('moves a seller draft -> under_review -> approved and stamps KYC', async () => {
    const seller: any = { _id: 's1', sellerId: 'SEL-1', status: 'draft', save: jest.fn(async () => undefined) };
    const svc = service({
      sellers: {
        findOne: jest.fn(() => chain({ _id: 's1' })),
        findById: jest.fn(async () => seller),
      },
    });

    await svc.submitKyc(vendorUser, { docs: [{ type: 'gstin', reference: 'GST-1' }] });
    expect(seller.status).toBe('under_review');

    await svc.reviewKyc(platformUser, 's1', { decision: 'approve' });
    expect(seller.status).toBe('approved');
    expect(seller.kycVerifiedAt).toBeInstanceOf(Date);
    expect(svc.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'marketplace.seller.kyc-approved', entity: 'marketplace.seller' }),
    );
  });

  it('rejects a KYC rejection without a reason and blocks review of non-reviewed sellers', async () => {
    const awaiting: any = { _id: 's2', sellerId: 'SEL-2', status: 'under_review', save: jest.fn(async () => undefined) };
    const svc = service({ sellers: { findById: jest.fn(async () => awaiting) } });

    await expect(svc.reviewKyc(platformUser, 's2', { decision: 'reject' })).rejects.toThrow('rejection reason');

    const approved: any = { _id: 's3', sellerId: 'SEL-3', status: 'approved', save: jest.fn(async () => undefined) };
    svc.sellers.findById = jest.fn(async () => approved);
    await expect(svc.reviewKyc(platformUser, 's3', { decision: 'approve' })).rejects.toThrow('not awaiting KYC review');
  });

  it('only suspends approved sellers and only reactivates suspended ones', async () => {
    const draft: any = { _id: 's4', sellerId: 'SEL-4', status: 'draft', save: jest.fn(async () => undefined) };
    const svc = service({ sellers: { findById: jest.fn(async () => draft) } });
    await expect(svc.suspendSeller(platformUser, 's4')).rejects.toThrow('Only approved sellers');

    const suspended: any = { _id: 's5', sellerId: 'SEL-5', status: 'suspended', save: jest.fn(async () => undefined) };
    svc.sellers.findById = jest.fn(async () => suspended);
    await svc.reactivateSeller(platformUser, 's5');
    expect(suspended.status).toBe('approved');
  });

  it('blocks a rejected -> approved jump that is not in the transition map', async () => {
    const rejected: any = { _id: 's6', sellerId: 'SEL-6', status: 'rejected', save: jest.fn(async () => undefined) };
    const svc = service({ sellers: { findById: jest.fn(async () => rejected) } });
    await expect(svc.approveSeller(platformUser, 's6')).rejects.toThrow("cannot move from 'rejected' to 'approved'");
  });

  it('never lets a vendor workspace resolve another seller in listings', async () => {
    const svc = service({
      sellers: { find: jest.fn(() => chain([{ sellerId: 'seller-A' }])) },
    });
    await svc.listListings(vendorUser, {});
    expect(svc.listings.find).toHaveBeenCalledWith({ sellerId: { $in: ['seller-A'] } });
    await expect(svc.listListings(vendorUser, { sellerId: 'seller-B' })).rejects.toThrow('Seller scope does not include this seller');
  });

  it('requires an approved parent tenant seller before creating sub-vendors', async () => {
    const svc = service({ sellers: { findOne: jest.fn(() => chain({ _id: 'parent', status: 'draft' })) } });
    await expect(
      svc.createSubVendor(vendorUser, { displayName: 'Sub Co' }),
    ).rejects.toThrow('must be approved');
  });

  it('binds the new admin user to the independent seller on signup', async () => {
    const svc = service();
    const result = await svc.registerIndependentSeller({
      name: 'Ravi',
      email: 'ravi@example.com',
      phone: '9876543210',
      password: 'secret-pass-1',
      companyName: 'Ravi Rentals',
    });
    expect(result.seller.status).toBe('pending_kyc');
    expect(svc.superadmin.registerTenant).toHaveBeenCalled();
    expect(svc.users.updateOne).toHaveBeenCalledWith(
      { _id: 'u-new' },
      { $set: { role: 'VENDOR_ADMIN', roleIds: ['role-vendor-admin'] } },
    );
    expect(svc.sellers.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'independent', ownerCompanyId: 'comp_new', vendorUserIds: ['u-new'] }),
    );
  });

  it('does not expose another company\'s seller to a tenant read', async () => {
    const svc = service({
      sellers: { findById: jest.fn(() => chain({ _id: 'other', ownerCompanyId: 'comp_other', tenantId: 'comp_other' })) },
    });
    await expect(svc.getSeller({ ...platformUser, isPlatformSuperAdmin: false, companyId: 'comp_tenant', role: 'TENANT_ADMIN' }, 'other')).rejects.toThrow(
      'Seller not found',
    );
  });
});
