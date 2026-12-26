import {
  RIDE_COMMISSION_SLABS,
  RIDE_DUES_CAPS_PAISE,
  RIDE_ONLINE_POLICY,
  RIDE_PASS_DEFAULTS,
  RIDE_PAYOUT_POLICY_DEFAULTS,
  RIDE_PLATFORM_FEE_PAISE,
  commissionRateBpsForRideNumber,
  commissionSlabForRideNumber,
  computeCommissionBasePaise,
  computeCommissionPaise,
  computeCustomerChargePaise,
  computeRideCommission,
  duesCapsForVehicleClass,
  evaluateCashEligibility,
  evaluateOnlinePaymentPolicy,
  istDayKey,
  toPaise,
  toRupees,
} from './ride-money.rules';
import { RIDE_VEHICLE_CLASSES } from './ride-domain';

describe('rides money lock - paise helpers', () => {
  it('converts rupees to integer paise and back without float drift', () => {
    expect(toPaise(100)).toBe(10000);
    expect(toPaise(99.5)).toBe(9950);
    expect(toPaise(1.005)).toBe(101);
    expect(toPaise(0)).toBe(0);
    expect(toRupees(10000)).toBe(100);
    expect(toRupees(9950)).toBe(99.5);
    expect(toRupees(1)).toBe(0.01);
  });

  it('rejects non-finite, fractional, negative paise', () => {
    expect(() => toPaise(Number.NaN)).toThrow(RangeError);
    expect(() => toRupees(10.5)).toThrow(RangeError);
    expect(() => toRupees(-1)).toThrow(RangeError);
  });

  it('computes IST day key across UTC midnight boundary', () => {
    // 2026-12-19 18:29:59 UTC = 2026-12-19 23:59:59 IST
    expect(istDayKey(new Date('2026-12-19T18:29:59Z'))).toBe('2026-12-19');
    // 2026-12-19 18:30:00 UTC = 2026-12-20 00:00:00 IST
    expect(istDayKey(new Date('2026-12-19T18:30:00Z'))).toBe('2026-12-20');
    expect(() => istDayKey(new Date('not-a-date'))).toThrow(RangeError);
  });
});

describe('rides commission slabs (marginal, per IST day)', () => {
  it('maps ride numbers 1-10 / 11-15 / 16+ to 15% / 12% / 10%', () => {
    expect(RIDE_COMMISSION_SLABS.map((s) => s.rateBps)).toEqual([1500, 1200, 1000]);
    expect(commissionRateBpsForRideNumber(1)).toBe(1500);
    expect(commissionRateBpsForRideNumber(10)).toBe(1500);
    expect(commissionRateBpsForRideNumber(11)).toBe(1200);
    expect(commissionRateBpsForRideNumber(15)).toBe(1200);
    expect(commissionRateBpsForRideNumber(16)).toBe(1000);
    expect(commissionRateBpsForRideNumber(500)).toBe(1000);
    expect(commissionSlabForRideNumber(15).slab).toBe(2);
  });

  it('rejects invalid ride numbers', () => {
    expect(() => commissionSlabForRideNumber(0)).toThrow(RangeError);
    expect(() => commissionSlabForRideNumber(1.5)).toThrow(RangeError);
    expect(() => commissionSlabForRideNumber(-3)).toThrow(RangeError);
  });

  it('rounds commission half-up to integer paise', () => {
    expect(computeCommissionPaise(10000, 1500)).toBe(1500);
    expect(computeCommissionPaise(333, 1500)).toBe(50); // 49.95 -> 50
    expect(computeCommissionPaise(10000, 1200)).toBe(1200);
    expect(computeCommissionPaise(10000, 1000)).toBe(1000);
    expect(() => computeCommissionPaise(10000, 10001)).toThrow(RangeError);
    expect(() => computeCommissionPaise(-1, 1500)).toThrow(RangeError);
  });

  it('builds the commission base only from driver fare components', () => {
    expect(computeCommissionBasePaise({ baseFarePaise: 5000, distanceFarePaise: 6000 })).toBe(11000);
    expect(
      computeCommissionBasePaise({
        baseFarePaise: 5000,
        distanceFarePaise: 6000,
        timeFarePaise: 1500,
        nightFarePaise: 1000,
        waitingFarePaise: 500,
        pickupCompensationPaise: 800,
        extraStopFarePaise: 0,
      }),
    ).toBe(14800);
    expect(
      computeCommissionBasePaise({
        baseFarePaise: 100,
        distanceFarePaise: 0,
        timeFarePaise: 0,
        nightFarePaise: 0,
        waitingFarePaise: 0,
        pickupCompensationPaise: 0,
        extraStopFarePaise: 0,
      }),
    ).toBe(100);
    expect(() => computeCommissionBasePaise({ baseFarePaise: -1 })).toThrow(RangeError);
  });

  it('locks rider fare net = commission base - commission', () => {
    const result = computeRideCommission({ rideNumberToday: 11, commissionBasePaise: toPaise(100) });
    expect(result).toEqual({
      rideNumberToday: 11,
      slabNumber: 2,
      rateBps: 1200,
      ratePercent: 12,
      commissionBasePaise: 10000,
      commissionPaise: 1200,
      riderFareNetPaise: 8800,
    });
  });
});

describe('customer charge lock (platform fee is additive, never taken from rider fare)', () => {
  it('charges fare + Rs 3 fee + tax + pass-through', () => {
    const charge = computeCustomerChargePaise({
      fareSubtotalPaise: toPaise(100),
      taxPaise: 500,
      passThroughPaise: 4000,
    });
    expect(RIDE_PLATFORM_FEE_PAISE).toBe(300);
    expect(charge).toEqual({
      fareSubtotalPaise: 10000,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 500,
      passThroughPaise: 4000,
      totalChargePaise: 14800,
    });
  });

  it('waives platform fee when pass applies', () => {
    const charge = computeCustomerChargePaise({ fareSubtotalPaise: 10000, platformFeeWaived: true });
    expect(charge.platformFeeChargePaise).toBe(0);
    expect(charge.totalChargePaise).toBe(10000);
    expect(charge.platformFeePaise).toBe(300);
  });
});

describe('worked examples from the strategy spec (locked reconciliation)', () => {
  it('21 rides at Rs 100: Rs 270 commission + Rs 63 fees = Rs 333 platform; rider net Rs 1,830', () => {
    let commissionTotal = 0;
    let feeTotal = 0;
    let riderNetTotal = 0;
    for (let ride = 1; ride <= 21; ride += 1) {
      const result = computeRideCommission({ rideNumberToday: ride, commissionBasePaise: toPaise(100) });
      commissionTotal += result.commissionPaise;
      feeTotal += RIDE_PLATFORM_FEE_PAISE;
      riderNetTotal += result.riderFareNetPaise;
    }
    // v3 slabs: 10 * 1500 + 5 * 1200 + 6 * 1000 = 27000 paise (Rs 270)
    expect(commissionTotal).toBe(27000);
    expect(feeTotal).toBe(6300);
    expect(commissionTotal + feeTotal).toBe(33300); // Rs 333 platform revenue
    expect(riderNetTotal).toBe(183000); // Rs 1,830 = Rs 2,100 fares - Rs 270 commission
    expect(riderNetTotal + commissionTotal + feeTotal).toBe(21 * 10300); // customer pays Rs 103/ride = Rs 2,163
  });

  it('21 rides mixed 15 online/6 cash auto-reconciles with dues offset', () => {
    // Online 15 rides: fares 150000 + fees 4500 = 154500 customer payments.
    // Cash 6 rides: fares 60000 + fees 1800 = 61800 collected by rider.
    const onlineCustomerPaid = 15 * (toPaise(100) + RIDE_PLATFORM_FEE_PAISE);
    const cashCollected = 6 * (toPaise(100) + RIDE_PLATFORM_FEE_PAISE);
    const totalPlatformRevenue = 33300;
    const totalRiderNet = 183000;

    // Platform retains full revenue (incl. cash-ride dues) from online settlement.
    const riderGatewayTransfer = onlineCustomerPaid - totalPlatformRevenue;
    expect(riderGatewayTransfer).toBe(121200); // Rs 1,212
    // Rider keeps cash collected in pocket and owes nothing more after offset.
    expect(riderGatewayTransfer + cashCollected).toBe(totalRiderNet);
    expect(onlineCustomerPaid + cashCollected).toBe(totalRiderNet + totalPlatformRevenue);
  });

  it('30 rides at Rs 75: matches the second spec example exactly', () => {
    let commission = 0;
    let riderNet = 0;
    for (let ride = 1; ride <= 30; ride += 1) {
      const result = computeRideCommission({ rideNumberToday: ride, commissionBasePaise: toPaise(75) });
      commission += result.commissionPaise;
      riderNet += result.riderFareNetPaise;
    }
    const fees = 30 * RIDE_PLATFORM_FEE_PAISE;
    // v3 slabs: 10 * 1125 + 5 * 900 + 15 * 750 = 27000 paise (Rs 270)
    expect(commission).toBe(27000); // Rs 270
    expect(fees).toBe(9000); // Rs 90
    expect(commission + fees).toBe(36000); // Rs 360 owed to platform
    expect(riderNet).toBe(198000); // Rs 1,980

    // 12 online (40%) / 18 cash: online pool = 12 * Rs 78 = Rs 936.
    const onlinePool = 12 * (toPaise(75) + RIDE_PLATFORM_FEE_PAISE);
    const cashInHand = 18 * (toPaise(75) + RIDE_PLATFORM_FEE_PAISE);
    expect(onlinePool).toBe(93600);
    expect(onlinePool - (commission + fees)).toBe(57600); // Rs 576 bank transfer
    expect(cashInHand).toBe(140400);
    expect(cashInHand + (onlinePool - (commission + fees))).toBe(riderNet);
  });
});

describe('40% online payment rule with hysteresis', () => {
  it('does not enforce before the minimum sample is reached', () => {
    const result = evaluateOnlinePaymentPolicy({ completedRideCount: 6, onlineRideCount: 1, currentlyOnlineOnly: false });
    expect(result.paymentPolicy).toBe('standard');
    expect(result.enforced).toBe(false);
    expect(result.reason).toBe('minimum_sample_not_reached');
  });

  it('switches to ONLINE_ONLY below 40% and recovers at >= 45%', () => {
    // 4/10 = exactly 40% stays standard
    expect(
      evaluateOnlinePaymentPolicy({ completedRideCount: 10, onlineRideCount: 4, currentlyOnlineOnly: false }).paymentPolicy,
    ).toBe('standard');
    // 3/10 = 30% -> online only
    const blocked = evaluateOnlinePaymentPolicy({ completedRideCount: 10, onlineRideCount: 3, currentlyOnlineOnly: false });
    expect(blocked.paymentPolicy).toBe('online_only');
    expect(blocked.onlineSharePct).toBe(30);
    // already online only at 40% does not recover (needs 45%)
    expect(
      evaluateOnlinePaymentPolicy({ completedRideCount: 10, onlineRideCount: 4, currentlyOnlineOnly: true }).paymentPolicy,
    ).toBe('online_only');
    // 5/10 = 50% recovers
    const recovered = evaluateOnlinePaymentPolicy({ completedRideCount: 10, onlineRideCount: 5, currentlyOnlineOnly: true });
    expect(recovered.paymentPolicy).toBe('standard');
    expect(recovered.reason).toBe('recovered');
  });

  it('exposes locked policy defaults and validates counts', () => {
    expect(RIDE_ONLINE_POLICY).toEqual({
      minOnlineSharePct: 40,
      recoveryHysteresisPct: 45,
      rollingWindowRides: 10,
      minSampleRides: 10,
    });
    expect(() =>
      evaluateOnlinePaymentPolicy({ completedRideCount: 5, onlineRideCount: 6, currentlyOnlineOnly: false }),
    ).toThrow(RangeError);
  });
});

describe('negative dues caps and cash eligibility', () => {
  it('defines soft/hard caps for every launch vehicle class', () => {
    for (const vehicleClass of RIDE_VEHICLE_CLASSES) {
      const caps = duesCapsForVehicleClass(vehicleClass);
      expect(caps.softPaise).toBeGreaterThan(0);
      expect(caps.hardPaise).toBeGreaterThan(caps.softPaise);
    }
    expect(RIDE_DUES_CAPS_PAISE.BIKE).toEqual({ softPaise: 10000, hardPaise: 15000 });
    expect(RIDE_DUES_CAPS_PAISE.AUTO).toEqual({ softPaise: 10000, hardPaise: 15000 });
    expect(RIDE_DUES_CAPS_PAISE.CAB_MINI).toEqual({ softPaise: 25000, hardPaise: 35000 });
  });

  it('blocks cash when projected dues exceed hard cap and warns at soft cap', () => {
    const ok = evaluateCashEligibility({ currentDuesPaise: 10000, vehicleClass: 'BIKE', commissionPaise: 1500 });
    expect(ok.allowed).toBe(true);
    expect(ok.softWarning).toBe(true); // 10000 + 1500 + 300 = 11800 >= 10000 soft
    expect(ok.projectedDuesPaise).toBe(11800);

    const blocked = evaluateCashEligibility({ currentDuesPaise: 14000, vehicleClass: 'BIKE', commissionPaise: 1500 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe('hard_cap_exceeded');
    expect(blocked.projectedDuesPaise).toBe(15800);

    const cabOk = evaluateCashEligibility({ currentDuesPaise: 20000, vehicleClass: 'CAB_SUV', commissionPaise: 5000 });
    expect(cabOk.allowed).toBe(true);
    expect(cabOk.projectedDuesPaise).toBe(25300);
  });
});

describe('pass and payout locked defaults', () => {
  it('keeps the strategy spec pass values', () => {
    expect(RIDE_PASS_DEFAULTS.pricePaise).toBe(9900);
    expect(RIDE_PASS_DEFAULTS.feeWaivedRidesPerMonth).toBe(40);
    expect(RIDE_PASS_DEFAULTS.freeCancellationsPerMonth).toBe(2);
    expect(RIDE_PASS_DEFAULTS.rentalCouponPaise).toBe(10000);
    expect(RIDE_PASS_DEFAULTS.rentalCouponMinBookingPaise).toBe(150000);
    expect(RIDE_PASS_DEFAULTS.deliveryInsuranceCoverPaise).toBe(200000);
  });

  it('keeps instant payout free-tier defaults', () => {
    expect(RIDE_PAYOUT_POLICY_DEFAULTS).toEqual({
      freeInstantPayoutsPerDay: 1,
      freeInstantMinAmountPaise: 30000,
      extraInstantFeePaise: 500,
      minOnlineSharePctForFreeInstant: 40,
    });
  });
});
