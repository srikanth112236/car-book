import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import {
  buildRideDisputeEvidenceSnapshot,
  buildRideDisputeResolutionSnapshot,
  evaluateRideDisputeResolution,
  normalizeRideDisputeEvidenceRefs,
  RIDE_DISPUTE_EVIDENCE_SNAPSHOT_MAX_CHARS,
} from './ride-dispute.rules';

describe('ride dispute rules (Phase 3.5)', () => {
  it('normalizes evidence refs with dedupe/length/cap validation', () => {
    expect(normalizeRideDisputeEvidenceRefs(undefined)).toEqual([]);
    expect(normalizeRideDisputeEvidenceRefs([' ev_1 ', 'ev_1', '', 'ev_2'])).toEqual(['ev_1', 'ev_2']);
    expect(() => normalizeRideDisputeEvidenceRefs(['x'.repeat(201)])).toThrow(BadRequestException);
    expect(() => normalizeRideDisputeEvidenceRefs(Array.from({ length: 11 }, (_, i) => `e${i}`))).toThrow(
      BadRequestException,
    );
  });

  it('maps actions to locked transitions and validates refund/adjustment amounts', () => {
    expect(evaluateRideDisputeResolution({ action: 'reject', totalChargePaise: 7400, note: 'no evidence' })).toMatchObject({
      action: 'reject',
      disputeStatus: 'rejected',
      nextRideStatus: 'completed',
      refundPaise: 0,
      adjustmentPaise: 0,
      reverseLedgerEntries: false,
      postAdjustment: false,
      resolution: 'no evidence',
    });
    expect(evaluateRideDisputeResolution({ action: 'close', totalChargePaise: 7400 })).toMatchObject({
      action: 'close',
      disputeStatus: 'resolved',
      nextRideStatus: 'closed',
      resolution: 'Dispute closed',
    });
    expect(evaluateRideDisputeResolution({ action: 'refund', totalChargePaise: 7400 })).toMatchObject({
      action: 'refund',
      disputeStatus: 'resolved',
      nextRideStatus: 'refunded',
      refundPaise: 7400,
      reverseLedgerEntries: true,
    });
    expect(
      evaluateRideDisputeResolution({ action: 'refund', refundPaise: 3000, totalChargePaise: 7400 }),
    ).toMatchObject({ refundPaise: 3000, reverseLedgerEntries: true });
    expect(
      evaluateRideDisputeResolution({
        action: 'adjust',
        adjustmentPaise: -500,
        totalChargePaise: 7400,
        note: 'adjust fare',
      }),
    ).toMatchObject({
      action: 'adjust',
      disputeStatus: 'resolved',
      nextRideStatus: 'completed',
      adjustmentPaise: -500,
      postAdjustment: true,
      resolution: 'adjust fare',
    });

    expect(() => evaluateRideDisputeResolution({ action: 'bogus', totalChargePaise: 7400 })).toThrow(
      BadRequestException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'reject', refundPaise: 100, totalChargePaise: 7400 })).toThrow(
      BadRequestException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'refund', refundPaise: 7401, totalChargePaise: 7400 })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'refund', refundPaise: 0, totalChargePaise: 7400 })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'refund', totalChargePaise: 0 })).toThrow(
      UnprocessableEntityException,
    );
    expect(() => evaluateRideDisputeResolution({ action: 'adjust', adjustmentPaise: 0, totalChargePaise: 7400 })).toThrow(
      BadRequestException,
    );
    expect(() =>
      evaluateRideDisputeResolution({ action: 'refund', refundPaise: 100, adjustmentPaise: 100, totalChargePaise: 7400 }),
    ).toThrow(BadRequestException);
  });

  it('builds bounded sanitized deterministic dispute evidence snapshots without secrets', () => {
    const now = new Date('2026-12-21T07:00:00.000Z');
    const ride = {
      rideId: 'rd_1',
      companyId: 'comp_a',
      status: 'completed',
      vehicleClass: 'BIKE',
      zoneId: 'zone_a',
      distanceKm: 6,
      durationMin: 10,
      approximate: false,
      distanceSource: 'provider-road',
      createdAt: new Date('2026-12-21T06:00:00.000Z'),
      arrivedPickupAt: new Date('2026-12-21T06:10:00.000Z'),
      startedAt: new Date('2026-12-21T06:20:00.000Z'),
      completedAt: new Date('2026-12-21T06:40:00.000Z'),
      pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
      drop: { lat: 17.45, lng: 78.46, pincode: '500032', note: 'internal note' },
      pickupOtpHash: 'secret_pickup_hash',
      dropOtpHash: 'secret_drop_hash',
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      paidAt: new Date('2026-12-21T06:40:00.000Z'),
      payment: {
        mode: 'online',
        status: 'paid',
        amountDuePaise: 7400,
        amountPaidPaise: 7400,
        paymentReference: 'pay_ref_1',
        rawPayload: { secret: 'provider raw payload' },
        providerSecret: 'do_not_leak',
      },
      fareSnapshot: {
        baseFarePaise: 2000,
        distanceFarePaise: 3600,
        timeFarePaise: 1000,
        nightFarePaise: 0,
        waitingFarePaise: 200,
        pickupCompensationPaise: 300,
        extraStopFarePaise: 0,
        fareSubtotalPaise: 7100,
        platformFeePaise: 300,
        platformFeeChargePaise: 300,
        taxPaise: 0,
        passThroughPaise: 0,
        totalChargePaise: 7400,
        currency: 'INR',
      },
      rateCardSnapshot: {
        rateCardId: 'rc_1',
        version: 2,
        vehicleClass: 'BIKE',
        waitingFreeMinutes: 5,
        waitingPerMinPaise: 100,
        freePickupKm: 2,
        pickupPerKmPaise: 300,
        platformFeePaise: 300,
        taxPct: 0,
        nightMultiplierBps: 12500,
      },
      arrival: {
        pickup: {
          stage: 'pickup',
          verified: true,
          startedAt: '2026-12-21T06:10:00.000Z',
          distanceM: 22,
          radiusM: 100,
          maxAccuracyM: 150,
          device: 'device-fingerprint',
          note: 'internal device note',
          request: { lat: 17.4403, lng: 78.4402, accuracyM: 12, capturedAt: '2026-12-21T06:10:00.000Z' },
          otpVerifiedAt: '2026-12-21T06:20:00.000Z',
        },
        drop: { stage: 'drop', verified: true, startedAt: '2026-12-21T06:39:00.000Z' },
      },
      waiting: {
        status: 'stopped',
        arrivalVerified: true,
        billableMinutes: 2,
        billablePaise: 200,
        perMinutePaise: 100,
        freeMinutes: 5,
        evidence: { verified: true, distanceM: 22 },
      },
      pickupCompensation: {
        version: 1,
        verified: true,
        pickupRoadKm: 3,
        freePickupKm: 2,
        chargeableKm: 1,
        perKmPaise: 300,
        compensationPaise: 300,
        currency: 'INR',
        source: 'provider-road',
        approximate: false,
        zoneFallbackAllowed: false,
        baseline: { lat: 17.45, lng: 78.45 },
        pickup: { lat: 17.44, lng: 78.44 },
      },
      assignment: {
        assignmentId: 'asg_1',
        riderId: 'rider_1',
        vehicleId: 'veh_1',
        status: 'completed',
        leaseToken: 'lease_secret_token',
        deviceId: 'device_123',
        rider: { phone: '9876543210', fullName: 'Rider Name' },
        pickupDistanceM: 1400,
      },
    };
    const input = {
      disputeId: 'rds_1',
      reasonCode: 'fare_dispute',
      description: 'Fare charged higher than quoted',
      evidenceRefs: ['ev_1', 'ev_2'],
      now,
    };
    const first = buildRideDisputeEvidenceSnapshot(ride, input);
    const second = buildRideDisputeEvidenceSnapshot(ride, input);
    expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.hash).toBe(second.hash);
    expect(first.snapshot).toMatchObject({
      snapshotVersion: 1,
      capturedAt: now.toISOString(),
      dispute: {
        disputeId: 'rds_1',
        reasonCode: 'fare_dispute',
        evidenceRefs: ['ev_1', 'ev_2'],
      },
      ride: { rideId: 'rd_1', status: 'completed', vehicleClass: 'BIKE' },
      route: {
        pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Gate 2' },
        drop: { lat: 17.45, lng: 78.46, pincode: '500032' },
      },
      fare: {
        waitingFarePaise: 200,
        pickupCompensationPaise: 300,
        totalChargePaise: 7400,
        lineItems: expect.any(Array),
      },
      arrival: {
        pickup: {
          verified: true,
          distanceM: 22,
          request: { lat: 17.4403, lng: 78.4402, accuracyM: 12 },
          otpVerifiedAt: '2026-12-21T06:20:00.000Z',
        },
        drop: { verified: true },
      },
      waiting: { status: 'stopped', arrivalVerified: true, billablePaise: 200 },
      pickupCompensation: { verified: true, pickupRoadKm: 3, compensationPaise: 300 },
      payment: { mode: 'online', status: 'paid', amountDuePaise: 7400, amountPaidPaise: 7400 },
      assignment: { assignmentId: 'asg_1', riderId: 'rider_1', vehicleId: 'veh_1', status: 'completed' },
      redactions: expect.arrayContaining(['otp_hashes', 'assignment_lease_tokens', 'device_ids']),
    });
    const serialized = JSON.stringify(first.snapshot);
    for (const secret of [
      'secret_pickup_hash',
      'secret_drop_hash',
      'lease_secret_token',
      'device-fingerprint',
      'phone',
      '9876543210',
      'provider raw payload',
      'do_not_leak',
      'internal device note',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(serialized.length).toBeLessThanOrEqual(RIDE_DISPUTE_EVIDENCE_SNAPSHOT_MAX_CHARS);
    // Snapshot is computed from actual fare fields even when stored lineItems are absent.
    expect((first.snapshot.fare.lineItems as any[]).reduce((sum, line) => sum + line.amountPaise, 0)).toBe(7400);

    const resolution = buildRideDisputeResolutionSnapshot({
      disputeId: 'rds_1',
      action: 'refund',
      disputeStatus: 'resolved',
      nextRideStatus: 'refunded',
      rideStatusBefore: 'disputed',
      refundPaise: 3700,
      reversalEntryIds: ['mle_1', 'mle_2', 'mle_1'],
      resolution: 'Partial refund approved',
      totalChargePaise: 7400,
      evidenceSnapshotHash: first.hash,
      now,
    });
    expect(resolution).toMatchObject({
      snapshotVersion: 1,
      capturedAt: now.toISOString(),
      disputeId: 'rds_1',
      action: 'refund',
      disputeStatus: 'resolved',
      nextRideStatus: 'refunded',
      rideStatusBefore: 'disputed',
      refundPaise: 3700,
      adjustmentPaise: 0,
      reversalEntryIds: ['mle_1', 'mle_2'],
      resolution: 'Partial refund approved',
      totalChargePaise: 7400,
      evidenceSnapshotHash: first.hash,
    });
  });
});
