import {
  buildDiscountStampCard,
  buildLastRouteResponse,
  buildRebookConfirmParams,
  isValidGeoPoint,
  routeForRebookMode,
  swapRouteEndpoints,
  type RebookRoute,
} from './rebook.rules';

const ROUTE: RebookRoute = {
  pickup: { lat: 14.011867, lng: 77.602658, label: 'Home' },
  drop: { lat: 14.0315, lng: 77.6012, label: 'Tech Park' },
  vehicleType: 'AUTO',
  estimatedFarePaise: 8500,
};

describe('repeat booking / rebook rules (Phase 1)', () => {
  it('swaps pickup and drop for Return Trip without mutating the source route', () => {
    const reversed = swapRouteEndpoints(ROUTE);
    expect(reversed.pickup).toEqual(ROUTE.drop);
    expect(reversed.drop).toEqual(ROUTE.pickup);
    expect(reversed.vehicleType).toBe('AUTO');
    expect(reversed.estimatedFarePaise).toBe(8500);
    expect(ROUTE.pickup.label).toBe('Home');
    expect(ROUTE.drop.label).toBe('Tech Park');

    expect(routeForRebookMode(ROUTE, 'last').pickup).toEqual(ROUTE.pickup);
    expect(routeForRebookMode(ROUTE, 'reverse').pickup).toEqual(ROUTE.drop);
    expect(routeForRebookMode(ROUTE, 'reverse').drop).toEqual(ROUTE.pickup);
  });

  it('prefills ride/confirm params for Rebook and Return Trip', () => {
    expect(buildRebookConfirmParams(ROUTE, 'last')).toEqual({
      pickupLat: '14.011867',
      pickupLng: '77.602658',
      pickupLabel: 'Home',
      dropLat: '14.0315',
      dropLng: '77.6012',
      dropLabel: 'Tech Park',
      vehicleClass: 'AUTO',
      vehicleType: 'AUTO',
    });
    expect(buildRebookConfirmParams(ROUTE, 'reverse')).toMatchObject({
      pickupLat: '14.0315',
      pickupLng: '77.6012',
      pickupLabel: 'Tech Park',
      dropLat: '14.011867',
      dropLng: '77.602658',
      dropLabel: 'Home',
      vehicleClass: 'AUTO',
    });
    expect(
      buildRebookConfirmParams(ROUTE, 'last', { scheduledAt: '2026-12-23T04:30:00.000Z' }),
    ).toMatchObject({ scheduledAt: '2026-12-23T04:30:00.000Z' });

    const addressOnly: RebookRoute = {
      pickup: { lat: 12.9, lng: 77.6, addressLabel: 'Indiranagar' },
      drop: { lat: 12.91, lng: 77.61 },
      vehicleClass: 'CAB_ECONOMY',
    };
    expect(buildRebookConfirmParams(addressOnly, 'last')).toMatchObject({
      pickupLabel: 'Indiranagar',
      dropLabel: 'Drop',
      vehicleClass: 'CAB_ECONOMY',
    });
  });

  it('builds the last-route response with reverseRoute and validates coordinates', () => {
    expect(isValidGeoPoint(ROUTE.pickup)).toBe(true);
    expect(isValidGeoPoint({ lat: 91, lng: 77 })).toBe(false);
    expect(isValidGeoPoint({ lat: 14, lng: 181 })).toBe(false);
    expect(isValidGeoPoint(null)).toBe(false);

    const payload = buildLastRouteResponse(ROUTE)!;
    expect(payload).toMatchObject({
      pickup: { label: 'Home' },
      drop: { label: 'Tech Park' },
      vehicleType: 'AUTO',
      estimatedFarePaise: 8500,
      reverseRoute: {
        pickup: { lat: 14.0315, lng: 77.6012, label: 'Tech Park' },
        drop: { lat: 14.011867, lng: 77.602658, label: 'Home' },
      },
    });
    expect(
      buildLastRouteResponse({
        pickup: { lat: Number.NaN, lng: 77 },
        drop: ROUTE.drop,
      }),
    ).toBeNull();
  });

  it('builds the 5-dot discount stamp card highlighting 1st/3rd/5th rides', () => {
    const empty = buildDiscountStampCard({ completedRides: 0 });
    expect(empty.eligibleOrdinals).toEqual([1, 3, 5]);
    expect(empty.nextEligibleOrdinal).toBe(1);
    expect(empty.dots.map((dot) => dot.state)).toEqual([
      'next',
      'upcoming',
      'upcoming',
      'upcoming',
      'upcoming',
    ]);
    expect(empty.dots.map((dot) => dot.eligible)).toEqual([true, false, true, false, true]);

    const two = buildDiscountStampCard({ completedRides: 2 });
    expect(two.nextEligibleOrdinal).toBe(3);
    expect(two.dots.map((dot) => dot.state)).toEqual([
      'discounted',
      'completed',
      'next',
      'upcoming',
      'upcoming',
    ]);
    expect(two.dots[0]).toMatchObject({ ordinal: 1, eligible: true, completed: true, next: false });
    expect(two.dots[2]).toMatchObject({ ordinal: 3, eligible: true, completed: false, next: true });

    const done = buildDiscountStampCard({ completedRides: 9 });
    expect(done.completedRides).toBe(5);
    expect(done.nextEligibleOrdinal).toBeNull();
    expect(done.dots.every((dot) => dot.completed)).toBe(true);
    expect(done.dots.map((dot) => dot.state)).toEqual([
      'discounted',
      'completed',
      'discounted',
      'completed',
      'discounted',
    ]);
    expect(buildDiscountStampCard({ completedRides: 1, eligibleOrdinals: [3, 7, 1] }).eligibleOrdinals).toEqual([
      1,
      3,
    ]);
  });
});
