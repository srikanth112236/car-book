import { FleetOpsService } from './fleet-ops.service';

describe('insurance settlement posting', () => {
  it('posts one settlement ledger row when a claim is settled', async () => {
    const claim: any = {
      _id: 'claim1',
      companyId: 'comp1',
      branchId: 'br1',
      claimNumber: 'CLM-1',
      vehicleId: 'v1',
      status: 'approved',
      approvedAmount: 0,
      claimedAmount: 10000,
      settledAt: null,
      save: jest.fn(async () => undefined),
    };
    const svc: any = Object.create(FleetOpsService.prototype);
    svc.claims = { findOne: jest.fn(async () => claim) };
    svc.settlements = {
      findOneAndUpdate: jest.fn(async () => ({ _id: 'settlement1' })),
    };
    svc.auditLog = { write: jest.fn(async () => undefined) };

    await svc.updateInsuranceClaim(
      { companyId: 'comp1', sub: 'u1', permissions: [], branchIds: [], allBranches: true } as any,
      'claim1',
      { status: 'settled', approvedAmount: 7500, settlementRef: 'INS-REF-1' },
    );

    expect(claim.status).toBe('settled');
    expect(claim.settledAmount).toBe(7500);
    expect(claim.settlementId).toBe('settlement1');
    expect(svc.settlements.findOneAndUpdate).toHaveBeenCalledWith(
      { companyId: 'comp1', claimId: 'claim1' },
      expect.objectContaining({
        $set: { amount: 7500, reference: 'INS-REF-1' },
      }),
      { new: true, upsert: true },
    );
  });

  it('does not post a settlement for a non-settled claim', async () => {
    const claim: any = {
      _id: 'claim2',
      companyId: 'comp1',
      claimNumber: 'CLM-2',
      vehicleId: 'v1',
      status: 'survey',
      approvedAmount: 0,
      save: jest.fn(async () => undefined),
    };
    const svc: any = Object.create(FleetOpsService.prototype);
    svc.claims = { findOne: jest.fn(async () => claim) };
    svc.settlements = { findOneAndUpdate: jest.fn() };
    svc.auditLog = { write: jest.fn(async () => undefined) };
    await svc.updateInsuranceClaim(
      { companyId: 'comp1', sub: 'u1', permissions: [], branchIds: [], allBranches: true } as any,
      'claim2',
      { approvedAmount: 5000 },
    );
    expect(svc.settlements.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
