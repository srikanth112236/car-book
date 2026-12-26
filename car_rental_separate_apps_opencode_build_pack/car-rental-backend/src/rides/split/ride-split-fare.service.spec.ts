import { createInMemoryModel } from '../rides/ride-test.models';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RideSplitFareService } from './ride-split-fare.service';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_SPLIT_FARE_ENABLED: 'true',
  RIDES_GATEWAY_PROVIDER: 'dev',
  RIDE_SPLIT_INVITE_TTL_MINUTES: '30',
};
const OWNER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' } as any;
const FRIEND = { companyId: 'comp_a', customerId: 'cust_2', userId: 'user_2', phone: '+91 98765 43210' } as any;
const STRANGER = { companyId: 'comp_a', customerId: 'cust_3', userId: 'user_3' } as any;
const INVITES = [
  { phone: '9876543210', sharePaise: 2500 },
  { phone: '9123456780', sharePaise: 2500 },
];

function setup(totalPayablePaise = 10000) {
  const plans = createInMemoryModel({
    name: 'ride_split_plans',
    unique: [
      { name: 'ux_ride_split_plans_split_id', fields: ['splitId'] },
      { name: 'ux_ride_split_plans_company_ride', fields: ['companyId', 'rideId'] },
    ],
  });
  const invites = createInMemoryModel({
    name: 'ride_split_invites',
    unique: [
      { name: 'ux_ride_split_invites_invite_id', fields: ['inviteId'] },
      { name: 'ux_ride_split_invites_split_phone', fields: ['splitId', 'inviteePhoneHash'] },
    ],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const gateway = new RidesPaymentProviderService();
  const payments = {
    getSplitRideContext: jest.fn(async () => ({
      companyId: 'comp_a',
      rideId: 'ride_1',
      customerId: 'cust_1',
      status: 'payment_pending',
      paymentStatus: 'pending',
      totalPayablePaise,
    })),
    finalizeSplitFarePayment: jest.fn(async (input: any) => ({
      status: 'processed',
      ride: { rideId: input.rideId, status: 'completed' },
      financial: { rideId: input.rideId },
      ledger: { entries: [] },
    })),
  };
  const service = new RideSplitFareService(
    plans.model,
    invites.model,
    payments as any,
    gateway,
    audit as any,
  );
  return { plans, invites, audit, gateway, payments, service };
}

async function errorOf(promise: Promise<any>) {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? (error.getResponse() as any) : error,
    };
  }
  throw new Error('Expected promise to reject');
}

async function createStandardSplit(h: ReturnType<typeof setup>, now = NOW) {
  const created = await h.service.createSplit(OWNER, 'ride_1', { invites: INVITES }, { now, env: ENV });
  const [inviteA, inviteB] = created.invites;
  const inviteAPay = await h.service.payInvite(
    FRIEND,
    'ride_1',
    inviteA.inviteId,
    { inviteToken: inviteA.inviteToken },
    { now, env: ENV },
  );
  const inviteBPay = await h.service.payInvite(
    OWNER,
    'ride_1',
    inviteB.inviteId,
    {},
    { now, env: ENV },
  );
  const inviterPay = await h.service.payInviter(OWNER, 'ride_1', { now, env: ENV });
  return { created, inviteA, inviteB, inviteAPay, inviteBPay, inviterPay };
}

async function capture(
  h: ReturnType<typeof setup>,
  input: { splitId: string; splitInviteId?: string; paymentId: string; amountPaise: number; providerPaymentId: string; eventId: string; now?: Date },
) {
  return h.service.handleSplitWebhook({
    eventKind: 'captured',
    splitId: input.splitId,
    ...(input.splitInviteId ? { splitInviteId: input.splitInviteId } : {}),
    paymentId: input.paymentId,
    amountPaise: input.amountPaise,
    currency: 'INR',
    providerPaymentId: input.providerPaymentId,
    eventId: input.eventId,
    now: input.now ?? NOW,
    env: ENV,
  });
}

describe('RideSplitFareService (P2.1 split fare)', () => {
  it('creates hashed invites, authorizes share pay, finalizes only when total collected equals fare and replays safely', async () => {
    const h = setup();
    const created = await h.service.createSplit(
      OWNER,
      'ride_1',
      { invites: INVITES },
      { now: NOW, env: ENV },
    );
    expect(created).toMatchObject({
      status: 'pending',
      totalPayablePaise: 10000,
      inviterSharePaise: 5000,
      invitedTotalPaise: 5000,
      collectedPaise: 0,
      remainingPaise: 10000,
      failurePolicy: 'inviter_covers',
    });
    expect(created.invites).toHaveLength(2);
    expect(created.inviterPayment).toMatchObject({ amountPaise: 5000, status: 'pending' });
    expect(created.invites[0].inviteToken).toBeTruthy();
    expect(created.invites[0].paymentLink).toContain('wheelhouse://split/pay');
    // Raw phone numbers are never persisted.
    expect(JSON.stringify(h.invites.rows)).not.toContain('9876543210');
    expect(JSON.stringify(h.invites.rows)).not.toContain('9123456780');
    expect(JSON.stringify(h.plans.rows)).not.toContain('9876543210');

    // Repeated create returns the existing plan (idempotent).
    const again = await h.service.createSplit(OWNER, 'ride_1', { invites: INVITES }, { now: NOW, env: ENV });
    expect(again.splitId).toBe(created.splitId);
    expect(again.replayed).toBe(true);
    expect(h.plans.rows).toHaveLength(1);

    // Invite payment requires owner, matching phone or signed token.
    const denied = await errorOf(
      h.service.payInvite(STRANGER, 'ride_1', created.invites[0].inviteId, {}, { now: NOW, env: ENV }),
    );
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('RIDE_FORBIDDEN');

    // Matching phone hash authorizes without a token.
    const inviteAPay = await h.service.payInvite(
      FRIEND,
      'ride_1',
      created.invites[0].inviteId,
      {},
      { now: NOW, env: ENV },
    );
    expect(inviteAPay).toMatchObject({
      splitId: created.splitId,
      status: 'pending',
      sharePaise: 2500,
      amountPaise: 2500,
      currency: 'INR',
    });
    // Idempotent retry reuses the same payment order.
    const inviteAPayAgain = await h.service.payInvite(
      OWNER,
      'ride_1',
      created.invites[0].inviteId,
      {},
      { now: NOW, env: ENV },
    );
    expect(inviteAPayAgain.paymentId).toBe(inviteAPay.paymentId);

    // Token capability authorizes a non-owner without a matching phone.
    const tokenPay = await h.service.payInvite(
      STRANGER,
      'ride_1',
      created.invites[1].inviteId,
      { inviteToken: created.invites[1].inviteToken },
      { now: NOW, env: ENV },
    );
    expect(tokenPay.amountPaise).toBe(2500);
    const statusView = await h.service.getInviteStatus(
      STRANGER,
      'ride_1',
      created.invites[1].inviteId,
      created.invites[1].inviteToken,
      { now: NOW, env: ENV },
    );
    expect(statusView).toMatchObject({ inviteId: created.invites[1].inviteId, status: 'pending' });

    const inviterPay = await h.service.payInviter(OWNER, 'ride_1', { now: NOW, env: ENV });
    expect(inviterPay).toMatchObject({
      status: 'pending',
      amountPaise: 5000,
      outstandingPaise: 5000,
    });

    // Non-owner cannot view the plan.
    const forbidden = await errorOf(h.service.getSplit(STRANGER, 'ride_1', { now: NOW, env: ENV }));
    expect(forbidden.status).toBe(403);

    // Amount mismatch fails closed without changing collected state.
    const mismatch = await errorOf(
      capture(h, {
        splitId: created.splitId,
        splitInviteId: created.invites[0].inviteId,
        paymentId: inviteAPay.paymentId,
        amountPaise: 2000,
        providerPaymentId: 'pay_bad',
        eventId: 'evt_bad',
      }),
    );
    expect(mismatch.status).toBe(422);
    expect(mismatch.body).toMatchObject({
      code: 'RIDE_PAYMENT_AMOUNT_MISMATCH',
      reasonCode: 'SPLIT_AMOUNT_MISMATCH',
    });
    expect(h.payments.finalizeSplitFarePayment).not.toHaveBeenCalled();

    // First share captured: collected 2500, still pending, finalize not called.
    const capA = await capture(h, {
      splitId: created.splitId,
      splitInviteId: created.invites[0].inviteId,
      paymentId: inviteAPay.paymentId,
      amountPaise: 2500,
      providerPaymentId: 'pay_a',
      eventId: 'evt_a',
    });
    expect(capA.status).toBe('processed');
    expect(capA.result).toMatchObject({ paid: false, collectedPaise: 2500, remainingPaise: 7500 });
    expect(h.payments.finalizeSplitFarePayment).not.toHaveBeenCalled();
    // Replay same capture does not double count.
    const capAReplay = await capture(h, {
      splitId: created.splitId,
      splitInviteId: created.invites[0].inviteId,
      paymentId: inviteAPay.paymentId,
      amountPaise: 2500,
      providerPaymentId: 'pay_a',
      eventId: 'evt_a_dup',
    });
    expect(capAReplay.status).toBe('replayed');
    expect(h.plans.rows[0].collectedPaise).toBe(2500);

    // Remaining shares captured: inviter 5000 + second invite 2500 -> full fare.
    await capture(h, {
      splitId: created.splitId,
      splitInviteId: created.invites[1].inviteId,
      paymentId: tokenPay.paymentId,
      amountPaise: 2500,
      providerPaymentId: 'pay_b',
      eventId: 'evt_b',
    });
    expect(h.payments.finalizeSplitFarePayment).not.toHaveBeenCalled();
    const inviterCapture = await capture(h, {
      splitId: created.splitId,
      paymentId: inviterPay.paymentId,
      amountPaise: 5000,
      providerPaymentId: 'pay_inv',
      eventId: 'evt_inv',
    });
    expect(inviterCapture.status).toBe('processed');
    expect(inviterCapture.result).toMatchObject({
      paid: true,
      status: 'paid',
      collectedPaise: 10000,
    });
    expect(h.payments.finalizeSplitFarePayment).toHaveBeenCalledTimes(1);
    const finalized = h.payments.finalizeSplitFarePayment.mock.calls[0][0];
    expect(finalized.totalPayablePaise).toBe(10000);
    expect(finalized.shares.reduce((sum: number, share: any) => sum + share.amountPaise, 0)).toBe(10000);
    expect(finalized.shares.map((share: any) => share.role).sort()).toEqual([
      'invitee',
      'invitee',
      'inviter',
    ]);
    const paidView = await h.service.getSplit(OWNER, 'ride_1', { now: NOW, env: ENV });
    expect(paidView).toMatchObject({
      status: 'paid',
      collectedPaise: 10000,
      remainingPaise: 0,
      inviterPaidPaise: 5000,
    });
    // Replayed capture after paid is replayed, no second finalize.
    const inviterReplay = await capture(h, {
      splitId: created.splitId,
      paymentId: inviterPay.paymentId,
      amountPaise: 5000,
      providerPaymentId: 'pay_inv',
      eventId: 'evt_inv_dup',
    });
    expect(inviterReplay.status).toBe('replayed');
    expect(h.payments.finalizeSplitFarePayment).toHaveBeenCalledTimes(1);
  });

  it('expires unpaid invites and shifts the shortfall to the inviter (top-up order), still collecting exactly the fare', async () => {
    const h = setup();
    const created = await h.service.createSplit(
      OWNER,
      'ride_1',
      {
        invites: [
          { phone: '9876543210', sharePaise: 3000 },
          { phone: '9123456780', sharePaise: 3000 },
        ],
      },
      { now: NOW, env: ENV },
    );
    // Inviter pays the initial 4000 remainder before invites expire.
    const inviterPay = await h.service.payInviter(OWNER, 'ride_1', { now: NOW, env: ENV });
    expect(inviterPay.amountPaise).toBe(4000);
    await capture(h, {
      splitId: created.splitId,
      paymentId: inviterPay.paymentId,
      amountPaise: 4000,
      providerPaymentId: 'pay_inv_initial',
      eventId: 'evt_inv_initial',
    });
    expect(h.plans.rows[0].collectedPaise).toBe(4000);

    const later = new Date(NOW.getTime() + 31 * 60_000);
    const afterExpiry = await h.service.getSplit(OWNER, 'ride_1', { now: later, env: ENV });
    expect(afterExpiry).toMatchObject({
      status: 'pending',
      inviterSharePaise: 10000,
      invitedTotalPaise: 0,
      inviterPaidPaise: 4000,
      inviterOutstandingPaise: 6000,
      remainingPaise: 6000,
    });
    expect(afterExpiry.invites.every((invite: any) => invite.status === 'expired')).toBe(true);
    expect(afterExpiry.inviterPayment).toMatchObject({ status: 'pending', amountPaise: 6000 });

    // Top-up order captured completes the split with inviter total 10000.
    const topUpPay = await h.service.payInviter(OWNER, 'ride_1', { now: later, env: ENV });
    expect(topUpPay).toMatchObject({ amountPaise: 6000, status: 'pending' });
    const finished = await capture(h, {
      splitId: created.splitId,
      paymentId: topUpPay.paymentId,
      amountPaise: 6000,
      providerPaymentId: 'pay_inv_topup',
      eventId: 'evt_inv_topup',
      now: later,
    });
    expect(finished.result).toMatchObject({ paid: true, status: 'paid', collectedPaise: 10000 });
    const finalizeArg = h.payments.finalizeSplitFarePayment.mock.calls[0][0];
    expect(finalizeArg.shares).toHaveLength(2);
    expect(finalizeArg.shares.reduce((sum: number, s: any) => sum + s.amountPaise, 0)).toBe(10000);
  });

  it('handles a failed invitee payment under inviter-covers and creates the top-up order lazily', async () => {
    const h = setup();
    const created = await h.service.createSplit(OWNER, 'ride_1', { invites: INVITES }, { now: NOW, env: ENV });
    const paid = await h.service.payInvite(
      FRIEND,
      'ride_1',
      created.invites[0].inviteId,
      { inviteToken: created.invites[0].inviteToken },
      { now: NOW, env: ENV },
    );
    const failed = await h.service.handleSplitWebhook({
      eventKind: 'failed',
      splitId: created.splitId,
      splitInviteId: created.invites[0].inviteId,
      paymentId: paid.paymentId,
      failureReason: 'insufficient_funds',
      eventId: 'evt_fail',
      now: NOW,
      env: ENV,
    });
    expect(failed.status).toBe('processed');
    expect(failed.result).toMatchObject({
      paid: false,
      status: 'failed',
      inviterSharePaise: 7500,
    });
    expect(h.invites.rows[0]).toMatchObject({ status: 'failed', failureReason: 'insufficient_funds' });
    const view = await h.service.getSplit(OWNER, 'ride_1', { now: NOW, env: ENV });
    expect(view).toMatchObject({
      inviterSharePaise: 7500,
      invitedTotalPaise: 2500,
      inviterOutstandingPaise: 7500,
    });
    expect(view.inviterPayment).toMatchObject({ status: 'pending', amountPaise: 7500 });
    // Replay of failure is idempotent.
    const replay = await h.service.handleSplitWebhook({
      eventKind: 'failed',
      splitId: created.splitId,
      splitInviteId: created.invites[0].inviteId,
      paymentId: paid.paymentId,
      eventId: 'evt_fail_dup',
      now: NOW,
      env: ENV,
    });
    expect(replay.status).toBe('replayed');
    expect(h.plans.rows[0].inviterSharePaise).toBe(7500);
  });

  it('cancels a pending split and refunds captured shares to each payer', async () => {
    const h = setup();
    const created = await h.service.createSplit(OWNER, 'ride_1', { invites: INVITES }, { now: NOW, env: ENV });
    const invitePay = await h.service.payInvite(
      FRIEND,
      'ride_1',
      created.invites[0].inviteId,
      { inviteToken: created.invites[0].inviteToken },
      { now: NOW, env: ENV },
    );
    await capture(h, {
      splitId: created.splitId,
      splitInviteId: created.invites[0].inviteId,
      paymentId: invitePay.paymentId,
      amountPaise: 2500,
      providerPaymentId: 'pay_friend',
      eventId: 'evt_friend',
    });
    const cancelled = await h.service.cancelSplit(OWNER, 'ride_1', { now: NOW, env: ENV });
    expect(cancelled).toMatchObject({
      status: 'cancelled',
      totalRefundedPaise: 2500,
    });
    expect(cancelled.refunds).toHaveLength(1);
    expect(cancelled.refunds[0]).toMatchObject({
      amountPaise: 2500,
      allocations: [expect.objectContaining({ amountPaise: 2500, status: 'requested' })],
    });
    expect(cancelled.invites.find((invite: any) => invite.inviteId === created.invites[0].inviteId)).toMatchObject({
      status: 'refunded',
      refundedPaise: 2500,
    });
    // Idempotent cancel returns the same cancelled plan without double refund.
    const again = await h.service.cancelSplit(OWNER, 'ride_1', { now: NOW, env: ENV });
    expect(again.replayed).toBe(true);
    expect(again.totalRefundedPaise).toBe(2500);
  });

  it('allocates ride refunds proportionally across paid shares with provider refunds and replay safety', async () => {
    const h = setup();
    const { created, inviteAPay, inviteBPay, inviterPay } = await createStandardSplit(h);
    let now = NOW;
    await capture(h, {
      splitId: created.splitId,
      splitInviteId: created.invites[0].inviteId,
      paymentId: inviteAPay.paymentId,
      amountPaise: 2500,
      providerPaymentId: 'pay_1',
      eventId: 'evt_1',
    });
    await capture(h, {
      splitId: created.splitId,
      splitInviteId: created.invites[1].inviteId,
      paymentId: inviteBPay.paymentId,
      amountPaise: 2500,
      providerPaymentId: 'pay_2',
      eventId: 'evt_2',
    });
    await capture(h, {
      splitId: created.splitId,
      paymentId: inviterPay.paymentId,
      amountPaise: 5000,
      providerPaymentId: 'pay_3',
      eventId: 'evt_3',
    });
    expect(h.plans.rows[0].status).toBe('paid');

    const refunded = await h.service.applyRideRefundForRide({
      companyId: 'comp_a',
      rideId: 'ride_1',
      refundPaise: 5000,
      refundId: 'rfnd_1',
      now,
      env: ENV,
    });
    expect(refunded).toMatchObject({ totalAllocated: 5000, replayed: false });
    expect(refunded!.allocations.map((a: any) => a.amountPaise).sort((a: number, b: number) => a - b)).toEqual([
      1250,
      1250,
      2500,
    ]);
    expect(h.plans.rows[0].totalRefundedPaise).toBe(5000);
    const replay = await h.service.applyRideRefundForRide({
      companyId: 'comp_a',
      rideId: 'ride_1',
      refundPaise: 5000,
      refundId: 'rfnd_1',
      now,
      env: ENV,
    });
    expect(replay).toMatchObject({ replayed: true });
    expect(h.plans.rows[0].totalRefundedPaise).toBe(5000);

    // Remaining half refund (new refund id) refunds the outstanding amounts.
    const rest = await h.service.applyRideRefundForRide({
      companyId: 'comp_a',
      rideId: 'ride_1',
      refundPaise: 5000,
      refundId: 'rfnd_2',
      now,
      env: ENV,
    });
    expect(rest).toMatchObject({ totalAllocated: 5000 });
    expect(h.plans.rows[0].totalRefundedPaise).toBe(10000);
    const paidEntries = h.plans.rows[0].payments.filter((p: any) => p.status === 'paid');
    expect(paidEntries).toHaveLength(0);
  });

  it('fails closed when the split flag is off or a ride has no plan', async () => {
    const h = setup();
    const disabled = await errorOf(
      h.service.createSplit(OWNER, 'ride_1', { invites: INVITES }, {
        now: NOW,
        env: { ...ENV, RIDES_SPLIT_FARE_ENABLED: 'false' },
      }),
    );
    expect(disabled.status).toBe(503);
    expect(disabled.body.flag).toBe('RIDES_SPLIT_FARE_ENABLED');
    const missing = await errorOf(h.service.getSplit(OWNER, 'ride_1', { now: NOW, env: ENV }));
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('RIDE_SPLIT_NOT_FOUND');
    const missingWebhook = await h.service.handleSplitWebhook({
      eventKind: 'captured',
      splitId: 'rsp_missing',
      providerPaymentId: 'pay_x',
      amountPaise: 1000,
      env: ENV,
    });
    expect(missingWebhook).toMatchObject({ status: 'deferred', reason: 'SPLIT_NOT_FOUND' });
  });
});
