import { createInMemoryModel } from '../rides/ride-test.models';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RidePassEntitlementService } from './ride-pass-entitlement.service';
import { RidePassService } from './ride-pass.service';
import { addRidePassOneMonthIst } from './ride-pass.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z'); // 12:30 IST Dec 21
const NEXT_MONTH = new Date('2027-01-01T00:00:00.000+05:30'); // IST Jan 1

const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' } as any;
const OTHER_CUSTOMER = { companyId: 'comp_a', customerId: 'cust_2', userId: 'user_2' } as any;

const DEV_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_PASS_ENABLED: 'true',
  RIDES_GATEWAY_PROVIDER: 'dev',
};

function setup() {
  const passes = createInMemoryModel({
    name: 'customer_passes',
    unique: [
      { name: 'ux_customer_passes_pass_id', fields: ['passId'] },
      {
        name: 'ux_customer_passes_active_customer',
        fields: ['companyId', 'customerId'],
        partialFilterExpression: { isActive: true },
      },
    ],
  });
  const usages = createInMemoryModel({
    name: 'customer_pass_usages',
    unique: [
      { name: 'ux_customer_pass_usages_usage_id', fields: ['usageId'] },
      {
        name: 'ux_customer_pass_usages_company_customer_month',
        fields: ['companyId', 'customerId', 'istMonthKey'],
      },
    ],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const gateway = new RidesPaymentProviderService();
  const entitlements = new RidePassEntitlementService(passes.model, usages.model, audit as any);
  const service = new RidePassService(
    passes.model,
    entitlements,
    gateway,
    audit as any,
  );
  return { passes, usages, audit, gateway, entitlements, service };
}

async function errorOf(promise: Promise<any>): Promise<{ status: number; body: Record<string, any>; instance: any }> {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? (error.getResponse() as any) : error,
      instance: error,
    };
  }
  throw new Error('Expected promise to reject');
}

describe('RidePassService (Phase 6.1)', () => {
  it('returns honest no-pass status, creates a gateway order on subscribe, and activates only on verified payment', async () => {
    const h = setup();
    const none = await h.service.getStatus(CUSTOMER, { now: NOW, env: DEV_ENV });
    expect(none).toMatchObject({
      active: false,
      status: 'none',
      pricePaise: 9900,
      feeWaivedRidesUsed: 0,
      feeWaivedRidesLimit: 40,
      freeCancellationsUsed: 0,
      freeCancellationsLimit: 2,
      planId: 'wheelhouse_pass_monthly',
      autoRenew: false,
    });
    expect(none.pendingPayment).toBeUndefined();
    expect(none.latestReceipt).toBeUndefined();
    expect(none.entitlements).toMatchObject({
      istMonthKey: '2026-12',
      istMonthStart: '2026-11-30T18:30:00.000Z',
      istMonthEnd: '2026-12-31T18:30:00.000Z',
      usage: { feeWaivedRidesUsed: 0, freeCancellationsUsed: 0 },
      limits: {
        feeWaivedRidesPerMonth: 40,
        freeCancellationsPerMonth: 2,
        rentalCouponsPerMonth: 1,
        deliveryInsuranceClaimsPerMonth: 1,
      },
      benefits: {
        feeWaivedRides: { used: 0, limit: 40, remaining: 40, eligible: false },
        rentalCoupon: {
          discountPaise: 10000,
          minBookingPaise: 150000,
          eligible: false,
        },
        deliveryInsurance: { coverPaise: 200000, eligible: false },
        surgeCap: { bps: 12000, active: false },
      },
    });

    const subscribed = await h.service.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: DEV_ENV });
    expect(subscribed).toMatchObject({
      active: false,
      status: 'none',
      pricePaise: 9900,
      autoRenew: true,
      pendingPayment: {
        paymentId: expect.stringMatching(/^rpp_[a-f0-9]{20}$/),
        passId: expect.stringMatching(/^ps_/),
        planId: 'wheelhouse_pass_monthly',
        provider: 'rides-dev-gateway',
        providerOrderId: expect.stringMatching(/^dev_order_/),
        amountPaise: 9900,
        currency: 'INR',
        status: 'pending',
        renewal: false,
        live: false,
        devMode: true,
      },
    });
    expect(subscribed.periodStart).toBe('2026-12-21T07:00:00.000Z');
    expect(subscribed.periodEnd).toBe(addRidePassOneMonthIst(NOW).toISOString());
    expect(h.passes.rows).toHaveLength(1);
    const pendingRow = h.passes.rows[0];
    expect(pendingRow).toMatchObject({
      companyId: 'comp_a',
      customerId: 'cust_1',
      status: 'pending_payment',
      isActive: false,
      pricePaise: 9900,
      autoRenew: true,
      receipts: [],
    });
    expect(pendingRow.order).toMatchObject({
      status: 'pending',
      provider: 'rides-dev-gateway',
      amountPaise: 9900,
      renewal: false,
    });
    expect(subscribed.pendingPayment.checkout).toBeUndefined();

    // Replay subscribe (new key, same customer) returns existing pending order, no duplicate order/doc.
    const replaySubscribe = await h.service.subscribe(CUSTOMER, {}, { now: NOW, env: DEV_ENV });
    expect(replaySubscribe.pendingPayment.paymentId).toBe(subscribed.pendingPayment.paymentId);
    expect(replaySubscribe.pendingPayment.providerOrderId).toBe(
      subscribed.pendingPayment.providerOrderId,
    );
    expect(h.passes.rows).toHaveLength(1);

    // A wrong amount fails closed and leaves the pass pending.
    const mismatch = await errorOf(
      h.service.confirmPassPayment({
        passId: pendingRow.passId,
        providerOrderId: pendingRow.order.providerOrderId,
        providerPaymentId: 'pay_wrong',
        amountPaise: 100,
        now: NOW,
        env: DEV_ENV,
      }),
    );
    expect(mismatch.status).toBe(422);
    expect(mismatch.body).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'PASS_AMOUNT_MISMATCH',
      expectedAmountPaise: 9900,
      receivedAmountPaise: 100,
    });
    expect(h.passes.rows[0]).toMatchObject({ status: 'pending_payment', isActive: false });

    // Verified payment webhook activates the pass and writes one receipt.
    const activated = await h.service.confirmPassPayment({
      passId: pendingRow.passId,
      providerOrderId: pendingRow.order.providerOrderId,
      providerPaymentId: 'pay_pass_1',
      amountPaise: 9900,
      currency: 'INR',
      eventId: 'evt_pass_1',
      actorId: 'payment_webhook',
      now: NOW,
      env: DEV_ENV,
    });
    expect(activated).toMatchObject({
      status: 'processed',
      passId: pendingRow.passId,
      companyId: 'comp_a',
      customerId: 'cust_1',
      result: {
        replayed: false,
        active: true,
        status: 'active',
        autoRenew: true,
        periodStart: '2026-12-21T07:00:00.000Z',
        periodEnd: addRidePassOneMonthIst(NOW).toISOString(),
        receiptId: expect.stringMatching(/^prcpt_[a-f0-9]{20}$/),
        renewal: false,
      },
    });
    const activeRow = h.passes.rows[0];
    expect(activeRow).toMatchObject({
      status: 'active',
      isActive: true,
      autoRenew: true,
      providerPaymentId: 'pay_pass_1',
      paymentReference: 'pay_pass_1',
      receipts: [expect.objectContaining({ status: 'paid', amountPaise: 9900, tipPaise: 0 })],
    });
    expect(activeRow.order).toMatchObject({ status: 'paid', receiptId: activated.result.receiptId });

    const status = await h.service.getStatus(CUSTOMER, { now: NOW, env: DEV_ENV });
    expect(status).toMatchObject({
      active: true,
      status: 'active',
      pricePaise: 9900,
      periodStart: '2026-12-21T07:00:00.000Z',
      periodEnd: addRidePassOneMonthIst(NOW).toISOString(),
      autoRenew: true,
      planId: 'wheelhouse_pass_monthly',
      latestReceipt: {
        receiptId: activated.result.receiptId,
        kind: 'pass',
        planId: 'wheelhouse_pass_monthly',
        amountPaise: 9900,
        currency: 'INR',
        status: 'paid',
        paymentReference: 'pay_pass_1',
        provider: 'rides-dev-gateway',
        live: false,
        devMode: true,
        tipPaise: 0,
      },
      entitlements: {
        active: true,
        status: 'active',
        benefits: {
          feeWaivedRides: { used: 0, limit: 40, remaining: 40, eligible: true },
          freeCancellations: { used: 0, limit: 2, remaining: 2, eligible: true },
        },
      },
    });
    expect(status.pendingPayment).toBeUndefined();

    // Duplicate capture for the same paid order is a replay (no duplicate receipt/audit).
    const auditCallsBefore = h.audit.write.mock.calls.filter(
      (call: any[]) => call[0]?.action === 'rides.pass.activated',
    ).length;
    const replayConfirm = await h.service.confirmPassPayment({
      passId: pendingRow.passId,
      providerOrderId: pendingRow.order.providerOrderId,
      providerPaymentId: 'pay_pass_1',
      amountPaise: 9900,
      eventId: 'evt_pass_1_dup',
      now: NOW,
      env: DEV_ENV,
    });
    expect(replayConfirm).toMatchObject({
      status: 'replayed',
      reason: 'PASS_PAYMENT_ALREADY_CONFIRMED',
      result: { replayed: true, active: true },
    });
    expect(h.passes.rows[0].receipts).toHaveLength(1);
    expect(
      h.audit.write.mock.calls.filter((call: any[]) => call[0]?.action === 'rides.pass.activated'),
    ).toHaveLength(auditCallsBefore);

    const receipts = await h.service.listReceipts(CUSTOMER, { now: NOW, env: DEV_ENV });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ receiptId: activated.result.receiptId, status: 'paid' });
    // Another customer sees none of this customer's pass/receipt.
    expect(await h.service.listReceipts(OTHER_CUSTOMER, { now: NOW, env: DEV_ENV })).toEqual([]);
    expect(await h.service.getStatus(OTHER_CUSTOMER, { now: NOW, env: DEV_ENV })).toMatchObject({
      active: false,
      status: 'none',
    });
  });

  it('renews an active pass from current periodEnd with a new gateway order and receipt, using current plan config', async () => {
    const h = setup();
    await h.service.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: DEV_ENV });
    const passId = h.passes.rows[0].passId;
    await h.service.confirmPassPayment({
      passId,
      providerOrderId: h.passes.rows[0].order.providerOrderId,
      providerPaymentId: 'pay_1',
      amountPaise: 9900,
      now: NOW,
      env: DEV_ENV,
    });
    const firstEnd = new Date(addRidePassOneMonthIst(NOW).toISOString());

    // Renewal with custom plan price env override.
    const renewalEnv = { ...DEV_ENV, RIDE_PASS_PRICE_PAISE: '12900' };
    const renewal = await h.service.subscribe(
      CUSTOMER,
      { autoRenew: true },
      { now: new Date(NOW.getTime() + 3600_000), env: renewalEnv },
    );
    expect(renewal).toMatchObject({
      active: true,
      status: 'active',
      autoRenew: true,
      periodStart: '2026-12-21T07:00:00.000Z',
      periodEnd: firstEnd.toISOString(),
      pendingPayment: {
        passId,
        planId: 'wheelhouse_pass_monthly',
        amountPaise: 12900,
        status: 'pending',
        renewal: true,
        periodStart: firstEnd.toISOString(),
        periodEnd: addRidePassOneMonthIst(firstEnd).toISOString(),
      },
    });
    const pendingRenewalOrder = h.passes.rows[0].order;
    expect(pendingRenewalOrder).toMatchObject({ status: 'pending', renewal: true, amountPaise: 12900 });

    // Duplicate subscribe while renewal order pending returns same order.
    const dup = await h.service.subscribe(CUSTOMER, {}, { now: NOW, env: DEV_ENV });
    expect(dup.pendingPayment.providerOrderId).toBe(pendingRenewalOrder.providerOrderId);

    const renewed = await h.service.confirmPassPayment({
      passId,
      providerOrderId: pendingRenewalOrder.providerOrderId,
      providerPaymentId: 'pay_renew_1',
      amountPaise: 12900,
      now: new Date(NOW.getTime() + 7200_000),
      env: renewalEnv,
    });
    expect(renewed).toMatchObject({
      status: 'processed',
      result: {
        replayed: false,
        renewal: true,
        periodStart: '2026-12-21T07:00:00.000Z',
        periodEnd: addRidePassOneMonthIst(firstEnd).toISOString(),
      },
    });
    const row = h.passes.rows[0];
    expect(row).toMatchObject({
      status: 'active',
      isActive: true,
      autoRenew: true,
      pricePaise: 9900, // initial purchase price locked on the row
    });
    expect(new Date(row.periodEnd).toISOString()).toBe(
      addRidePassOneMonthIst(firstEnd).toISOString(),
    );
    expect(row.receipts).toHaveLength(2);
    expect(row.receipts[1]).toMatchObject({
      planId: 'wheelhouse_pass_monthly',
      amountPaise: 12900,
      status: 'paid',
      periodStart: firstEnd.toISOString(),
      periodEnd: addRidePassOneMonthIst(firstEnd).toISOString(),
      paymentReference: 'pay_renew_1',
    });
    expect(h.passes.rows).toHaveLength(1);
    const receipts = await h.service.listReceipts(CUSTOMER, {
      now: new Date(NOW.getTime() + 7200_000),
      env: renewalEnv,
    });
    expect(receipts).toHaveLength(2);
    expect(receipts[0].amountPaise).toBe(12900);
    expect(receipts[1].amountPaise).toBe(9900);
  });

  it('handles failed purchase/renewal payments without fabricating entitlement', async () => {
    const h = setup();
    await h.service.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: DEV_ENV });
    const passId = h.passes.rows[0].passId;
    const failed = await h.service.recordPassPaymentFailure({
      passId,
      providerOrderId: h.passes.rows[0].order.providerOrderId,
      reason: 'payment_failed',
      now: NOW,
      env: DEV_ENV,
    });
    expect(failed).toMatchObject({
      status: 'processed',
      result: { orderStatus: 'failed', activePassUnchanged: false, status: 'payment_failed' },
    });
    expect(h.passes.rows[0]).toMatchObject({ status: 'payment_failed', isActive: false });
    const status = await h.service.getStatus(CUSTOMER, { now: NOW, env: DEV_ENV });
    expect(status).toMatchObject({ active: false, status: 'none' });
    expect(status.pendingPayment).toBeUndefined();

    // Retry purchase creates a fresh pending pass row.
    const retry = await h.service.subscribe(
      CUSTOMER,
      {},
      { now: new Date(NOW.getTime() + 1000), env: DEV_ENV },
    );
    expect(retry.pendingPayment.passId).not.toBe(passId);
    const activeId = retry.pendingPayment.passId;
    const activeRow = h.passes.rows.find((row: any) => row.passId === activeId)!;
    await h.service.confirmPassPayment({
      passId: activeId,
      providerOrderId: activeRow.order.providerOrderId,
      providerPaymentId: 'pay_ok',
      amountPaise: 9900,
      now: NOW,
      env: DEV_ENV,
    });
    // A failed renewal payment must not revoke the active pass.
    const renewal = await h.service.subscribe(CUSTOMER, {}, { now: NOW, env: DEV_ENV });
    const renewalOrder = h.passes.rows.find((row: any) => row.passId === activeId)!.order;
    expect(renewal.pendingPayment.renewal).toBe(true);
    const renewalFailure = await h.service.recordPassPaymentFailure({
      passId: activeId,
      providerOrderId: renewalOrder.providerOrderId,
      reason: 'renewal_failed',
      now: NOW,
      env: DEV_ENV,
    });
    expect(renewalFailure).toMatchObject({
      status: 'processed',
      result: { orderStatus: 'failed', activePassUnchanged: true, status: 'active' },
    });
    expect(await h.service.getStatus(CUSTOMER, { now: NOW, env: DEV_ENV })).toMatchObject({
      active: true,
      status: 'active',
      latestReceipt: { status: 'paid', amountPaise: 9900 },
    });
    // Captured webhook for a failed renewal order can still be accepted if it arrives later.
    const lateCapture = await h.service.confirmPassPayment({
      passId: activeId,
      providerOrderId: renewalOrder.providerOrderId,
      providerPaymentId: 'pay_renew_late',
      amountPaise: 9900,
      now: NOW,
      env: DEV_ENV,
    });
    expect(lateCapture).toMatchObject({ status: 'processed', result: { renewal: true } });
  });

  it('cancels auto-renew at period end, keeps entitlement until periodEnd, then expires honestly', async () => {
    const h = setup();
    // No active pass -> 422.
    const noPass = await errorOf(h.service.cancel(CUSTOMER, { now: NOW, env: DEV_ENV }));
    expect(noPass.status).toBe(422);
    expect(noPass.body).toMatchObject({ code: 'RIDE_PASS_NOT_ACTIVE' });

    await h.service.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: DEV_ENV });
    const passId = h.passes.rows[0].passId;
    await h.service.confirmPassPayment({
      passId,
      providerOrderId: h.passes.rows[0].order.providerOrderId,
      providerPaymentId: 'pay_cancel_1',
      amountPaise: 9900,
      now: NOW,
      env: DEV_ENV,
    });
    const cancelled = await h.service.cancel(CUSTOMER, { now: NOW, env: DEV_ENV });
    expect(cancelled).toMatchObject({
      active: true,
      status: 'cancelled_at_period_end',
      autoRenew: false,
      cancelledAt: NOW.toISOString(),
      periodEnd: addRidePassOneMonthIst(NOW).toISOString(),
    });
    expect(h.passes.rows[0]).toMatchObject({
      status: 'cancelled_at_period_end',
      isActive: true,
      autoRenew: false,
      cancelledAt: NOW,
    });
    // Replay cancel is idempotent.
    expect(await h.service.cancel(CUSTOMER, { now: NOW, env: DEV_ENV })).toMatchObject({
      status: 'cancelled_at_period_end',
      autoRenew: false,
    });
    // Still entitled before periodEnd (usage allowed).
    const stillAllowed = await h.entitlements.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_before_end',
      now: NOW,
      env: DEV_ENV,
    });
    expect(stillAllowed.allowed).toBe(true);

    // After periodEnd: status expired, inactive, no silent renewal charge.
    const afterEnd = new Date(addRidePassOneMonthIst(NOW).getTime() + 1000);
    const expired = await h.service.getStatus(CUSTOMER, { now: afterEnd, env: DEV_ENV });
    expect(expired).toMatchObject({
      active: false,
      status: 'expired',
      autoRenew: false,
      latestReceipt: { status: 'paid' },
    });
    expect(expired.pendingPayment).toBeUndefined();
    expect(h.passes.rows[0]).toMatchObject({ status: 'expired', isActive: false });
    const afterExpiryUse = await h.entitlements.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_after_end',
      now: afterEnd,
      env: DEV_ENV,
    });
    expect(afterExpiryUse).toMatchObject({ allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE' });
  });

  it('cancels a pending renewal order locally on cancel-auto-renew and re-purchase after expiry starts a new pass', async () => {
    const h = setup();
    await h.service.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: DEV_ENV });
    const firstPassId = h.passes.rows[0].passId;
    await h.service.confirmPassPayment({
      passId: firstPassId,
      providerOrderId: h.passes.rows[0].order.providerOrderId,
      providerPaymentId: 'pay_1',
      amountPaise: 9900,
      now: NOW,
      env: DEV_ENV,
    });
    await h.service.subscribe(CUSTOMER, {}, { now: NOW, env: DEV_ENV });
    const renewalOrder = h.passes.rows[0].order;
    expect(renewalOrder.status).toBe('pending');
    const cancelled = await h.service.cancel(CUSTOMER, { now: NOW, env: DEV_ENV });
    expect(cancelled.status).toBe('cancelled_at_period_end');
    expect(h.passes.rows[0].order).toMatchObject({ status: 'cancelled' });
    expect(cancelled.pendingPayment).toBeUndefined();
    // Captured webhook for the locally cancelled renewal order is ignored (no renewal).
    const ignored = await h.service.confirmPassPayment({
      passId: firstPassId,
      providerOrderId: renewalOrder.providerOrderId,
      providerPaymentId: 'pay_late_renewal',
      amountPaise: 9900,
      now: NOW,
      env: DEV_ENV,
    });
    expect(ignored).toMatchObject({
      status: 'ignored',
      reason: 'PASS_ORDER_CANCELLED',
    });
    expect(h.passes.rows[0].receipts).toHaveLength(1);

    // After expiry a new purchase creates a second pass row (old row retained as expired).
    const afterEnd = new Date(addRidePassOneMonthIst(NOW).getTime() + 1000);
    await h.service.getStatus(CUSTOMER, { now: afterEnd, env: DEV_ENV });
    const newPurchase = await h.service.subscribe(CUSTOMER, {}, { now: afterEnd, env: DEV_ENV });
    expect(newPurchase.pendingPayment.passId).not.toBe(firstPassId);
    expect(h.passes.rows).toHaveLength(2);
    expect(h.passes.rows[0]).toMatchObject({ status: 'expired', isActive: false });
    expect(h.passes.rows[1]).toMatchObject({
      status: 'pending_payment',
      isActive: false,
      periodStart: afterEnd,
    });
  });

  it('revokes entitlement and marks the latest receipt refunded on verified refund/chargeback webhook', async () => {
    const h = setup();
    await h.service.subscribe(CUSTOMER, { autoRenew: true }, { now: NOW, env: DEV_ENV });
    const passId = h.passes.rows[0].passId;
    await h.service.confirmPassPayment({
      passId,
      providerOrderId: h.passes.rows[0].order.providerOrderId,
      providerPaymentId: 'pay_refund_1',
      amountPaise: 9900,
      now: NOW,
      env: DEV_ENV,
    });
    const refunded = await h.service.recordPassPaymentRefund({
      passId,
      refundId: 'rfnd_1',
      amountPaise: 9900,
      providerStatus: 'processed',
      eventId: 'evt_refund_1',
      now: NOW,
      env: DEV_ENV,
    });
    expect(refunded).toMatchObject({
      status: 'processed',
      result: {
        passStatus: 'refunded',
        active: false,
        refundId: 'rfnd_1',
        refundedPaise: 9900,
        receiptStatus: 'refunded',
      },
    });
    const row = h.passes.rows[0];
    expect(row).toMatchObject({
      status: 'refunded',
      isActive: false,
      autoRenew: false,
      refundId: 'rfnd_1',
      refundedPaise: 9900,
      refundStatus: 'processed',
      receipts: [expect.objectContaining({ status: 'refunded', receiptId: expect.any(String) })],
    });
    const status = await h.service.getStatus(CUSTOMER, { now: NOW, env: DEV_ENV });
    expect(status).toMatchObject({
      active: false,
      status: 'none',
      autoRenew: false,
      latestReceipt: { status: 'refunded' },
    });
    const use = await h.entitlements.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_after_refund',
      now: NOW,
      env: DEV_ENV,
    });
    expect(use).toMatchObject({ allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE' });

    // Duplicate refund event is a replay; no state change.
    const replay = await h.service.recordPassPaymentRefund({
      passId,
      refundId: 'rfnd_1',
      now: NOW,
      env: DEV_ENV,
    });
    expect(replay).toMatchObject({ status: 'replayed', reason: 'PASS_ALREADY_REFUNDED' });

    // Active-pass unique slot is free: customer can buy a new pass after refund.
    const rebuy = await h.service.subscribe(
      CUSTOMER,
      {},
      { now: new Date(NOW.getTime() + 1000), env: DEV_ENV },
    );
    expect(rebuy.pendingPayment.passId).not.toBe(passId);
    expect(h.passes.rows).toHaveLength(2);
  });

  it('requires rides + pass feature flags and fails closed when the gateway is not configured in production', async () => {
    const h = setup();
    const passFlagOff = await errorOf(
      h.service.subscribe(CUSTOMER, {}, {
        now: NOW,
        env: { ...DEV_ENV, RIDES_PASS_ENABLED: 'false' },
      }),
    );
    expect(passFlagOff.status).toBe(503);
    expect(passFlagOff.body).toMatchObject({
      code: 'RIDES_DISABLED',
      flag: 'RIDES_PASS_ENABLED',
    });
    const ridesFlagOff = await errorOf(
      h.service.subscribe(CUSTOMER, {}, {
        now: NOW,
        env: { ...DEV_ENV, RIDES_ENABLED: 'false' },
      }),
    );
    expect(ridesFlagOff.body).toMatchObject({ code: 'RIDES_DISABLED', flag: 'RIDES_ENABLED' });

    const prodNoGateway = await errorOf(
      h.service.subscribe(CUSTOMER, {}, {
        now: NOW,
        env: {
          NODE_ENV: 'production',
          RIDES_ENABLED: 'true',
          RIDES_PASS_ENABLED: 'true',
        },
      }),
    );
    expect(prodNoGateway.status).toBe(503);
    expect(prodNoGateway.body).toMatchObject({ code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE' });
    expect(h.passes.rows).toHaveLength(0);
  });

  it('creates Razorpay test-mode pass orders with server-priced amount and pass notes (gateway purchase/renew path)', async () => {
    const h = setup();
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      const body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: 'order_pass_rzp_1', amount: body.amount, currency: 'INR' }),
      };
    });
    const gateway = new RidesPaymentProviderService({ fetchImpl });
    const service = new RidePassService(
      h.passes.model,
      h.entitlements,
      gateway,
      h.audit as any,
    );
    const env: NodeJS.ProcessEnv = {
      ...DEV_ENV,
      RIDES_GATEWAY_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: 'rzp_test_pass123',
      RAZORPAY_KEY_SECRET: 'test_secret_abcdef',
      RAZORPAY_WEBHOOK_SECRET: 'test_webhook_abcdef',
    };
    const status = await service.subscribe(CUSTOMER, { autoRenew: false }, { now: NOW, env });
    expect(status).toMatchObject({
      active: false,
      status: 'none',
      autoRenew: false,
      pendingPayment: {
        provider: 'razorpay',
        providerOrderId: 'order_pass_rzp_1',
        amountPaise: 9900,
        currency: 'INR',
        status: 'pending',
        renewal: false,
        live: false,
        devMode: false,
        checkout: {
          provider: 'razorpay',
          keyId: 'rzp_test_pass123',
          orderId: 'order_pass_rzp_1',
          amountPaise: 9900,
          currency: 'INR',
        },
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/orders');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers.authorization).toMatch(/^Basic /);
    const body = JSON.parse(calls[0].init.body);
    expect(body).toMatchObject({ amount: 9900, currency: 'INR' });
    expect(body.notes).toMatchObject({
      kind: 'pass',
      companyId: 'comp_a',
      customerId: 'cust_1',
      planId: 'wheelhouse_pass_monthly',
    });
    expect(body.notes.passId).toBe(status.pendingPayment.passId);
    expect(String(body.receipt)).toMatch(/^pass_/);
  });

  it('exposes IST-month usage counters through the public status after consumption', async () => {
    const h = setup();
    await h.service.subscribe(CUSTOMER, {}, { now: NOW, env: DEV_ENV });
    const passId = h.passes.rows[0].passId;
    await h.service.confirmPassPayment({
      passId,
      providerOrderId: h.passes.rows[0].order.providerOrderId,
      providerPaymentId: 'pay_usage_1',
      amountPaise: 9900,
      now: NOW,
      env: DEV_ENV,
    });
    await h.entitlements.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_1',
      now: NOW,
      env: DEV_ENV,
    });
    await h.entitlements.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'free_cancellation',
      referenceId: 'cancel_1',
      now: NOW,
      env: DEV_ENV,
    });
    const status = await h.service.getStatus(CUSTOMER, { now: NOW, env: DEV_ENV });
    expect(status).toMatchObject({
      feeWaivedRidesUsed: 1,
      feeWaivedRidesLimit: 40,
      freeCancellationsUsed: 1,
      freeCancellationsLimit: 2,
      entitlements: {
        istMonthKey: '2026-12',
        benefits: {
          feeWaivedRides: { used: 1, limit: 40, remaining: 39, eligible: true },
          freeCancellations: { used: 1, limit: 2, remaining: 1, eligible: true },
        },
      },
    });
    // Month rollover resets public usage counters but keeps the active pass.
    const nextMonthStatus = await h.service.getStatus(CUSTOMER, { now: NEXT_MONTH, env: DEV_ENV });
    expect(nextMonthStatus).toMatchObject({
      active: true,
      feeWaivedRidesUsed: 0,
      freeCancellationsUsed: 0,
    });
    expect(nextMonthStatus.entitlements.istMonthKey).toBe('2027-01');
  });
});
