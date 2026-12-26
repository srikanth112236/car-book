import { buildRideFinancialSnapshot } from './ride-financial.rules';

function rideFixture(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_rewards_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'CAB_MINI',
    paymentMode: 'online',
    paymentStatus: 'paid',
    assignment: { assignmentId: 'asg_1', riderId: 'rider_1', vehicleId: 'veh_1' },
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
    },
    ...overrides,
  };
}

const NOW = new Date('2026-12-22T06:00:00.000Z');

describe('ride financial snapshot rewards integration (Phase 2)', () => {
  it('uses the configured slab tier and version when no free day is active', () => {
    const snapshot = buildRideFinancialSnapshot({
      ride: rideFixture(),
      rideNumberToday: 16,
      completedAt: NOW,
      commissionSlabConfig: {
        configId: 'cslab_v3',
        configVersion: 3,
        mode: 'marginal_per_ride',
        slabNumber: 3,
        fromRide: 16,
        toRide: null,
        rateBps: 900,
        baseRateBps: 900,
        freeDayActive: false,
      },
    });
    expect(snapshot).toMatchObject({
      rideNumberToday: 16,
      slabNumber: 3,
      rateBps: 900,
      ratePercent: 9,
      commissionPaise: 639, // 7100 * 900 / 10000 = 639
      riderFareNetPaise: 6461,
      commissionFreeDayApplied: false,
      commissionConfigVersion: 3,
    });
    expect(snapshot.commissionSlab).toMatchObject({
      number: 3,
      fromRide: 16,
      toRide: null,
      rateBps: 900,
      baseRateBps: 900,
      configId: 'cslab_v3',
      configVersion: 3,
      mode: 'marginal_per_ride',
      freeDayActive: false,
    });
  });

  it('applies a commission-free day as 0% while keeping the base slab metadata', () => {
    const snapshot = buildRideFinancialSnapshot({
      ride: rideFixture(),
      rideNumberToday: 11,
      completedAt: NOW,
      commissionSlabConfig: {
        configId: 'cslab_v2',
        configVersion: 2,
        mode: 'marginal_per_ride',
        slabNumber: 2,
        fromRide: 11,
        toRide: 15,
        rateBps: 0,
        baseRateBps: 1200,
        freeDayActive: true,
        overrideReason: 'commission_free_day',
      },
    });
    expect(snapshot).toMatchObject({
      slabNumber: 2,
      rateBps: 0,
      commissionPaise: 0,
      riderFareNetPaise: 7100,
      commissionFreeDayApplied: true,
      commissionOverrideReason: 'commission_free_day',
      commissionConfigVersion: 2,
    });
    expect(snapshot.commissionSlab).toMatchObject({
      number: 2,
      fromRide: 11,
      toRide: 15,
      rateBps: 0,
      baseRateBps: 1200,
      freeDayActive: true,
      overrideReason: 'commission_free_day',
    });
  });

  it('keeps the compliance override rate on top of configured slabs', () => {
    const snapshot = buildRideFinancialSnapshot({
      ride: rideFixture(),
      rideNumberToday: 16,
      completedAt: NOW,
      commissionRateOverrideBps: 500,
      commissionOverrideReason: 'compliance_slab_override',
      commissionSlabConfig: {
        configVersion: 2,
        mode: 'marginal_per_ride',
        slabNumber: 3,
        fromRide: 16,
        toRide: null,
        rateBps: 900,
        baseRateBps: 900,
        freeDayActive: false,
      },
    });
    expect(snapshot).toMatchObject({
      rateBps: 500,
      slabOverrideApplied: true,
      commissionOverrideReason: 'compliance_slab_override',
      commissionPaise: 355, // 7100 * 500 / 10000 = 355
    });
    expect(snapshot.commissionSlab).toMatchObject({
      number: 3,
      rateBps: 500,
      baseRateBps: 900,
      configVersion: 2,
    });
  });
});
