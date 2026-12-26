import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RideRiderService } from './ride-rider.service';
import { createInMemoryModel } from '../rides/ride-test.models';

const NOW = new Date('2026-12-20T06:30:00.000Z');

function offerDoc(overrides: Record<string, any> = {}) {
  return {
    offerId: 'ro_1',
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    vehicleId: 'veh_1',
    score: 80,
    scoreBreakdown: { score: 80 },
    wave: 1,
    sentAt: NOW,
    expiresAt: new Date(NOW.getTime() + 15000),
    status: 'sent',
    offerSnapshot: {
      vehicleClass: 'BIKE',
      pickupAreaLabel: 'Hitech City',
      dropAreaLabel: 'Jubilee Hills',
      pickupDistanceKm: 1.2,
      roadKm: 6,
      tripDistanceKm: 6,
      estimatedDurationMin: 12,
      paymentMode: 'online',
      fareSubtotalPaise: 6600,
      grossFarePaise: 6600,
      pickupCompensationPaise: 0,
      commissionBps: 1500,
      commissionPaise: 990,
      netEarningsPaise: 5610,
      slabPreview: { rateBps: 1500 },
      approximate: false,
    },
    version: 0,
    ...overrides,
  };
}

function buildHarness() {
  const offers = createInMemoryModel({ name: 'ride_offers' });
  const assignments = createInMemoryModel({ name: 'ride_assignments' });
  const rides = createInMemoryModel({ name: 'rides' });
  const audit = { write: jest.fn(async () => undefined) };
  const service = new RideRiderService(offers.model, assignments.model, rides.model, audit as any);
  return { service, offers, assignments, rides, audit };
}

describe('RideRiderService offers/decline/active ride (Phase 2.3)', () => {
  it('lists only active unexpired offers for the authenticated driver with upfront card fields', async () => {
    const harness = buildHarness();
    await harness.offers.model.create(offerDoc());
    await harness.offers.model.create(offerDoc({ offerId: 'ro_expired', expiresAt: new Date(NOW.getTime() - 1000) }));
    await harness.offers.model.create(offerDoc({ offerId: 'ro_accepted', status: 'accepted' }));
    await harness.offers.model.create(offerDoc({ offerId: 'ro_other', riderId: 'rider_2' }));

    const list = await harness.service.listOffers({ companyId: 'comp_a', riderId: 'rider_1' }, { now: NOW });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      offerId: 'ro_1',
      rideId: 'rd_1',
      vehicleClass: 'BIKE',
      expiresAt: new Date(NOW.getTime() + 15000).toISOString(),
      pickupAreaLabel: 'Hitech City',
      dropAreaLabel: 'Jubilee Hills',
      pickupDistanceKm: 1.2,
      roadKm: 6,
      tripDistanceKm: 6,
      estimatedDurationMin: 12,
      paymentMode: 'online',
      fareSubtotalPaise: 6600,
      grossFarePaise: 6600,
      pickupCompensationPaise: 0,
      commissionBps: 1500,
      commissionPaise: 990,
      netEarningsPaise: 5610,
      slabPreview: { rateBps: 1500 },
      approximate: false,
    });
  });

  it('declines a sent offer idempotently with reason/audit and rejects accepted/expired/foreign offers', async () => {
    const harness = buildHarness();
    await harness.offers.model.create(offerDoc());
    const ack = await harness.service.declineOffer(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'ro_1',
      { reasonCode: 'too_far' },
      { now: NOW },
    );
    expect(ack).toMatchObject({ ok: true, rideId: 'rd_1', status: 'declined' });
    expect(harness.offers.rows[0]).toMatchObject({
      status: 'declined',
      declinedAt: NOW,
      respondedAt: NOW,
      declineReason: 'too_far',
      version: 1,
    });
    expect(harness.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rides.offer.declined',
        entity: 'rides.offer',
        entityId: 'ro_1',
        actorId: 'rider_1',
      }),
    );

    const second = await harness.service.declineOffer(
      { companyId: 'comp_a', riderId: 'rider_1' },
      'ro_1',
      { reasonCode: 'too_far' },
      { now: NOW },
    );
    expect(second).toMatchObject({ ok: true, status: 'declined' });
    expect(harness.audit.write).toHaveBeenCalledTimes(1);

    const accepted = buildHarness();
    await accepted.offers.model.create(offerDoc({ status: 'accepted' }));
    await expect(
      accepted.service.declineOffer(
        { companyId: 'comp_a', riderId: 'rider_1' },
        'ro_1',
        { reasonCode: 'too_far' },
        { now: NOW },
      ),
    ).rejects.toMatchObject({ response: { code: 'RIDE_OFFER_ALREADY_TAKEN' } });

    const expired = buildHarness();
    await expired.offers.model.create(offerDoc({ expiresAt: new Date(NOW.getTime() - 1000) }));
    await expect(
      expired.service.declineOffer(
        { companyId: 'comp_a', riderId: 'rider_1' },
        'ro_1',
        { reasonCode: 'too_far' },
        { now: NOW },
      ),
    ).rejects.toMatchObject({ response: { code: 'RIDE_OFFER_EXPIRED' } });
    expect(expired.offers.rows[0].status).toBe('expired');

    const cancelled = buildHarness();
    await cancelled.offers.model.create(offerDoc({ status: 'cancelled' }));
    await expect(
      cancelled.service.declineOffer(
        { companyId: 'comp_a', riderId: 'rider_1' },
        'ro_1',
        { reasonCode: 'too_far' },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const foreign = buildHarness();
    await foreign.offers.model.create(offerDoc());
    await expect(
      foreign.service.declineOffer(
        { companyId: 'comp_a', riderId: 'rider_2' },
        'ro_1',
        { reasonCode: 'too_far' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      foreign.service.declineOffer(
        { companyId: 'comp_a', riderId: 'rider_1' },
        'ro_missing',
        { reasonCode: 'too_far' },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      foreign.service.declineOffer(
        { companyId: 'comp_a', riderId: 'rider_1' },
        'ro_1',
        { reasonCode: '  ' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns the active ride for the driver or 404 when none', async () => {
    const harness = buildHarness();
    await harness.assignments.model.create({
      assignmentId: 'asg_1',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      status: 'driver_assigned',
      isActive: true,
    });
    await harness.rides.model.create({
      rideId: 'rd_1',
      companyId: 'comp_a',
      customerId: 'cust_1',
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      status: 'driver_assigned',
      paymentMode: 'online',
      paymentStatus: 'pending',
      pickup: { lat: 17.44, lng: 78.44 },
      drop: { lat: 17.45, lng: 78.46 },
      fareSnapshot: { totalChargePaise: 6900, currency: 'INR' },
      assignment: { assignmentId: 'asg_1', riderId: 'rider_1', vehicleId: 'veh_1' },
      createdAt: NOW,
    });
    const active = await harness.service.getActiveRide({ companyId: 'comp_a', riderId: 'rider_1' });
    expect(active).toMatchObject({
      rideId: 'rd_1',
      status: 'driver_assigned',
      fare: { totalChargePaise: 6900, currency: 'INR' },
    });
    await expect(
      harness.service.getActiveRide({ companyId: 'comp_a', riderId: 'rider_2' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    harness.assignments.rows[0].isActive = false;
    await expect(
      harness.service.getActiveRide({ companyId: 'comp_a', riderId: 'rider_1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('aggregates recent ride pickups into coarse demand heatmap cells without raw customer data', async () => {
    const harness = buildHarness();
    const recent = new Date(NOW.getTime() - 5 * 60_000);
    const old = new Date(NOW.getTime() - 3 * 60 * 60_000);
    for (let i = 0; i < 5; i += 1) {
      await harness.rides.model.create({
        rideId: `rd_${i}`,
        companyId: 'comp_a',
        status: 'completed',
        pickup: { lat: 17.441 + i * 0.0005, lng: 78.441 },
        createdAt: recent,
      });
    }
    await harness.rides.model.create({
      rideId: 'rd_cancelled',
      companyId: 'comp_a',
      status: 'cancelled_by_customer',
      pickup: { lat: 17.441, lng: 78.441 },
      createdAt: recent,
    });
    await harness.rides.model.create({
      rideId: 'rd_old',
      companyId: 'comp_a',
      status: 'completed',
      pickup: { lat: 17.441, lng: 78.441 },
      createdAt: old,
    });
    await harness.rides.model.create({
      rideId: 'rd_other_company',
      companyId: 'comp_b',
      status: 'completed',
      pickup: { lat: 17.441, lng: 78.441 },
      createdAt: recent,
    });

    const heatmap = await harness.service.getDemandHeatmap(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { now: NOW },
    );
    expect(heatmap.ttlSec).toBe(180); // RIDE_HEATMAP_CACHE_TTL_SECONDS default (P1.3)
    expect(heatmap.minCellCount).toBe(5);
    expect(heatmap.suppressedCellCount).toBe(0);
    expect(heatmap.cells).toHaveLength(1);
    expect(heatmap.cells[0]).toMatchObject({
      demandLevel: 'high',
      demandCount: 5,
      cellId: '17.44,78.44',
      projectedEarningsPaise: 0, // no financials wired in this harness
    });
    expect(heatmap.cells[0].polygon).toHaveLength(4);
    expect(JSON.stringify(heatmap)).not.toContain('customer');
  });
});
