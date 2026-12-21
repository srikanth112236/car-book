import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RideFeedbackService } from './ride-feedback.service';
import { RIDE_SMOOTH_SIGNAL_MAX_STORED } from './ride-safety.rules';
import { toRideDto } from '../rides/ride-view';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_1' } as any;
const OTHER_CUSTOMER = { companyId: 'comp_a', customerId: 'cust_2' } as any;
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RIDER = { companyId: 'comp_a', riderId: 'rider_2' } as any;

function buildHarness() {
  const rides = createInMemoryModel({ name: 'rides', unique: [{ fields: ['rideId'] }] });
  const riders = createInMemoryModel({
    name: 'riders',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideFeedbackService(rides.model, riders.model, audit as any);
  return { service, rides, riders, audit };
}

async function seedRide(h: ReturnType<typeof buildHarness>, overrides: Record<string, any> = {}) {
  await h.rides.model.create({
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    status: 'completed',
    paymentStatus: 'paid',
    pickup: { lat: 17.44, lng: 78.44 },
    drop: { lat: 17.45, lng: 78.46 },
    fareSnapshot: { totalChargePaise: 7400, currency: 'INR' },
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', isActive: false },
    smoothDriverSignals: [],
    smoothDriverSummary: {},
    version: 4,
    ...overrides,
  });
  await h.riders.model.create({
    companyId: 'comp_a',
    riderId: 'rider_1',
    fullName: 'Ravi Kumar',
    phone: '9876543210',
    rating: 4.5,
    ratingCount: 2,
  });
}

function responseOf(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RideFeedbackService ratings/reviews + smooth-driver signals (Phase 6.5)', () => {
  it('records one rating/review per completed ride, updates rider aggregate and audits safely', async () => {
    const h = buildHarness();
    await seedRide(h);
    const ack = await h.service.rateRide(
      CUSTOMER,
      'rd_1',
      { rating: 5, comment: '  Smooth and careful driver  ', tags: ['Smooth', 'clean', 'smooth'] },
      { now: NOW },
    );
    expect(ack).toEqual({ ok: true, rideId: 'rd_1', status: 'rated', message: 'Rating submitted' });
    const ride = h.rides.rows[0];
    expect(ride).toMatchObject({
      rating: 5,
      ratedAt: NOW,
      ratingComment: 'Smooth and careful driver',
      ratingTags: ['smooth', 'clean'],
    });
    expect(h.riders.rows[0]).toMatchObject({ rating: 4.67, ratingCount: 3 });
    const dto = toRideDto(ride);
    expect(dto).toMatchObject({
      rating: 5,
      ratedAt: NOW.toISOString(),
      ratingComment: 'Smooth and careful driver',
      ratingTags: ['smooth', 'clean'],
    });
    const auditJson = JSON.stringify(h.audit.write.mock.calls);
    expect(auditJson).not.toContain('Smooth and careful driver');
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.ride.rated',
        entity: 'rides.ride',
        entityId: 'rd_1',
        actorId: 'cust_1',
        after: expect.objectContaining({
          rating: 5,
          hasComment: true,
          tagCount: 2,
          riderId: 'rider_1',
        }),
      }),
    );

    const dupErr = await h.service
      .rateRide(CUSTOMER, 'rd_1', { rating: 4 }, { now: NOW })
      .catch((error) => error);
    expect(dupErr).toBeInstanceOf(ConflictException);
    expect(responseOf(dupErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_ALREADY_RATED',
    });
    expect(h.riders.rows[0]).toMatchObject({ rating: 4.67, ratingCount: 3 });

    await expect(
      h.service.rateRide(OTHER_CUSTOMER, 'rd_1', { rating: 4 }, { now: NOW }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.rateRide(CUSTOMER, 'missing', { rating: 4 }, { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.rateRide(CUSTOMER, 'rd_1', { rating: 0 }, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const notCompleted = buildHarness();
    await seedRide(notCompleted, { status: 'payment_pending' });
    const stateErr = await notCompleted.service
      .rateRide(CUSTOMER, 'rd_1', { rating: 5 }, { now: NOW })
      .catch((error) => error);
    expect(stateErr).toBeInstanceOf(ConflictException);
    expect(responseOf(stateErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_RATING_REQUIRES_COMPLETED_RIDE',
    });

    const noRider = buildHarness();
    await seedRide(noRider);
    noRider.riders.rows.splice(0);
    await expect(
      noRider.service.rateRide(CUSTOMER, 'rd_1', { rating: 3 }, { now: NOW }),
    ).resolves.toMatchObject({ status: 'rated' });
    expect(noRider.rides.rows[0].rating).toBe(3);
  });

  it('ingests smooth-driver signals idempotently, caps storage and applies no enforcement', async () => {
    const h = buildHarness();
    await seedRide(h, { status: 'in_progress' });
    const occurredAt = new Date(NOW.getTime() - 30_000).toISOString();
    const ack = await h.service.ingestSmoothDriverSignals(
      RIDER,
      'rd_1',
      {
        signals: [
          { type: 'harsh_brake', occurredAt, speedKmh: 45, magnitude: 72 },
          { type: 'smooth', occurredAt: new Date(NOW.getTime() - 10_000).toISOString() },
        ],
      },
      { now: NOW },
    );
    expect(ack).toMatchObject({
      ok: true,
      rideId: 'rd_1',
      acceptedCount: 2,
      receivedCount: 2,
      duplicateCount: 0,
      storedCount: 2,
      enforcement: 'none',
    });
    expect(ack.disclosure).toContain('no driver penalty');
    const ride = h.rides.rows[0];
    expect(ride.status).toBe('in_progress');
    expect(ride.rating).toBeUndefined();
    expect(ride.smoothDriverSignals).toHaveLength(2);
    expect(ride.smoothDriverSignals[0]).toMatchObject({
      type: 'harsh_brake',
      speedKmh: 45,
      magnitude: 72,
      source: 'rider_app',
    });
    expect(ride.smoothDriverSummary).toMatchObject({
      storedCount: 2,
      lastType: 'smooth',
      enforcement: 'none',
      disclosure: expect.stringContaining('no driver penalty'),
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.smooth_driver_signals.ingested',
        entity: 'rides.ride',
        entityId: 'rd_1',
        after: expect.objectContaining({
          acceptedCount: 2,
          enforcement: 'none',
          signalTypes: ['harsh_brake', 'smooth'],
        }),
      }),
    );

    const replay = await h.service.ingestSmoothDriverSignals(
      RIDER,
      'rd_1',
      {
        signals: [
          { type: 'harsh_brake', occurredAt, speedKmh: 45, magnitude: 72 },
          { type: 'smooth', occurredAt: new Date(NOW.getTime() - 10_000).toISOString() },
        ],
      },
      { now: new Date(NOW.getTime() + 1000) },
    );
    expect(replay).toMatchObject({
      acceptedCount: 0,
      receivedCount: 2,
      duplicateCount: 2,
      storedCount: 2,
      enforcement: 'none',
    });
    expect(h.rides.rows[0].smoothDriverSignals).toHaveLength(2);

    await expect(
      h.service.ingestSmoothDriverSignals(RIDER, 'rd_1', { signals: [] }, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.ingestSmoothDriverSignals(OTHER_RIDER, 'rd_1', { signals: [{ type: 'smooth', occurredAt }] }, { now: NOW }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.ingestSmoothDriverSignals(RIDER, 'missing', { signals: [{ type: 'smooth', occurredAt }] }, { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const cancelled = buildHarness();
    await seedRide(cancelled, { status: 'cancelled_by_driver' });
    const closedErr = await cancelled.service
      .ingestSmoothDriverSignals(RIDER, 'rd_1', { signals: [{ type: 'smooth', occurredAt }] }, { now: NOW })
      .catch((error) => error);
    expect(closedErr).toBeInstanceOf(ConflictException);
    expect(responseOf(closedErr)).toMatchObject({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_SIGNAL_NOT_ACCEPTED',
    });

    const capped = buildHarness();
    const existing = Array.from({ length: RIDE_SMOOTH_SIGNAL_MAX_STORED }, (_, index) => ({
      signalId: `rsig_existing_${index}`,
      type: 'smooth',
      occurredAt: new Date(NOW.getTime() - 60_000 - index * 1000).toISOString(),
      source: 'rider_app',
    }));
    await seedRide(capped, { status: 'in_progress', smoothDriverSignals: existing });
    const capAck = await capped.service.ingestSmoothDriverSignals(
      RIDER,
      'rd_1',
      { signals: [{ type: 'sharp_turn', occurredAt }] },
      { now: NOW },
    );
    expect(capAck).toMatchObject({ acceptedCount: 1, storedCount: RIDE_SMOOTH_SIGNAL_MAX_STORED });
    expect(capped.rides.rows[0].smoothDriverSignals).toHaveLength(RIDE_SMOOTH_SIGNAL_MAX_STORED);
    expect(capped.rides.rows[0].smoothDriverSignals.at(-1)).toMatchObject({ type: 'sharp_turn' });
    expect(capped.rides.rows[0].smoothDriverSignals[0].signalId).toBe('rsig_existing_1');
  });
});
