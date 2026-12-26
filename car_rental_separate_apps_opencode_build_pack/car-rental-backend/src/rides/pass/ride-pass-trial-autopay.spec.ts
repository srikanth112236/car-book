import { createInMemoryModel } from '../rides/ride-test.models';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RidePassEntitlementService } from './ride-pass-entitlement.service';
import { RidePassService } from './ride-pass.service';

const NOW = new Date('2026-12-21T07:00:00.000Z'); // 12:30 IST Dec 21
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' } as any;

const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_PASS_ENABLED: 'true',
  RIDES_PASS_AUTOPAY_ENABLED: 'true',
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
  const trials = createInMemoryModel({
    name: 'customer_pass_trials',
    unique: [
      { name: 'ux_customer_pass_trials_trial_id', fields: ['trialId'] },
      { name: 'ux_customer_pass_trials_customer', fields: ['companyId', 'customerId'] },
    ],
  });
  const autopays = createInMemoryModel({
    name: 'customer_pass_autopays',
    unique: [
      { name: 'ux_customer_pass_autopays_autopay_id', fields: ['autopayId'] },
      {
        name: 'ux_customer_pass_autopays_live_customer',
        fields: ['companyId', 'customerId'],
        partialFilterExpression: { isLive: true },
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
    trials.model,
    autopays.model,
  );
  return { passes, usages, trials, autopays, audit, gateway, entitlements, service };
}

async function errorOf(
  promise: Promise<any>,
): Promise<{ status: number; body: Record<string, any>; instance: any }> {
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

async function activateMonthlyPass(h: ReturnType<typeof setup>, now = NOW) {
  const subscribed = await h.service.subscribe(CUSTOMER, { autoRenew: true }, { now, env: ENV });
  const pending = subscribed.pendingPayment!;
  const confirmed = await h.service.confirmPassPayment({
    passId: pending.passId,
    paymentId: pending.paymentId,
    providerPaymentId: 'pay_pass_1',
    amountPaise: 9900,
    currency: 'INR',
    eventId: 'evt_pass_1',
    now,
    env: ENV,
  });
  expect(confirmed.status).toBe('processed');
  return { pending, confirmed };
}

describe('RidePassService P1.5 trial + UPI autopay', () => {
  it('claims the trial once, activates on verified payment, expires honestly and refuses a second claim', async () => {
    const h = setup();
    const before = await h.service.getStatus(CUSTOMER, { now: NOW, env: ENV });
    expect(before.trial).toMatchObject({
      eligible: true,
      claimed: false,
      active: false,
      status: 'eligible',
      trialDays: 7,
      pricePaise: 100,
    });
    expect(before.autopay).toMatchObject({ status: 'none', active: false, amountPaise: 9900 });
    expect(before.discountMath).toMatchObject({
      pass: { rateBps: 1000, perRideCapPaise: 5000, monthlyCapPaise: 50000 },
    });

    const claimed = await h.service.subscribe(CUSTOMER, { plan: 'trial' }, { now: NOW, env: ENV });
    expect(claimed).toMatchObject({
      active: false,
      status: 'none',
      trial: { claimed: true, active: false, status: 'pending_payment', eligible: false },
      pendingPayment: {
        amountPaise: 100,
        status: 'pending',
        planId: 'wheelhouse_pass_monthly',
      },
    });
    expect(claimed.trial?.periodEnd).toBe('2026-12-28T07:00:00.000Z');
    expect(h.passes.rows).toHaveLength(1);
    expect(h.trials.rows).toHaveLength(1);

    // Idempotent retry while pending returns the same pending order, no second row.
    const retried = await h.service.subscribe(CUSTOMER, { plan: 'trial' }, { now: NOW, env: ENV });
    expect(retried.pendingPayment?.passId).toBe(claimed.pendingPayment?.passId);
    expect(h.passes.rows).toHaveLength(1);
    expect(h.trials.rows).toHaveLength(1);

    const pending = claimed.pendingPayment!;
    const activated = await h.service.confirmPassPayment({
      passId: pending.passId,
      paymentId: pending.paymentId,
      providerPaymentId: 'pay_trial_1',
      amountPaise: 100,
      currency: 'INR',
      eventId: 'evt_trial_1',
      now: NOW,
      env: ENV,
    });
    expect(activated.status).toBe('processed');
    const status = await h.service.getStatus(CUSTOMER, { now: NOW, env: ENV });
    expect(status).toMatchObject({
      active: true,
      status: 'active',
      periodEnd: '2026-12-28T07:00:00.000Z',
      latestReceipt: { amountPaise: 100 },
      trial: {
        eligible: false,
        claimed: true,
        active: true,
        status: 'active',
        autoConvert: true,
      },
    });
    // Trial grants the same 40 fee waivers benefits as a paid month.
    expect(status.entitlements?.benefits?.feeWaivedRides).toMatchObject({
      limit: 40,
      remaining: 40,
      eligible: true,
    });
    // Claim retry while active is idempotent.
    const activeRetry = await h.service.subscribe(CUSTOMER, { plan: 'trial' }, { now: NOW, env: ENV });
    expect(activeRetry.active).toBe(true);

    // After the trial ends it expires honestly; a second trial can never be claimed.
    const later = new Date('2026-12-28T07:00:01.000Z');
    const expired = await h.service.getStatus(CUSTOMER, { now: later, env: ENV });
    expect(expired).toMatchObject({
      active: false,
      status: 'expired',
      trial: { claimed: true, active: false, status: 'expired', eligible: false },
    });
    const second = await errorOf(
      h.service.subscribe(CUSTOMER, { plan: 'trial' }, { now: later, env: ENV }),
    );
    expect(second.status).toBe(422);
    expect(second.body).toMatchObject({
      code: 'RIDE_PASS_TRIAL_NOT_ELIGIBLE',
      reasonCode: 'TRIAL_ALREADY_CLAIMED',
    });
  });

  it('blocks trials for customers with an active pass and supports a free (Rs 0) trial with no receipt', async () => {
    const h = setup();
    await activateMonthlyPass(h);
    const blocked = await errorOf(
      h.service.subscribe(CUSTOMER, { plan: 'trial' }, { now: NOW, env: ENV }),
    );
    expect(blocked.status).toBe(422);
    expect(blocked.body).toMatchObject({
      code: 'RIDE_PASS_TRIAL_NOT_ELIGIBLE',
      reasonCode: 'ACTIVE_PASS_EXISTS',
    });
    const status = await h.service.getStatus(CUSTOMER, { now: NOW, env: ENV });
    expect(status.trial).toMatchObject({
      eligible: false,
      claimed: false,
      status: 'eligible',
      reasonCode: 'ACTIVE_PASS_EXISTS',
    });

    const other = { companyId: 'comp_a', customerId: 'cust_free', userId: 'user_free' } as any;
    const freeEnv = { ...ENV, RIDE_PASS_TRIAL_PRICE_PAISE: '0' };
    const free = await h.service.subscribe(other, { plan: 'trial' }, { now: NOW, env: freeEnv });
    expect(free).toMatchObject({
      active: true,
      status: 'active',
      periodEnd: '2026-12-28T07:00:00.000Z',
      trial: { claimed: true, active: true, status: 'active', pricePaise: 0 },
    });
    expect(free.pendingPayment).toBeUndefined();
    expect(free.latestReceipt).toBeUndefined();
    expect(await h.service.listReceipts(other, { now: NOW, env: freeEnv })).toEqual([]);
  });

  it('keeps autopay pending until a verified webhook, then charges only via verified webhooks and converts a trial', async () => {
    const h = setup();
    const freeEnv = { ...ENV, RIDE_PASS_TRIAL_PRICE_PAISE: '0' };
    await h.service.subscribe(CUSTOMER, { plan: 'trial' }, { now: NOW, env: freeEnv });

    // Flag fail-closed without RIDES_PASS_AUTOPAY_ENABLED.
    const disabled = await errorOf(
      h.service.startAutopay(CUSTOMER, {
        now: NOW,
        env: { ...ENV, RIDES_PASS_AUTOPAY_ENABLED: 'false' },
      }),
    );
    expect(disabled.status).toBe(503);
    expect(disabled.body.flag).toBe('RIDES_PASS_AUTOPAY_ENABLED');

    const started = await h.service.startAutopay(CUSTOMER, { now: NOW, env: ENV });
    expect(started).toMatchObject({
      status: 'pending_authorization',
      active: false,
      live: true,
      amountPaise: 9900,
      maxCycles: 120,
      authorization: {
        provider: 'rides-dev-gateway',
        subscriptionId: expect.stringMatching(/^sub_dev_/),
      },
    });
    expect(started.providerSubscriptionId).toMatch(/^sub_dev_/);
    // Idempotent start returns the same pending mandate (single row).
    const again = await h.service.startAutopay(CUSTOMER, { now: NOW, env: ENV });
    expect(again.autopayId).toBe(started.autopayId);
    expect(h.autopays.rows).toHaveLength(1);
    // No activation and no charge happened locally.
    const passAfterStart = await h.service.getStatus(CUSTOMER, { now: NOW, env: freeEnv });
    expect(passAfterStart.autopay).toMatchObject({ status: 'pending_authorization', active: false });
    expect(passAfterStart.trial?.status).toBe('active');

    const subscriptionId = started.providerSubscriptionId!;
    // Charge before activation is deferred (out-of-order), nothing is charged.
    const early = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_charged',
      providerSubscriptionId: subscriptionId,
      providerPaymentId: 'pay_early',
      amountPaise: 9900,
      currency: 'INR',
      eventId: 'evt_early',
      now: NOW,
      env: ENV,
    });
    expect(early).toMatchObject({ status: 'deferred', reason: 'AUTOPAY_NOT_AUTHORIZED' });
    expect(h.passes.rows[0].receipts).toEqual([]);

    // Mandate activates only on verified authorized webhook.
    const authorized = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_authorized',
      providerSubscriptionId: subscriptionId,
      eventId: 'evt_auth',
      now: new Date('2026-12-21T07:05:00.000Z'),
      env: ENV,
    });
    expect(authorized.status).toBe('processed');
    expect(h.autopays.rows[0]).toMatchObject({ status: 'active', isLive: true });
    const replayAuth = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_authorized',
      providerSubscriptionId: subscriptionId,
      eventId: 'evt_auth_2',
      now: NOW,
      env: ENV,
    });
    expect(replayAuth.status).toBe('replayed');

    // Amount mismatch fails closed without extending or appending a receipt.
    const mismatch = await errorOf(
      h.service.handleAutopayWebhook({
        eventKind: 'autopay_charged',
        providerSubscriptionId: subscriptionId,
        providerPaymentId: 'pay_bad',
        amountPaise: 5000,
        currency: 'INR',
        eventId: 'evt_bad',
        now: NOW,
        env: ENV,
      }),
    );
    expect(mismatch.status).toBe(422);
    expect(mismatch.body).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'AUTOPAY_AMOUNT_MISMATCH',
    });
    expect(h.passes.rows[0].receipts).toEqual([]);

    // Verified charge converts the trial into a monthly pass with a receipt + ledger charge.
    const chargeTime = new Date('2026-12-28T07:00:05.000Z');
    const charged = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_charged',
      providerSubscriptionId: subscriptionId,
      providerPaymentId: 'pay_charge_1',
      amountPaise: 9900,
      currency: 'INR',
      eventId: 'evt_charge_1',
      now: chargeTime,
      env: ENV,
    });
    expect(charged.status).toBe('processed');
    expect(charged.result).toMatchObject({
      autopayId: started.autopayId,
      amountPaise: 9900,
      renewal: false,
      periodStart: '2026-12-28T07:00:05.000Z',
      periodEnd: '2027-01-28T07:00:05.000Z',
    });
    expect(charged.result?.receiptId).toMatch(/^prcpt_/);
    const status = await h.service.getStatus(CUSTOMER, {
      now: new Date('2026-12-29T07:00:00.000Z'),
      env: ENV,
    });
    expect(status).toMatchObject({
      active: true,
      status: 'active',
      periodEnd: '2027-01-28T07:00:05.000Z',
      trial: { claimed: true, active: false, status: 'converted' },
      autopay: {
        status: 'active',
        active: true,
        retryCount: 0,
        lastPaymentId: 'pay_charge_1',
        nextChargeAt: '2027-01-28T07:00:05.000Z',
      },
    });
    expect(status.autopay?.charges).toHaveLength(1);
    expect(status.autopay?.charges?.[0]).toMatchObject({
      providerPaymentId: 'pay_charge_1',
      amountPaise: 9900,
      renewal: false,
    });
    const receipts = await h.service.listReceipts(CUSTOMER, { now: chargeTime, env: ENV });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      amountPaise: 9900,
      status: 'paid',
      periodStart: '2026-12-28T07:00:05.000Z',
      periodEnd: '2027-01-28T07:00:05.000Z',
    });

    // Replayed charge webhook is idempotent: no second receipt, extension or charge.
    const replayCharge = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_charged',
      providerSubscriptionId: subscriptionId,
      providerPaymentId: 'pay_charge_1',
      amountPaise: 9900,
      currency: 'INR',
      eventId: 'evt_charge_1',
      now: chargeTime,
      env: ENV,
    });
    expect(replayCharge.status).toBe('replayed');
    expect(h.passes.rows[0].receipts).toHaveLength(1);
    expect(h.autopays.rows[0].charges).toHaveLength(1);
  });

  it('extends an active pass on a verified renewal charge and cancel keeps benefits to period end with no further charges', async () => {
    const h = setup();
    await activateMonthlyPass(h);
    const started = await h.service.startAutopay(CUSTOMER, { now: NOW, env: ENV });
    const subscriptionId = started.providerSubscriptionId!;
    await h.service.handleAutopayWebhook({
      eventKind: 'autopay_authorized',
      providerSubscriptionId: subscriptionId,
      eventId: 'evt_auth',
      now: NOW,
      env: ENV,
    });
    const renewalTime = new Date('2027-01-21T07:00:02.000Z');
    // Simulate the pass still being settled just before period end by charging a bit early.
    const earlyRenewal = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_charged',
      providerSubscriptionId: subscriptionId,
      providerPaymentId: 'pay_renew_1',
      amountPaise: 9900,
      currency: 'INR',
      eventId: 'evt_renew_1',
      now: new Date('2027-01-21T06:59:00.000Z'),
      env: ENV,
    });
    expect(earlyRenewal.status).toBe('processed');
    expect(earlyRenewal.result).toMatchObject({
      renewal: true,
      periodStart: '2027-01-21T07:00:00.000Z',
      periodEnd: '2027-02-21T07:00:00.000Z',
    });
    expect(h.passes.rows[0].receipts).toHaveLength(2);

    // Cancel: benefits remain to period end, no further charges accepted.
    const cancelled = await h.service.cancelAutopay(CUSTOMER, {
      now: new Date('2027-01-22T07:00:00.000Z'),
      env: ENV,
    });
    expect(cancelled).toMatchObject({
      status: 'cancel_at_period_end',
      cancelAtPeriodEnd: true,
      live: false,
      active: false,
    });
    const during = await h.service.getStatus(CUSTOMER, {
      now: new Date('2027-02-01T07:00:00.000Z'),
      env: ENV,
    });
    expect(during).toMatchObject({
      active: true,
      status: 'cancelled_at_period_end',
      autoRenew: false,
      periodEnd: '2027-02-21T07:00:00.000Z',
      autopay: { status: 'cancel_at_period_end', cancelAtPeriodEnd: true },
    });
    // Late charge after cancel is ignored, never extends the period.
    const lateCharge = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_charged',
      providerSubscriptionId: subscriptionId,
      providerPaymentId: 'pay_late',
      amountPaise: 9900,
      currency: 'INR',
      eventId: 'evt_late',
      now: renewalTime,
      env: ENV,
    });
    expect(lateCharge).toMatchObject({ status: 'ignored', reason: 'AUTOPAY_CANCELLED' });
    expect(h.passes.rows[0].receipts).toHaveLength(2);
    const after = await h.service.getStatus(CUSTOMER, {
      now: new Date('2027-02-21T07:00:01.000Z'),
      env: ENV,
    });
    expect(after).toMatchObject({ active: false, status: 'expired' });
    // Idempotent cancel returns the cancelled state.
    const cancelAgain = await h.service.cancelAutopay(CUSTOMER, {
      now: new Date('2027-02-21T07:00:02.000Z'),
      env: ENV,
    });
    expect(cancelAgain.status).toBe('cancel_at_period_end');
  });

  it('applies retry policy + failure grace on failed charges, recovers on success and halts after the retry limit', async () => {
    const h = setup();
    await activateMonthlyPass(h);
    const started = await h.service.startAutopay(CUSTOMER, { now: NOW, env: ENV });
    const subscriptionId = started.providerSubscriptionId!;
    await h.service.handleAutopayWebhook({
      eventKind: 'autopay_authorized',
      providerSubscriptionId: subscriptionId,
      eventId: 'evt_auth',
      now: NOW,
      env: ENV,
    });
    const periodEnd = new Date('2027-01-21T07:00:00.000Z');
    const failAt = new Date('2027-01-21T07:05:00.000Z');
    const failed = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_failed',
      providerSubscriptionId: subscriptionId,
      failureReason: 'insufficient_funds',
      eventId: 'evt_fail_1',
      now: failAt,
      env: ENV,
    });
    expect(failed.status).toBe('processed');
    expect(failed.result).toMatchObject({
      status: 'active',
      attempts: 1,
      retryLimit: 3,
      graceUntil: '2027-01-24T07:05:00.000Z',
      nextRetryAt: '2027-01-22T07:05:00.000Z',
    });
    // Entitlement continues during the grace period.
    const inGrace = await h.service.getStatus(CUSTOMER, {
      now: new Date('2027-01-23T07:00:00.000Z'),
      env: ENV,
    });
    expect(inGrace).toMatchObject({
      active: true,
      status: 'active',
      autopay: {
        status: 'active',
        retryCount: 1,
        retryLimit: 3,
        lastFailureReason: 'insufficient_funds',
        graceUntil: '2027-01-24T07:05:00.000Z',
      },
    });
    // A successful retry charge during grace recovers and clears failure state.
    const recoveredAt = new Date('2027-01-22T08:00:00.000Z');
    const recovered = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_charged',
      providerSubscriptionId: subscriptionId,
      providerPaymentId: 'pay_retry_ok',
      amountPaise: 9900,
      currency: 'INR',
      eventId: 'evt_retry_ok',
      now: recoveredAt,
      env: ENV,
    });
    expect(recovered.status).toBe('processed');
    expect(recovered.result).toMatchObject({
      renewal: true,
      periodStart: '2027-01-22T08:00:00.000Z',
      periodEnd: '2027-02-22T08:00:00.000Z',
    });
    const recoveredStatus = await h.service.getStatus(CUSTOMER, {
      now: new Date('2027-01-22T09:00:00.000Z'),
      env: ENV,
    });
    expect(recoveredStatus.autopay).toMatchObject({
      status: 'active',
      retryCount: 0,
      nextChargeAt: '2027-02-22T08:00:00.000Z',
    });
    expect(recoveredStatus.autopay?.graceUntil).toBeUndefined();
    expect(recoveredStatus.autopay?.lastFailureReason).toBeUndefined();

    // Now fail the next cycle through the retry limit (grace 3 days from Feb 22).
    const nextEnd = new Date('2027-02-22T08:00:00.000Z');
    const f1 = new Date('2027-02-22T08:05:00.000Z');
    const f2 = new Date('2027-02-23T09:00:00.000Z');
    const f3 = new Date('2027-02-24T10:00:00.000Z');
    await h.service.handleAutopayWebhook({
      eventKind: 'autopay_failed',
      providerSubscriptionId: subscriptionId,
      failureReason: 'insufficient_funds',
      eventId: 'evt_fail_a',
      now: f1,
      env: ENV,
    });
    const second = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_failed',
      providerSubscriptionId: subscriptionId,
      failureReason: 'insufficient_funds',
      eventId: 'evt_fail_b',
      now: f2,
      env: ENV,
    });
    expect(second.result).toMatchObject({ status: 'active', attempts: 2 });
    const third = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_failed',
      providerSubscriptionId: subscriptionId,
      failureReason: 'insufficient_funds',
      eventId: 'evt_fail_c',
      now: f3,
      env: ENV,
    });
    expect(third.result).toMatchObject({ status: 'failed', attempts: 3, retryLimit: 3 });
    expect(h.autopays.rows[0]).toMatchObject({
      status: 'failed',
      isLive: false,
      consecutiveFailures: 3,
    });
    expect(h.passes.rows[0].autoRenew).toBe(false);
    expect(h.passes.rows[0].graceUntil.toISOString()).toBe(
      new Date(f3.getTime() + 3 * 86_400_000).toISOString(),
    );
  });

  it('handles provider cancel/revoke webhooks by keeping benefits to period end and revoking the mandate', async () => {
    const h = setup();
    await activateMonthlyPass(h);
    const started = await h.service.startAutopay(CUSTOMER, { now: NOW, env: ENV });
    const subscriptionId = started.providerSubscriptionId!;
    await h.service.handleAutopayWebhook({
      eventKind: 'autopay_authorized',
      providerSubscriptionId: subscriptionId,
      eventId: 'evt_auth',
      now: NOW,
      env: ENV,
    });
    const revoked = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_revoked',
      providerSubscriptionId: subscriptionId,
      eventId: 'evt_revoke',
      now: new Date('2026-12-22T07:00:00.000Z'),
      env: ENV,
    });
    expect(revoked.status).toBe('processed');
    expect(h.autopays.rows[0]).toMatchObject({
      status: 'revoked',
      cancelAtPeriodEnd: true,
      isLive: false,
    });
    const status = await h.service.getStatus(CUSTOMER, {
      now: new Date('2026-12-23T07:00:00.000Z'),
      env: ENV,
    });
    expect(status).toMatchObject({
      active: true,
      status: 'cancelled_at_period_end',
      autoRenew: false,
      autopay: { status: 'revoked', cancelAtPeriodEnd: true, live: false },
    });
    const replay = await h.service.handleAutopayWebhook({
      eventKind: 'autopay_revoked',
      providerSubscriptionId: subscriptionId,
      eventId: 'evt_revoke_2',
      now: new Date('2026-12-23T07:00:00.000Z'),
      env: ENV,
    });
    expect(replay.status).toBe('replayed');
  });
});
