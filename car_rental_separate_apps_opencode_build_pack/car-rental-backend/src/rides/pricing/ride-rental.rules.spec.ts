import {
  calculateRentalOverage,
  calculateRentalPackageFare,
  normalizeRentalPackageCode,
  normalizeRideType,
} from './ride-rental.rules';

describe('ride-rental.rules', () => {
  it('normalizes rideType and rentalPackageCode', () => {
    expect(normalizeRideType(undefined)).toBe('standard');
    expect(normalizeRideType('rental')).toBe('rental');
    expect(() => normalizeRideType('heli')).toThrow(/rideType/);

    expect(normalizeRentalPackageCode('2h_20km')).toBe('2H_20KM');
    expect(() => normalizeRentalPackageCode('3H_30KM')).toThrow(/rentalPackageCode/);
  });

  it('computes package fare with volume discount, fee waiver, and tax', () => {
    const base = calculateRentalPackageFare({
      packageCode: '1H_10KM',
      vehicleClass: 'AUTO',
      platformFeePaise: 500,
      taxPct: 5,
    });
    expect(base.snapshot.basePackagePaise).toBe(14900);
    expect(base.fare.platformFeeChargePaise).toBe(500);
    expect(base.fare.taxPaise).toBe(Math.round((14900 + 500) * 0.05));
    expect(base.fare.totalChargePaise).toBe(14900 + 500 + base.fare.taxPaise);

    const discounted = calculateRentalPackageFare({
      packageCode: '4H_40KM',
      vehicleClass: 'CAB_ECONOMY',
      platformFeePaise: 500,
      platformFeeWaived: true,
      taxPct: 0,
    });
    // 24900 * 4 * 0.9 = 89640
    expect(discounted.snapshot.basePackagePaise).toBe(89640);
    expect(discounted.fare.platformFeeChargePaise).toBe(0);
    expect(discounted.fare.totalChargePaise).toBe(89640);
  });

  it('rejects bike classes for hourly rentals', () => {
    expect(() =>
      calculateRentalPackageFare({
        packageCode: '1H_10KM',
        vehicleClass: 'BIKE',
      }),
    ).toThrow(/Hourly rentals/);
  });

  it('calculates overage cleanly across all boundary cases', () => {
    const snapshot = {
      includedKm: 20,
      includedMinutes: 120,
      extraKmPaise: 1500,
      extraMinPaise: 300,
    };

    expect(calculateRentalOverage({ snapshot, actualKm: 18, actualMinutes: 110 })).toEqual({
      extraKm: 0,
      extraMinutes: 0,
      extraKmChargePaise: 0,
      extraMinChargePaise: 0,
      totalOveragePaise: 0,
    });

    expect(calculateRentalOverage({ snapshot, actualKm: 24.5, actualMinutes: 120 })).toEqual({
      extraKm: 4.5,
      extraMinutes: 0,
      extraKmChargePaise: 6750,
      extraMinChargePaise: 0,
      totalOveragePaise: 6750,
    });

    expect(calculateRentalOverage({ snapshot, actualKm: 20, actualMinutes: 135 })).toEqual({
      extraKm: 0,
      extraMinutes: 15,
      extraKmChargePaise: 0,
      extraMinChargePaise: 4500,
      totalOveragePaise: 4500,
    });

    expect(calculateRentalOverage({ snapshot, actualKm: 22, actualMinutes: 130 })).toEqual({
      extraKm: 2,
      extraMinutes: 10,
      extraKmChargePaise: 3000,
      extraMinChargePaise: 3000,
      totalOveragePaise: 6000,
    });
  });
});
