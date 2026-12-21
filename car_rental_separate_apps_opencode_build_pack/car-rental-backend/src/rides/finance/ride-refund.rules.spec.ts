import { BadRequestException } from '@nestjs/common';
import {
  RIDE_DEV_REFUND_DISCLOSURE,
  allocateRefundReversalAmountPaise,
  applyRideProviderRefundResult,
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

  it('applies provider refund results idempotently without regressing processed snapshots (Phase 4.5)', () => {
    const pending = buildRideRefundSnapshot({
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
    });
    const processed = applyRideProviderRefundResult(pending, {
      status: 'processed',
      provider: 'razorpay',
      providerRefundId: 'rfnd_1',
      live: true,
      devMode: false,
      disclosure: 'Provider processed',
      now: new Date(NOW.getTime() + 1000),
    });
    expect(processed).toMatchObject({
      status: 'provider_refund_processed',
      providerRefund: {
        required: true,
        status: 'processed',
        provider: 'razorpay',
        providerRefundId: 'rfnd_1',
        live: true,
        devMode: false,
        disclosure: 'Provider processed',
        retryable: false,
        attempts: 1,
        processedAt: new Date(NOW.getTime() + 1000).toISOString(),
      },
    });
    expect(
      applyRideProviderRefundResult(processed, {
        status: 'failed',
        provider: 'razorpay',
        reasonCode: 'LATE_FAILURE',
        now: new Date(NOW.getTime() + 2000),
      }),
    ).toBe(processed);

    const failed = applyRideProviderRefundResult(pending, {
      status: 'failed',
      provider: 'razorpay',
      reasonCode: 'HTTP_502',
      now: new Date(NOW.getTime() + 2000),
    });
    expect(failed).toMatchObject({
      status: 'provider_refund_failed',
      providerRefund: {
        status: 'failed',
        retryable: true,
        reasonCode: 'HTTP_502',
        failedAt: new Date(NOW.getTime() + 2000).toISOString(),
        attempts: 1,
      },
    });
    const retried = applyRideProviderRefundResult(failed, {
      status: 'pending',
      provider: 'razorpay',
      providerRefundId: 'rfnd_retry',
      now: new Date(NOW.getTime() + 3000),
    });
    expect(retried).toMatchObject({
      status: 'provider_refund_pending',
      providerRefund: {
        status: 'pending_provider',
        providerRefundId: 'rfnd_retry',
        retryable: true,
        attempts: 2,
      },
    });

    const manual = buildRideRefundSnapshot({
      companyId: 'comp_a',
      rideId: 'rd_1',
      kind: 'cancellation',
      paymentMode: 'cash',
      paymentStatusBefore: 'paid',
      amountPaidPaise: 10000,
      refundDuePaise: 5000,
      feePaise: 500,
      now: NOW,
    });
    expect(
      applyRideProviderRefundResult(manual, { status: 'processed', provider: 'rides-dev-gateway' }),
    ).toBe(manual);
    expect(() => applyRideProviderRefundResult(null as any, { status: 'processed', provider: 'x' })).toThrow(
      BadRequestException,
    );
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
