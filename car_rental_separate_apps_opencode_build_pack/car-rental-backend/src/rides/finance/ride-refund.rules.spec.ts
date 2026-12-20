import { BadRequestException } from '@nestjs/common';
import {
  RIDE_DEV_REFUND_DISCLOSURE,
  allocateRefundReversalAmountPaise,
  buildRideRefundSnapshot,
  deterministicRideRefundId,
} from './ride-refund.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z');

describe('ride refund snapshot rules (Phase 3.5)', () => {
  it('builds deterministic full/partial/no-refund snapshots with dev provider disclosure and payment status', () => {
    const full = buildRideRefundSnapshot({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      kind: 'cancellation',
      paymentMode: 'online',
      paymentStatusBefore: 'paid',
      amountPaidPaise: 10000,
      refundDuePaise: 10000,
      feePaise: 0,
      reasonCode: 'free_window',
      actorId: 'cust_1',
      now: NOW,
      reversalEntryIds: ['rev_1'],
    });
    expect(full).toMatchObject({
      refundId: expect.stringMatching(/^rfd_[a-f0-9]{24}$/),
      kind: 'cancellation',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      amountPaise: 10000,
      feePaise: 0,
      paymentMode: 'online',
      paymentStatusBefore: 'paid',
      paymentStatusAfter: 'refunded',
      status: 'provider_refund_pending',
      providerRefund: {
        required: true,
        status: 'pending_provider',
        provider: 'rides-dev-gateway',
        live: false,
        devMode: true,
        disclosure: RIDE_DEV_REFUND_DISCLOSURE,
      },
      reversalEntryIds: ['rev_1'],
      partial: false,
      processedAt: NOW.toISOString(),
    });
    expect(
      full.refundId,
    ).toBe(
      deterministicRideRefundId({
        companyId: 'comp_a',
        rideId: 'rd_1',
        kind: 'cancellation',
        reference: 'free_window',
        refundDuePaise: 10000,
      }),
    );

    const partial = buildRideRefundSnapshot({
      companyId: 'comp_a',
      rideId: 'rd_1',
      kind: 'dispute',
      paymentMode: 'company_qr',
      paymentStatusBefore: 'paid',
      amountPaidPaise: 10000,
      refundDuePaise: 4000,
      feePaise: 0,
      now: NOW,
      partial: true,
    });
    expect(partial).toMatchObject({
      paymentStatusAfter: 'partially_refunded',
      status: 'provider_refund_pending',
      partial: true,
    });

    const cash = buildRideRefundSnapshot({
      companyId: 'comp_a',
      rideId: 'rd_1',
      kind: 'cancellation',
      paymentMode: 'cash',
      paymentStatusBefore: 'paid',
      amountPaidPaise: 10000,
      refundDuePaise: 5000,
      feePaise: 500,
      chargeBreakdown: { chargedPaise: 500 },
      now: NOW,
    });
    expect(cash).toMatchObject({
      status: 'manual_refund_due',
      paymentStatusAfter: 'partially_refunded',
      chargeBreakdown: { chargedPaise: 500 },
    });
    expect(cash.providerRefund).toBeUndefined();

    const none = buildRideRefundSnapshot({
      companyId: 'comp_a',
      rideId: 'rd_1',
      kind: 'cancellation',
      paymentMode: 'online',
      paymentStatusBefore: 'pending',
      amountPaidPaise: 0,
      refundDuePaise: 0,
      feePaise: 0,
      now: NOW,
    });
    expect(none).toMatchObject({
      amountPaise: 0,
      status: 'no_refund_due',
      paymentStatusAfter: 'pending',
    });
    expect(none.providerRefund).toBeUndefined();

    expect(() => buildRideRefundSnapshot(null as any)).toThrow(BadRequestException);
    expect(() =>
      buildRideRefundSnapshot({
        companyId: '',
        rideId: 'rd_1',
        kind: 'cancellation',
        refundDuePaise: 0,
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      buildRideRefundSnapshot({
        companyId: 'comp_a',
        rideId: 'rd_1',
        kind: 'cancellation',
        refundDuePaise: 1.5,
      }),
    ).toThrow(BadRequestException);
  });

  it('allocates partial reversal amounts proportionally with half-up integer paise', () => {
    expect(allocateRefundReversalAmountPaise({ originalAmountPaise: 7100, refundPaise: 10000, totalChargePaise: 10000 })).toBe(7100);
    expect(allocateRefundReversalAmountPaise({ originalAmountPaise: -1065, refundPaise: 10000, totalChargePaise: 10000 })).toBe(1065);
    expect(allocateRefundReversalAmountPaise({ originalAmountPaise: 7100, refundPaise: 9500, totalChargePaise: 10000 })).toBe(6745);
    expect(allocateRefundReversalAmountPaise({ originalAmountPaise: 1065, refundPaise: 3700, totalChargePaise: 7400 })).toBe(533);
    expect(allocateRefundReversalAmountPaise({ originalAmountPaise: 1065, refundPaise: 1, totalChargePaise: 10000 })).toBe(0);
    expect(allocateRefundReversalAmountPaise({ originalAmountPaise: 0, refundPaise: 100, totalChargePaise: 1000 })).toBe(0);
    expect(allocateRefundReversalAmountPaise({ originalAmountPaise: 7100, refundPaise: 0, totalChargePaise: 10000 })).toBe(0);
    // Unknown total falls back to full reversal.
    expect(allocateRefundReversalAmountPaise({ originalAmountPaise: 7100, refundPaise: 100, totalChargePaise: 0 })).toBe(7100);
  });
});
