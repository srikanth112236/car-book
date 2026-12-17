import { describe, expect, it } from 'vitest';
import {
  contractTotal,
  contractVehicleName,
  contractVehiclePlate,
  resolveContractReturnAt,
  resolveContractStartAt,
} from './contract-view';

describe('customer contract view helpers', () => {
  it('derives the return time from scheduledAt + estimatedHours when no explicit return exists', () => {
    expect(
      resolveContractReturnAt({
        scheduledAt: '2026-12-18T03:31:00.000Z',
        estimatedHours: 8,
        trip: {},
      }),
    ).toBe('2026-12-18T11:31:00.000Z');
  });

  it('prefers the explicit returnAt and normalises it to ISO', () => {
    expect(
      resolveContractReturnAt({
        scheduledAt: '2026-12-18T03:31:00.000Z',
        estimatedHours: 8,
        returnAt: '2026-12-20T03:31:00.000Z',
      }),
    ).toBe('2026-12-20T03:31:00.000Z');
  });

  it('returns null instead of demo dates when timing data is missing', () => {
    expect(resolveContractReturnAt({ scheduledAt: 'not-a-date', estimatedHours: 8 })).toBeNull();
    expect(resolveContractReturnAt({ scheduledAt: '2026-12-18T03:31:00.000Z', estimatedHours: 0 })).toBeNull();
    expect(resolveContractReturnAt({})).toBeNull();
    expect(resolveContractStartAt({})).toBeNull();
    expect(resolveContractStartAt({ scheduledAt: 'garbage' })).toBeNull();
    expect(resolveContractStartAt({ scheduledAt: '2026-12-18T03:31:00.000Z' })).toBe('2026-12-18T03:31:00.000Z');
  });

  it('uses the real assigned vehicle, then package category, then empty', () => {
    expect(
      contractVehicleName({
        vehicle: { make: 'Honda', model: 'City', variant: 'VX', registrationNumber: 'TS09CUST1' },
        pricingSnapshot: { categoryName: 'Luxury' },
      }),
    ).toBe('Honda City VX');
    expect(contractVehicleName({ vehicle: null, pricingSnapshot: { categoryName: 'Sedan' } })).toBe('Sedan');
    expect(contractVehicleName({ vehicle: null, pricingSnapshot: {} })).toBe('');
    expect(contractVehiclePlate({ vehicle: { registrationNumber: 'TS09CUST1' } })).toBe('TS09CUST1');
    expect(contractVehiclePlate({ vehicle: null })).toBe('');
  });

  it('returns null for an unpriced booking instead of a demo amount', () => {
    expect(contractTotal({ pricingSnapshot: { total: 2948.82 } })).toBe(2948.82);
    expect(contractTotal({ pricingSnapshot: {} })).toBeNull();
    expect(contractTotal({})).toBeNull();
  });
});
