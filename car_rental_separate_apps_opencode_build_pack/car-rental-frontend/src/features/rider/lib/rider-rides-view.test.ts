import { describe, expect, it } from 'vitest';
import {
  buildRideDevMapPreview,
  canArriveDrop,
  canArrivePickup,
  canCancelRide,
  canVerifyDrop,
  canVerifyPickup,
  formatPaise,
  resolveRideDevGeo,
  rideStatusLabel,
  rideStatusTone,
  validateRideCancelReason,
  validateRideOtp,
  type RideView,
} from './rider-rides-view';

function ride(overrides: Partial<RideView> = {}): RideView {
  return {
    rideId: 'rd_1',
    status: 'en_route_pickup',
    vehicleClass: 'BIKE',
    pickup: { lat: 17.44, lng: 78.44, addressLabel: 'Hitech City' },
    drop: { lat: 17.45, lng: 78.46, addressLabel: 'Jubilee Hills' },
    fare: { totalChargePaise: 6900 },
    ...overrides,
  };
}

describe('rider ride mode view helpers (Phase 2.6)', () => {
  it('labels and tones ride statuses', () => {
    expect(rideStatusLabel('en_route_pickup')).toBe('Driver en route to pickup');
    expect(rideStatusLabel('payment_pending')).toBe('Payment pending');
    expect(rideStatusLabel('unknown_state')).toBe('unknown state');
    expect(rideStatusTone('in_progress')).toBe('ok');
    expect(rideStatusTone('searching_driver')).toBe('info');
    expect(rideStatusTone('cancelled_by_driver')).toBe('danger');
    expect(rideStatusTone('disputed')).toBe('warn');
  });

  it('gates trip actions strictly by ride status', () => {
    expect(canArrivePickup(ride({ status: 'en_route_pickup' }))).toBe(true);
    expect(canArrivePickup(ride({ status: 'arrived_pickup' }))).toBe(false);
    expect(canVerifyPickup(ride({ status: 'arrived_pickup' }))).toBe(true);
    expect(canVerifyPickup(ride({ status: 'en_route_pickup' }))).toBe(false);
    expect(canArriveDrop(ride({ status: 'in_progress' }))).toBe(true);
    expect(canArriveDrop(ride({ status: 'arrived_drop' }))).toBe(false);
    expect(canVerifyDrop(ride({ status: 'arrived_drop' }))).toBe(true);
    expect(canVerifyDrop(ride({ status: 'in_progress' }))).toBe(false);
    expect(canCancelRide(ride({ status: 'searching_driver' }))).toBe(true);
    expect(canCancelRide(ride({ status: 'arrived_pickup' }))).toBe(true);
    expect(canCancelRide(ride({ status: 'in_progress' }))).toBe(false);
    expect(canCancelRide(null)).toBe(false);
  });

  it('formats paise and validates OTP/cancel inputs', () => {
    expect(formatPaise(6900)).toContain('69.00');
    expect(formatPaise(500)).toContain('5.00');
    expect(formatPaise(null)).toBe('₹0.00');
    expect(validateRideOtp('1234')).toBe(true);
    expect(validateRideOtp('12345')).toBe(true);
    expect(validateRideOtp('123')).toBe(false);
    expect(validateRideOtp('abcd')).toBe(false);
    expect(validateRideCancelReason('vehicle breakdown')).toBe(true);
    expect(validateRideCancelReason('x')).toBe(false);
    expect(validateRideCancelReason('')).toBe(false);
  });

  it('resolves dev geo provider only when explicitly configured with valid coordinates', () => {
    expect(resolveRideDevGeo({})).toBeNull();
    expect(resolveRideDevGeo({ VITE_RIDES_DEV_PROVIDER: 'true' })).toBeNull();
    expect(
      resolveRideDevGeo({
        VITE_RIDES_DEV_PROVIDER: 'true',
        VITE_RIDES_DEV_LAT: '17.44',
        VITE_RIDES_DEV_LNG: '78.44',
        VITE_RIDES_DEV_ACCURACY_M: '12',
      }),
    ).toEqual({ lat: 17.44, lng: 78.44, accuracyM: 12 });
    expect(
      resolveRideDevGeo({
        VITE_RIDES_DEV_PROVIDER: 'false',
        VITE_RIDES_DEV_LAT: '17.44',
        VITE_RIDES_DEV_LNG: '78.44',
      }),
    ).toBeNull();
    expect(
      resolveRideDevGeo({
        VITE_RIDES_DEV_PROVIDER: 'true',
        VITE_RIDES_DEV_LAT: '999',
        VITE_RIDES_DEV_LNG: '78.44',
      }),
    ).toBeNull();
  });

  it('builds an explicitly labelled dev map preview from real coordinates only', () => {
    const preview = buildRideDevMapPreview(ride({}));
    expect(preview).toEqual({
      provider: 'dev-coordinates',
      approximate: true,
      label: 'Dev map preview — coordinates only (no map provider configured)',
      pickup: { lat: 17.44, lng: 78.44, label: 'Hitech City' },
      drop: { lat: 17.45, lng: 78.46, label: 'Jubilee Hills' },
    });
    const empty = buildRideDevMapPreview(ride({ pickup: undefined, drop: undefined }));
    expect(empty.pickup).toBeNull();
    expect(empty.drop).toBeNull();
    expect(empty.label).toContain('coordinates unavailable');
  });
});
