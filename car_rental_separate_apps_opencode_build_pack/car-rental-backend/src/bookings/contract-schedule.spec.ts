import { contractVehicleSummary, deriveContractReturnAt } from './contract-schedule';

describe('deriveContractReturnAt', () => {
  it('prefers an explicit trip.returnAt recorded on the booking', () => {
    expect(
      deriveContractReturnAt({
        scheduledAt: '2026-12-18T03:31:00.000Z',
        estimatedHours: 8,
        trip: { returnAt: '2026-12-20T03:31:00.000Z' },
      }),
    ).toBe('2026-12-20T03:31:00.000Z');
  });

  it('derives scheduledAt + estimatedHours when no return time was recorded', () => {
    expect(
      deriveContractReturnAt({
        scheduledAt: '2026-12-18T03:31:00.000Z',
        estimatedHours: 8,
        trip: {},
      }),
    ).toBe('2026-12-18T11:31:00.000Z');
  });

  it('returns null instead of a placeholder when real dates are missing', () => {
    expect(deriveContractReturnAt({ scheduledAt: 'not-a-date', estimatedHours: 8 })).toBeNull();
    expect(deriveContractReturnAt({ scheduledAt: '2026-12-18T03:31:00.000Z', estimatedHours: 0 })).toBeNull();
    expect(deriveContractReturnAt({})).toBeNull();
    expect(deriveContractReturnAt(null)).toBeNull();
  });
});

describe('contractVehicleSummary', () => {
  it('keeps only customer-safe identity fields for the assigned vehicle', () => {
    expect(
      contractVehicleSummary({
        _id: 'v1',
        registrationNumber: 'TS09CUST1',
        make: 'Honda',
        model: 'City',
        variant: 'VX',
        assetClass: 'car',
        fuelType: 'Petrol',
        transmission: 'Automatic',
        compliance: { rc: { number: 'RC-1' } },
        ownerName: 'Private Owner',
      }),
    ).toEqual({
      _id: 'v1',
      registrationNumber: 'TS09CUST1',
      make: 'Honda',
      model: 'City',
      variant: 'VX',
      assetClass: 'car',
      fuelType: 'Petrol',
      transmission: 'Automatic',
    });
  });

  it('returns null when there is no vehicle to show', () => {
    expect(contractVehicleSummary(null)).toBeNull();
    expect(contractVehicleSummary({})).toBeNull();
  });
});
