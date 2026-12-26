import { describe, expect, it } from 'vitest';
import type { DeliveryRealtimeEnvelope, DeliveryTrackingResult } from '../types/delivery';
import {
  applyTrackingEnvelope,
  riderFromTrackingData,
  trackingPatchFromEnvelope,
} from './delivery-tracking-realtime-state';

const BASE: DeliveryTrackingResult = {
  jobId: 'job_1',
  jobNumber: 'DEL-1',
  status: 'searching_rider',
  pickupArea: 'MG Road, Bengaluru',
  dropArea: 'Koramangala, Bengaluru',
  timeline: [{ status: 'booked', at: '2026-12-20T09:55:00.000Z' }],
  otpRequired: true,
  total: 139.24,
};

function envelope(
  overrides: Partial<DeliveryRealtimeEnvelope> & { data?: Record<string, any> },
): DeliveryRealtimeEnvelope {
  return {
    v: 1,
    id: `drt_${overrides.seq ?? 1}`,
    type: 'job:state_changed',
    room: 'job:job_1',
    stream: { type: 'job', id: 'job_1' },
    seq: 1,
    ts: '2026-12-20T10:00:00.000Z',
    data: {},
    ...overrides,
  } as DeliveryRealtimeEnvelope;
}

const VALID_RIDER = {
  name: 'Ravi Kumar',
  vehicleClass: '2W',
  rating: 4.8,
  vehicleNumberMasked: 'KA01**1234',
  phoneMasked: '98******10',
};

describe('tracking realtime-state reducer', () => {
  it('applies an assignment state_changed patch with rider snapshot live (no reload needed)', () => {
    const applied = applyTrackingEnvelope(
      BASE,
      BASE.timeline,
      envelope({
        seq: 1,
        data: {
          jobId: 'job_1',
          prevState: 'searching_rider',
          nextState: 'en_route_pickup',
          etaSec: 600,
          tracking: {
            status: 'en_route_pickup',
            rider: VALID_RIDER,
            etaSec: 600,
          },
        },
      }),
    );
    expect(applied.statusChanged).toBe(true);
    expect(applied.hasRiderInPatch).toBe(true);
    expect(applied.tracking.status).toBe('en_route_pickup');
    expect(applied.tracking.rider).toEqual(VALID_RIDER);
    expect(applied.tracking.etaSec).toBe(600);
    expect(applied.timeline.map((entry) => entry.status)).toEqual(['booked', 'en_route_pickup']);
  });

  it('ignores raw phones and invalid rider snapshots', () => {
    expect(
      riderFromTrackingData({
        rider: { ...VALID_RIDER, phone: '9123456780', address: 'secret lane' },
      }),
    ).toEqual(VALID_RIDER);
    expect(riderFromTrackingData({ rider: { name: 'Ravi' } })).toBeNull();
    expect(riderFromTrackingData({ rider: { name: 'Ravi', vehicleClass: '9W' } })).toBeNull();
    const applied = applyTrackingEnvelope(
      BASE,
      BASE.timeline,
      envelope({
        data: {
          nextState: 'rider_assigned',
          tracking: {
            status: 'rider_assigned',
            rider: { name: 'Ravi', vehicleClass: '2W', phone: '9123456780' },
          },
        },
      }),
    );
    expect(applied.tracking.rider).toEqual({ name: 'Ravi', vehicleClass: '2W' });
    expect(JSON.stringify(applied.tracking)).not.toContain('9123456780');
  });

  it('does not treat rider:presence status as job status and does not append duplicate timeline entries', () => {
    const presence = applyTrackingEnvelope(
      BASE,
      BASE.timeline,
      envelope({
        type: 'rider:presence',
        seq: 2,
        data: { riderId: 'rider_1', status: 'ONLINE', seq: 9 },
      }),
    );
    expect(presence.tracking.status).toBe('searching_rider');
    expect(presence.timeline).toBe(BASE.timeline);

    const delivered = { ...BASE, status: 'delivered' as const };
    const repeat = applyTrackingEnvelope(
      delivered,
      [...BASE.timeline, { status: 'delivered', at: '2026-12-20T10:00:00.000Z' }],
      envelope({
        seq: 3,
        data: {
          nextState: 'delivered',
          tracking: { status: 'delivered', rating: 5 },
        },
      }),
    );
    expect(repeat.statusChanged).toBe(false);
    expect(repeat.timeline).toHaveLength(2);
    expect(repeat.tracking.rating).toBe(5);
  });

  it('applies proof, receipt, cancellation, dispute and rating patches from tracking:updated', () => {
    const applied = applyTrackingEnvelope(
      { ...BASE, status: 'delivered' },
      BASE.timeline,
      envelope({
        type: 'tracking:updated',
        seq: 7,
        data: {
          jobId: 'job_1',
          status: 'delivered',
          tracking: {
            status: 'delivered',
            rider: VALID_RIDER,
            proofOfPickup: { stage: 'pickup', status: 'verified', otpVerified: true, photoCount: 2 },
            proofOfDrop: {
              stage: 'drop',
              status: 'verified',
              otpVerified: true,
              photoCount: 1,
              hasSignature: true,
              arrivalVerified: true,
              arrivalDistanceM: 42,
            },
            receipt: {
              jobNumber: 'DEL-1',
              total: 139.24,
              currency: 'INR',
              paymentMode: 'prepaid',
              paymentStatus: 'paid',
              deliveredAt: '2026-12-20T10:03:00.000Z',
            },
            rating: 5,
            ratedAt: '2026-12-20T10:04:00.000Z',
            dispute: { disputeId: 'disp_1', status: 'open', reason: 'damaged' },
          },
        },
      }),
    );
    expect(applied.tracking.proofOfPickup).toMatchObject({ status: 'verified', photoCount: 2 });
    expect(applied.tracking.proofOfDrop).toMatchObject({ hasSignature: true, arrivalDistanceM: 42 });
    expect(applied.tracking.receipt).toMatchObject({ total: 139.24, paymentStatus: 'paid' });
    expect(applied.tracking.rating).toBe(5);
    expect(applied.tracking.dispute).toEqual({
      disputeId: 'disp_1',
      status: 'open',
      reason: 'damaged',
    });
    // tracking:updated with same status must not append a timeline entry.
    expect(applied.timeline).toBe(BASE.timeline);

    const cancelled = applyTrackingEnvelope(
      BASE,
      BASE.timeline,
      envelope({
        seq: 8,
        data: {
          nextState: 'cancelled_by_customer',
          tracking: {
            status: 'cancelled_by_customer',
            cancellation: {
              stage: 'before_assign',
              cancellationFee: 0,
              refundableAmount: 139.24,
              refundExecution: 'not_executed',
            },
          },
        },
      }),
    );
    expect(cancelled.tracking.status).toBe('cancelled_by_customer');
    expect(cancelled.tracking.cancellation).toMatchObject({
      cancellationFee: 0,
      refundableAmount: 139.24,
      refundExecution: 'not_executed',
    });
  });

  it('applies a bare state_changed event (no tracking patch) exactly like polled fallback envelopes', () => {
    const applied = applyTrackingEnvelope(
      BASE,
      BASE.timeline,
      envelope({
        type: 'job:state_changed',
        seq: 1,
        ts: '2026-12-19T10:01:00.000Z',
        data: {
          jobId: 'job_1',
          prevState: 'searching_rider',
          nextState: 'rider_assigned',
          note: 'Rider assigned from dispatch',
        },
      }),
    );
    expect(applied.patch.status).toBe('rider_assigned');
    expect(applied.statusChanged).toBe(true);
    expect(applied.tracking.status).toBe('rider_assigned');
    expect(applied.timeline).toEqual([
      { status: 'booked', at: '2026-12-20T09:55:00.000Z' },
      { status: 'rider_assigned', at: '2026-12-19T10:01:00.000Z', note: 'Rider assigned from dispatch' },
    ]);
  });

  it('applies validated location updates and rejects out-of-range coordinates', () => {
    const moved = applyTrackingEnvelope(
      BASE,
      BASE.timeline,
      envelope({
        type: 'rider:location_update',
        seq: 2,
        data: { lat: 12.951, lng: 77.601, heading: 95, accuracy: 10, ts: '2026-12-20T10:00:30.000Z' },
      }),
    );
    expect(moved.tracking.riderLocation).toEqual({
      lat: 12.951,
      lng: 77.601,
      heading: 95,
      accuracyM: 10,
      updatedAt: '2026-12-20T10:00:30.000Z',
      stale: false,
    });
    expect(
      trackingPatchFromEnvelope(
        envelope({ type: 'rider:location_update', data: { lat: 999, lng: 77 } }),
      ).riderLocation,
    ).toBeUndefined();
  });
});
