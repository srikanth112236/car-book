import {
  computeCustomerReferralCreditBalance,
  generateRideReferralCode,
  hashRideReferralPhone,
  isValidRideReferralCode,
  normalizeRideReferralCode,
  resolveRideReferralConfig,
  rideReferralDeepLink,
  rideReferralShareMessage,
} from './referral.rules';

describe('ride referral rules (P1.2)', () => {
  it('resolves referral config defaults and clamps overrides', () => {
    expect(resolveRideReferralConfig({})).toEqual({
      captainQualifyTrips: 3,
      captainQualifyWindowDays: 30,
      captainRewardPaise: 20_000,
      captainBikeRewardPaise: 10_000,
      captainAutoRewardPaise: 15_000,
      captainCabRewardPaise: 20_000,
      customerRewardPaise: 10_000,
      joiningBonusPaise: 10_000,
      maxPerMonth: 5,
      passengerMinFarePaise: 6_000,
      parcelMinValuePaise: 10_000,
      monthlyBudgetPctOfNetProfit: 10,
      monthlyBudgetCapPaise: 0,
      projectedMonthlyNetProfitPaise: 10_000_000,
      minTripDistanceKm: 0.25,
    });
    expect(
      resolveRideReferralConfig({
        RIDE_REFERRAL_CAPTAIN_TRIPS: '999',
        RIDE_REFERRAL_MAX_PER_MONTH: '0',
      }),
    ).toMatchObject({ captainQualifyTrips: 200, maxPerMonth: 1 });
  });

  it('generates unambiguous 8-char codes and normalizes user input', () => {
    for (let i = 0; i < 50; i += 1) {
      const code = generateRideReferralCode();
      expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
      expect(isValidRideReferralCode(code)).toBe(true);
    }
    expect(normalizeRideReferralCode(' abcd-234 ')).toBe('ABCD234');
    expect(isValidRideReferralCode('ABCD234')).toBe(false); // too short
    expect(isValidRideReferralCode('ABCD2345')).toBe(true);
    expect(hashRideReferralPhone('+91 98765 43210')).toBe(hashRideReferralPhone('9876543210'));
    expect(hashRideReferralPhone('123')).toBeUndefined();
  });

  it('builds deep links and share messages per audience', () => {
    const config = resolveRideReferralConfig({});
    expect(rideReferralDeepLink('captain', 'ABCD2345')).toBe('wheelhouse-captain://invite?code=ABCD2345');
    expect(rideReferralDeepLink('customer', 'ABCD2345')).toBe('wheelhouse://invite?code=ABCD2345');
    expect(rideReferralShareMessage({ ownerType: 'captain', code: 'ABCD2345', config })).toContain('ABCD2345');
    expect(rideReferralShareMessage({ ownerType: 'customer', code: 'ABCD2345', config })).toContain('wheelhouse://invite');
  });

  it('computes customer referral credit balance from rewarded events minus draws', () => {
    const balance = computeCustomerReferralCreditBalance({
      customerId: 'cust_1',
      drawnPaise: 4000,
      events: [
        {
          referrerType: 'customer', referrerId: 'cust_1', referrerRewardPaise: 10_000,
          referrerRewardedAt: new Date(),
        },
        {
          refereeType: 'customer', refereeId: 'cust_1', refereeRewardPaise: 10_000,
          refereeRewardedAt: new Date(),
        },
        {
          // Not yet rewarded -> excluded.
          referrerType: 'customer', referrerId: 'cust_1', referrerRewardPaise: 10_000,
        },
        {
          // Another customer -> excluded.
          referrerType: 'customer', referrerId: 'cust_2', referrerRewardPaise: 10_000,
          referrerRewardedAt: new Date(),
        },
      ],
    });
    expect(balance).toBe(16_000);
    expect(
      computeCustomerReferralCreditBalance({ customerId: 'cust_1', events: [], drawnPaise: 999_999 }),
    ).toBe(0);
  });
});
