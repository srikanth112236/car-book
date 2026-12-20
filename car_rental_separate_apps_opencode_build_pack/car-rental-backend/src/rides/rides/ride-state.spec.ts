import { BadRequestException, ConflictException } from '@nestjs/common';
import * as mongoose from 'mongoose';
import {
  RIDE_ASSIGNMENT_RELEASING_STATUSES,
  RIDE_STATUSES,
  RIDE_TRANSITIONS,
  allowedRideTransitions,
  isActiveRideStatus,
  isValidRideTransition,
  type RideStatus,
} from '../contracts/ride-domain';
import {
  RIDE_AUDIT_ACTIONS,
  RIDE_INITIAL_STATUS,
  RIDE_STATE_EVENT_TYPES,
  RIDE_TRANSITION_RULES,
  assertValidRideTransition,
  buildRideCreationArtifacts,
  getRideTransitionRule,
  isTerminalRideStatus,
  normalizeRideActor,
  planRideTransition,
  type RideStateLike,
} from './ride-state';
import { RideSchema } from './schemas/ride.schema';

const NOW = new Date('2026-12-20T06:00:00.000Z');

function baseRide(overrides: Partial<RideStateLike> = {}): RideStateLike {
  return {
    rideId: 'ride_1',
    companyId: 'comp_a',
    status: 'searching_driver',
    version: 0,
    eventSequence: 1,
    events: [
      {
        seq: 1,
        rideId: 'ride_1',
        type: RIDE_STATE_EVENT_TYPES.created,
        data: { status: 'searching_driver' },
        sentAt: '2026-12-20T05:59:00.000Z',
      },
    ],
    timeline: [
      { status: 'searching_driver', at: '2026-12-20T05:59:00.000Z', actor: { type: 'customer', id: 'cust_1' } },
    ],
    assignment: {},
    ...overrides,
  };
}

function exceptionResponse(error: unknown): any {
  return (error as any)?.getResponse?.() ?? (error as any)?.response ?? {};
}

describe('Local Rides state machine (Phase 2.2)', () => {
  it('derives one transition rule per locked edge with zero drift', () => {
    const lockedEdges: string[] = [];
    for (const from of RIDE_STATUSES) {
      for (const to of RIDE_TRANSITIONS[from] ?? []) lockedEdges.push(`${from}->${to}`);
    }
    const ruleEdges = RIDE_TRANSITION_RULES.map((rule) => `${rule.from}->${rule.to}`);
    expect(new Set(ruleEdges).size).toBe(ruleEdges.length);
    expect([...ruleEdges].sort()).toEqual([...lockedEdges].sort());
    expect(RIDE_TRANSITION_RULES).toHaveLength(lockedEdges.length);

    for (const rule of RIDE_TRANSITION_RULES) {
      expect(getRideTransitionRule(rule.from, rule.to)).toEqual(rule);
      expect(isValidRideTransition(rule.from, rule.to)).toBe(true);
      expect(rule.isTerminal).toBe(isTerminalRideStatus(rule.to));
      expect(rule.releasesAssignment).toBe(isActiveRideStatus(rule.from) && !isActiveRideStatus(rule.to));
      expect(rule.activatesAssignment).toBe(!isActiveRideStatus(rule.from) && rule.to === 'driver_assigned');
    }
    for (const from of RIDE_STATUSES) {
      for (const to of RIDE_STATUSES) {
        if (isValidRideTransition(from, to)) continue;
        expect(getRideTransitionRule(from, to)).toBeNull();
        expect(() => assertValidRideTransition(from, to)).toThrow(ConflictException);
      }
    }
    expect(RIDE_INITIAL_STATUS).toBe('searching_driver');
    expect(RIDE_STATUSES.filter((status) => allowedRideTransitions(status).length === 0)).toEqual(['closed']);
  });

  it('exhaustively plans every legal edge with event + audit, and rejects every illegal edge', () => {
    for (const from of RIDE_STATUSES) {
      for (const to of RIDE_STATUSES) {
        const ride = baseRide({ status: from });
        const inputSnapshot = JSON.parse(JSON.stringify(ride));
        if (!isValidRideTransition(from, to)) {
          let caught: unknown;
          try {
            planRideTransition({
              ride,
              to,
              actor: { type: 'system', id: 'sys_1' },
              reasonCode: 'test_reason',
              evidence: { pickupOtpVerified: true, dropOtpVerified: true },
              now: NOW,
            });
          } catch (error) {
            caught = error;
          }
          expect(caught).toBeInstanceOf(ConflictException);
          expect(exceptionResponse(caught).code).toBe('RIDE_INVALID_TRANSITION');
          continue;
        }
        const result = planRideTransition({
          ride,
          to,
          actor: { type: 'system', id: 'sys_1' },
          reasonCode: 'test_reason',
          evidence: { pickupOtpVerified: true, dropOtpVerified: true },
          now: NOW,
        });
        const rule = getRideTransitionRule(from, to)!;
        expect(result.transition.from).toBe(from);
        expect(result.transition.to).toBe(to);
        expect(result.ride.status).toBe(to);
        expect(result.ride.version).toBe(1);
        expect(result.ride.eventSequence).toBe(2);
        expect(result.ride.events).toHaveLength(2);
        expect(result.event).toMatchObject({
          seq: 2,
          rideId: 'ride_1',
          type: RIDE_STATE_EVENT_TYPES.stateChanged,
          sentAt: NOW.toISOString(),
          data: { from, to, status: to, category: rule.category, reasonCode: 'test_reason' },
        });
        expect(result.ride.events![1]).toEqual(result.event);
        expect(result.ride.timeline).toHaveLength(2);
        expect(result.ride.timeline![1]).toMatchObject({
          status: to,
          at: NOW.toISOString(),
          actor: { type: 'system', id: 'sys_1' },
          reasonCode: 'test_reason',
        });
        expect(result.audit).toMatchObject({
          companyId: 'comp_a',
          actorId: 'sys_1',
          action: RIDE_AUDIT_ACTIONS.transition,
          entity: 'rides.ride',
          entityId: 'ride_1',
          before: { status: from, version: 0 },
          after: { status: to, version: 1 },
          metadata: { from, to, category: rule.category, eventSeq: 2 },
        });
        expect(result.effects).toEqual({
          assignmentActivated: rule.activatesAssignment,
          assignmentReleased: rule.releasesAssignment,
          assignmentStatus: rule.assignmentStatus,
          cancelsOpenOffers: rule.cancelsOpenOffers,
          isTerminal: rule.isTerminal,
        });
        if (rule.timestampField) {
          expect(result.ride[rule.timestampField]).toEqual(NOW);
          expect((result.audit.after as any)[rule.timestampField]).toBe(NOW.toISOString());
        }
        // Pure: the caller's ride object is never mutated.
        expect(ride).toEqual(inputSnapshot);
      }
    }
  });

  it('walks the happy path through OTP guards with monotonic events, assignment sync and release', () => {
    let ride = baseRide({
      assignment: { assignmentId: 'asg_1', riderId: 'rider_1', vehicleId: 'veh_1' },
    });
    const steps: Array<{ to: RideStatus; evidence?: any; reasonCode?: string }> = [
      { to: 'driver_assigned' },
      { to: 'en_route_pickup' },
      { to: 'arrived_pickup' },
      { to: 'in_progress', evidence: { pickupOtpVerified: true } },
      { to: 'arrived_drop' },
      { to: 'payment_pending', evidence: { dropOtpVerifiedAt: NOW.toISOString() } },
      { to: 'completed' },
      { to: 'closed' },
    ];
    const seqs: number[] = [ride.eventSequence!];
    for (const step of steps) {
      const result = planRideTransition({
        ride,
        to: step.to,
        actor: { type: 'driver', id: 'rider_1' },
        evidence: step.evidence,
        ...(step.reasonCode ? { reasonCode: step.reasonCode } : {}),
        now: new Date(NOW.getTime() + seqs.length * 1000),
      });
      ride = result.ride;
      seqs.push(ride.eventSequence!);
      if (step.to === 'driver_assigned') {
        expect(result.effects.assignmentActivated).toBe(true);
        expect(ride.assignment).toMatchObject({ status: 'driver_assigned', isActive: true });
        expect(ride.assignedAt).toEqual(new Date(NOW.getTime() + 1000));
      }
      if (step.to === 'in_progress') {
        expect(ride.assignment).toMatchObject({ status: 'in_progress', isActive: true });
        expect(ride.startedAt).toBeDefined();
      }
      if (step.to === 'payment_pending') {
        expect(ride.assignment).toMatchObject({ status: 'payment_pending', isActive: true });
        expect(ride.paymentPendingAt).toBeDefined();
      }
      if (step.to === 'completed') {
        expect(result.effects.assignmentReleased).toBe(true);
        expect(ride.assignment).toMatchObject({ status: 'completed', isActive: false });
        expect(ride.assignment!.endedAt).toBeDefined();
        expect(ride.completedAt).toBeDefined();
      }
      if (step.to === 'closed') {
        expect(result.effects.isTerminal).toBe(true);
        expect(ride.closedAt).toBeDefined();
        // Closing a completed ride keeps the assignment snapshot at its released status.
        expect(ride.assignment).toMatchObject({ status: 'completed', isActive: false });
      }
    }
    expect(ride.status).toBe('closed');
    expect(ride.events).toHaveLength(9);
    expect(ride.timeline).toHaveLength(9);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(ride.version).toBe(8);
    expect(ride.events!.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(ride.events!.every((event, index) => index === 0 || event.seq === ride.events![index - 1].seq + 1)).toBe(true);

    // Cancellation/dispute release the assignment + cancel open offers.
    const cancelled = planRideTransition({
      ride: baseRide({
        status: 'driver_assigned',
        assignment: { assignmentId: 'asg_2', status: 'driver_assigned', isActive: true },
      }),
      to: 'cancelled_by_driver',
      actor: 'driver',
      reasonCode: 'vehicle_breakdown',
      now: NOW,
    });
    expect(cancelled.effects.assignmentReleased).toBe(true);
    expect(cancelled.effects.cancelsOpenOffers).toBe(true);
    expect(cancelled.ride.assignment).toMatchObject({ status: 'cancelled_by_driver', isActive: false });
    expect(cancelled.ride.cancelledAt).toEqual(NOW);
    expect(cancelled.audit.metadata).toMatchObject({ reasonCode: 'vehicle_breakdown' });
    for (const status of ['cancelled_by_customer', 'cancelled_by_driver'] as RideStatus[]) {
      expect(RIDE_TRANSITION_RULES.filter((rule) => rule.to === status).every((rule) => rule.requiresReason)).toBe(true);
    }
    for (const status of RIDE_ASSIGNMENT_RELEASING_STATUSES) {
      expect(isTerminalRideStatus(status)).toBe(status === 'closed');
    }
  });

  it('enforces OTP guards, reason requirements, version conflicts and actor validation', () => {
    const atPickup = baseRide({ status: 'arrived_pickup' });
    let caught: unknown;
    try {
      planRideTransition({ ride: atPickup, to: 'in_progress', actor: 'driver', now: NOW });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect(exceptionResponse(caught)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'PICKUP_OTP_NOT_VERIFIED',
    });
    expect(
      planRideTransition({
        ride: atPickup,
        to: 'in_progress',
        actor: 'driver',
        evidence: { pickupOtpVerifiedAt: NOW.toISOString() },
        now: NOW,
      }).ride.status,
    ).toBe('in_progress');

    const atDrop = baseRide({ status: 'arrived_drop' });
    caught = undefined;
    try {
      planRideTransition({ ride: atDrop, to: 'payment_pending', actor: 'driver', now: NOW });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect(exceptionResponse(caught)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'DROP_OTP_NOT_VERIFIED',
    });
    expect(
      planRideTransition({
        ride: atDrop,
        to: 'payment_pending',
        actor: 'driver',
        evidence: { dropOtpVerified: true },
        now: NOW,
      }).ride.status,
    ).toBe('payment_pending');

    expect(() =>
      planRideTransition({ ride: baseRide(), to: 'cancelled_by_customer', actor: 'customer', now: NOW }),
    ).toThrow(BadRequestException);
    expect(() =>
      planRideTransition({ ride: baseRide({ status: 'arrived_pickup' }), to: 'no_show_customer', actor: 'driver', now: NOW }),
    ).toThrow(BadRequestException);
    expect(
      planRideTransition({
        ride: baseRide(),
        to: 'cancelled_by_customer',
        actor: 'customer',
        reason: 'changed plans',
        now: NOW,
      }).ride.status,
    ).toBe('cancelled_by_customer');

    caught = undefined;
    try {
      planRideTransition({
        ride: baseRide({ version: 4 }),
        to: 'driver_assigned',
        actor: 'system',
        expectedVersion: 3,
        now: NOW,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    expect(exceptionResponse(caught)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'VERSION_CONFLICT',
    });

    expect(() => planRideTransition({ ride: baseRide(), to: 'driver_assigned', actor: undefined, now: NOW })).toThrow(
      BadRequestException,
    );
    expect(() =>
      planRideTransition({ ride: baseRide(), to: 'driver_assigned', actor: '   ', now: NOW }),
    ).toThrow(BadRequestException);
    expect(normalizeRideActor('  driver ')).toEqual({ type: 'driver' });
    expect(normalizeRideActor({ type: '', role: 'ops', id: 'u1' })).toEqual({ role: 'ops', id: 'u1', type: 'ops' });
    expect(normalizeRideActor(undefined)).toEqual({ type: 'system' });
    expect(normalizeRideActor({ type: 'admin', id: 'admin_1' }, { required: true })).toEqual({
      type: 'admin',
      id: 'admin_1',
    });

    // Patch may add non-state fields but never state-machine fields.
    const patched = planRideTransition({
      ride: baseRide(),
      to: 'driver_assigned',
      actor: 'system',
      patch: { assignment: { assignmentId: 'asg_9', riderId: 'rider_9' } },
      now: NOW,
    });
    expect(patched.ride.assignment).toEqual({
      assignmentId: 'asg_9',
      riderId: 'rider_9',
      status: 'driver_assigned',
      isActive: true,
      acceptedAt: NOW.toISOString(),
    });
    for (const key of ['status', 'rideId', 'companyId', 'version', 'eventSequence', 'events', 'timeline']) {
      expect(() =>
        planRideTransition({
          ride: baseRide(),
          to: 'driver_assigned',
          actor: 'system',
          patch: { [key]: 'override' },
          now: NOW,
        }),
      ).toThrow(BadRequestException);
    }

    expect(() =>
      planRideTransition({ ride: baseRide({ status: 'unknown' }), to: 'driver_assigned', actor: 'system' }),
    ).toThrow(ConflictException);
    expect(() =>
      planRideTransition({ ride: baseRide(), to: 'unknown' as any, actor: 'system' }),
    ).toThrow(ConflictException);
  });

  it('builds creation artifacts in searching_driver with seq 1 and audit', () => {
    const artifacts = buildRideCreationArtifacts({
      rideId: 'ride_new',
      companyId: 'comp_a',
      actor: { type: 'customer', id: 'cust_1' },
      correlationId: 'corr_1',
      now: NOW,
      data: { vehicleClass: 'CAB_MINI' },
    });
    expect(artifacts).toMatchObject({
      status: 'searching_driver',
      version: 0,
      eventSequence: 1,
      timelineEntry: {
        status: 'searching_driver',
        at: NOW.toISOString(),
        actor: { type: 'customer', id: 'cust_1' },
      },
      event: {
        seq: 1,
        rideId: 'ride_new',
        type: 'ride.created',
        sentAt: NOW.toISOString(),
        data: { status: 'searching_driver', correlationId: 'corr_1', vehicleClass: 'CAB_MINI' },
      },
      audit: {
        companyId: 'comp_a',
        actorId: 'cust_1',
        action: 'rides.ride.create',
        entity: 'rides.ride',
        entityId: 'ride_new',
        after: { status: 'searching_driver', version: 0, eventSequence: 1 },
      },
    });
    expect(() => buildRideCreationArtifacts({ rideId: '', companyId: 'comp_a', actor: 'admin' })).toThrow(
      BadRequestException,
    );
    expect(() => buildRideCreationArtifacts({ rideId: 'r', companyId: '', actor: 'admin' })).toThrow(
      BadRequestException,
    );
    expect(() =>
      buildRideCreationArtifacts({ rideId: 'r', companyId: 'c', actor: 'admin', status: 'driver_assigned' }),
    ).toThrow(BadRequestException);
  });

  it('validates ride document defaults, required fields and status enum', async () => {
    const RideModel = mongoose.models.TestRideDomainRide ?? mongoose.model('TestRideDomainRide', RideSchema);
    const ride = new RideModel({
      rideId: 'ride_doc_1',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      vehicleClass: 'CAB_MINI',
    });
    expect(ride.status).toBe('searching_driver');
    expect(ride.paymentStatus).toBe('pending');
    expect(ride.version).toBe(0);
    expect(ride.eventSequence).toBe(0);
    expect(ride.assignment).toEqual({});
    await expect(ride.validate()).resolves.toBeUndefined();

    const missing = new RideModel({ companyId: 'comp_a', zoneId: 'zone_a', vehicleClass: 'CAB_MINI' });
    await expect(missing.validate()).rejects.toThrow(/rideId/);
    const badStatus = new RideModel({
      rideId: 'ride_doc_2',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      vehicleClass: 'CAB_MINI',
      status: 'not_a_status',
    });
    await expect(badStatus.validate()).rejects.toThrow(/status/);
    const badClass = new RideModel({
      rideId: 'ride_doc_3',
      companyId: 'comp_a',
      zoneId: 'zone_a',
      vehicleClass: 'TRUCK',
    });
    await expect(badClass.validate()).rejects.toThrow(/vehicleClass/);
  });
});
