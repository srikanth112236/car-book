import { buildRideOfferSnapshot } from './ride-dispatch.rules';

describe('ride offer snapshot rewards preview (Phase 2)', () => {
  const base = {
    vehicleClass: 'BIKE',
    pickup: { areaLabel: 'Hitech City' },
    drop: { areaLabel: 'Jubilee Hills' },
    pickupDistanceKm: 1.2,
    roadKm: 6,
    estimatedDurationMin: 12,
    paymentMode: 'online',
    fareSubtotalPaise: 10000,
    platformFeeChargePaise: 300,
    pickupCompensationPaise: 0,
  };

  it('uses configured slab tier, version and slab list in the offer preview', () => {
    const snapshot = buildRideOfferSnapshot({
      ...base,
      todayRideNumber: 12,
      commissionSlabConfig: {
        configVersion: 3,
        slabNumber: 2,
        fromRide: 11,
        toRide: 15,
        rateBps: 1200,
        baseRateBps: 1200,
        freeDayActive: false,
        slabs: [
          { fromRide: 1, toRide: 10, rateBps: 1500 },
          { fromRide: 11, toRide: 15, rateBps: 1200 },
          { fromRide: 16, toRide: null, rateBps: 1000 },
        ],
      },
    });
    expect(snapshot.commissionPaise).toBe(1200);
    expect(snapshot.netEarningsPaise).toBe(8800);
    expect(snapshot).toMatchObject({
      grossFarePaise: 10000,
      commissionBps: 1200,
      commissionPaise: 1200,
      tripDistanceKm: 6,
    });
    expect(snapshot.slabPreview).toMatchObject({
      rideNumberToday: 12,
      rateBps: 1200,
      commissionPaise: 1200,
      slabLabel: 'slab_2_11-15',
      configVersion: 3,
      baseRateBps: 1200,
      freeDayActive: false,
    });
    expect(snapshot.slabPreview.slabs).toHaveLength(3);
  });

  it('shows 0% commission for an active commission-free day', () => {
    const snapshot = buildRideOfferSnapshot({
      ...base,
      todayRideNumber: 12,
      commissionSlabConfig: {
        slabNumber: 2,
        fromRide: 11,
        toRide: 15,
        rateBps: 0,
        baseRateBps: 1200,
        freeDayActive: true,
        overrideReason: 'commission_free_day',
      },
    });
    expect(snapshot.commissionPaise).toBe(0);
    expect(snapshot.netEarningsPaise).toBe(10000);
    expect(snapshot.slabPreview).toMatchObject({
      rateBps: 0,
      slabLabel: 'free_day_0bps',
      freeDayActive: true,
      overrideReason: 'commission_free_day',
      baseRateBps: 1200,
    });
  });
});
