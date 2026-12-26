import {
  REFERRAL_VEHICLE_TIER_REWARDS_PAISE,
  REWARDS_V3_COMMISSION_SLABS,
  REWARDS_V3_DISCOUNT_NO_PASS_MONTHLY_CAP_PAISE,
  REWARDS_V3_DISCOUNT_PASS_MONTHLY_CAP_PAISE,
  REWARDS_V3_MILESTONES,
  REWARDS_V3_MIN_TRIP_FARE_PAISE,
  isRewardsV3QualifyingFare,
  isRewardsV3QualifyingRide,
  pickReferralVehicleClass,
  referralVehicleTierForClass,
  resolveReferralCaptainRewardPaise,
} from './reward-v3.rules';

describe('reward-v3.rules (Phase 4 alignment)', () => {
  it('exposes the aligned v3 constants', () => {
    expect(REWARDS_V3_MIN_TRIP_FARE_PAISE).toBe(6_000);
    expect(REWARDS_V3_DISCOUNT_NO_PASS_MONTHLY_CAP_PAISE).toBe(14_900);
    expect(REWARDS_V3_DISCOUNT_PASS_MONTHLY_CAP_PAISE).toBe(34_900);
    expect(REWARDS_V3_COMMISSION_SLABS).toEqual([
      { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500 },
      { slab: 2, fromRide: 11, toRide: 15, rateBps: 1200 },
      { slab: 3, fromRide: 16, toRide: null, rateBps: 1000 },
    ]);
    expect(REWARDS_V3_MILESTONES).toEqual({
      weeklyTrips: 100,
      monthlyTrips: 400,
      quarterlyTrips: 1300,
      halfYearlyTrips: 2500,
      annualTrips: 5000,
    });
  });

  it('classifies vehicle classes into referral reward tiers', () => {
    expect(REFERRAL_VEHICLE_TIER_REWARDS_PAISE).toEqual({ bike: 10_000, auto: 15_000, cab: 20_000 });
    expect(referralVehicleTierForClass('SCOOTY')).toBe('bike');
    expect(referralVehicleTierForClass('BIKE_LITE')).toBe('bike');
    expect(referralVehicleTierForClass('AUTO')).toBe('auto');
    expect(referralVehicleTierForClass('E_AUTO')).toBe('auto');
    expect(referralVehicleTierForClass('CAB_MINI')).toBe('cab');
    expect(referralVehicleTierForClass('CAB_SUV')).toBe('cab');
    expect(referralVehicleTierForClass('UNKNOWN')).toBeNull();
    expect(pickReferralVehicleClass(['UNKNOWN', 'AUTO', 'BIKE'])).toBe('AUTO');
    expect(pickReferralVehicleClass('cab_prime')).toBe('CAB_PRIME');
    expect(pickReferralVehicleClass([])).toBeUndefined();

    expect(
      resolveReferralCaptainRewardPaise({ vehicleClass: 'BIKE', fallbackPaise: 20_000 }),
    ).toBe(10_000);
    expect(
      resolveReferralCaptainRewardPaise({ vehicleClass: 'AUTO', fallbackPaise: 20_000 }),
    ).toBe(15_000);
    expect(
      resolveReferralCaptainRewardPaise({ vehicleClass: 'CAB_MINI', fallbackPaise: 20_000 }),
    ).toBe(20_000);
    expect(
      resolveReferralCaptainRewardPaise({ vehicleClass: undefined, fallbackPaise: 20_000 }),
    ).toBe(20_000);
    expect(
      resolveReferralCaptainRewardPaise({
        vehicleClass: 'BIKE',
        fallbackPaise: 20_000,
        tierRewards: { bike: 12_000 },
      }),
    ).toBe(12_000);
  });

  it('applies the Rs 60 fare floor and settled-ride checks', () => {
    expect(isRewardsV3QualifyingFare(5_999)).toBe(false);
    expect(isRewardsV3QualifyingFare(6_000)).toBe(true);
    const base = {
      rideId: 'rd_1',
      status: 'completed',
      paymentStatus: 'paid',
      fareSnapshot: { totalChargePaise: 6_000 },
    };
    expect(isRewardsV3QualifyingRide(base)).toBe(true);
    expect(isRewardsV3QualifyingRide({ ...base, fareSnapshot: { totalChargePaise: 5_999 } })).toBe(false);
    expect(isRewardsV3QualifyingRide({ ...base, status: 'cancelled_by_customer' })).toBe(false);
    expect(isRewardsV3QualifyingRide({ ...base, paymentStatus: 'pending' })).toBe(false);
    expect(isRewardsV3QualifyingRide({ ...base, paymentStatus: 'refunded' })).toBe(false);
    expect(isRewardsV3QualifyingRide({ ...base, isTest: true })).toBe(false);
    expect(isRewardsV3QualifyingRide({ ...base, reversed: true })).toBe(false);
    expect(isRewardsV3QualifyingRide({ ...base, chargeback: true })).toBe(false);
    expect(isRewardsV3QualifyingRide({ ...base, amountPaidPaise: 7_500 })).toBe(true);
    expect(isRewardsV3QualifyingRide(base, { minTripFarePaise: 6_001 })).toBe(false);
  });
});
