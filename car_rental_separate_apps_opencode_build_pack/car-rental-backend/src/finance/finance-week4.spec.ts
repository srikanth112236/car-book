import { BadRequestException } from '@nestjs/common';
import { FinanceService } from './finance.service';

function finance(overrides: Record<string, any>) {
  const svc: any = Object.create(FinanceService.prototype);
  Object.assign(svc, overrides);
  return svc;
}

describe('Week 4 finance fixes', () => {
  it('stores the gross subtotal on a tax-inclusive invoice (no double discount)', async () => {
    const updateOne = jest.fn().mockResolvedValue({ modifiedCount: 1 });
    const svc = finance({
      invoices: {
        findOne: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            _id: 'inv1',
            total: 900,
            subtotal: 900,
            discount: 100,
            tax: 137,
            isInterstate: false,
            lineItems: [{ label: 'Base', amount: 1000 }, { label: 'Old damage', kind: 'damage', amount: 50 }],
          }),
        }),
        updateOne,
      },
    });
    const booking = {
      _id: 'b1',
      companyId: 'comp1',
      branchId: 'br1',
      paymentSummary: { paid: 0 },
      depositAmount: 0,
      pricingSnapshot: {
        subtotal: 1000,
        discount: 100,
        tax: 137,
        total: 1037,
        taxInclusive: true,
        damageTotal: 100,
        lineItems: [
          { label: 'Base', amount: 1000 },
          { label: 'Damage', kind: 'damage', amount: 100 },
        ],
      },
    };
    await svc.syncInvoiceForBooking(booking);
    const set = updateOne.mock.calls[0][1].$set;
    expect(set.subtotal).toBe(1000);
    expect(set.discount).toBe(100);
    expect(set.taxableValue).toBe(900);
    expect(set.total).toBe(1037);
    expect(set.damageTotal).toBe(100);
    expect(set.lineItems.filter((l: any) => l.kind === 'damage')).toHaveLength(1);
  });

  it('rejects coupon redemption when the atomic usage guard fails', async () => {
    const svc = finance({
      discounts: { updateOne: jest.fn().mockResolvedValue({ matchedCount: 0 }) },
    });
    await expect(svc.markCouponUsed('comp1', 'SAVE10', 'c1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('increments usage once when the atomic guard succeeds', async () => {
    const updateOne = jest.fn().mockResolvedValue({ matchedCount: 1 });
    const svc = finance({ discounts: { updateOne } });
    await expect(svc.markCouponUsed('comp1', 'save10', 'c1')).resolves.toBeUndefined();
    expect(updateOne.mock.calls[0][1].$inc.usedCount).toBe(1);
    expect(updateOne.mock.calls[0][0].code).toBe('SAVE10');
  });
});
