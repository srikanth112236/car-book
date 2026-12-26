import {
  DEFAULT_CUSTOMER_CASHBACK_TIERS,
  activeCashbackRedemptions,
  buildCashbackInstallments,
  buildCashbackInstallmentsForTier,
  buildCustomerCashbackWalletId,
  cashbackRedemptionWindow,
  nextCashbackInstallmentPaise,
  normalizeCashbackRedemptions,
  normalizeCustomerCashbackTiers,
  recomputeCashbackWalletState,
  resolveCustomerCashback,
  resolveCustomerCashbackForRides,
  settleCashbackWalletState,
} from './customer-cashback.rules';

describe('customer-cashback.rules (v2 monthly matrix)', () => {
  it('resolves ₹250 pass value tier after 10 rides >= ₹130 with pass', () => {
    expect(resolveCustomerCashback({ passActive: true, rideCount: 9, valueRideCount: 9 }).eligibleTier).toBeNull();
    const result = resolveCustomerCashback({ passActive: true, rideCount: 10, valueRideCount: 10 });
    expect(result.eligibleTier?.code).toBe('CASHBACK_PASS_VALUE');
    expect(result.totalCashbackPaise).toBe(25000);
    expect(result.installmentsPaise).toEqual([5000, 5000, 5000, 5000, 5000]);
    expect(cashbackRedemptionWindow(result.eligibleTier)).toEqual({
      unlockAfterRides: 10,
      firstRedeemRide: 11,
      lastRedeemRide: 15,
      maxRedeemRides: 5,
    });
  });

  it('resolves ₹150 no-pass value tier and ₹150 / ₹100 any-fare tiers', () => {
    const noPassValue = resolveCustomerCashback({ passActive: false, rideCount: 10, valueRideCount: 10 });
    expect(noPassValue.eligibleTier?.code).toBe('CASHBACK_NOPASS_VALUE');
    expect(noPassValue.totalCashbackPaise).toBe(15000);
    expect(noPassValue.installmentsPaise).toEqual([3000, 3000, 3000, 3000, 3000]);

    const noPassAny = resolveCustomerCashback({ passActive: false, rideCount: 10, valueRideCount: 0 });
    expect(noPassAny.eligibleTier?.code).toBe('CASHBACK_NOPASS_ANY');
    expect(noPassAny.totalCashbackPaise).toBe(10000);
    expect(noPassAny.installmentsPaise).toEqual([2000, 2000, 2000, 2000, 2000]);

    const passAny = resolveCustomerCashback({ passActive: true, rideCount: 10, valueRideCount: 0 });
    expect(passAny.eligibleTier?.code).toBe('CASHBACK_PASS_ANY');
    expect(passAny.totalCashbackPaise).toBe(15000);
    expect(passAny.installmentsPaise).toEqual([3000, 3000, 3000, 3000, 3000]);
  });

  it('returns progress/next tier when threshold is not yet met', () => {
    const result = resolveCustomerCashback({ passActive: true, rideCount: 3, valueRideCount: 2 });
    expect(result.eligibleTier).toBeNull();
    expect(result.totalCashbackPaise).toBe(0);
    expect(result.installmentsPaise).toEqual([]);
    expect(result.nextTier?.code).toBe('CASHBACK_PASS_VALUE');
    expect(DEFAULT_CUSTOMER_CASHBACK_TIERS).toHaveLength(4);
    expect(DEFAULT_CUSTOMER_CASHBACK_TIERS.every((tier) => tier.minRides === 10 && tier.maxRides === 5)).toBe(true);
  });

  it('splits installments exactly, supports aliases and validates tier configuration', () => {
    expect(buildCashbackInstallments(50000, 5)).toEqual([10000, 10000, 10000, 10000, 10000]);
    expect(buildCashbackInstallments(100, 3)).toEqual([34, 33, 33]);
    expect(buildCashbackInstallments(0, 5)).toEqual([]);
    expect(buildCashbackInstallments(100, 0)).toEqual([]);
    expect(
      buildCashbackInstallmentsForTier({
        code: 'X',
        title: 'X',
        requiresPass: true,
        minRideFarePaise: 13000,
        minRides: 10,
        rewardValuePaise: 25000,
        maxRides: 5,
        installmentPaise: 5000,
      }),
    ).toEqual([5000, 5000, 5000, 5000, 5000]);
    const aliased = normalizeCustomerCashbackTiers([
      {
        code: 'ALIAS_TIER',
        title: 'Alias tier',
        passRequired: true,
        minRides: 10,
        minRideFarePaise: 13000,
        totalPaise: 25000,
        maxRedemptionRides: 5,
        installmentPaise: 5000,
      },
    ]);
    expect(aliased[0]).toMatchObject({
      requiresPass: true,
      minRides: 10,
      rewardValuePaise: 25000,
      maxRides: 5,
      installmentPaise: 5000,
    });
    expect(() => normalizeCustomerCashbackTiers([])).toThrow(/non-empty/);
    expect(() =>
      normalizeCustomerCashbackTiers([
        { code: 'AA', minRides: 10, maxRides: 5, rewardValuePaise: 100, minRideFarePaise: 0 },
        { code: 'AA', minRides: 10, maxRides: 5, rewardValuePaise: 200, minRideFarePaise: 0 },
      ]),
    ).toThrow(/Duplicate/);
    expect(() =>
      normalizeCustomerCashbackTiers([{ code: 'AA', minRides: 0, maxRides: 5, rewardValuePaise: 100 }]),
    ).toThrow(/minRides/);
  });
});

describe('customer-cashback.rules (ride snapshots + wallet state)', () => {
  const rides = (count: number, farePaise: number, passActive: boolean) =>
    Array.from({ length: count }, (_, index) => ({
      rideId: `rd_${index + 1}`,
      farePaise,
      passActive,
    }));

  it('resolves the v2 matrix from per-ride fare and pass-active snapshots', () => {
    const passValue = resolveCustomerCashbackForRides({
      rides: rides(10, 13_000, true),
    });
    expect(passValue).toMatchObject({
      passActive: true,
      eligibleTier: expect.objectContaining({ code: 'CASHBACK_PASS_VALUE' }),
      totalCashbackPaise: 25_000,
      installmentsPaise: [5_000, 5_000, 5_000, 5_000, 5_000],
      passRideCount: 10,
      passValueRideCount: 10,
      totalRideCount: 10,
      totalValueRideCount: 10,
    });
    expect(passValue.tierProgress.CASHBACK_PASS_VALUE).toMatchObject({
      eligible: true,
      qualifyingRides: 10,
      ridesNeeded: 0,
    });

    const noPassValue = resolveCustomerCashbackForRides({
      rides: rides(10, 13_000, false),
    });
    expect(noPassValue).toMatchObject({
      passActive: false,
      eligibleTier: expect.objectContaining({ code: 'CASHBACK_NOPASS_VALUE' }),
      totalCashbackPaise: 15_000,
      installmentsPaise: [3_000, 3_000, 3_000, 3_000, 3_000],
      passRideCount: 0,
    });

    const passAny = resolveCustomerCashbackForRides({
      rides: rides(10, 5_000, true),
    });
    expect(passAny).toMatchObject({
      passActive: true,
      eligibleTier: expect.objectContaining({ code: 'CASHBACK_PASS_ANY' }),
      totalCashbackPaise: 15_000,
    });

    const noPassAny = resolveCustomerCashbackForRides({
      rides: rides(10, 5_000, false),
    });
    expect(noPassAny).toMatchObject({
      passActive: false,
      eligibleTier: expect.objectContaining({ code: 'CASHBACK_NOPASS_ANY' }),
      totalCashbackPaise: 10_000,
    });
  });

  it('requires the tier threshold on rides with the matching pass snapshot', () => {
    // Pass active only on 3 of 10 value rides -> pass tier ineligible, no-pass value tier applies.
    const mixed = resolveCustomerCashbackForRides({
      rides: [...rides(3, 13_000, true), ...rides(7, 13_000, false)],
    });
    expect(mixed.eligibleTier?.code).toBe('CASHBACK_NOPASS_VALUE');
    expect(mixed.totalCashbackPaise).toBe(15_000);
    expect(mixed.passRideCount).toBe(3);
    expect(mixed.passValueRideCount).toBe(3);

    const notYet = resolveCustomerCashbackForRides({ rides: rides(9, 13_000, true) });
    expect(notYet.eligibleTier).toBeNull();
    expect(notYet.totalCashbackPaise).toBe(0);
    expect(notYet.installmentsPaise).toEqual([]);
    expect(notYet.nextTier?.code).toBe('CASHBACK_PASS_VALUE');
    expect(notYet.tierProgress.CASHBACK_PASS_VALUE.ridesNeeded).toBe(1);

    // Zero-fare rides are ignored.
    const withZero = resolveCustomerCashbackForRides({
      rides: [...rides(9, 13_000, true), { rideId: 'rd_zero', farePaise: 0, passActive: true }],
    });
    expect(withZero.totalRideCount).toBe(9);
    expect(withZero.eligibleTier).toBeNull();
  });

  it('tracks installments across reservations, redemptions and reversals', () => {
    const walletIdA = buildCustomerCashbackWalletId('comp_a', 'cust_1', '2026-12');
    expect(walletIdA).toBe(buildCustomerCashbackWalletId('comp_a', 'cust_1', '2026-12'));
    expect(walletIdA).toMatch(/^ccw_[a-f0-9]{24}$/);
    expect(walletIdA).not.toBe(buildCustomerCashbackWalletId('comp_a', 'cust_1', '2027-01'));

    const wallet = {
      status: 'active',
      totalCashbackPaise: 25_000,
      installmentsPaise: [5_000, 5_000, 5_000, 5_000, 5_000],
      ridesRemaining: 5,
      redemptions: [],
    };
    expect(nextCashbackInstallmentPaise(wallet)).toBe(5_000);

    const reserved = normalizeCashbackRedemptions([
      { rideId: 'rd_1', amountPaise: 5_000, status: 'reserved', reservedAt: '2026-12-20T00:00:00Z' },
    ]);
    const stateAfterReserve = recomputeCashbackWalletState({
      ...wallet,
      redemptions: reserved,
    });
    expect(stateAfterReserve).toMatchObject({
      usedPaise: 0,
      ridesRemaining: 4,
      status: 'active',
    });
    expect(
      nextCashbackInstallmentPaise({
        ...wallet,
        ridesRemaining: stateAfterReserve.ridesRemaining,
        redemptions: reserved,
      }),
    ).toBe(5_000);

    const redeemed = normalizeCashbackRedemptions([
      { rideId: 'rd_1', amountPaise: 5_000, status: 'redeemed', redeemedAt: '2026-12-20T01:00:00Z' },
      { rideId: 'rd_2', amountPaise: 5_000, status: 'reversed', reversedAt: '2026-12-20T02:00:00Z' },
    ]);
    expect(activeCashbackRedemptions(redeemed)).toHaveLength(1);
    expect(recomputeCashbackWalletState({ ...wallet, redemptions: redeemed })).toMatchObject({
      usedPaise: 5_000,
      ridesRemaining: 4,
      status: 'active',
    });

    const full = normalizeCashbackRedemptions(
      Array.from({ length: 5 }, (_, index) => ({
        rideId: `rd_${index + 1}`,
        amountPaise: 5_000,
        status: 'redeemed',
      })),
    );
    expect(recomputeCashbackWalletState({ ...wallet, redemptions: full })).toMatchObject({
      usedPaise: 25_000,
      ridesRemaining: 0,
      status: 'exhausted',
    });
    expect(nextCashbackInstallmentPaise({ ...wallet, status: 'exhausted', redemptions: full })).toBe(0);
  });

  it('settles when explicitly enabled and expires unused remainder by default', () => {
    const partial = settleCashbackWalletState({
      totalCashbackPaise: 25_000,
      installmentsPaise: [5_000, 5_000, 5_000, 5_000, 5_000],
      redemptions: [
        { rideId: 'rd_1', amountPaise: 5_000, status: 'redeemed' },
        { rideId: 'rd_2', amountPaise: 5_000, status: 'reserved' },
      ],
      settleRemainderAtMonthEnd: true,
    });
    expect(partial).toMatchObject({
      status: 'settled',
      usedPaise: 5_000,
      settledPaise: 20_000,
      ridesRemaining: 0,
    });
    expect(partial.redemptions.find((entry) => entry.rideId === 'rd_2')?.status).toBe('reversed');

    const expired = settleCashbackWalletState({
      totalCashbackPaise: 15_000,
      redemptions: [{ rideId: 'rd_1', amountPaise: 3_000, status: 'redeemed' }],
      settleRemainderAtMonthEnd: false,
    });
    expect(expired).toMatchObject({
      status: 'expired',
      usedPaise: 3_000,
      settledPaise: 0,
      ridesRemaining: 0,
    });

    // Default (omitted) now expires with no cash payout.
    const defaultExpired = settleCashbackWalletState({
      totalCashbackPaise: 10_000,
      redemptions: [],
    });
    expect(defaultExpired).toMatchObject({ status: 'expired', settledPaise: 0 });

    const fullyUsed = settleCashbackWalletState({
      totalCashbackPaise: 15_000,
      redemptions: [{ rideId: 'rd_1', amountPaise: 15_000, status: 'redeemed' }],
      settleRemainderAtMonthEnd: true,
    });
    expect(fullyUsed).toMatchObject({ status: 'exhausted', settledPaise: 0, usedPaise: 15_000 });
  });
});
