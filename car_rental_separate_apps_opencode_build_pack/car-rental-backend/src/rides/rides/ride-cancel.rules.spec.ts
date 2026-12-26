import { ConflictException } from '@nestjs/common';
import {
  buildRideCancellationSnapshot,
  evaluateRideCancellation,
  normalizeRideCancellationPolicy,
  resolveRideCancellationCustomerFee,
  RIDE_DEFAULT_CANCELLATION_POLICY,
} from './ride-cancel.rules';

const NOW = new Date('2026-12-20T06:00:00.000Z');

function minutesAgo(mins: number): string {
  return new Date(NOW.getTime() - mins * 60000).toISOString();
}

function ride(overrides: Record<string, any> = {}) {
  return {
    status: 'driver_assigned',
    createdAt: minutesAgo(15),
    assignedAt: minutesAgo(10),
    totalChargePaise: 10000,
    amountPaidPaise: 10000,
    paymentStatus: 'paid',
    cancellationPolicy: {
      freeWindowMinutes: 3,
      freeIfDriverNotMovedMinutes: 3,
      customerFeePaise: 500,
      driverPenaltyPaise: 200,
      noShowFeePaise: 400,
    },
    ...overrides,
  };
}

function thrown(fn: () => any): any {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

describe('ride cancellation rules v1 (Phase 2.3)', () => {
  it('normalizes policy defaults and rejects negative/unknown values', () => {
    expect(normalizeRideCancellationPolicy(null)).toEqual(RIDE_DEFAULT_CANCELLATION_POLICY);
    expect(normalizeRideCancellationPolicy({})).toEqual(RIDE_DEFAULT_CANCELLATION_POLICY);
    expect(
      normalizeRideCancellationPolicy({
        freeWindowMinutes: '5',
        freeIfDriverNotMovedMinutes: -1,
        customerFeePaise: 750.9,
        driverPenaltyPaise: -100,
        noShowFeePaise: 'bad',
      } as any),
    ).toEqual({
      freeWindowMinutes: 5,
      freeIfDriverNotMovedMinutes: 3,
      customerFeePaise: 750,
      driverPenaltyPaise: 0,
      noShowFeePaise: 0,
      wrongWayWaiverEnabled: true,
      wrongWayHeadingThresholdDegrees: 120,
      wrongWayMinSpeedKmh: 5,
      customerFeeMatrix: {
        afterAssignBeforeArrivalPaise: 750,
        arrivedPickupNoShowPaise: 750,
        perVehicleClass: {},
      },
      driverPenaltyPolicy: {
        postAcceptCancelPenaltyPaise: 0,
        postAcceptCancelCooldownMinutes: 0,
        noShowPenaltyPaise: 0,
        noShowCooldownMinutes: 0,
        appealWindowHours: 48,
        exemptReasonCodes: [],
      },
    });
  });

  it('waives customer fees before assignment, inside the free window, or with GPS non-movement/moving-away evidence', () => {
    const searching = evaluateRideCancellation({
      ride: ride({ status: 'searching_driver', assignedAt: null, amountPaidPaise: 0, paymentStatus: 'pending' }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(searching).toMatchObject({
      allowed: true,
      fromStatus: 'searching_driver',
      toStatus: 'cancelled_by_customer',
      feePaise: 0,
      refundDuePaise: 0,
      waived: true,
      waiverReason: 'NO_DRIVER_ASSIGNED',
    });

    const freeWindow = evaluateRideCancellation({
      ride: ride({ assignedAt: minutesAgo(2) }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(freeWindow).toMatchObject({
      toStatus: 'cancelled_by_customer',
      feePaise: 0,
      refundDuePaise: 10000,
      waived: true,
      waiverReason: 'FREE_WINDOW',
    });

    const notMoved = evaluateRideCancellation({
      ride: ride(),
      cancelledBy: 'customer',
      now: NOW,
      driverMovement: { tracked: true, movedTowardPickup: false, stationaryMinutes: 4 },
    });
    expect(notMoved).toMatchObject({
      feePaise: 0,
      refundDuePaise: 10000,
      waived: true,
      waiverReason: 'DRIVER_NOT_MOVED',
    });

    const movingAway = evaluateRideCancellation({
      ride: ride(),
      cancelledBy: 'customer',
      now: NOW,
      driverMovement: { tracked: true, movingAway: true },
    });
    expect(movingAway).toMatchObject({
      feePaise: 0,
      refundDuePaise: 10000,
      waived: true,
      waiverReason: 'DRIVER_MOVING_AWAY',
    });
  });

  it('charges the zone customer fee beyond the free window when the driver is moving toward pickup', () => {
    const charged = evaluateRideCancellation({
      ride: ride(),
      cancelledBy: 'customer',
      now: NOW,
      reasonCode: 'plans_changed',
      driverMovement: { tracked: true, movedTowardPickup: true, stationaryMinutes: 1 },
    });
    expect(charged).toMatchObject({
      allowed: true,
      fromStatus: 'driver_assigned',
      toStatus: 'cancelled_by_customer',
      cancelledBy: 'customer',
      feePaise: 500,
      refundDuePaise: 9500,
      driverCompensationPaise: 200,
      waived: false,
      reasonCode: 'plans_changed',
      policySnapshot: {
        freeWindowMinutes: 3,
        freeIfDriverNotMovedMinutes: 3,
        customerFeePaise: 500,
        driverPenaltyPaise: 200,
        noShowFeePaise: 400,
      },
      computedAt: NOW.toISOString(),
    });
    expect(charged.waiverReason).toBeUndefined();

    // Fee is capped at the locked total charge.
    const capped = evaluateRideCancellation({
      ride: ride({
        totalChargePaise: 300,
        amountPaidPaise: 300,
        cancellationPolicy: { freeWindowMinutes: 1, customerFeePaise: 900 },
      }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(capped.feePaise).toBe(300);
    expect(capped.refundDuePaise).toBe(0);
  });

  it('gives driver cancellations no customer fee and a full refund, and validates locked transitions', () => {
    const driverCancel = evaluateRideCancellation({
      ride: ride({ status: 'en_route_pickup' }),
      cancelledBy: 'driver',
      now: NOW,
      reasonCode: 'vehicle_issue',
    });
    expect(driverCancel).toMatchObject({
      toStatus: 'cancelled_by_driver',
      feePaise: 0,
      refundDuePaise: 10000,
      driverCompensationPaise: 0,
      waived: true,
      waiverReason: 'DRIVER_CANCEL',
    });

    const opsCancel = evaluateRideCancellation({
      ride: ride({ status: 'arrived_pickup' }),
      cancelledBy: 'ops',
      now: NOW,
    });
    expect(opsCancel.toStatus).toBe('cancelled_by_customer');

    const inProgressError = thrown(() =>
      evaluateRideCancellation({
        ride: ride({ status: 'in_progress' }),
        cancelledBy: 'customer',
        now: NOW,
      }),
    );
    expect(inProgressError).toBeInstanceOf(ConflictException);
    expect(inProgressError.getResponse()).toMatchObject({ code: 'RIDE_INVALID_TRANSITION' });

    const driverSearching = thrown(() =>
      evaluateRideCancellation({
        ride: ride({ status: 'searching_driver', assignedAt: null }),
        cancelledBy: 'driver',
        now: NOW,
      }),
    );
    expect(driverSearching).toBeInstanceOf(ConflictException);

    const unknown = thrown(() =>
      evaluateRideCancellation({
        ride: ride({ status: 'bogus' }),
        cancelledBy: 'customer',
        now: NOW,
      }),
    );
    expect(unknown).toBeInstanceOf(ConflictException);
    expect(() => evaluateRideCancellation({ ride: null as any, cancelledBy: 'customer' })).toThrow(
      ConflictException,
    );
  });

  it('builds a persisted cancellation snapshot with policy evidence', () => {
    const evaluation = evaluateRideCancellation({
      ride: ride(),
      cancelledBy: 'customer',
      now: NOW,
      reasonCode: 'found_another_ride',
    });
    const snapshot = buildRideCancellationSnapshot(evaluation, {
      reasonCode: 'found_another_ride',
      note: 'booked elsewhere',
      actorId: 'cust_1',
      now: NOW,
    });
    expect(snapshot).toMatchObject({
      cancelledBy: 'customer',
      toStatus: 'cancelled_by_customer',
      reasonCode: 'found_another_ride',
      note: 'booked elsewhere',
      actorId: 'cust_1',
      feePaise: 500,
      refundDuePaise: 9500,
      driverCompensationPaise: 200,
      waived: false,
      policySnapshot: evaluation.policySnapshot,
      cancelledAt: NOW.toISOString(),
    });
  });
});

describe('ride cancellation pickup/waiting charges + evidence snapshots (Phase 3.5)', () => {
  it('charges pickup/no-show fee + verified waiting charge after arrived_pickup with evidence breakdown', () => {
    const evaluation = evaluateRideCancellation({
      ride: ride({
        status: 'arrived_pickup',
        arrivedPickupAt: minutesAgo(10),
        arrival: {
          pickup: {
            verified: true,
            startedAt: minutesAgo(10),
            distanceM: 18.5,
            radiusM: 100,
            maxAccuracyM: 150,
            request: { lat: 17.4402, lng: 78.4401, accuracyM: 20, capturedAt: minutesAgo(10) },
          },
        },
        rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
      }),
      cancelledBy: 'customer',
      now: NOW,
      reasonCode: 'no_show',
      requestLocation: { lat: 17.44, lng: 78.44 },
    });
    expect(evaluation).toMatchObject({
      toStatus: 'cancelled_by_customer',
      waived: false,
      feePaise: 900,
      refundDuePaise: 9100,
      driverCompensationPaise: 200,
      chargeBreakdown: {
        cancellationFeePaise: 0,
        pickupChargePaise: 400,
        waitingChargePaise: 500,
        payableBeforeCapPaise: 900,
        capApplied: false,
        totalChargePaise: 10000,
        chargedPaise: 900,
      },
      pickupCharge: { applied: true, feeType: 'pickup_no_show', arrivalVerified: true, chargePaise: 400 },
      waiting: {
        arrivalVerified: true,
        waitedMinutes: 10,
        freeMinutes: 5,
        billableMinutes: 5,
        perMinutePaise: 100,
        billablePaise: 500,
        running: false,
      },
      evidence: {
        cancelledBy: 'customer',
        fromStatus: 'arrived_pickup',
        freeWindowMinutes: 3,
        freeIfDriverNotMovedMinutes: 3,
        pickupArrival: { present: true, verified: true, distanceM: 18.5, radiusM: 100 },
        waiting: { arrivalVerified: true, billablePaise: 500 },
        requestLocation: { lat: 17.44, lng: 78.44 },
        driverMovement: { tracked: false, sufficientEvidence: false, reason: 'NO_MOVEMENT_EVIDENCE' },
      },
    });
    expect(evaluation.waiverReason).toBeUndefined();
    expect(evaluation.evidence.assignedAt).toBe(minutesAgo(10));
    expect(evaluation.evidence.elapsedSinceAssignedMinutes).toBe(10);
  });

  it('caps pickup + waiting charges at the locked total charge and ignores pre-arrival movement waivers after arrival', () => {
    const capped = evaluateRideCancellation({
      ride: ride({
        status: 'arrived_pickup',
        totalChargePaise: 300,
        amountPaidPaise: 300,
        arrivedPickupAt: minutesAgo(10),
        arrival: { pickup: { verified: true, startedAt: minutesAgo(10) } },
        rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
      }),
      cancelledBy: 'customer',
      now: NOW,
      driverMovement: { tracked: true, movedTowardPickup: false, movingAway: true, stationaryMinutes: 5 },
    });
    expect(capped).toMatchObject({
      feePaise: 300,
      refundDuePaise: 0,
      waived: false,
      chargeBreakdown: {
        pickupChargePaise: 400,
        waitingChargePaise: 500,
        payableBeforeCapPaise: 900,
        capApplied: true,
        chargedPaise: 300,
      },
    });
    expect(capped.waiverReason).toBeUndefined();
    expect(capped.evidence.driverMovement).toMatchObject({ tracked: true, movingAway: true, stationaryMinutes: 5 });
  });

  it('records zero waiting without verified arrival evidence and falls back to customer fee when no-show fee is unset', () => {
    const unverified = evaluateRideCancellation({
      ride: ride({
        status: 'arrived_pickup',
        arrivedPickupAt: minutesAgo(10),
        arrival: {},
        waiting: { freeMinutes: 5, perMinutePaise: 100 },
        rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
      }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(unverified).toMatchObject({
      feePaise: 400,
      refundDuePaise: 9600,
      pickupCharge: { applied: true, arrivalVerified: false, chargePaise: 400 },
      waiting: { arrivalVerified: false, billablePaise: 0, reason: 'ARRIVAL_NOT_VERIFIED' },
    });

    const fallback = evaluateRideCancellation({
      ride: ride({
        status: 'arrived_pickup',
        assignedAt: new Date(NOW.getTime() - 30_000),
        arrivedPickupAt: minutesAgo(1),
        arrival: { pickup: { verified: true, startedAt: minutesAgo(1) } },
        cancellationPolicy: {
          freeWindowMinutes: 1,
          freeIfDriverNotMovedMinutes: 3,
          customerFeePaise: 350,
          noShowFeePaise: 0,
        },
      }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(fallback.feePaise).toBe(0);
    expect(fallback.waiverReason).toBe('FREE_WINDOW');

    const beyondWindow = evaluateRideCancellation({
      ride: ride({
        status: 'arrived_pickup',
        assignedAt: minutesAgo(10),
        arrivedPickupAt: minutesAgo(2),
        arrival: { pickup: { verified: true, startedAt: minutesAgo(2) } },
        cancellationPolicy: {
          freeWindowMinutes: 3,
          freeIfDriverNotMovedMinutes: 3,
          customerFeePaise: 350,
          noShowFeePaise: 0,
        },
      }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(beyondWindow).toMatchObject({
      feePaise: 350,
      pickupCharge: { feeType: 'pickup_no_show', chargePaise: 350 },
      waiting: { billablePaise: 0 },
    });
  });
});

describe('ride cancellation policy v2 (Phase 6.3)', () => {
  const matrixPolicy = {
    freeWindowMinutes: 3,
    freeIfDriverNotMovedMinutes: 3,
    customerFeePaise: 500,
    noShowFeePaise: 700,
    driverPenaltyPaise: 200,
    customerFeeMatrix: {
      afterAssignBeforeArrivalPaise: 600,
      arrivedPickupNoShowPaise: 800,
      perVehicleClass: {
        BIKE: { afterAssignBeforeArrivalPaise: 300, arrivedPickupNoShowPaise: 500 },
        CAB_SUV: { afterAssignBeforeArrivalPaise: 1000, arrivedPickupNoShowPaise: 1500 },
      },
    },
    wrongWayWaiverEnabled: true,
    wrongWayHeadingThresholdDegrees: 120,
    wrongWayMinSpeedKmh: 5,
  };

  it('resolves the zone customer fee matrix by stage and vehicle class with legacy fallbacks', () => {
    expect(
      resolveRideCancellationCustomerFee(matrixPolicy, {
        stage: 'after_assign_before_arrival',
        vehicleClass: 'BIKE',
      }),
    ).toEqual({
      stage: 'after_assign_before_arrival',
      vehicleClass: 'BIKE',
      feePaise: 300,
      source: 'vehicle_class',
    });
    expect(
      resolveRideCancellationCustomerFee(matrixPolicy, {
        stage: 'arrived_pickup_no_show',
        vehicleClass: 'CAB_SUV',
      }),
    ).toMatchObject({ feePaise: 1500, source: 'vehicle_class' });
    expect(
      resolveRideCancellationCustomerFee(matrixPolicy, {
        stage: 'after_assign_before_arrival',
        vehicleClass: 'AUTO',
      }),
    ).toMatchObject({ feePaise: 600, source: 'matrix' });
    // Legacy fields derive the matrix when not supplied.
    const legacy = normalizeRideCancellationPolicy({
      customerFeePaise: 400,
      noShowFeePaise: 0,
    });
    expect(legacy.customerFeeMatrix).toEqual({
      afterAssignBeforeArrivalPaise: 400,
      arrivedPickupNoShowPaise: 400,
      perVehicleClass: {},
    });
    expect(
      resolveRideCancellationCustomerFee(legacy, {
        stage: 'arrived_pickup_no_show',
        vehicleClass: 'BIKE',
      }),
    ).toMatchObject({ feePaise: 400, source: 'matrix' });

    const bikeCharged = evaluateRideCancellation({
      ride: ride({
        status: 'driver_assigned',
        vehicleClass: 'BIKE',
        cancellationPolicy: matrixPolicy,
      }),
      cancelledBy: 'customer',
      now: NOW,
      driverMovement: { tracked: true, movedTowardPickup: true },
    });
    expect(bikeCharged).toMatchObject({
      feePaise: 300,
      refundDuePaise: 9700,
      appliedCustomerFee: {
        stage: 'after_assign_before_arrival',
        vehicleClass: 'BIKE',
        feePaise: 300,
        source: 'vehicle_class',
      },
      evidence: { vehicleClass: 'BIKE' },
    });

    const suvArrived = evaluateRideCancellation({
      ride: ride({
        status: 'arrived_pickup',
        vehicleClass: 'CAB_SUV',
        assignedAt: minutesAgo(10),
        arrivedPickupAt: minutesAgo(5),
        arrival: { pickup: { verified: true, startedAt: minutesAgo(5) } },
        rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 0 },
        cancellationPolicy: matrixPolicy,
      }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(suvArrived).toMatchObject({
      feePaise: 1500,
      pickupCharge: { applied: true, chargePaise: 1500 },
      appliedCustomerFee: {
        stage: 'arrived_pickup_no_show',
        vehicleClass: 'CAB_SUV',
        feePaise: 1500,
        source: 'vehicle_class',
      },
    });
  });

  it('waives on server/explicit wrong-way GPS evidence unless disabled by zone policy', () => {
    const wrongWay = evaluateRideCancellation({
      ride: ride({
        status: 'en_route_pickup',
        vehicleClass: 'BIKE',
        cancellationPolicy: matrixPolicy,
      }),
      cancelledBy: 'customer',
      now: NOW,
      driverMovement: {
        tracked: true,
        movingAway: false,
        movedTowardPickup: false,
        wrongWay: true,
        headingDegrees: 90,
        bearingToPickupDegrees: 270,
        headingDeltaDegrees: 180,
        speedKmh: 25,
        sufficientEvidence: true,
      },
    });
    expect(wrongWay).toMatchObject({
      waived: true,
      waiverReason: 'DRIVER_WRONG_WAY',
      feePaise: 0,
      refundDuePaise: 10000,
      driverCompensationPaise: 0,
      evidence: {
        driverMovement: {
          wrongWay: true,
          headingDegrees: 90,
          bearingToPickupDegrees: 270,
          headingDeltaDegrees: 180,
          speedKmh: 25,
        },
        wrongWayWaiverEnabled: true,
        wrongWayHeadingThresholdDegrees: 120,
      },
    });

    const disabled = evaluateRideCancellation({
      ride: ride({
        status: 'en_route_pickup',
        vehicleClass: 'BIKE',
        cancellationPolicy: { ...matrixPolicy, wrongWayWaiverEnabled: false },
      }),
      cancelledBy: 'customer',
      now: NOW,
      driverMovement: {
        tracked: true,
        movedTowardPickup: true,
        wrongWay: true,
        sufficientEvidence: true,
      },
    });
    expect(disabled).toMatchObject({ waived: false, feePaise: 300 });
    expect(disabled.waiverReason).toBeUndefined();

    // Wrong-way evidence only waives pre-arrival cancellations.
    const arrived = evaluateRideCancellation({
      ride: ride({
        status: 'arrived_pickup',
        vehicleClass: 'BIKE',
        assignedAt: minutesAgo(10),
        arrivedPickupAt: minutesAgo(2),
        arrival: { pickup: { verified: true, startedAt: minutesAgo(2) } },
        cancellationPolicy: matrixPolicy,
      }),
      cancelledBy: 'customer',
      now: NOW,
      driverMovement: { tracked: true, wrongWay: true, sufficientEvidence: true },
    });
    expect(arrived).toMatchObject({ waived: false, feePaise: 500 });
  });

  it('gives ops driver-no-show cancellation the driver outcome with full refund and DRIVER_NO_SHOW waiver', () => {
    const evaluation = evaluateRideCancellation({
      ride: ride({ status: 'en_route_pickup', vehicleClass: 'BIKE', cancellationPolicy: matrixPolicy }),
      cancelledBy: 'ops',
      now: NOW,
      reasonCode: 'driver_no_show',
      forceOutcome: 'driver',
      driverNoShow: true,
    });
    expect(evaluation).toMatchObject({
      toStatus: 'cancelled_by_driver',
      waived: true,
      waiverReason: 'DRIVER_NO_SHOW',
      feePaise: 0,
      refundDuePaise: 10000,
      driverCompensationPaise: 0,
    });
  });
});

describe('scheduled-ride cancellation policy (P1.3)', () => {
  it('is free until 15 minutes before scheduled pickup, then standard fee applies', () => {
    const far = evaluateRideCancellation({
      ride: ride({
        status: 'scheduled',
        assignedAt: null,
        assignment: {},
        scheduledAt: new Date(NOW.getTime() + 60 * 60000).toISOString(),
        amountPaidPaise: 0,
        paymentStatus: 'pending',
      }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(far).toMatchObject({
      fromStatus: 'scheduled',
      toStatus: 'cancelled_by_customer',
      feePaise: 0,
      waived: true,
      waiverReason: 'FREE_WINDOW',
    });
    expect(far.evidence.minutesToScheduledPickup).toBe(60);

    const late = evaluateRideCancellation({
      ride: ride({
        status: 'scheduled',
        assignedAt: null,
        assignment: {},
        scheduledAt: new Date(NOW.getTime() + 10 * 60000).toISOString(),
        amountPaidPaise: 0,
        paymentStatus: 'pending',
      }),
      cancelledBy: 'customer',
      now: NOW,
    });
    expect(late).toMatchObject({
      fromStatus: 'scheduled',
      toStatus: 'cancelled_by_customer',
      feePaise: 500,
      waived: false,
    });
    expect(late.evidence.minutesToScheduledPickup).toBe(10);
  });
});
