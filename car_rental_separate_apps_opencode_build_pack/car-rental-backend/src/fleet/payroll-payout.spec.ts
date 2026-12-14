import { FleetService } from './fleet.service';

describe('driver payroll payout seam', () => {
  function service(payroll: any, gateway: any) {
    const svc: any = Object.create(FleetService.prototype);
    svc.payrolls = { findOne: jest.fn(async () => payroll) };
    svc.payrollPayout = gateway;
    svc.auditLog = { write: jest.fn(async () => undefined) };
    return svc;
  }

  it('pays an approved payroll and stamps the provider reference', async () => {
    const payroll: any = {
      _id: 'p1',
      companyId: 'comp1',
      branchId: undefined,
      driverId: 'd1',
      month: '2026-12',
      status: 'approved',
      netPay: 25000,
      payoutStatus: 'not_started',
      save: jest.fn(async () => undefined),
    };
    const gateway = { initiate: jest.fn(async () => ({ provider: 'local', status: 'paid', reference: 'local-1' })) };
    const svc = service(payroll, gateway);
    const result = await svc.payoutDriverPayroll(
      { companyId: 'comp1', sub: 'u1', permissions: ['driver.payroll'], branchIds: [], allBranches: true } as any,
      'p1',
    );
    expect(result.success).toBe(true);
    expect(payroll.status).toBe('paid');
    expect(payroll.payoutStatus).toBe('paid');
    expect(payroll.payoutReference).toBe('local-1');
    expect(payroll.paidBy).toBe('u1');
    expect(gateway.initiate).toHaveBeenCalledWith(
      expect.objectContaining({ payrollId: 'p1', amount: 25000, month: '2026-12' }),
    );
  });

  it('is idempotent once paid', async () => {
    const payroll: any = { _id: 'p1', status: 'paid', payoutStatus: 'paid', netPay: 25000, save: jest.fn() };
    const gateway = { initiate: jest.fn() };
    const svc = service(payroll, gateway);
    const result = await svc.payoutDriverPayroll(
      { companyId: 'comp1', sub: 'u1', permissions: ['driver.payroll'], branchIds: [], allBranches: true } as any,
      'p1',
    );
    expect(result.alreadyPaid).toBe(true);
    expect(gateway.initiate).not.toHaveBeenCalled();
  });

  it('refuses a payroll that is not approved', async () => {
    const payroll: any = { _id: 'p1', status: 'pending', payoutStatus: 'not_started', netPay: 100, save: jest.fn() };
    const svc = service(payroll, { initiate: jest.fn() });
    await expect(
      svc.payoutDriverPayroll(
        { companyId: 'comp1', sub: 'u1', permissions: ['driver.payroll'], branchIds: [], allBranches: true } as any,
        'p1',
      ),
    ).rejects.toThrow('Approve the payroll');
  });
});
