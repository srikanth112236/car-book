import { toRidePaymentStatusDto } from './ride-payment.service';

describe('ride payment status cashback fields (Phase 7)', () => {
  it('omits cashback fields when none were applied', () => {
    const dto = toRidePaymentStatusDto(
      {
        rideId: 'rd_status_1',
        status: 'payment_pending',
        paymentMode: 'online',
        paymentStatus: 'pending',
        amountDuePaise: 7400,
        amountPaidPaise: 0,
        fareSnapshot: { totalChargePaise: 7400 },
      },
      undefined,
      { env: {} },
    );
    expect(dto.cashbackAppliedPaise).toBeUndefined();
    expect(dto.savingsLines).toBeUndefined();
    expect(dto).toMatchObject({
      fareBeforeDiscountPaise: 7400,
      totalPayablePaise: 7400,
    });
  });

  it('exposes applied cashback and savings lines from the ride snapshot', () => {
    const dto = toRidePaymentStatusDto(
      {
        rideId: 'rd_status_2',
        status: 'payment_pending',
        paymentMode: 'online',
        paymentStatus: 'pending',
        amountDuePaise: 6400,
        amountPaidPaise: 0,
        cashbackAppliedPaise: 1000,
        savingsLines: [
          {
            code: 'MONTHLY_CASHBACK',
            label: 'Monthly cashback installment (2026-12)',
            amountPaise: 1000,
          },
        ],
        fareSnapshot: { totalChargePaise: 7400 },
      },
      undefined,
      { env: {} },
    );
    expect(dto).toMatchObject({
      amountDuePaise: 6400,
      lockedFarePaise: 7400,
      fareBeforeDiscountPaise: 7400,
      totalPayablePaise: 6400,
      cashbackAppliedPaise: 1000,
      savingsLines: [
        expect.objectContaining({
          code: 'MONTHLY_CASHBACK',
          amountPaise: 1000,
        }),
      ],
    });
  });

  it('exposes v3 fare before discount, net payable, tax and platform fee', () => {
    const dto = toRidePaymentStatusDto(
      {
        rideId: 'rd_status_3',
        status: 'payment_pending',
        paymentMode: 'online',
        paymentStatus: 'pending',
        amountDuePaise: 6150,
        amountPaidPaise: 0,
        discountAppliedPaise: 750,
        discountRuleLabel: '5% off on rides 1, 3, 5',
        savingsLines: [
          { code: 'RIDE_DISCOUNT', label: 'Ride discount - 5% off on rides 1, 3, 5', amountPaise: 750 },
        ],
        fareSnapshot: {
          totalChargePaise: 6900,
          platformFeePaise: 300,
          platformFeeChargePaise: 300,
          taxPaise: 120,
        },
      },
      undefined,
      { env: {} },
    );
    expect(dto).toMatchObject({
      amountDuePaise: 6150,
      lockedFarePaise: 6900,
      fareBeforeDiscountPaise: 6900,
      totalPayablePaise: 6150,
      discountAppliedPaise: 750,
      discountRuleLabel: '5% off on rides 1, 3, 5',
      taxPaise: 120,
      platformFeePaise: 300,
    });
  });
});
