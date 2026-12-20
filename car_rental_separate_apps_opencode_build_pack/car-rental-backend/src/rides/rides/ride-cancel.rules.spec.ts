import { ConflictException } from '@nestjs/common';
import {
  buildRideCancellationSnapshot,
  evaluateRideCancellation,
  normalizeRideCancellationPolicy,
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
