import { BadRequestException } from '@nestjs/common';
import { BookingsService } from './bookings.service';

function serviceWith(discount: any, paidCouponUses = 0) {
  const svc: any = Object.create(BookingsService.prototype);
  svc.discounts = {
    findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(discount) }),
  };
  svc.payments = { countDocuments: jest.fn().mockResolvedValue(paidCouponUses) };
  return svc;
}

describe('server-authoritative discounts', () => {
  it('rejects a client-supplied discount without a coupon code', async () => {
    const svc = serviceWith(null);
    await expect(
      svc.createBooking({ companyId: 'comp_acme', sub: 'u1', permissions: [] } as any, {
        bookingType: 'self-drive',
        trip: {},
        discount: 5000,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a client-supplied discount on a quote without a coupon code', async () => {
    const svc = serviceWith(null);
    await expect(
      svc.createQuote({ companyId: 'comp_acme', sub: 'u1', permissions: [] } as any, {
        trip: {},
        vehicleCategory: 'Sedan',
        discount: 5000,
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('computes a percentage coupon server-side', async () => {
    const svc = serviceWith({
      _id: 'd1',
      code: 'SAVE10',
      kind: 'percentage',
      value: 10,
      active: true,
      perCustomerLimit: 1,
    });
    const result = await svc.resolveCouponDiscount('comp_acme', 'save10', 2000, {});
    expect(result.discount).toBe(200);
    expect(result.snapshot.code).toBe('SAVE10');
  });

  it('caps a coupon at maxDiscount and subtotal', async () => {
    const svc = serviceWith({
      _id: 'd1',
      code: 'BIG',
      kind: 'fixed',
      value: 9000,
      maxDiscount: 1500,
      active: true,
    });
    const result = await svc.resolveCouponDiscount('comp_acme', 'BIG', 2000, {});
    expect(result.discount).toBe(1500);
  });

  it('rejects an expired coupon', async () => {
    const svc = serviceWith({
      _id: 'd1',
      code: 'OLD',
      kind: 'fixed',
      value: 100,
      active: true,
      validTo: new Date(Date.now() - 60_000),
    });
    await expect(svc.resolveCouponDiscount('comp_acme', 'OLD', 1000, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('enforces the per-customer limit from paid payments', async () => {
    const svc = serviceWith(
      { _id: 'd1', code: 'ONCE', kind: 'fixed', value: 100, active: true, perCustomerLimit: 1 },
      1,
    );
    await expect(
      svc.resolveCouponDiscount('comp_acme', 'ONCE', 1000, { customerId: 'c1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
