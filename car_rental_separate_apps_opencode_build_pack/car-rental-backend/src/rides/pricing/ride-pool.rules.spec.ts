import {
  calculatePoolFareDiscount,
  checkPoolSeatAndDetourGuard,
  isPoolConsentExpired,
  isPoolEligibleClass,
  normalizePoolDecision,
  resolvePoolConsentExpiry,
} from './ride-pool.rules';

describe('ride-pool.rules', () => {
  it('allows Auto and Cab classes and rejects bikes/scooters', () => {
    expect(isPoolEligibleClass('AUTO')).toBe(true);
    expect(isPoolEligibleClass('E_AUTO')).toBe(true);
    expect(isPoolEligibleClass('CAB_MINI')).toBe(true);
    expect(isPoolEligibleClass('CAB_SUV')).toBe(true);
    expect(isPoolEligibleClass('BIKE')).toBe(false);
    expect(isPoolEligibleClass('BIKE_LITE')).toBe(false);
    expect(isPoolEligibleClass('SCOOTY')).toBe(false);
  });

  it('enforces seat capacity limits', () => {
    const ok = checkPoolSeatAndDetourGuard({
      vehicleClass: 'AUTO',
      occupiedSeats: 1,
      requestedSeats: 2,
      baseDistanceKm: 12,
      detourKm: 1.0,
    });
    expect(ok.allowed).toBe(true);
    expect(ok.remainingSeats).toBe(2);

    const full = checkPoolSeatAndDetourGuard({
      vehicleClass: 'AUTO',
      occupiedSeats: 2,
      requestedSeats: 2,
      baseDistanceKm: 12,
      detourKm: 0.5,
    });
    expect(full.allowed).toBe(false);
    expect(full.reason).toContain('Not enough seats');
  });

  it('enforces detour km and percentage guards', () => {
    const tooFar = checkPoolSeatAndDetourGuard({
      vehicleClass: 'CAB_ECONOMY',
      occupiedSeats: 1,
      requestedSeats: 1,
      baseDistanceKm: 20,
      detourKm: 1.8,
    });
    expect(tooFar.allowed).toBe(false);
    expect(tooFar.reason).toContain('exceeds max 1.5 km');

    const tooPct = checkPoolSeatAndDetourGuard({
      vehicleClass: 'CAB_ECONOMY',
      occupiedSeats: 1,
      requestedSeats: 1,
      baseDistanceKm: 4,
      detourKm: 0.8,
    });
    expect(tooPct.allowed).toBe(false);
    expect(tooPct.reason).toContain('exceeds max 15%');
  });

  it('calculates integer paise discount and primary rebate', () => {
    const res = calculatePoolFareDiscount(10000);
    expect(res.discountPaise).toBe(2000);
    expect(res.coRiderFarePaise).toBe(8000);
    expect(res.primaryRebatePaise).toBe(500);
  });

  it('handles 20s consent expiry accurately', () => {
    const now = new Date('2026-12-22T10:00:00.000Z');
    const exp = resolvePoolConsentExpiry(now);
    expect(exp.toISOString()).toBe('2026-12-22T10:00:20.000Z');
    expect(isPoolConsentExpired(exp, new Date('2026-12-22T10:00:19.000Z'))).toBe(false);
    expect(isPoolConsentExpired(exp, new Date('2026-12-22T10:00:20.000Z'))).toBe(true);
    expect(isPoolConsentExpired(undefined, now)).toBe(true);
  });

  it('normalizes consent decision', () => {
    expect(normalizePoolDecision('accept')).toBe('accept');
    expect(normalizePoolDecision('DECLINE')).toBe('decline');
    expect(() => normalizePoolDecision('maybe')).toThrow();
  });
});
