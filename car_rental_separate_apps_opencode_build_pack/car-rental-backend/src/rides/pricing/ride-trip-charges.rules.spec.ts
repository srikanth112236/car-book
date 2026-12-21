import {
  buildRideFareLineItems,
  buildRideWaitingMeter,
  evaluateRideStoppedWaitingCharge,
  finalizeRideTripCharges,
} from './ride-trip-charges.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const ARRIVED_AT = new Date(NOW.getTime() - 10 * 60_000);

function buildRide(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    status: 'arrived_pickup',
    paymentStatus: 'pending',
    arrival: {
      pickup: {
        stage: 'pickup',
        verified: true,
        startedAt: ARRIVED_AT.toISOString(),
        distanceM: 24.5,
        radiusM: 100,
        maxAccuracyM: 150,
        request: { lat: 17.4403, lng: 78.4402, accuracyM: 15, capturedAt: ARRIVED_AT.toISOString() },
      },
    },
    arrivedPickupAt: ARRIVED_AT,
    rateCardSnapshot: {
      waitingFreeMinutes: 5,
      waitingPerMinPaise: 150,
      freePickupKm: 2,
      pickupPerKmPaise: 300,
      platformFeePaise: 300,
      taxPct: 5,
    },
    fareSnapshot: {
      baseFarePaise: 2000,
      distanceFarePaise: 3600,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 6600,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 6900,
      currency: 'INR',
    },
    appliedSnapshot: {
      roadKm: 6,
      includedKm: 2,
      chargeableKm: 4,
      durationMin: 10,
      waitingMinutes: 0,
      waitingFreeMinutes: 5,
      waitingBillableMinutes: 0,
      pickupRoadKm: 0,
      freePickupKm: 2,
      pickupChargeableKm: 0,
      platformFeeWaived: false,
      taxPct: 5,
    },
    pickupCompensation: {
      version: 1,
      verified: true,
      capturedAt: ARRIVED_AT.toISOString(),
      pickupRoadKm: 4.5,
      freePickupKm: 2,
      chargeableKm: 2.5,
      perKmPaise: 300,
      compensationPaise: 750,
      currency: 'INR',
      source: 'provider-road',
      approximate: false,
      zoneFallbackAllowed: false,
      baseline: { lat: 17.45, lng: 78.45 },
      pickup: { lat: 17.44, lng: 78.44 },
    },
    payment: { mode: 'online', status: 'pending', amountDuePaise: 6900 },
    ...overrides,
  };
}

describe('waiting meter and trip charge finalization rules (Phase 6.4)', () => {
  it('builds a running waiting meter only from verified geofence arrival evidence', () => {
    const running = buildRideWaitingMeter(
      buildRide({ arrivedPickupAt: new Date(NOW.getTime() - 7 * 60_000), waiting: {} }),
      NOW,
    );
    expect(running).toMatchObject({
      status: 'running',
      running: true,
      arrivalVerified: true,
      waitedSeconds: 420,
      waitedMinutes: 7,
      freeMinutes: 5,
      billableMinutes: 2,
      perMinutePaise: 150,
      billablePaise: 300,
      source: 'geofence_verified_arrival',
      evidence: { verified: true, distanceM: 24.5, radiusM: 100 },
    });
    expect(running?.graceEndsAt).toBe(
      new Date(NOW.getTime() - 7 * 60_000 + 5 * 60_000).toISOString(),
    );

    const unverified = buildRideWaitingMeter(
      buildRide({ arrival: {}, waiting: { freeMinutes: 5, perMinutePaise: 150 } }),
      NOW,
    );
    expect(unverified).toMatchObject({
      status: 'unverified',
      running: false,
      arrivalVerified: false,
      billablePaise: 0,
      reason: 'ARRIVAL_NOT_VERIFIED',
    });
    expect(buildRideWaitingMeter({ rideId: 'x' }, NOW)).toBeNull();

    const stoppedAt = new Date(ARRIVED_AT.getTime() + 8 * 60_000);
    const stopped = buildRideWaitingMeter(
      buildRide({
        status: 'in_progress',
        startedAt: stoppedAt,
        waiting: {
          status: 'stopped',
          running: false,
          arrivalVerified: true,
          arrivedAt: ARRIVED_AT.toISOString(),
          computedAt: stoppedAt.toISOString(),
          endedAt: stoppedAt.toISOString(),
          waitedSeconds: 480,
          waitedMinutes: 8,
          freeMinutes: 5,
          billableMinutes: 3,
          perMinutePaise: 150,
          billablePaise: 450,
          graceEndsAt: new Date(ARRIVED_AT.getTime() + 5 * 60_000).toISOString(),
          stoppedAt: stoppedAt.toISOString(),
        },
      }),
      new Date(stoppedAt.getTime() + 60_000),
    );
    expect(stopped).toMatchObject({
      status: 'stopped',
      running: false,
      billableMinutes: 3,
      billablePaise: 450,
      stoppedAt: stoppedAt.toISOString(),
    });
  });

  it('folds verified waiting + pickup compensation into transparent line items and recomputes totals', () => {
    const ride = buildRide();
    const stopped = evaluateRideStoppedWaitingCharge(ride, NOW);
    expect(stopped.waiting).toMatchObject({ billableMinutes: 5, billablePaise: 750 });
    expect(stopped.snapshot).toMatchObject({
      status: 'stopped',
      arrivalVerified: true,
      billableMinutes: 5,
      billablePaise: 750,
    });

    const result = finalizeRideTripCharges({ ride, now: NOW });
    expect(result).toMatchObject({
      applied: true,
      reason: 'TRIP_CHARGES_FINALIZED',
      commissionBasePaise: 8100,
      amountDuePaise: 8805,
      fareSnapshot: {
        baseFarePaise: 2000,
        distanceFarePaise: 3600,
        timeFarePaise: 1000,
        nightFarePaise: 0,
        waitingFarePaise: 750,
        pickupCompensationPaise: 750,
        extraStopFarePaise: 0,
        fareSubtotalPaise: 8100,
        platformFeePaise: 300,
        platformFeeChargePaise: 300,
        taxPaise: 405,
        passThroughPaise: 0,
        totalChargePaise: 8805,
        currency: 'INR',
        lineItemsVersion: 1,
      },
      appliedSnapshot: {
        waitingMinutes: 10,
        waitingFreeMinutes: 5,
        waitingBillableMinutes: 5,
        pickupRoadKm: 4.5,
        freePickupKm: 2,
        pickupChargeableKm: 2.5,
        taxPct: 5,
      },
      payment: { amountDuePaise: 8805 },
      fareFinalization: {
        version: 1,
        applied: true,
        locked: false,
        waitingChargePaise: 750,
        pickupCompensationPaise: 750,
        previousTotalChargePaise: 6900,
        newTotalChargePaise: 8805,
        newSubtotalPaise: 8100,
        waitingEvidence: { arrivalVerified: true, billablePaise: 750 },
        pickupCompensationEvidence: { verified: true, compensationPaise: 750 },
      },
    });
    const lines = result.fareSnapshot!.lineItems as any[];
    const fareLines = lines.filter((line) => line.kind === 'fare');
    expect(fareLines.reduce((sum, line) => sum + line.amountPaise, 0)).toBe(8100);
    expect(lines.reduce((sum, line) => sum + line.amountPaise, 0)).toBe(8805);
    expect(lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'waiting_charge',
          amountPaise: 750,
          quantity: 5,
          unitPaise: 150,
          verified: true,
          basis: 'geofence_verified_arrival',
        }),
        expect.objectContaining({
          code: 'pickup_compensation',
          amountPaise: 750,
          quantity: 2.5,
          unitPaise: 300,
          verified: true,
          basis: 'routed_pickup_distance',
        }),
        expect.objectContaining({ code: 'platform_fee', amountPaise: 300, kind: 'fee' }),
        expect.objectContaining({ code: 'tax', amountPaise: 405, kind: 'tax' }),
      ]),
    );
  });

  it('charges zero waiting and zero pickup compensation when evidence is unverified or missing', () => {
    const unverified = buildRide({
      arrival: {},
      pickupCompensation: { verified: false, reason: 'LOCATION_SPOOFED', compensationPaise: 9999 },
    });
    const result = finalizeRideTripCharges({ ride: unverified, now: NOW });
    expect(result.applied).toBe(true);
    expect(result.fareSnapshot).toMatchObject({
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      fareSubtotalPaise: 6600,
      taxPaise: 0,
      totalChargePaise: 6900,
    });
    expect(result.fareFinalization).toMatchObject({
      applied: true,
      waitingChargePaise: 0,
      pickupCompensationPaise: 0,
      waitingEvidence: { arrivalVerified: false, reason: 'ARRIVAL_NOT_VERIFIED' },
    });
    expect(result.fareFinalization.pickupCompensationEvidence).toMatchObject({
      verified: false,
      compensationPaise: 0,
    });
    const lines = result.fareSnapshot!.lineItems as any[];
    expect(lines.find((line) => line.code === 'waiting_charge')).toMatchObject({
      amountPaise: 0,
      verified: false,
      basis: 'not_verified',
    });
    expect(lines.find((line) => line.code === 'pickup_compensation')).toMatchObject({
      amountPaise: 0,
      verified: false,
      basis: 'not_verified',
    });

    const missingPickup = buildRide({ pickupCompensation: undefined });
    const second = finalizeRideTripCharges({ ride: missingPickup, now: NOW });
    expect(second.fareSnapshot).toMatchObject({
      waitingFarePaise: 750,
      pickupCompensationPaise: 0,
      fareSubtotalPaise: 7350,
      taxPaise: 368,
      totalChargePaise: 8018,
    });
  });

  it('never reprices prepaid-locked fares and is idempotent after finalization', () => {
    for (const lockedOverride of [
      { paymentStatus: 'paid', payment: { status: 'paid', amountDuePaise: 6900, amountPaidPaise: 6900 } },
      { payment: { status: 'pending', prepaid: true, phase: 'prepaid', amountDuePaise: 6900 } },
      { payment: { status: 'pending', order: { paymentStage: 'prepaid' }, amountDuePaise: 6900 } },
    ]) {
      const locked = finalizeRideTripCharges({ ride: buildRide(lockedOverride as any), now: NOW });
      expect(locked).toMatchObject({
        applied: false,
        locked: true,
        reason: 'PREPAID_FARE_LOCKED',
        fareFinalization: {
          applied: false,
          locked: true,
          reason: 'PREPAID_FARE_LOCKED',
          waitingEvidence: { arrivalVerified: true, billablePaise: 750 },
          pickupCompensationEvidence: { verified: true, compensationPaise: 750 },
        },
      });
      expect(locked.fareSnapshot).toBeUndefined();
      expect(locked.fareFinalization.lineItems).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'waiting_charge' }),
          expect.objectContaining({ code: 'pickup_compensation' }),
        ]),
      );
    }

    const first = finalizeRideTripCharges({ ride: buildRide(), now: NOW });
    const finalizedRide = {
      ...buildRide(),
      fareSnapshot: first.fareSnapshot,
      fareFinalization: first.fareFinalization,
    };
    const replay = finalizeRideTripCharges({ ride: finalizedRide, now: new Date(NOW.getTime() + 5000) });
    expect(replay).toMatchObject({
      applied: false,
      reason: 'TRIP_CHARGES_ALREADY_FINALIZED',
      fareFinalization: first.fareFinalization,
    });
    expect(replay.fareSnapshot).toBeUndefined();
  });

  it('handles partial legacy snapshots safely and fails closed on malformed snapshots', () => {
    const partial = buildRide({
      fareSnapshot: {
        fareSubtotalPaise: 6600,
        platformFeeChargePaise: 300,
        waitingFarePaise: 0,
        totalChargePaise: 6900,
        currency: 'INR',
      },
      appliedSnapshot: {},
      rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 100, platformFeePaise: 300 },
      pickupCompensation: undefined,
    });
    const result = finalizeRideTripCharges({ ride: partial, now: NOW });
    expect(result.fareSnapshot).toMatchObject({
      baseFarePaise: 6600,
      waitingFarePaise: 500,
      fareSubtotalPaise: 7100,
      platformFeeChargePaise: 300,
      totalChargePaise: 7400,
    });
    expect((result.fareSnapshot!.lineItems as any[]).reduce((sum, line) => sum + line.amountPaise, 0)).toBe(7400);

    const malformed = buildRide({ fareSnapshot: { fareSubtotalPaise: 'bad', totalChargePaise: 6900 } });
    const invalid = finalizeRideTripCharges({ ride: malformed, now: NOW });
    expect(invalid).toMatchObject({
      applied: false,
      reason: 'FARE_SNAPSHOT_INVALID',
      fareFinalization: { applied: false, reason: 'FARE_SNAPSHOT_INVALID' },
    });
    expect(invalid.fareSnapshot).toBeUndefined();

    const lines = buildRideFareLineItems(
      { baseFarePaise: 100, totalChargePaise: 100, currency: 'INR' },
      { applied: {}, waiting: null, pickup: null },
    );
    expect(lines.find((line) => line.code === 'base_fare')).toMatchObject({ amountPaise: 100 });
    expect(lines.find((line) => line.code === 'waiting_charge')).toMatchObject({
      amountPaise: 0,
      verified: false,
      basis: 'not_verified',
    });
  });
});
