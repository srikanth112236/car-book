import { buildKwiqdoFareBreakdown } from './ride-fare-breakdown.rules';

function fare(overrides: Record<string, any> = {}) {
  return {
    baseFarePaise: 2000,
    distanceFarePaise: 3600,
    timeFarePaise: 1000,
    nightFarePaise: 0,
    waitingFarePaise: 200,
    pickupCompensationPaise: 300,
    extraStopFarePaise: 0,
    fareSubtotalPaise: 7100,
    platformFeePaise: 300,
    platformFeeChargePaise: 300,
    taxPaise: 0,
    passThroughPaise: 0,
    totalChargePaise: 7400,
    ...overrides,
  };
}

describe('buildKwiqdoFareBreakdown', () => {
  it('builds a transparent fare breakdown with distance slabs and Rs 3 platform fee', () => {
    const breakdown = buildKwiqdoFareBreakdown({
      vehicleClass: 'SCOOTY',
      fare: fare(),
      applied: { roadKm: 6, includedKm: 1, chargeableKm: 5 },
      rateCard: { perKmPaise: 720, perMinPaise: 500 },
      passActive: false,
      paymentMode: 'online',
      discountAppliedPaise: 0,
    });
    expect(breakdown).toMatchObject({
      currency: 'INR',
      vehicleCategory: 'bike',
      baseFarePaise: 2000,
      distanceFarePaise: 3600,
      fareSubtotalPaise: 7100,
      platformFeeChargePaise: 300,
      platformFeeWaived: false,
      totalChargePaise: 7400,
      payableTotalPaise: 7400,
    });
    expect(breakdown.baseFare).toMatchObject({ amountPaise: 2000 });
    expect(breakdown.distance).toMatchObject({
      roadKm: 6,
      includedKm: 1,
      chargeableKm: 5,
      perKmPaise: 720,
      amountPaise: 3600,
    });
    expect(breakdown.distanceSlabs).toHaveLength(2);
    expect(breakdown.distanceSlabs[1]).toMatchObject({
      fromKm: 1,
      toKm: 6,
      perKmPaise: 720,
      billable: true,
      amountPaise: 3600,
    });
    expect(breakdown.platformFee).toMatchObject({
      feePaise: 300,
      chargePaise: 300,
      waived: false,
      label: 'Platform fee: Rs 3',
    });
    expect(breakdown.commission).toMatchObject({
      vehicleCategory: 'bike',
      qualifyingFareFloorPaise: 4000,
      slabs: [
        { fromRide: 1, toRide: 10, rateBps: 1500, ratePercent: 15 },
        { fromRide: 11, toRide: 16, rateBps: 1200, ratePercent: 12 },
        { fromRide: 17, toRide: null, rateBps: 1000, ratePercent: 10 },
      ],
    });
    expect(breakdown.payment).toEqual({
      channel: 'online',
      targetOnlinePct: 40,
      targetCashUpiDirectPct: 60,
    });
    expect(breakdown.infraReserve).toMatchObject({
      reserveBps: 3000,
      reservePct: 30,
      basisPaise: 7400,
      reservePaise: 2220,
      distributablePaise: 5180,
    });
  });

  it('waives the platform fee for Pass and exposes the Rs 349 monthly discount cap', () => {
    const breakdown = buildKwiqdoFareBreakdown({
      vehicleClass: 'CAB_MINI',
      fare: fare({
        platformFeeChargePaise: 0,
        fareSubtotalPaise: 7100,
        totalChargePaise: 7100,
      }),
      passActive: true,
      paymentMode: 'cash',
      discountAppliedPaise: 500,
      discountMonthlyUsedPaise: 1000,
      commission: {
        slabNumber: 2,
        rateBps: 1200,
        ratePercent: 12,
        commissionBasePaise: 7100,
        commissionPaise: 852,
        riderFareNetPaise: 6248,
      },
    });
    expect(breakdown.platformFee).toMatchObject({
      chargePaise: 0,
      waived: true,
      label: 'Platform fee: Waived (Pass)',
    });
    expect(breakdown.discount).toMatchObject({
      appliedPaise: 500,
      passActive: true,
      monthlyCapPaise: 34900,
      monthlyUsedPaise: 1000,
      monthlyRemainingPaise: 33900,
      capLabel: 'Rs 349 monthly cap (Pass)',
    });
    expect(breakdown.payableTotalPaise).toBe(6600);
    expect(breakdown.commission).toMatchObject({
      vehicleCategory: 'cab',
      slabNumber: 2,
      rateBps: 1200,
      ratePercent: 12,
      commissionPaise: 852,
      currentSlab: 2,
    });
    expect(breakdown.payment.channel).toBe('cash_upi_direct');
    expect(breakdown.infraReserve).toMatchObject({
      basisPaise: 7100,
      reservePaise: 2130,
      distributablePaise: 4970,
    });
  });

  it('uses the Rs 149 no-Pass monthly discount cap and defaults safely', () => {
    const breakdown = buildKwiqdoFareBreakdown({
      vehicleClass: 'AUTO',
      fare: fare({ platformFeeChargePaise: 300 }),
      passActive: false,
      discountAppliedPaise: 750,
      discountMonthlyUsedPaise: 14_000,
    });
    expect(breakdown.vehicleCategory).toBe('auto');
    expect(breakdown.discount).toMatchObject({
      monthlyCapPaise: 14900,
      monthlyUsedPaise: 14000,
      monthlyRemainingPaise: 900,
      capLabel: 'Rs 149 monthly cap (No Pass)',
    });
    const empty = buildKwiqdoFareBreakdown({ fare: null });
    expect(empty).toMatchObject({
      vehicleCategory: 'cab',
      baseFarePaise: 0,
      platformFeePaise: 600,
      platformFeeChargePaise: 600,
      totalChargePaise: 600,
      payableTotalPaise: 600,
    });
  });
});
