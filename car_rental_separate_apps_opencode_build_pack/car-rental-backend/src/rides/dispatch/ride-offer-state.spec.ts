import { ConflictException } from '@nestjs/common';
import * as mongoose from 'mongoose';
import {
  RIDE_ACTIVE_ASSIGNMENT_STATUSES,
  RIDE_ASSIGNMENT_RELEASING_STATUSES,
} from '../contracts/ride-domain';
import {
  RIDE_OFFER_AUDIT_ACTIONS,
  RIDE_OFFER_DECLINE_REASONS,
  RIDE_OFFER_EVENT_TYPES,
  RIDE_OFFER_STATUSES,
  RIDE_OFFER_TRANSITIONS,
  allowedRideOfferTransitions,
  assertValidRideOfferTransition,
  isOpenRideOfferStatus,
  isRideOfferStatus,
  isTerminalRideOfferStatus,
  isValidRideOfferTransition,
  rideOfferConflictCode,
} from './ride-offer-state';
import {
  RIDE_ASSIGNMENT_ACTIVE_STATUSES,
  RIDE_ASSIGNMENT_ENDED_STATUSES,
  RIDE_ASSIGNMENT_STATUSES,
  deriveRideAssignmentStatus,
  isActiveRideAssignmentStatus,
  isAssignmentHoldingRideStatus,
  isEndedRideAssignmentStatus,
  isRideAssignmentStatus,
} from './ride-assignment-state';
import { RideOfferSchema } from './schemas/ride-offer.schema';
import { RideAssignmentSchema } from './schemas/ride-assignment.schema';

function errorResponse(error: unknown): any {
  return (error as any)?.getResponse?.() ?? {};
}

describe('Ride offer + assignment state helpers and schemas (Phase 2.2)', () => {
  it('locks offer statuses/transitions and maps conflicts to locked error codes', () => {
    expect(RIDE_OFFER_STATUSES).toEqual(['sent', 'accepted', 'declined', 'expired', 'cancelled']);
    expect(Object.keys(RIDE_OFFER_TRANSITIONS).sort()).toEqual([...RIDE_OFFER_STATUSES].sort());
    expect(isOpenRideOfferStatus('sent')).toBe(true);
    expect(isOpenRideOfferStatus('accepted')).toBe(false);
    expect(RIDE_OFFER_EVENT_TYPES).toEqual({
      sent: 'ride.offer.sent',
      accepted: 'ride.offer.accepted',
      declined: 'ride.offer.declined',
      expired: 'ride.offer.expired',
      cancelled: 'ride.offer.cancelled',
    });
    expect(RIDE_OFFER_AUDIT_ACTIONS.send).toBe('rides.offer.send');
    expect(RIDE_OFFER_DECLINE_REASONS).toContain('too_far');
    expect(RIDE_OFFER_DECLINE_REASONS).toContain('other');

    for (const from of RIDE_OFFER_STATUSES) {
      expect(isRideOfferStatus(from)).toBe(true);
      expect(isTerminalRideOfferStatus(from)).toBe(from !== 'sent');
      for (const to of RIDE_OFFER_STATUSES) {
        const expected = from === 'sent' && to !== 'sent';
        expect(isValidRideOfferTransition(from, to)).toBe(expected);
        if (expected) {
          expect(allowedRideOfferTransitions(from)).toContain(to);
          expect(() => assertValidRideOfferTransition(from, to)).not.toThrow();
        } else {
          let caught: unknown;
          try {
            assertValidRideOfferTransition(from, to);
          } catch (error) {
            caught = error;
          }
          expect(caught).toBeInstanceOf(ConflictException);
          const response = errorResponse(caught);
          expect([
            'RIDE_OFFER_EXPIRED',
            'RIDE_OFFER_ALREADY_TAKEN',
            'RIDE_INVALID_TRANSITION',
          ]).toContain(response.code);
        }
      }
    }
    expect(rideOfferConflictCode('accepted', 'accepted')).toBe('RIDE_OFFER_ALREADY_TAKEN');
    expect(rideOfferConflictCode('expired', 'accepted')).toBe('RIDE_OFFER_EXPIRED');
    expect(rideOfferConflictCode('declined', 'accepted')).toBe('RIDE_OFFER_ALREADY_TAKEN');
    expect(rideOfferConflictCode('cancelled', 'accepted')).toBe('RIDE_OFFER_ALREADY_TAKEN');
    expect(rideOfferConflictCode('sent', 'sent')).toBe('RIDE_INVALID_TRANSITION');

    let expiredError: unknown;
    try {
      assertValidRideOfferTransition('expired', 'accepted');
    } catch (error) {
      expiredError = error;
    }
    expect(errorResponse(expiredError)).toMatchObject({ code: 'RIDE_OFFER_EXPIRED' });
    let takenError: unknown;
    try {
      assertValidRideOfferTransition('accepted', 'accepted');
    } catch (error) {
      takenError = error;
    }
    expect(errorResponse(takenError)).toMatchObject({ code: 'RIDE_OFFER_ALREADY_TAKEN' });
    expect(isRideOfferStatus('bogus')).toBe(false);
  });

  it('keeps assignment statuses aligned with the locked active/releasing sets', () => {
    expect(RIDE_ASSIGNMENT_ACTIVE_STATUSES).toEqual(RIDE_ACTIVE_ASSIGNMENT_STATUSES);
    for (const status of RIDE_ASSIGNMENT_RELEASING_STATUSES) {
      expect(RIDE_ASSIGNMENT_ENDED_STATUSES).toContain(status);
      expect(isEndedRideAssignmentStatus(status)).toBe(true);
      expect(isActiveRideAssignmentStatus(status)).toBe(false);
      expect(isAssignmentHoldingRideStatus(status)).toBe(false);
    }
    expect(isEndedRideAssignmentStatus('reassigned')).toBe(true);
    expect(RIDE_ASSIGNMENT_STATUSES).toContain('reassigned');
    for (const status of RIDE_ASSIGNMENT_ACTIVE_STATUSES) {
      expect(isActiveRideAssignmentStatus(status)).toBe(true);
      expect(isRideAssignmentStatus(status)).toBe(true);
      expect(isAssignmentHoldingRideStatus(status)).toBe(true);
    }
    expect(deriveRideAssignmentStatus('driver_assigned')).toBe('driver_assigned');
    expect(deriveRideAssignmentStatus('in_progress')).toBe('in_progress');
    expect(deriveRideAssignmentStatus('cancelled_by_customer')).toBe('cancelled_by_customer');
    expect(deriveRideAssignmentStatus('completed', { reassigned: true })).toBe('reassigned');
    expect(() => deriveRideAssignmentStatus('bogus')).toThrow(/Unknown ride status/);
  });

  it('validates offer documents and keeps assignment isActive synced via pre-validate hook', async () => {
    const OfferModel =
      mongoose.models.TestRideDomainOffer ?? mongoose.model('TestRideDomainOffer', RideOfferSchema);
    const offer = new OfferModel({
      offerId: 'off_1',
      companyId: 'comp_a',
      rideId: 'ride_1',
      riderId: 'rider_1',
      expiresAt: new Date('2026-12-20T06:00:15.000Z'),
    });
    expect(offer.status).toBe('sent');
    expect(offer.wave).toBe(1);
    expect(offer.version).toBe(0);
    await expect(offer.validate()).resolves.toBeUndefined();

    const badOffer = new OfferModel({
      offerId: 'off_2',
      companyId: 'comp_a',
      rideId: 'ride_1',
      riderId: 'rider_1',
      status: 'bogus',
      expiresAt: new Date(),
    });
    await expect(badOffer.validate()).rejects.toThrow(/status/);

    const AssignmentModel =
      mongoose.models.TestRideDomainAssignment ??
      mongoose.model('TestRideDomainAssignment', RideAssignmentSchema);
    const base = {
      assignmentId: 'asg_1',
      companyId: 'comp_a',
      rideId: 'ride_1',
      riderId: 'rider_1',
      vehicleId: 'veh_1',
    };
    for (const status of RIDE_ASSIGNMENT_ACTIVE_STATUSES) {
      const doc = new AssignmentModel({ ...base, status, isActive: false });
      await doc.validate();
      expect(doc.isActive).toBe(true);
    }
    for (const status of ['completed', 'cancelled_by_customer', 'cancelled_by_driver', 'closed', 'reassigned']) {
      const doc = new AssignmentModel({ ...base, status, isActive: true });
      await doc.validate();
      expect(doc.isActive).toBe(false);
    }
    const missingVehicle = new AssignmentModel({
      assignmentId: 'asg_2',
      companyId: 'comp_a',
      rideId: 'ride_2',
      riderId: 'rider_2',
    });
    await expect(missingVehicle.validate()).rejects.toThrow(/vehicleId/);
    const badAssignment = new AssignmentModel({ ...base, assignmentId: 'asg_3', status: 'bogus' });
    await expect(badAssignment.validate()).rejects.toThrow(/status/);
  });
});
