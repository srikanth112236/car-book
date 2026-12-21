import { ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { RideTripService } from './ride-trip.service';
import { hashRideOtp } from './ride-otp.rules';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const PICKUP = { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' };
const DROP = { lat: 17.45, lng: 78.46, pincode: '500032', addressLabel: 'Tower B' };
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' };
const ENV = {};

function plusMinutes(base: Date, mins: number): Date {
  return new Date(base.getTime() + mins * 60000);
}

function buildHarness() {
  const rides = createInMemoryModel({ name: 'rides' });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
  const audit = { write: jest.fn(async () => undefined) };
  const backbone = {
    isReady: () => true,
    scheduleWaitingTick: jest.fn(async () => true),
    scheduleRideExpiry: jest.fn(async () => true),
  };
  const service = new RideTripService(
    rides.model,
    assignments.model,
    availabilities.model,
    audit as any,
    undefined,
    backbone as any,
  );
  return { service, rides, assignments, availabilities, audit, backbone };
}

async function seedRide(
  h: ReturnType<typeof buildHarness>,
  overrides: Record<string, any> = {},
  options: { lease?: Record<string, any> } = {},
) {
  const pickupHash = hashRideOtp({ companyId: 'comp_a', rideId: 'rd_1', stage: 'pickup', otp: '1234' }, ENV);
  const dropHash = hashRideOtp({ companyId: 'comp_a', rideId: 'rd_1', stage: 'drop', otp: '1234' }, ENV);
  const assignmentSnapshot = {
    assignmentId: 'asg_1',
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    status: 'en_route_pickup',
    isActive: true,
    leaseToken: 'lease_1',
    leaseExpiresAt: plusMinutes(NOW, 60),
    ...(options.lease ?? {}),
  };
  await h.rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    paymentMode: 'online',
    status: 'en_route_pickup',
    paymentStatus: 'pending',
    pickup: PICKUP,
    drop: DROP,
    distanceKm: 6,
    durationMin: 10,
    approximate: false,
    rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
    fareSnapshot: {
      fareSubtotalPaise: 6600,
      platformFeeChargePaise: 300,
      waitingFarePaise: 0,
      totalChargePaise: 6900,
      currency: 'INR',
    },
    assignment: assignmentSnapshot,
    dispatch: { startedAt: NOW, wave: 1 },
    arrival: {},
    pickupOtpHash: pickupHash,
    dropOtpHash: dropHash,
    pickupOtpExpiresAt: plusMinutes(NOW, 60),
    dropOtpExpiresAt: plusMinutes(NOW, 60),
    pickupOtpAttempts: 0,
    dropOtpAttempts: 0,
    timeline: [{ status: 'searching_driver', at: NOW.toISOString(), actor: { type: 'customer', id: 'cust_1' } }],
    events: [{ seq: 1, rideId: 'rd_1', type: 'ride.created', data: {}, sentAt: NOW.toISOString() }],
    version: 3,
    eventSequence: 1,
    ...overrides,
  });
  await h.assignments.model.create({
    assignmentId: 'asg_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    status: 'en_route_pickup',
    isActive: true,
    leaseToken: 'lease_1',
    leaseExpiresAt: plusMinutes(NOW, 60),
    version: 0,
    ...(options.lease ?? {}),
  });
  await h.availabilities.model.create({
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'BUSY',
    lat: 17.4402,
    lng: 78.4401,
    accuracyM: 20,
    lastLocationAt: new Date(NOW.getTime() - 5000),
    lastHeartbeatAt: new Date(NOW.getTime() - 5000),
    stale: false,
    mockLocationFlagged: false,
  });
}

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RideTripService trip flow (Phase 2.5)', () => {
  it('arrives at pickup with geofence evidence + running waiting timer, then starts ride on pickup OTP', async () => {
    const h = buildHarness();
    await seedRide(h);
    const ack = await h.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20, capturedAt: NOW.toISOString() },
      { now: NOW, env: ENV },
    );
    expect(ack).toMatchObject({ ok: true, rideId: 'rd_1', status: 'arrived_pickup' });
    let ride = h.rides.rows[0];
    expect(ride.status).toBe('arrived_pickup');
    expect(ride.arrivedPickupAt).toEqual(NOW);
    expect(ride.arrival.pickup).toMatchObject({
      stage: 'pickup',
      verified: true,
      radiusM: 100,
      request: { lat: 17.4403, lng: 78.4402, accuracyM: 20 },
    });
    expect(ride.arrival.pickup.distanceM).toBeLessThan(100);
    expect(ride.waiting).toMatchObject({
      arrivalVerified: true,
      status: 'running',
      freeMinutes: 5,
      perMinutePaise: 100,
      billableMinutes: 0,
      billablePaise: 0,
      timerStartedAt: NOW.toISOString(),
      waitingFreeMinutes: 5,
      waitingPerMinPaise: 100,
    });
    expect(ride.assignment).toMatchObject({ status: 'arrived_pickup', isActive: true });
    expect(ride.timeline.at(-1)).toMatchObject({ status: 'arrived_pickup', reasonCode: 'ARRIVED_PICKUP' });
    expect(ride.events.at(-1)).toMatchObject({
      seq: 2,
      type: 'ride.state_changed',
      data: expect.objectContaining({ from: 'en_route_pickup', to: 'arrived_pickup' }),
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.ride.transition', entityId: 'rd_1' }),
    );
    expect(h.backbone.scheduleWaitingTick).toHaveBeenCalledTimes(1);
    expect(h.backbone.scheduleWaitingTick).toHaveBeenCalledWith(
      expect.objectContaining({ rideId: 'rd_1', status: 'arrived_pickup' }),
      expect.objectContaining({ now: NOW, env: ENV, stage: 'pickup' }),
    );
    expect(h.backbone.scheduleRideExpiry).toHaveBeenCalledWith(
      expect.objectContaining({ rideId: 'rd_1' }),
      expect.any(Date),
      expect.objectContaining({ now: NOW, env: ENV }),
    );

    // Idempotent repeat arrival returns ack without another event.
    const repeat = await h.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20 },
      { now: NOW, env: ENV },
    );
    expect(repeat).toMatchObject({ ok: true, status: 'arrived_pickup' });
    expect(h.rides.rows[0].events).toHaveLength(2);

    const startAt = plusMinutes(NOW, 10);
    const started = await h.service.verifyPickupOtp(
      RIDER,
      'rd_1',
      { otp: '1234' },
      { now: startAt, env: ENV },
    );
    expect(started).toMatchObject({
      rideId: 'rd_1',
      status: 'in_progress',
      startedAt: startAt.toISOString(),
    });
    ride = h.rides.rows[0];
    expect(ride.status).toBe('in_progress');
    expect(ride.startedAt).toEqual(startAt);
    expect(ride.pickupOtpVerifiedAt).toEqual(startAt);
    expect(ride.waiting).toMatchObject({
      status: 'stopped',
      stoppedAt: startAt.toISOString(),
      waitedSeconds: 600,
      waitedMinutes: 10,
      freeMinutes: 5,
      billableMinutes: 5,
      perMinutePaise: 100,
      billablePaise: 500,
      running: false,
    });
    expect(ride.arrival.pickup.otpVerifiedAt).toBe(startAt.toISOString());
    expect(ride.assignment).toMatchObject({ status: 'in_progress', isActive: true });
    expect(ride.events.at(-1)).toMatchObject({
      seq: 3,
      data: expect.objectContaining({ from: 'arrived_pickup', to: 'in_progress' }),
    });
    // Phase 6.4: verified 5 billable waiting minutes (500 paise) are folded
    // into the fare snapshot with transparent line items before the trip starts.
    expect(ride.fareSnapshot).toMatchObject({
      waitingFarePaise: 500,
      pickupCompensationPaise: 0,
      fareSubtotalPaise: 7100,
      platformFeeChargePaise: 300,
      totalChargePaise: 7400,
    });
    expect(ride.fareSnapshot.lineItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'waiting_charge',
          amountPaise: 500,
          quantity: 5,
          unitPaise: 100,
          verified: true,
          basis: 'geofence_verified_arrival',
        }),
        expect.objectContaining({
          code: 'pickup_compensation',
          amountPaise: 0,
          verified: false,
          basis: 'not_verified',
        }),
      ]),
    );
    expect(ride.fareFinalization).toMatchObject({
      version: 1,
      applied: true,
      locked: false,
      reason: 'TRIP_CHARGES_FINALIZED',
      waitingChargePaise: 500,
      pickupCompensationPaise: 0,
      previousTotalChargePaise: 6900,
      newTotalChargePaise: 7400,
    });
    expect(ride.amountDuePaise).toBe(7400);
    expect(ride.waiting).toMatchObject({
      evidence: { verified: true, distanceM: expect.any(Number) },
      source: 'geofence_verified_arrival',
    });
  });

  it('folds verified dead-mile pickup compensation into transparent fare line items and ignores tampered evidence', async () => {
    const h = buildHarness();
    await seedRide(h, {
      rateCardSnapshot: {
        waitingFreeMinutes: 5,
        waitingPerMinPaise: 150,
        freePickupKm: 2,
        pickupPerKmPaise: 300,
        platformFeePaise: 300,
        taxPct: 0,
      },
      pickupCompensation: {
        version: 1,
        verified: true,
        capturedAt: NOW.toISOString(),
        pickupRoadKm: 4.5,
        freePickupKm: 2,
        chargeableKm: 2.5,
        perKmPaise: 300,
        // Stored compensation is intentionally tampered; server re-derives 750.
        compensationPaise: 9999,
        currency: 'INR',
        source: 'provider-road',
        approximate: false,
        zoneFallbackAllowed: false,
        baseline: { lat: 17.45, lng: 78.45 },
        pickup: { lat: 17.44, lng: 78.44 },
      },
    });
    await h.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20, capturedAt: NOW.toISOString() },
      { now: NOW, env: ENV },
    );
    const started = await h.service.verifyPickupOtp(
      RIDER,
      'rd_1',
      { otp: '1234' },
      { now: plusMinutes(NOW, 10), env: ENV },
    );
    const ride = h.rides.rows[0];
    expect(ride.fareSnapshot).toMatchObject({
      waitingFarePaise: 750,
      pickupCompensationPaise: 750,
      fareSubtotalPaise: 8100,
      platformFeeChargePaise: 300,
      totalChargePaise: 8400,
    });
    expect(ride.fareSnapshot.lineItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'pickup_compensation',
          amountPaise: 750,
          quantity: 2.5,
          unitPaise: 300,
          verified: true,
          basis: 'routed_pickup_distance',
        }),
      ]),
    );
    expect(started).toMatchObject({
      fare: { waitingFarePaise: 750, pickupCompensationPaise: 750, totalChargePaise: 8400 },
      lineItems: expect.arrayContaining([
        expect.objectContaining({ code: 'pickup_compensation', amountPaise: 750, verified: true }),
      ]),
      waiting: { status: 'stopped', billableMinutes: 5, billablePaise: 750 },
    });
    expect(ride.amountDuePaise).toBe(8400);

    const tampered = buildHarness();
    await seedRide(tampered, {
      pickupCompensation: {
        version: 1,
        verified: true,
        capturedAt: NOW.toISOString(),
        pickupRoadKm: 4.5,
        compensationPaise: 9999,
        currency: 'INR',
        source: 'provider-road',
        approximate: true,
        zoneFallbackAllowed: false,
        baseline: { lat: 17.45, lng: 78.45 },
        pickup: { lat: 17.44, lng: 78.44 },
      },
    });
    await tampered.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20, capturedAt: NOW.toISOString() },
      { now: NOW, env: ENV },
    );
    await tampered.service.verifyPickupOtp(
      RIDER,
      'rd_1',
      { otp: '1234' },
      { now: plusMinutes(NOW, 10), env: ENV },
    );
    const tamperedRide = tampered.rides.rows[0];
    expect(tamperedRide.fareSnapshot).toMatchObject({
      waitingFarePaise: 500,
      pickupCompensationPaise: 0,
      fareSubtotalPaise: 7100,
      totalChargePaise: 7400,
    });
    expect(tamperedRide.fareFinalization.pickupCompensationEvidence).toMatchObject({
      verified: false,
      reason: 'PICKUP_ROUTE_APPROXIMATE_NOT_ALLOWED',
      compensationPaise: 0,
    });
  });

  it('never reprices a prepaid-locked fare at pickup verification', async () => {
    const h = buildHarness();
    await seedRide(h, {
      paymentStatus: 'paid',
      payment: {
        mode: 'online',
        status: 'paid',
        prepaid: true,
        phase: 'prepaid',
        amountDuePaise: 6900,
        amountPaidPaise: 6900,
      },
      amountDuePaise: 6900,
      amountPaidPaise: 6900,
    });
    await h.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20, capturedAt: NOW.toISOString() },
      { now: NOW, env: ENV },
    );
    await h.service.verifyPickupOtp(
      RIDER,
      'rd_1',
      { otp: '1234' },
      { now: plusMinutes(NOW, 10), env: ENV },
    );
    const ride = h.rides.rows[0];
    expect(ride.fareSnapshot).toMatchObject({
      waitingFarePaise: 0,
      totalChargePaise: 6900,
    });
    expect(ride.fareFinalization).toMatchObject({
      applied: false,
      locked: true,
      reason: 'PREPAID_FARE_LOCKED',
    });
    expect(ride.amountDuePaise).toBe(6900);
    expect(ride.waiting).toMatchObject({ status: 'stopped', billablePaise: 500 });
  });

  it('enforces geofence, GPS quality, assignment ownership and lease checks on arrival', async () => {
    const outside = buildHarness();
    await seedRide(outside);
    const err = await outside.service
      .arrivePickup(RIDER, 'rd_1', { lat: 17.442, lng: 78.44, accuracyM: 10 }, { now: NOW, env: ENV })
      .catch((e) => e);
    expect(err).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(err)).toMatchObject({ code: 'ARRIVAL_OUTSIDE_GEOFENCE' });
    expect(outside.rides.rows[0].status).toBe('en_route_pickup');

    const inaccurate = buildHarness();
    await seedRide(inaccurate);
    const accErr = await inaccurate.service
      .arrivePickup(RIDER, 'rd_1', { lat: 17.4403, lng: 78.4402, accuracyM: 500 }, { now: NOW, env: ENV })
      .catch((e) => e);
    expect(errorResponse(accErr)).toMatchObject({ code: 'ARRIVAL_ACCURACY_TOO_LOW' });

    const stale = buildHarness();
    await seedRide(stale);
    const staleErr = await stale.service
      .arrivePickup(
        RIDER,
        'rd_1',
        { lat: 17.4403, lng: 78.4402, accuracyM: 10, capturedAt: new Date(NOW.getTime() - 300_000) },
        { now: NOW, env: ENV },
      )
      .catch((e) => e);
    expect(errorResponse(staleErr)).toMatchObject({ code: 'ARRIVAL_LOCATION_STALE' });

    const spoofed = buildHarness();
    await seedRide(spoofed);
    spoofed.availabilities.rows[0].mockLocationFlagged = true;
    const spoofErr = await spoofed.service
      .arrivePickup(RIDER, 'rd_1', { lat: 17.4403, lng: 78.4402, accuracyM: 10 }, { now: NOW, env: ENV })
      .catch((e) => e);
    expect(errorResponse(spoofErr)).toMatchObject({ code: 'LOCATION_SPOOFED' });

    const wrongRider = buildHarness();
    await seedRide(wrongRider);
    await expect(
      wrongRider.service.arrivePickup(
        { companyId: 'comp_a', riderId: 'rider_2' },
        'rd_1',
        { lat: 17.4403, lng: 78.4402, accuracyM: 10 },
        { now: NOW, env: ENV },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const missingRide = buildHarness();
    await expect(
      missingRide.service.arrivePickup(RIDER, 'missing', { lat: 17.44, lng: 78.44 }, { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const badStatus = buildHarness();
    await seedRide(badStatus, { status: 'in_progress' });
    await expect(
      badStatus.service.arrivePickup(RIDER, 'rd_1', { lat: 17.4403, lng: 78.4402, accuracyM: 10 }, { now: NOW }),
    ).rejects.toBeInstanceOf(ConflictException);

    const revoked = buildHarness();
    await seedRide(revoked, {}, { lease: { leaseRevokedAt: NOW } });
    const revokedErr = await revoked.service
      .arrivePickup(RIDER, 'rd_1', { lat: 17.4403, lng: 78.4402, accuracyM: 10 }, { now: NOW })
      .catch((e) => e);
    expect(errorResponse(revokedErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'ASSIGNMENT_LEASE_REVOKED',
    });

    const expired = buildHarness();
    await seedRide(expired, {}, { lease: { leaseExpiresAt: new Date(NOW.getTime() - 1000) } });
    const expiredErr = await expired.service
      .arrivePickup(RIDER, 'rd_1', { lat: 17.4403, lng: 78.4402, accuracyM: 10 }, { now: NOW })
      .catch((e) => e);
    expect(errorResponse(expiredErr)).toMatchObject({ reasonCode: 'ASSIGNMENT_LEASE_EXPIRED' });
  });

  it('verifies pickup OTP with attempt/expiry caps and requires arrival evidence', async () => {
    const h = buildHarness();
    await seedRide(h);
    await h.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20 },
      { now: NOW, env: ENV },
    );
    const wrong = await h.service
      .verifyPickupOtp(RIDER, 'rd_1', { otp: '9999' }, { now: plusMinutes(NOW, 1), env: ENV })
      .catch((e) => e);
    expect(wrong).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(wrong)).toMatchObject({ code: 'RIDE_OTP_INVALID', attemptsRemaining: 4 });
    expect(h.rides.rows[0].pickupOtpAttempts).toBe(1);
    expect(h.rides.rows[0].status).toBe('arrived_pickup');

    const maxed = buildHarness();
    await seedRide(maxed);
    await maxed.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20 },
      { now: NOW, env: ENV },
    );
    maxed.rides.rows[0].pickupOtpAttempts = 3;
    const maxErr = await maxed.service
      .verifyPickupOtp(RIDER, 'rd_1', { otp: '1234' }, { now: plusMinutes(NOW, 1), env: { RIDE_OTP_MAX_ATTEMPTS: '3' } })
      .catch((e) => e);
    expect(maxErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(maxErr)).toMatchObject({ code: 'RIDE_OTP_MAX_ATTEMPTS' });

    const expired = buildHarness();
    await seedRide(expired);
    await expired.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20 },
      { now: NOW, env: ENV },
    );
    expired.rides.rows[0].pickupOtpExpiresAt = new Date(NOW.getTime() - 1000);
    const expErr = await expired.service
      .verifyPickupOtp(RIDER, 'rd_1', { otp: '1234' }, { now: plusMinutes(NOW, 1), env: ENV })
      .catch((e) => e);
    expect(expErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(expErr)).toMatchObject({ code: 'RIDE_OTP_EXPIRED' });

    const noEvidence = buildHarness();
    await seedRide(noEvidence, {
      status: 'arrived_pickup',
      arrival: {},
      arrivedPickupAt: NOW,
    });
    const evidenceErr = await noEvidence.service
      .verifyPickupOtp(RIDER, 'rd_1', { otp: '1234' }, { now: plusMinutes(NOW, 2), env: ENV })
      .catch((e) => e);
    expect(evidenceErr).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(evidenceErr)).toMatchObject({ code: 'RIDE_WAITING_NOT_VERIFIED' });
    expect(noEvidence.rides.rows[0].status).toBe('arrived_pickup');
  });

  it('arrives at drop within geofence and moves to payment_pending on drop OTP', async () => {
    const h = buildHarness();
    await seedRide(h);
    const arrivePickupAt = NOW;
    const startAt = plusMinutes(NOW, 10);
    const dropArriveAt = plusMinutes(NOW, 25);
    const dropVerifyAt = plusMinutes(NOW, 26);
    await h.service.arrivePickup(
      RIDER,
      'rd_1',
      { lat: 17.4403, lng: 78.4402, accuracyM: 20 },
      { now: arrivePickupAt, env: ENV },
    );
    await h.service.verifyPickupOtp(RIDER, 'rd_1', { otp: '1234' }, { now: startAt, env: ENV });
    // Move server-verified location near drop for drop arrival.
    h.availabilities.rows[0].lat = 17.4502;
    h.availabilities.rows[0].lng = 78.4601;
    h.availabilities.rows[0].lastLocationAt = new Date(dropArriveAt.getTime() - 3000);
    h.availabilities.rows[0].lastHeartbeatAt = new Date(dropArriveAt.getTime() - 3000);

    const ack = await h.service.arriveDrop(
      RIDER,
      'rd_1',
      { lat: 17.4503, lng: 78.4601, accuracyM: 20 },
      { now: dropArriveAt, env: ENV },
    );
    expect(ack).toMatchObject({ ok: true, rideId: 'rd_1', status: 'arrived_drop' });
    let ride = h.rides.rows[0];
    expect(ride.status).toBe('arrived_drop');
    expect(ride.arrivedDropAt).toEqual(dropArriveAt);
    expect(ride.arrival.drop).toMatchObject({ stage: 'drop', verified: true });
    expect(ride.arrival.pickup.verified).toBe(true);
    expect(ride.assignment).toMatchObject({ status: 'arrived_drop', isActive: true });

    const repeat = await h.service.arriveDrop(
      RIDER,
      'rd_1',
      { lat: 17.4503, lng: 78.4601, accuracyM: 20 },
      { now: dropArriveAt, env: ENV },
    );
    expect(repeat).toMatchObject({ ok: true, status: 'arrived_drop' });
    expect(h.rides.rows[0].events).toHaveLength(4);

    // Missing drop arrival evidence blocks OTP verification.
    const noEvidence = buildHarness();
    await seedRide(noEvidence, { status: 'arrived_drop', arrival: {} });
    const noEvErr = await noEvidence.service
      .verifyDropOtp(RIDER, 'rd_1', { otp: '1234' }, { now: dropVerifyAt, env: ENV })
      .catch((e) => e);
    expect(noEvErr).toBeInstanceOf(ConflictException);
    expect(errorResponse(noEvErr)).toMatchObject({ reasonCode: 'ARRIVAL_NOT_VERIFIED' });

    const wrong = await h.service
      .verifyDropOtp(RIDER, 'rd_1', { otp: '0000' }, { now: dropVerifyAt, env: ENV })
      .catch((e) => e);
    expect(wrong).toBeInstanceOf(UnprocessableEntityException);
    expect(errorResponse(wrong)).toMatchObject({ code: 'RIDE_OTP_INVALID' });
    expect(h.rides.rows[0].dropOtpAttempts).toBe(1);

    const dto = await h.service.verifyDropOtp(
      RIDER,
      'rd_1',
      { otp: '1234' },
      { now: dropVerifyAt, env: ENV },
    );
    expect(dto).toMatchObject({ rideId: 'rd_1', status: 'payment_pending' });
    ride = h.rides.rows[0];
    expect(ride.status).toBe('payment_pending');
    expect(ride.paymentPendingAt).toEqual(dropVerifyAt);
    expect(ride.dropOtpVerifiedAt).toEqual(dropVerifyAt);
    expect(ride.arrival.drop.otpVerifiedAt).toBe(dropVerifyAt.toISOString());
    expect(ride.trip).toMatchObject({ endedAt: dropVerifyAt.toISOString(), endedBy: 'driver_drop_verify' });
    expect(ride.waiting).toMatchObject({ billableMinutes: 5, billablePaise: 500 });
    expect(ride.assignment).toMatchObject({ status: 'payment_pending', isActive: true });
    expect(ride.events.at(-1)).toMatchObject({
      data: expect.objectContaining({ from: 'arrived_drop', to: 'payment_pending' }),
    });
  });

  it('rejects drop arrival outside geofence and drop OTP without configured hash', async () => {
    const outside = buildHarness();
    await seedRide(outside, { status: 'in_progress' });
    outside.availabilities.rows[0].lat = 17.4502;
    outside.availabilities.rows[0].lng = 78.4601;
    outside.availabilities.rows[0].lastLocationAt = new Date(NOW.getTime() - 3000);
    const err = await outside.service
      .arriveDrop(RIDER, 'rd_1', { lat: 17.452, lng: 78.46, accuracyM: 10 }, { now: NOW, env: ENV })
      .catch((e) => e);
    expect(errorResponse(err)).toMatchObject({ code: 'ARRIVAL_OUTSIDE_GEOFENCE' });
    expect(outside.rides.rows[0].status).toBe('in_progress');

    const noHash = buildHarness();
    await seedRide(noHash, {
      status: 'arrived_drop',
      dropOtpHash: undefined,
      arrival: { drop: { verified: true } },
    });
    const hashErr = await noHash.service
      .verifyDropOtp(RIDER, 'rd_1', { otp: '1234' }, { now: plusMinutes(NOW, 1), env: ENV })
      .catch((e) => e);
    expect(errorResponse(hashErr)).toMatchObject({ code: 'RIDE_OTP_NOT_ISSUED' });
  });
});
