import { BadRequestException } from '@nestjs/common';
import { InspectionsService } from './inspections.service';

function service(booking: any, inspection: any) {
  const svc: any = Object.create(InspectionsService.prototype);
  svc.inspections = { findById: jest.fn().mockResolvedValue(inspection) };
  svc.bookings = { findOne: jest.fn().mockResolvedValue(booking) };
  svc.auditLog = { write: jest.fn().mockResolvedValue(undefined) };
  svc.events = { publish: jest.fn() };
  return svc;
}

const user: any = {
  sub: 'staff1',
  companyId: 'comp1',
  branchIds: ['br1'],
  allBranches: true,
  permissions: ['*'],
};

describe('damage billing', () => {
  it('adds an approved damage claim to the booking total and balance once', async () => {
    const inspection: any = {
      _id: 'insp1',
      companyId: 'comp1',
      branchId: 'br1',
      bookingId: 'b1',
      damageClaim: { status: 'proposed', amount: 2500, proposedBy: 'staff0' },
      save: jest.fn().mockResolvedValue(undefined),
      markModified: jest.fn(),
    };
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      branchId: 'br1',
      bookingNumber: 'BK-1',
      customerId: 'c1',
      driverId: 'd1',
      vehicleId: 'v1',
      pricingSnapshot: { subtotal: 1000, discount: 0, tax: 180, total: 1180, lineItems: [] },
      paymentSummary: { paid: 0, balance: 1180 },
      save: jest.fn().mockResolvedValue(undefined),
    };
    const svc = service(booking, inspection);

    const claim = await svc.approveDamageClaim(user, 'insp1');

    expect(claim.status).toBe('billed');
    expect(booking.pricingSnapshot.total).toBe(3680);
    expect(booking.paymentSummary.balance).toBe(3680);
    expect(booking.pricingSnapshot.lineItems).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'damage', amount: 2500 })]),
    );
    expect(booking.damageCharges.inspectionId).toBe('insp1');
    expect(svc.events.publish).toHaveBeenCalledWith(
      'booking.damage.billed',
      'comp1',
      expect.objectContaining({ amount: 2500, customerId: 'c1' }),
    );
  });

  it('refuses to bill the same inspection twice', async () => {
    const inspection: any = {
      _id: 'insp1',
      companyId: 'comp1',
      branchId: 'br1',
      bookingId: 'b1',
      damageClaim: { status: 'proposed', amount: 2500, proposedBy: 'staff0' },
      save: jest.fn(),
      markModified: jest.fn(),
    };
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      damageCharges: { inspectionId: 'insp1', amount: 2500 },
    };
    const svc = service(booking, inspection);
    await expect(svc.approveDamageClaim(user, 'insp1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('does not reset an approved claim when linking an invoice', async () => {
    const inspection: any = {
      _id: 'insp1',
      companyId: 'comp1',
      branchId: 'br1',
      damageClaim: { status: 'billed', amount: 500 },
      save: jest.fn().mockResolvedValue(undefined),
      markModified: jest.fn(),
    };
    const svc = service({}, inspection);
    const claim = await svc.linkDamageInvoice(user, 'insp1', 'inv1');
    expect(claim.status).toBe('billed');
    expect(claim.invoiceId).toBe('inv1');
  });

  it('waives a fully covered damage claim without increasing the booking total', async () => {
    const inspection: any = {
      _id: 'insp1',
      companyId: 'comp1',
      branchId: 'br1',
      bookingId: 'b1',
      damageClaim: { status: 'proposed', amount: 2500, proposedBy: 'staff0' },
      save: jest.fn().mockResolvedValue(undefined),
      markModified: jest.fn(),
    };
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      branchId: 'br1',
      bookingNumber: 'BK-1',
      customerId: 'c1',
      driverId: 'd1',
      vehicleId: 'v1',
      pricingSnapshot: { subtotal: 1000, discount: 0, tax: 180, total: 1180, lineItems: [] },
      paymentSummary: { paid: 1180, balance: 0 },
      damageWaiver: {
        tier: 'basic',
        acceptedAt: new Date(),
        coverageLimit: 15000,
        usedCoverage: 0,
        fee: 500,
      },
      save: jest.fn().mockResolvedValue(undefined),
    };
    const svc = service(booking, inspection);

    const claim = await svc.approveDamageClaim(user, 'insp1');

    expect(claim.status).toBe('waived');
    expect(claim.customerPayable).toBe(0);
    expect(claim.waiverApplied).toMatchObject({ absorbed: 2500, remainingCoverage: 12500 });
    expect(booking.pricingSnapshot.total).toBe(1180);
    expect(booking.paymentSummary.balance).toBe(0);
    expect(booking.damageWaiver.usedCoverage).toBe(2500);
    expect(booking.damageWaiver.remainingCoverage).toBe(12500);
    expect(svc.events.publish).toHaveBeenCalledWith(
      'booking.damage.waived',
      'comp1',
      expect.objectContaining({ amount: 2500, waivedAmount: 2500, payableAmount: 0 }),
    );
  });

  it('caps waiver coverage at the remaining limit and bills only the excess', async () => {
    const inspection: any = {
      _id: 'insp2',
      companyId: 'comp1',
      branchId: 'br1',
      bookingId: 'b1',
      damageClaim: { status: 'proposed', amount: 500, proposedBy: 'staff0' },
      save: jest.fn().mockResolvedValue(undefined),
      markModified: jest.fn(),
    };
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      branchId: 'br1',
      bookingNumber: 'BK-1',
      customerId: 'c1',
      driverId: 'd1',
      vehicleId: 'v1',
      pricingSnapshot: { subtotal: 1000, discount: 0, tax: 180, total: 1180, lineItems: [] },
      paymentSummary: { paid: 1180, balance: 0 },
      damageWaiver: {
        tier: 'basic',
        acceptedAt: new Date(),
        coverageLimit: 1000,
        usedCoverage: 800,
        fee: 500,
      },
      save: jest.fn().mockResolvedValue(undefined),
    };
    const svc = service(booking, inspection);

    const claim = await svc.approveDamageClaim(user, 'insp2');

    expect(claim.status).toBe('billed');
    expect(claim.waiverApplied).toMatchObject({ absorbed: 200, remainingCoverage: 0 });
    expect(claim.customerPayable).toBe(300);
    expect(booking.pricingSnapshot.total).toBe(1480);
    expect(booking.damageCharges.amount).toBe(300);
    expect(booking.damageWaiver.usedCoverage).toBe(1000);
    expect(booking.damageWaiver.remainingCoverage).toBe(0);
  });
});
