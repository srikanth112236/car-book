import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { RideTrackingService } from './ride-tracking.service';
import { hashRideTrackingToken } from './ride-tracking.rules';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const ENV = { RIDE_QUOTE_SECRET: 'tracking-secret' };

function buildHarness() {
  const rides = createInMemoryModel({ name: 'rides' });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideTrackingService(rides.model, audit as any);
  return { service, rides, audit };
}

async function seedRide(h: ReturnType<typeof buildHarness>, overrides: Record<string, any> = {}) {
  await h.rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'in_progress',
    pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2', note: 'secret note' },
    drop: { lat: 17.45, lng: 78.46, pincode: '500032', addressLabel: 'Tower B', note: 'drop note' },
    approximate: true,
    dispatch: { etaMin: 4, etaApproximate: true },
    assignment: {
      assignmentId: 'asg_1',
      riderId: 'rider_1',
      rider: {
        riderId: 'rider_1',
        displayName: 'Ravi Kumar',
        vehicleClass: 'BIKE',
        vehicleNumber: 'TS09AB1234',
        rating: 4.8,
      },
    },
    timeline: [
      { status: 'searching_driver', at: NOW.toISOString(), actor: { type: 'customer', id: 'cust_1' } },
      {
        status: 'in_progress',
        at: new Date(NOW.getTime() + 1000).toISOString(),
        actor: { type: 'rider', id: 'rider_1' },
        reasonCode: 'PICKUP_OTP_VERIFIED',
      },
    ],
    events: [
      { seq: 1, rideId: 'rd_1', type: 'ride.created', data: { status: 'searching_driver' }, sentAt: NOW.toISOString() },
      { seq: 2, rideId: 'rd_1', type: 'ride.state_changed', data: { to: 'in_progress' }, sentAt: NOW.toISOString() },
      { seq: 3, rideId: 'rd_1', type: 'ride.state_changed', data: { to: 'arrived_drop' }, sentAt: NOW.toISOString() },
    ],
    eventSequence: 3,
    fareSnapshot: { totalChargePaise: 6900, currency: 'INR' },
    pickupOtpHash: 'hash-secret',
    ...overrides,
  });
}

function responseOf(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RideTrackingService share link + public tracking (Phase 2.5)', () => {
  it('creates an expiring share link storing only the token hash and audits it', async () => {
    const h = buildHarness();
    await seedRide(h);
    const share = await h.service.createShareLink(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { now: NOW, env: ENV },
    );
    expect(share.url).toContain(encodeURIComponent(share.token));
    expect(share.expiresAt).toBe(new Date(NOW.getTime() + 4 * 3600 * 1000).toISOString());
    expect(share.token.split('.')).toHaveLength(2);

    const storedShare = h.rides.rows[0].tracking.share;
    expect(storedShare).toMatchObject({
      tokenHash: hashRideTrackingToken(share.token),
      issuedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 4 * 3600 * 1000),
      createdBy: 'cust_1',
    });
    expect(storedShare.tokenHash).not.toBe(share.token);
    expect(JSON.stringify(h.rides.rows[0])).not.toContain(share.token);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.share_link',
        entity: 'rides.ride',
        entityId: 'rd_1',
        actorId: 'cust_1',
      }),
    );

    await expect(
      h.service.createShareLink({ companyId: 'comp_a', customerId: 'cust_other' }, 'rd_1', { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.createShareLink({ companyId: 'comp_a', customerId: 'cust_1' }, 'missing', { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.createShareLink({ companyId: '', customerId: '' }, 'rd_1', { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('serves safe tracking read model + event polling by token', async () => {
    const h = buildHarness();
    await seedRide(h);
    const { token } = await h.service.createShareLink(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { now: NOW, env: ENV },
    );

    const tracking = await h.service.getTracking(token, { now: NOW, env: ENV });
    expect(tracking).toMatchObject({
      rideId: 'rd_1',
      status: 'in_progress',
      etaMin: 4,
      approximate: true,
      driver: {
        riderId: 'rider_1',
        displayName: 'Ravi Kumar',
        vehicleClass: 'BIKE',
        vehicleNumber: 'TS09AB1234',
        rating: 4.8,
      },
      pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
      drop: { lat: 17.45, lng: 78.46, pincode: '500032', addressLabel: 'Tower B' },
    });
    expect(tracking.pickup.note).toBeUndefined();
    expect(tracking.drop.note).toBeUndefined();
    expect(tracking.timeline).toEqual([
      { status: 'searching_driver', at: NOW.toISOString(), actor: { type: 'customer' } },
      {
        status: 'in_progress',
        at: new Date(NOW.getTime() + 1000).toISOString(),
        reasonCode: 'PICKUP_OTP_VERIFIED',
        actor: { type: 'rider' },
      },
    ]);
    expect(tracking.fare).toBeUndefined();
    expect(tracking.pickupOtpHash).toBeUndefined();
    expect(tracking.events).toBeUndefined();

    const all = await h.service.pollEvents(token, 0, { now: NOW, env: ENV });
    expect(all.events.map((event: any) => event.seq)).toEqual([1, 2, 3]);
    expect(all.nextSeq).toBe(3);
    expect(all.hasMore).toBe(false);
    const afterOne = await h.service.pollEvents(token, 1, { now: NOW, env: ENV });
    expect(afterOne.events.map((event: any) => event.seq)).toEqual([2, 3]);
    expect(afterOne.nextSeq).toBe(3);
    const page = await h.service.pollEvents(token, 0, { now: NOW, env: ENV, limit: 1 });
    expect(page.events.map((event: any) => event.seq)).toEqual([1]);
    expect(page.nextSeq).toBe(1);
    expect(page.hasMore).toBe(true);
  });

  it('keeps share-link tracking token-scoped and excludes chat, SOS, rating and phone data (Phase 6.5)', async () => {
    const h = buildHarness();
    await seedRide(h, {
      assignment: {
        assignmentId: 'asg_1',
        riderId: 'rider_1',
        rider: {
          riderId: 'rider_1',
          displayName: 'Ravi Kumar',
          vehicleClass: 'BIKE',
          vehicleNumber: 'TS09AB1234',
          phone: '9876543210',
          rating: 4.8,
        },
      },
      chatMessages: [
        { messageId: 'rmsg_1', rideId: 'rd_1', senderRole: 'customer', text: 'call me 9876543210', createdAt: NOW },
      ],
      callSessions: [
        { callSessionId: 'rcall_1', rideId: 'rd_1', maskedNumber: '+910000000000', provider: 'stub-masked-call' },
      ],
      safety: {
        latestSos: { eventId: 'rsos_1', status: 'open', locationAvailable: true },
      },
      rating: 5,
      ratingComment: 'Great driver',
      ratingTags: ['smooth'],
    });
    const { token } = await h.service.createShareLink(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { now: NOW, env: ENV },
    );
    const tracking = await h.service.getTracking(token, { now: NOW, env: ENV });
    expect(tracking).toMatchObject({
      rideId: 'rd_1',
      status: 'in_progress',
      driver: { riderId: 'rider_1', displayName: 'Ravi Kumar' },
    });
    const serialized = JSON.stringify(tracking);
    for (const secret of [
      '9876543210',
      'rmsg_1',
      'rcall_1',
      'rsos_1',
      'chatMessages',
      'callSessions',
      'safety',
      'ratingComment',
      'Great driver',
      'smooth',
      'hash-secret',
      'fareSnapshot',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(tracking.fare).toBeUndefined();
    expect(tracking.pickupOtpHash).toBeUndefined();
  });

  it('rejects tampered, expired, mismatched and revoked tracking tokens', async () => {
    const h = buildHarness();
    await seedRide(h);
    const { token } = await h.service.createShareLink(
      { companyId: 'comp_a', customerId: 'cust_1' },
      'rd_1',
      { now: NOW, env: ENV },
    );
    const tampered = await h.service.getTracking(`${token}x`, { now: NOW, env: ENV }).catch((e) => e);
    expect(tampered).toBeInstanceOf(BadRequestException);
    expect(responseOf(tampered)).toMatchObject({ code: 'RIDE_TRACKING_TOKEN_INVALID' });

    const expired = await h.service
      .getTracking(token, { now: new Date(NOW.getTime() + 5 * 3600 * 1000), env: ENV })
      .catch((e) => e);
    expect(expired).toBeInstanceOf(BadRequestException);
    expect(responseOf(expired)).toMatchObject({ code: 'RIDE_TRACKING_TOKEN_EXPIRED' });

    h.rides.rows[0].tracking.share.tokenHash = 'a'.repeat(64);
    const mismatch = await h.service.getTracking(token, { now: NOW, env: ENV }).catch((e) => e);
    expect(mismatch).toBeInstanceOf(BadRequestException);
    expect(responseOf(mismatch)).toMatchObject({ code: 'RIDE_TRACKING_TOKEN_INVALID' });

    h.rides.rows[0].tracking.share.tokenHash = hashRideTrackingToken(token);
    h.rides.rows[0].tracking.share.revokedAt = NOW;
    const revoked = await h.service.getTracking(token, { now: NOW, env: ENV }).catch((e) => e);
    expect(revoked).toBeInstanceOf(BadRequestException);
    expect(responseOf(revoked)).toMatchObject({ code: 'RIDE_TRACKING_TOKEN_REVOKED' });

    const noShare = buildHarness();
    await seedRide(noShare);
    const noShareErr = await noShare.service.getTracking(token, { now: NOW, env: ENV }).catch((e) => e);
    expect(responseOf(noShareErr)).toMatchObject({ code: 'RIDE_TRACKING_TOKEN_INVALID' });
  });
});
