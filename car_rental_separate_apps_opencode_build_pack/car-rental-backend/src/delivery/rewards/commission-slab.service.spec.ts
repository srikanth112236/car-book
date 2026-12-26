import { CommissionSlabService } from './commission-slab.service';
import { RewardFakeModel } from './rewards-test.models';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // 11:30 IST, 2026-12-22
const DAY_START = new Date('2026-12-21T18:30:00.000Z');
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' };

function buildHarness() {
  const slabConfigs = new RewardFakeModel();
  const programs = new RewardFakeModel();
  const activations = new RewardFakeModel();
  const credits = new RewardFakeModel();
  const rides = new RewardFakeModel();
  const deliveryJobs = new RewardFakeModel();
  const service = new CommissionSlabService(
    slabConfigs as any,
    programs as any,
    activations as any,
    credits as any,
    rides as any,
    deliveryJobs as any,
  );
  return { service, slabConfigs, programs, activations, credits, rides, deliveryJobs };
}

describe('CommissionSlabService (Phase 2 runtime slabs)', () => {
  it('resolves locked default slabs 1-10 / 11-15 / 16+ when no config exists', async () => {
    const h = buildHarness();
    const trip1 = await h.service.resolveForTrip({ ...RIDER, tripNumber: 1, now: NOW });
    expect(trip1).toMatchObject({
      rateBps: 1500,
      baseRateBps: 1500,
      slabNumber: 1,
      slab: { fromRide: 1, toRide: 10, rateBps: 1500 },
      mode: 'marginal_per_ride',
      freeDayActive: false,
      istDate: '2026-12-22',
    });
    expect(trip1.configVersion).toBeUndefined();
    const trip11 = await h.service.resolveForTrip({ ...RIDER, tripNumber: 11, now: NOW });
    expect(trip11).toMatchObject({
      rateBps: 1200,
      slabNumber: 2,
      slab: { fromRide: 11, toRide: 15, rateBps: 1200 },
    });
    const trip16 = await h.service.resolveForTrip({ ...RIDER, tripNumber: 16, now: NOW });
    expect(trip16).toMatchObject({
      rateBps: 1000,
      slabNumber: 3,
      slab: { fromRide: 16, toRide: null, rateBps: 1000 },
    });
  });

  it('uses the active versioned company slab config and its mode', async () => {
    const h = buildHarness();
    await h.slabConfigs.create({
      configId: 'cslab_old',
      companyId: 'comp_a',
      version: 1,
      mode: 'marginal_per_ride',
      slabs: [{ fromRide: 1, toRide: null, rateBps: 1500 }],
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      active: false,
    });
    await h.slabConfigs.create({
      configId: 'cslab_v2',
      companyId: 'comp_a',
      version: 2,
      mode: 'whole_day_retroactive',
      slabs: [
        { fromRide: 1, toRide: 5, rateBps: 1800 },
        { fromRide: 6, toRide: null, rateBps: 900 },
      ],
      effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
      active: true,
    });
    const resolved = await h.service.resolveForTrip({ ...RIDER, tripNumber: 6, now: NOW });
    expect(resolved).toMatchObject({
      rateBps: 900,
      baseRateBps: 900,
      slabNumber: 2,
      slab: { fromRide: 6, toRide: null, rateBps: 900 },
      mode: 'whole_day_retroactive',
      configId: 'cslab_v2',
      configVersion: 2,
    });
    const table = await h.service.getSlabTable('comp_a', NOW);
    expect(table).toMatchObject({ source: 'config', configVersion: 2, mode: 'whole_day_retroactive' });
    expect(table.slabs).toHaveLength(2);
  });

  it('applies an active commission-free day as 0 bps while preserving the base slab tier', async () => {
    const h = buildHarness();
    await h.activations.create({
      activationId: 'fda_today',
      companyId: 'comp_a',
      riderId: 'rider_1',
      istDate: '2026-12-22',
      creditId: 'fdc_1',
      status: 'active',
      activatedAt: NOW,
      commissionSavedPaise: 0,
      version: 0,
    });
    const resolved = await h.service.resolveForTrip({ ...RIDER, tripNumber: 11, now: NOW });
    expect(resolved).toMatchObject({
      rateBps: 0,
      baseRateBps: 1200,
      slabNumber: 2,
      slab: { fromRide: 11, toRide: 15, rateBps: 1200 },
      freeDayActive: true,
      overrideReason: 'commission_free_day',
      activationId: 'fda_today',
    });
    // Different rider / different day is unaffected.
    const otherRider = await h.service.resolveForTrip({
      companyId: 'comp_a',
      riderId: 'rider_2',
      tripNumber: 11,
      now: NOW,
    });
    expect(otherRider.rateBps).toBe(1200);
    const tomorrow = await h.service.resolveForTrip({
      ...RIDER,
      tripNumber: 11,
      now: new Date('2026-12-23T06:00:00.000Z'),
    });
    expect(tomorrow.freeDayActive).toBe(false);
    expect(tomorrow.rateBps).toBe(1200);
  });

  it('counts completed rides + delivered qualifying parcels for the IST day', async () => {
    const h = buildHarness();
    await h.programs.create({ programId: 'p1', companyId: 'comp_a', active: true, parcelMinValuePaise: 10000, createdAt: new Date('2026-01-01T00:00:00.000Z') });
    await h.rides.create({
      rideId: 'r1',
      companyId: 'comp_a',
      status: 'completed',
      paymentStatus: 'paid',
      fareSnapshot: { totalChargePaise: 15_000 },
      completedAt: new Date(NOW.getTime() - 3600_000),
      assignment: { riderId: 'rider_1' },
    });
    await h.rides.create({
      rideId: 'r2',
      companyId: 'comp_a',
      status: 'completed',
      paymentStatus: 'paid',
      fareSnapshot: { totalChargePaise: 15_000 },
      completedAt: new Date(NOW.getTime() - 7200_000),
      assignment: { riderId: 'rider_1' },
    });
    await h.rides.create({
      rideId: 'r_cancelled',
      companyId: 'comp_a',
      status: 'cancelled_by_customer',
      completedAt: new Date(NOW.getTime() - 1000),
      assignment: { riderId: 'rider_1' },
    });
    await h.rides.create({
      rideId: 'r_other_rider',
      companyId: 'comp_a',
      status: 'completed',
      paymentStatus: 'paid',
      fareSnapshot: { totalChargePaise: 15_000 },
      completedAt: new Date(NOW.getTime() - 1000),
      assignment: { riderId: 'rider_2' },
    });
    await h.rides.create({
      rideId: 'r_below_floor',
      companyId: 'comp_a',
      status: 'completed',
      paymentStatus: 'paid',
      completedAt: new Date(NOW.getTime() - 900_000),
      fareSnapshot: { totalChargePaise: 5_999 },
      assignment: { riderId: 'rider_1' },
    });
    await h.rides.create({
      rideId: 'r_test',
      companyId: 'comp_a',
      status: 'completed',
      paymentStatus: 'paid',
      isTest: true,
      completedAt: new Date(NOW.getTime() - 800_000),
      fareSnapshot: { totalChargePaise: 15_000 },
      assignment: { riderId: 'rider_1' },
    });
    await h.rides.create({
      rideId: 'r_yesterday',
      companyId: 'comp_a',
      status: 'completed',
      paymentStatus: 'paid',
      fareSnapshot: { totalChargePaise: 15_000 },
      completedAt: new Date(DAY_START.getTime() - 60_000),
      assignment: { riderId: 'rider_1' },
    });
    await h.deliveryJobs.create({
      jobId: 'j_qualify_1',
      companyId: 'comp_a',
      status: 'delivered',
      updatedAt: new Date(NOW.getTime() - 1800_000),
      assignment: { riderId: 'rider_1' },
      pricingSnapshot: { subtotal: 118, total: 139.24 },
    });
    await h.deliveryJobs.create({
      jobId: 'j_qualify_2',
      companyId: 'comp_a',
      status: 'delivered',
      updatedAt: new Date(NOW.getTime() - 2400_000),
      assignment: { riderId: 'rider_1' },
      pricingSnapshot: { subtotal: 100, total: 120 },
    });
    await h.deliveryJobs.create({
      jobId: 'j_below_threshold',
      companyId: 'comp_a',
      status: 'delivered',
      updatedAt: new Date(NOW.getTime() - 2400_000),
      assignment: { riderId: 'rider_1' },
      pricingSnapshot: { subtotal: 60, total: 80 },
    });

    const counts = await h.service.countQualifyingTripsToday({ ...RIDER, now: NOW });
    expect(counts).toEqual({
      total: 4,
      rides: 2,
      qualifyingJobs: 2,
      parcelMinValuePaise: 10000,
    });

    const resolved = await h.service.resolveForDeliveryJob({
      ...RIDER,
      now: NOW,
      job: { jobId: 'j_qualify_1', pricingSnapshot: { subtotal: 118, total: 139.24 } },
    });
    // Excludes current job -> 2 rides + 1 other qualifying job + 1 = trip #4
    expect(resolved).toMatchObject({ tripNumber: 4, rateBps: 1500, slabNumber: 1 });

    const below = await h.service.resolveForDeliveryJob({
      ...RIDER,
      now: NOW,
      job: { jobId: 'j_below_threshold', pricingSnapshot: { subtotal: 60, total: 80 } },
    });
    expect(below).toBeNull();

    await h.programs.create({ programId: 'p2', companyId: 'comp_a', active: true, parcelMinValuePaise: 15000, createdAt: new Date('2026-06-01T00:00:00.000Z') });
    const stricter = await h.service.countQualifyingTripsToday({ ...RIDER, now: NOW });
    expect(stricter.qualifyingJobs).toBe(0);
    expect(stricter.total).toBe(2);
  });

  it('returns the captain commission snapshot for the next trip', async () => {
    const h = buildHarness();
    await h.rides.create({
      rideId: 'r1',
      companyId: 'comp_a',
      status: 'completed',
      paymentStatus: 'paid',
      fareSnapshot: { totalChargePaise: 15_000 },
      completedAt: new Date(NOW.getTime() - 3600_000),
      assignment: { riderId: 'rider_1' },
    });
    await h.credits.create({ creditId: 'c1', companyId: 'comp_a', riderId: 'rider_1', status: 'available' });
    await h.credits.create({ creditId: 'c2', companyId: 'comp_a', riderId: 'rider_1', status: 'available' });
    const current = await h.service.getCurrentCommission(RIDER as any, NOW);
    expect(current).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      istDate: '2026-12-22',
      todayCount: 1,
      todayRideCount: 1,
      todayQualifyingJobCount: 0,
      nextTripNumber: 2,
      rateBps: 1500,
      baseRateBps: 1500,
      slabNumber: 1,
      mode: 'marginal_per_ride',
      freeDayActive: false,
      freeDayCreditsAvailable: 2,
      nextSlabFromRide: 11,
      ridesToNextSlab: 9,
    });
    expect(current.slabs).toHaveLength(3);
    expect(current.slabs[0]).toMatchObject({ slab: 1, current: true, ratePercent: 15 });
    expect(current.slabs[1]).toMatchObject({ slab: 2, fromRide: 11, toRide: 15, ratePercent: 12 });
  });
});
