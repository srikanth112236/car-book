import { createHmac } from 'crypto';
import { RidesPaymentProviderService } from '../finance/ride-payment-provider.service';
import { RideSplitFareService } from '../split/ride-split-fare.service';
import { RidePaymentWebhookService } from '../webhooks/ride-payment-webhook.service';
import { createInMemoryModel } from '../rides/ride-test.models';

/**
 * P2.1 split-fare webhook sandbox integration: real split service + real
 * signed webhook pipeline, verifying splitId/inviteId/paymentId extraction
 * from order notes and idempotent capture of invite shares.
 */

const NOW = new Date('2026-12-21T07:00:00.000Z');
const OWNER = { companyId: 'comp_a', customerId: 'cust_1', userId: 'user_1' } as any;
const WEBHOOK_SECRET = 'test_rides_split_webhook_secret';
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_SPLIT_FARE_ENABLED: 'true',
  RIDES_GATEWAY_PROVIDER: 'dev',
  RIDES_WEBHOOK_SECRET: WEBHOOK_SECRET,
  RIDE_WEBHOOK_MAX_ATTEMPTS: '3',
  RIDE_WEBHOOK_RETRY_BASE_MS: '100',
  RIDE_WEBHOOK_DEFER_MS: '100',
  RIDE_WEBHOOK_LOCK_TIMEOUT_MS: '5000',
};

function setup() {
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
  const events = createInMemoryModel({
    name: 'ride_webhook_events',
    unique: [{ name: 'ux_ride_webhook_events_dedupe_key', fields: ['dedupeKey'] }],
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
      totalPayablePaise: 10000,
    })),
    finalizeSplitFarePayment: jest.fn(async (input: any) => ({
      status: 'processed',
      ride: { rideId: input.rideId, status: 'completed' },
      financial: { rideId: input.rideId },
      ledger: { entries: [] },
    })),
  };
  const splitService = new RideSplitFareService(
    plans.model,
    invites.model,
    payments as any,
    gateway,
    audit as any,
  );
  const webhookService = new RidePaymentWebhookService(
    events.model,
    undefined,
    undefined,
    audit as any,
    { env: ENV },
    undefined,
    undefined,
    undefined,
    splitService,
  );
  return { plans, invites, events, payments, splitService, webhookService };
}

function signRides(rawBody: string, timestamp: string): string {
  return createHmac('sha256', WEBHOOK_SECRET).update(`${timestamp}.${rawBody}`).digest('hex');
}

describe('rides split fare webhook sandbox integration (P2.1)', () => {
  it('captures an invite share only from a verified signed webhook and dedupes replays', async () => {
    const h = setup();
    const created = await h.splitService.createSplit(
      OWNER,
      'ride_1',
      { invites: [{ phone: '9876543210', sharePaise: 2500 }] },
      { now: NOW, env: ENV },
    );
    const invite = created.invites[0];
    const pay = await h.splitService.payInvite(
      OWNER,
      'ride_1',
      invite.inviteId,
      {},
      { now: NOW, env: ENV },
    );
    const payload = {
      event: 'payment.captured',
      id: 'evt_split_capture_1',
      companyId: 'comp_a',
      rideId: 'ride_1',
      providerPaymentId: 'pay_split_shared',
      amountPaise: 2500,
      currency: 'INR',
      notes: { splitId: created.splitId, inviteId: invite.inviteId, paymentId: pay.paymentId },
    };
    const rawBody = JSON.stringify(payload);
    const timestamp = String(Math.floor(NOW.getTime() / 1000));

    // Tampered signature is rejected before any queued/mutated state.
    await expect(
      h.webhookService.ingest(
        {
          rawBody,
          ridesSignature: 'deadbeef',
          timestamp,
          env: ENV,
          now: NOW,
        },
        { process: false, now: NOW },
      ),
    ).rejects.toBeTruthy();
    expect(h.events.rows).toHaveLength(0);
    expect(h.plans.rows[0].collectedPaise).toBe(0);

    const ack = await h.webhookService.ingest(
      {
        rawBody,
        ridesSignature: signRides(rawBody, timestamp),
        timestamp,
        env: ENV,
        now: NOW,
      },
      { process: false, now: NOW },
    );
    expect(ack.eventKind).toBe('captured');
    expect(h.events.rows[0]).toMatchObject({
      splitId: created.splitId,
      splitInviteId: invite.inviteId,
      paymentId: pay.paymentId,
    });
    await h.webhookService.drain({ env: ENV, now: NOW });
    for (let i = 0; i < 2 && h.events.rows[0].status !== 'processed'; i += 1) {
      await h.webhookService.drain({ env: ENV, now: NOW });
    }
    expect(h.events.rows[0].status).toBe('processed');
    expect(h.plans.rows[0]).toMatchObject({ collectedPaise: 2500, status: 'pending' });
    expect(h.invites.rows[0]).toMatchObject({ status: 'paid', providerPaymentId: 'pay_split_shared' });
    expect(h.invites.rows[0].receiptId).toMatch(/^rsrc_/);

    // Duplicate event deduped by the durable queue; no double capture.
    const dup = await h.webhookService.ingest(
      {
        rawBody,
        ridesSignature: signRides(rawBody, timestamp),
        timestamp,
        env: ENV,
        now: NOW,
      },
      { process: false, now: NOW },
    );
    expect(dup.duplicate).toBe(true);
    expect(h.plans.rows[0].collectedPaise).toBe(2500);
  });
});
