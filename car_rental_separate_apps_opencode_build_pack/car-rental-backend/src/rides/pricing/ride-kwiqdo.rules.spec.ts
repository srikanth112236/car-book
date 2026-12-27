import {
  KWIQDO_COMMISSION_SLABS_BY_VEHICLE,
  KWIQDO_INFRA_RESERVE_BPS,
  KWIQDO_MILESTONES_BY_VEHICLE,
  KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE,
  KWIQDO_PAYMENT_MIX_TARGET,
  KWIQDO_PLATFORM_FEE_PAISE,
  KWIQDO_QUALIFYING_FARE_FLOOR_PAISE,
  KWIQDO_VEHICLE_CONFIG,
  buildKwiqdoPaymentMixSummary,
  computeKwiqdoCustomerCharge,
  computeKwiqdoReserveSplit,
  computeKwiqdoRideCommission,
  isKwiqdoQualifyingFare,
  kwiqdoCommissionSlabForRideNumber,
  kwiqdoCommissionSlabsForVehicle,
  kwiqdoMilestoneStreakMinTripsPerDay,
  kwiqdoMilestonesForVehicle,
  kwiqdoMonthlyDiscountCapPaise,
  kwiqdoQualifyingFareFloorPaise,
  resolveKwiqdoPaymentChannel,
  resolveKwiqdoVehicleCategory,
  resolveKwiqdoVehicleCategoryOrDefault,
} from './ride-kwiqdo.rules';
import { buildKwiqdoMilestoneRules } from './ride-kwiqdo.rules';

describe('ride-kwiqdo.rules (tuned wheelhouse rules)', () => {
  it('resolves vehicle categories from vehicle classes and categories', () => {
    expect(resolveKwiqdoVehicleCategory('SCOOTY')).toBe('bike');
    expect(resolveKwiqdoVehicleCategory('BIKE')).toBe('bike');
    expect(resolveKwiqdoVehicleCategory('E_AUTO')).toBe('auto');
    expect(resolveKwiqdoVehicleCategory('AUTO')).toBe('auto');
    expect(resolveKwiqdoVehicleCategory('CAB_MINI')).toBe('cab');
    expect(resolveKwiqdoVehicleCategory('cab_suv')).toBe('cab');
    expect(resolveKwiqdoVehicleCategory('bike')).toBe('bike');
    expect(resolveKwiqdoVehicleCategory('unknown')).toBeNull();
    expect(resolveKwiqdoVehicleCategoryOrDefault('unknown')).toBe('cab');
    expect(resolveKwiqdoVehicleCategoryOrDefault(undefined)).toBe('cab');
  });

  it('exposes Rs 3 platform fee and tuned monthly discount caps', () => {
    expect(KWIQDO_PLATFORM_FEE_PAISE).toBe(300);
    expect(KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE).toEqual({ noPass: 14_900, pass: 34_900 });
    expect(kwiqdoMonthlyDiscountCapPaise(false)).toBe(14_900);
    expect(kwiqdoMonthlyDiscountCapPaise(true)).toBe(34_900);
    for (const category of ['bike', 'auto', 'cab'] as const) {
      expect(KWIQDO_VEHICLE_CONFIG[category].platformFeePaise).toBe(category === 'cab' ? 600 : 300);
      expect(KWIQDO_VEHICLE_CONFIG[category].monthlyDiscountCapNoPassPaise).toBe(14_900);
      expect(KWIQDO_VEHICLE_CONFIG[category].monthlyDiscountCapPassPaise).toBe(34_900);
    }
  });

  it('charges the Rs 3 platform fee and waives it for active Pass holders', () => {
    const noPass = computeKwiqdoCustomerCharge({
      fareSubtotalPaise: 15_000,
      discountAppliedPaise: 750,
      passActive: false,
    });
    expect(noPass).toMatchObject({
      discountAppliedPaise: 750,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      platformFeeWaived: false,
      totalBeforeDiscountPaise: 15_300,
      totalChargePaise: 14_550,
    });
    const withPass = computeKwiqdoCustomerCharge({
      fareSubtotalPaise: 15_000,
      discountAppliedPaise: 1_500,
      passActive: true,
    });
    expect(withPass).toMatchObject({
      platformFeeChargePaise: 0,
      platformFeeWaived: true,
      totalBeforeDiscountPaise: 15_000,
      totalChargePaise: 13_500,
    });
  });

  it('enforces vehicle-specific qualifying ride fare floors (Bike Rs 40 / Auto Rs 60 / Cab Rs 200)', () => {
    expect(KWIQDO_QUALIFYING_FARE_FLOOR_PAISE).toEqual({
      bike: 4_000,
      auto: 6_000,
      cab: 20_000,
    });
    expect(kwiqdoQualifyingFareFloorPaise('BIKE_LITE')).toBe(4_000);
    expect(kwiqdoQualifyingFareFloorPaise('AUTO')).toBe(6_000);
    expect(kwiqdoQualifyingFareFloorPaise('CAB_MINI')).toBe(20_000);
    expect(isKwiqdoQualifyingFare('SCOOTY', 3_999)).toBe(false);
    expect(isKwiqdoQualifyingFare('SCOOTY', 4_000)).toBe(true);
    expect(isKwiqdoQualifyingFare('AUTO', 5_999)).toBe(false);
    expect(isKwiqdoQualifyingFare('AUTO', 6_000)).toBe(true);
    expect(isKwiqdoQualifyingFare('CAB_MINI', 19_999)).toBe(false);
    expect(isKwiqdoQualifyingFare('CAB_MINI', 20_000)).toBe(true);
  });

  it('applies vehicle-specific daily marginal commission slabs (15% -> 12% -> 10%)', () => {
    expect(KWIQDO_COMMISSION_SLABS_BY_VEHICLE.bike.map((s) => [s.fromRide, s.toRide, s.rateBps])).toEqual([
      [1, 10, 1500],
      [11, 16, 1200],
      [17, null, 1000],
    ]);
    expect(KWIQDO_COMMISSION_SLABS_BY_VEHICLE.auto.map((s) => [s.fromRide, s.toRide, s.rateBps])).toEqual([
      [1, 7, 1500],
      [8, 11, 1200],
      [12, null, 1000],
    ]);
    expect(KWIQDO_COMMISSION_SLABS_BY_VEHICLE.cab.map((s) => [s.fromRide, s.toRide, s.rateBps])).toEqual([
      [1, 4, 1500],
      [5, 8, 1200],
      [9, null, 1000],
    ]);
    expect(kwiqdoCommissionSlabsForVehicle('SCOOTY')).toEqual(KWIQDO_COMMISSION_SLABS_BY_VEHICLE.bike);

    // Bike boundaries
    expect(kwiqdoCommissionSlabForRideNumber('BIKE', 10)).toMatchObject({ slab: 1, rateBps: 1500 });
    expect(kwiqdoCommissionSlabForRideNumber('BIKE', 11)).toMatchObject({ slab: 2, rateBps: 1200 });
    expect(kwiqdoCommissionSlabForRideNumber('BIKE', 16)).toMatchObject({ slab: 2, rateBps: 1200 });
    expect(kwiqdoCommissionSlabForRideNumber('BIKE', 17)).toMatchObject({ slab: 3, rateBps: 1000 });

    // Auto boundaries
    expect(kwiqdoCommissionSlabForRideNumber('AUTO', 7)).toMatchObject({ slab: 1, rateBps: 1500 });
    expect(kwiqdoCommissionSlabForRideNumber('AUTO', 8)).toMatchObject({ slab: 2, rateBps: 1200 });
    expect(kwiqdoCommissionSlabForRideNumber('AUTO', 11)).toMatchObject({ slab: 2, rateBps: 1200 });
    expect(kwiqdoCommissionSlabForRideNumber('AUTO', 12)).toMatchObject({ slab: 3, rateBps: 1000 });

    // Cab boundaries
    expect(kwiqdoCommissionSlabForRideNumber('CAB_MINI', 4)).toMatchObject({ slab: 1, rateBps: 1500 });
    expect(kwiqdoCommissionSlabForRideNumber('CAB_MINI', 5)).toMatchObject({ slab: 2, rateBps: 1200 });
    expect(kwiqdoCommissionSlabForRideNumber('CAB_MINI', 8)).toMatchObject({ slab: 2, rateBps: 1200 });
    expect(kwiqdoCommissionSlabForRideNumber('CAB_MINI', 9)).toMatchObject({ slab: 3, rateBps: 1000 });
    expect(() => kwiqdoCommissionSlabForRideNumber('BIKE', 0)).toThrow(RangeError);

    expect(
      computeKwiqdoRideCommission({
        vehicleClass: 'CAB_MINI',
        rideNumberToday: 5,
        commissionBasePaise: 20_000,
      }),
    ).toMatchObject({
      vehicleCategory: 'cab',
      slabNumber: 2,
      rateBps: 1200,
      ratePercent: 12,
      commissionPaise: 2400,
      riderFareNetPaise: 17_600,
    });
  });

  it('defines reachable vehicle-specific weekly and monthly milestones', () => {
    expect(KWIQDO_MILESTONES_BY_VEHICLE.bike).toMatchObject({
      minRideFarePaise: 4_000,
      weeklyVolume: { minTrips: 85, rewardValuePaise: 12_000 },
      weeklyStreak: { days: 5, minTripsPerDay: 11, rewardValuePaise: 6_000 },
      weeklyQuality: { minRating: 4.8, minRatedTrips: 25, rewardValuePaise: 6_000 },
      monthlyConsistency: { activeDays: 24, rewardValuePaise: 12_000 },
      monthlyQuality: { minRating: 4.9, minRatedTrips: 90, rewardValuePaise: 12_000 },
    });
    expect(KWIQDO_MILESTONES_BY_VEHICLE.auto).toMatchObject({
      minRideFarePaise: 6_000,
      weeklyVolume: { minTrips: 65, rewardValuePaise: 15_000 },
      weeklyStreak: { days: 5, minTripsPerDay: 9, rewardValuePaise: 7_500 },
      weeklyQuality: { minRating: 4.8, minRatedTrips: 20, rewardValuePaise: 7_500 },
      monthlyConsistency: { activeDays: 24, rewardValuePaise: 15_000 },
      monthlyQuality: { minRating: 4.9, minRatedTrips: 75, rewardValuePaise: 15_000 },
    });
    expect(KWIQDO_MILESTONES_BY_VEHICLE.cab).toMatchObject({
      minRideFarePaise: 20_000,
      weeklyVolume: { minTrips: 45, rewardValuePaise: 20_000 },
      weeklyStreak: { days: 5, minTripsPerDay: 6, rewardValuePaise: 10_000 },
      weeklyQuality: { minRating: 4.8, minRatedTrips: 15, rewardValuePaise: 10_000 },
      monthlyConsistency: { activeDays: 24, rewardValuePaise: 20_000 },
      monthlyQuality: { minRating: 4.9, minRatedTrips: 60, rewardValuePaise: 20_000 },
    });
    expect(kwiqdoMilestonesForVehicle('SCOOTY').weeklyVolume.rewardValuePaise).toBe(12_000);
    expect(kwiqdoMilestoneStreakMinTripsPerDay('AUTO')).toBe(9);

    const bikeRules = buildKwiqdoMilestoneRules('prog', 'bike');
    expect(bikeRules).toHaveLength(5);
    expect(bikeRules.map((r) => r.code)).toEqual([
      'KWIQDO_BIKE_WEEKLY_VOLUME',
      'KWIQDO_BIKE_WEEKLY_STREAK',
      'KWIQDO_BIKE_WEEKLY_QUALITY',
      'KWIQDO_BIKE_MONTHLY_CONSISTENCY',
      'KWIQDO_BIKE_MONTHLY_QUALITY',
    ]);
    expect(bikeRules.every((r) => r.vehicleCategory === 'bike')).toBe(true);
    expect(bikeRules.every((r) => r.minRideFarePaise === 4_000)).toBe(true);
    expect(bikeRules[1]).toMatchObject({ minTripsPerDay: 11, threshold: 5, rewardValuePaise: 6_000 });
  });

  it('tracks payment mix (40/60 target) and 30% server/infra reserve', () => {
    expect(KWIQDO_PAYMENT_MIX_TARGET).toEqual({ onlinePct: 40, cashUpiDirectPct: 60 });
    expect(KWIQDO_INFRA_RESERVE_BPS).toBe(3_000);
    expect(resolveKwiqdoPaymentChannel('online')).toBe('online');
    expect(resolveKwiqdoPaymentChannel('company_qr')).toBe('online');
    expect(resolveKwiqdoPaymentChannel('cash')).toBe('cash_upi_direct');
    expect(resolveKwiqdoPaymentChannel('upi_direct')).toBe('cash_upi_direct');
    expect(buildKwiqdoPaymentMixSummary({ onlineCount: 4, cashUpiDirectCount: 6 })).toMatchObject({
      totalRides: 10,
      onlineSharePct: 40,
      cashUpiDirectSharePct: 60,
      targetMet: true,
      onlineDeltaPct: 0,
    });
    expect(buildKwiqdoPaymentMixSummary({ onlineCount: 8, cashUpiDirectCount: 2 })).toMatchObject({
      onlineSharePct: 80,
      targetMet: false,
      onlineDeltaPct: 40,
    });
    expect(computeKwiqdoReserveSplit({ totalPaise: 10_000 })).toEqual({
      totalPaise: 10_000,
      reserveBps: 3_000,
      reservePaise: 3_000,
      distributablePaise: 7_000,
    });
    expect(computeKwiqdoReserveSplit({ totalPaise: 100 })).toEqual({
      totalPaise: 100,
      reserveBps: 3_000,
      reservePaise: 30,
      distributablePaise: 70,
    });
  });
});
