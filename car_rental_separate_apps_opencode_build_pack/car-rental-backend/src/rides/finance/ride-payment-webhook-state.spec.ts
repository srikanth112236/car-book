import { NotFoundException } from '@nestjs/common';
import { RideFinancialService } from './ride-financial.service';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RidePaymentService } from './ride-payment.service';
import { RidePaymentIntentService } from './ride-payment-intent.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');

function buildHarness(options: { notifications?: any } = {}) {
  const financials = createInMemoryModel({ name: 'ride_financials' });
  const counters = createInMemoryModel({ name: 'ride_daily_counters' });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const states = createInMemoryModel({ name: 'rider_compliance_states' });
  const entries = createInMemoryModel({ name: 'mobility_ledger_entries' });
  const intents = createInMemoryModel({
    name: 'ride_payment_intents',
    unique: [{ name: 'ux_ride_payment_intents_intent_id', fields: ['intentId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const financialService = new RideFinancialService(
    financials.model,
    counters.model,
    rides.model,
    assignments.model,
    availabilities.model,
    audit as any,
  );
  const ledgerService = new MobilityLedgerService(entries.model, states.model, audit as any);
  const intentService = new RidePaymentIntentService(intents.model);
  const paymentService = new RidePaymentService(
    rides.model,
    assignments.model,
    states.model,
    financialService,
    ledgerService,
    audit as any,
    intents.model,
    intentService,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    options.notifications as any,
  );
  return { paymentService, rides, intents, audit, financials, counters, assignments, availabilities };
}

function paidRide(rideId = 'ride_paid') {
  return {
    rideId,
    companyId: 'comp_a',
    customerId: 'cust_1',
    status: 'completed',
    paymentStatus: 'paid',
    paymentMode: 'online',
    amountDuePaise: 7400,
    amountPaidPaise: 7400,
    payment: {
      mode: 'online',
      status: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      order: { providerOrderId: `order_${rideId}` },
    },
    version: 5,
  };
}

function pendingRide(rideId = 'ride_pending') {
  return {
    rideId,
    companyId: 'comp_a',
    customerId: 'cust_1',
    status: 'payment_pending',
    paymentStatus: 'pending',
    amountDuePaise: 7400,
    amountPaidPaise: 0,
    payment: {
      mode: 'online',
      status: 'pending',
      amountDuePaise: 7400,
      order: { providerOrderId: `order_${rideId}` },
    },
    version: 4,
  };
}

describe('ride payment webhook state transitions (Phase 4.3)', () => {
  it('records gateway failures on pending rides without changing payment status, and ignores stale failures after capture', async () => {
    const h = buildHarness();
    await h.rides.model.create(pendingRide());
    const recorded = await h.paymentService.recordPaymentFailure({
      companyId: 'comp_a',
      rideId: 'ride_pending',
      providerOrderId: 'order_ride_pending',
      amountPaise: 7400,
      reason: 'insufficient_funds',
      now: NOW,
    });
    expect(recorded.status).toBe('recorded');
    const pending = h.rides.rows.find((row) => row.rideId === 'ride_pending');
    expect(pending.paymentStatus).toBe('pending');
    expect(pending.payment.lastFailure).toMatchObject({
      reason: 'insufficient_funds',
      amountPaise: 7400,
      source: 'webhook',
    });
    expect(pending.payment.failedAttempts).toBe(1);
    expect(pending.version).toBe(5);

    await h.rides.model.create(paidRide());
    const ignored = await h.paymentService.recordPaymentFailure({
      companyId: 'comp_a',
      rideId: 'ride_paid',
      providerOrderId: 'order_ride_paid',
      reason: 'late_failure',
      now: NOW,
    });
    expect(ignored.status).toBe('ignored');
    expect(ignored.reason).toBe('PAYMENT_ALREADY_PAID');
    const paid = h.rides.rows.find((row) => row.rideId === 'ride_paid');
    expect(paid.paymentStatus).toBe('paid');
    expect(paid.payment.lastFailure).toBeUndefined();
  });

  it('notifies the unified dispatcher when a payment failure is recorded', async () => {
    const notifications = { dispatchPaymentFailed: jest.fn(async () => ({})) };
    const h = buildHarness({ notifications });
    await h.rides.model.create(pendingRide());
    const recorded = await h.paymentService.recordPaymentFailure({
      companyId: 'comp_a',
      rideId: 'ride_pending',
      providerOrderId: 'order_ride_pending',
      amountPaise: 7400,
      reason: 'insufficient_funds',
      now: NOW,
      env: { NODE_ENV: 'test' } as NodeJS.ProcessEnv,
    });
    expect(recorded.status).toBe('recorded');
    expect(notifications.dispatchPaymentFailed).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'ride_pending',
        seq: 1,
        now: NOW,
        env: { NODE_ENV: 'test' },
      }),
    );
  });

  it('defers refunds that arrive before capture and records provider refunds once after capture', async () => {
    const h = buildHarness();
    await h.rides.model.create(pendingRide());
    const deferred = await h.paymentService.recordPaymentRefund({
      companyId: 'comp_a',
      rideId: 'ride_pending',
      refundId: 'rf_1',
      amountPaise: 7400,
      now: NOW,
    });
    expect(deferred).toMatchObject({ status: 'deferred', reason: 'PAYMENT_NOT_CAPTURED' });
    expect(h.rides.rows[0].payment.refund).toBeUndefined();

    await h.rides.model.create(paidRide());
    await h.intents.model.create({
      intentId: 'rpi_paid',
      paymentId: 'rpay_paid',
      companyId: 'comp_a',
      rideId: 'ride_paid',
      mode: 'online',
      phase: 'end_of_ride',
      status: 'paid',
      amountPaise: 7400,
      lockedAmountPaise: 7400,
      lockedAmountSource: 'ride_financial_snapshot',
      provider: 'razorpay',
      providerOrderId: 'order_ride_paid',
      providerState: 'created',
    });
    const partial = await h.paymentService.recordPaymentRefund({
      companyId: 'comp_a',
      rideId: 'ride_paid',
      refundId: 'rf_partial',
      amountPaise: 3000,
      providerPaymentId: 'pay_1',
      now: NOW,
    });
    expect(partial.status).toBe('recorded');
    let paid = h.rides.rows.find((row) => row.rideId === 'ride_paid');
    expect(paid.paymentStatus).toBe('paid');
    expect(paid.amountPaidPaise).toBe(7400);
    expect(paid.payment.refund).toMatchObject({
      refundId: 'rf_partial',
      amountPaise: 3000,
      refundedPaise: 3000,
      confirmedByWebhook: true,
    });
    expect(paid.payment.refundStatus).toBe('partially_refunded');
    expect(paid.payment.refundedPaise).toBe(3000);

    // Replay of the same refund id is recorded without double-counting.
    const replay = await h.paymentService.recordPaymentRefund({
      companyId: 'comp_a',
      rideId: 'ride_paid',
      refundId: 'rf_partial',
      amountPaise: 3000,
      now: NOW,
    });
    expect(replay.status).toBe('recorded');
    paid = h.rides.rows.find((row) => row.rideId === 'ride_paid');
    expect(paid.payment.refundedPaise).toBe(3000);

    const full = await h.paymentService.recordPaymentRefund({
      companyId: 'comp_a',
      rideId: 'ride_paid',
      refundId: 'rf_full',
      amountPaise: 7400,
      now: NOW,
    });
    expect(full.status).toBe('recorded');
    paid = h.rides.rows.find((row) => row.rideId === 'ride_paid');
    expect(paid.payment.refundedPaise).toBe(7400);
    expect(paid.payment.refundStatus).toBe('refunded');

    const intent = h.intents.rows.find((row) => row.intentId === 'rpi_paid');
    expect(intent).toMatchObject({
      status: 'paid',
      refundId: 'rf_full',
      refundedPaise: 7400,
      refundStatus: 'refunded',
    });
    expect(
      h.audit.write.mock.calls.filter((call: any[]) => call[0]?.action === 'rides.payment.refund_recorded').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('marks the matching payment intent failed on a failure webhook and throws RIDE_NOT_FOUND for unknown rides', async () => {
    const h = buildHarness();
    await h.rides.model.create(pendingRide());
    await h.intents.model.create({
      intentId: 'rpi_pending',
      paymentId: 'rpay_pending',
      companyId: 'comp_a',
      rideId: 'ride_pending',
      mode: 'online',
      phase: 'end_of_ride',
      status: 'pending',
      amountPaise: 7400,
      lockedAmountPaise: 7400,
      lockedAmountSource: 'ride_financial_snapshot',
      provider: 'razorpay',
      providerOrderId: 'order_ride_pending',
      providerState: 'created',
    });
    await h.paymentService.recordPaymentFailure({
      companyId: 'comp_a',
      rideId: 'ride_pending',
      providerOrderId: 'order_ride_pending',
      reason: 'card_declined',
      now: NOW,
    });
    expect(h.intents.rows[0]).toMatchObject({ status: 'failed', failureReason: 'card_declined' });

    await expect(
      h.paymentService.recordPaymentFailure({ companyId: 'comp_a', rideId: 'missing', now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.paymentService.recordPaymentRefund({
        companyId: 'comp_a',
        rideId: 'missing',
        refundId: 'rf_x',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
