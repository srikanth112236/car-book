import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KWIQDO_NO_PASS_MONTHLY_CAP_PAISE,
  KWIQDO_PASS_MONTHLY_CAP_PAISE,
  KWIQDO_PLATFORM_FEE_PAISE,
  fareBreakdownCommissionHeadline,
  fareBreakdownCommissionSlabLabel,
  fareBreakdownDiscountCopy,
  fareBreakdownDiscountPct,
  fareBreakdownDisclosureCopy,
  fareBreakdownHasSlabs,
  fareBreakdownLines,
  fareBreakdownPaymentChannelLabel,
  fareBreakdownReserveCopy,
  fareBreakdownSummaryChip,
  fareVehicleCategoryLabel,
  formatFareAmount,
  normalizeFareBreakdown,
} from './fare-breakdown-view.ts';

const CAB_SERVER_BREAKDOWN = {
  currency: 'INR',
  vehicleCategory: 'cab',
  baseFarePaise: 5000,
  distanceFarePaise: 12000,
  timeFarePaise: 2000,
  nightFarePaise: 0,
  waitingFarePaise: 0,
  pickupCompensationPaise: 0,
  extraStopFarePaise: 0,
  fareSubtotalPaise: 19000,
  platformFeePaise: 300,
  platformFeeChargePaise: 300,
  platformFeeWaived: false,
  taxPaise: 0,
  passThroughPaise: 0,
  totalChargePaise: 19300,
  payableTotalPaise: 18300,
  distance: {
    roadKm: 8.5,
    includedKm: 1,
    chargeableKm: 7.5,
    perKmPaise: 1600,
    perKmRupees: 16,
    amountPaise: 12000,
    label: 'First 1 km included, next 7.5 km @ Rs 16/km',
    slabs: [
      { fromKm: 0, toKm: 1, perKmPaise: 0, billable: false, label: '1 km included', amountPaise: 0 },
      { fromKm: 1, toKm: 8.5, perKmPaise: 1600, billable: true, label: 'Rs 16/km', amountPaise: 12000 },
    ],
  },
  discount: {
    appliedPaise: 1000,
    ruleLabel: '10% off every ride (Pass)',
    passActive: true,
    monthlyCapPaise: 34900,
    monthlyUsedPaise: 2000,
    monthlyRemainingPaise: 32900,
    capLabel: 'Rs 349 monthly cap (Pass)',
  },
  platformFee: {
    feePaise: 300,
    chargePaise: 0,
    waived: true,
    label: 'Platform fee: Waived (Pass)',
  },
  commission: {
    vehicleCategory: 'cab',
    slabNumber: 1,
    rateBps: 1500,
    ratePercent: 15,
    commissionBasePaise: 19000,
    commissionPaise: 2850,
    riderFareNetPaise: 16150,
    currentSlab: 1,
    qualifyingFareFloorPaise: 20000,
    commissionBaseRule: 'Commission applies only to the driver fare subtotal, never platform fee, tax or tolls.',
    slabs: [
      { slab: 1, fromRide: 1, toRide: 4, rateBps: 1500, ratePercent: 15, label: '1-4 rides @ 15%' },
      { slab: 2, fromRide: 5, toRide: 8, rateBps: 1200, ratePercent: 12, label: '5-8 rides @ 12%' },
      { slab: 3, fromRide: 9, toRide: null, rateBps: 1000, ratePercent: 10, label: '9-+ rides @ 10%' },
    ],
  },
  payment: { channel: 'online', targetOnlinePct: 40, targetCashUpiDirectPct: 60 },
  infraReserve: { reserveBps: 3000, reservePct: 30, reservePaise: 5790, distributablePaise: 13510, basisPaise: 19300 },
  disclosure: {
    fare: 'Fares are locked by the server.',
    commission: 'Commission never applies to the platform fee.',
    platformFee: 'Platform fee is Rs 3 per ride; waived for active Pass.',
    discount: 'Instant discounts are platform-funded.',
    reserve: '30% reserve is tracked for analytics.',
  },
};

test('formats fare amounts and vehicle labels from server values', () => {
  assert.equal(formatFareAmount(14900), '₹149');
  assert.equal(formatFareAmount(7250), '₹72.50');
  assert.equal(formatFareAmount(300), '₹3');
  assert.equal(fareVehicleCategoryLabel('bike'), 'Bike');
  assert.equal(fareVehicleCategoryLabel('AUTO'), 'Auto');
  assert.equal(fareVehicleCategoryLabel('cab'), 'Cab');
  assert.equal(fareVehicleCategoryLabel('unknown'), 'Ride');
  assert.equal(KWIQDO_PLATFORM_FEE_PAISE, 300);
  assert.equal(KWIQDO_NO_PASS_MONTHLY_CAP_PAISE, 14900);
  assert.equal(KWIQDO_PASS_MONTHLY_CAP_PAISE, 34900);
});

test('normalizes tuned fareBreakdown with distance slabs, fee waiver, caps and commission slabs', () => {
  const bd = normalizeFareBreakdown(CAB_SERVER_BREAKDOWN);
  assert.ok(bd);
  assert.equal(bd.vehicleCategory, 'cab');
  assert.equal(bd.vehicleLabel, 'Cab');
  assert.equal(bd.baseFarePaise, 5000);
  assert.equal(bd.distanceFarePaise, 12000);
  assert.equal(bd.payableTotalPaise, 18300);
  assert.equal(bd.distanceSlabs.length, 2);
  assert.equal(bd.distanceSlabs[1].fromKm, 1);
  assert.equal(bd.distanceSlabs[1].toKm, 8.5);
  assert.equal(bd.distanceSlabs[1].perKmPaise, 1600);
  assert.equal(bd.distanceSlabs[1].billable, true);
  assert.equal(bd.distanceSlabs[1].amountPaise, 12000);
  assert.equal(bd.platformFee.waived, true);
  assert.equal(bd.platformFee.chargePaise, 0);
  assert.equal(bd.platformFee.label, 'Platform fee: Waived (Pass)');
  assert.equal(bd.discount.appliedPaise, 1000);
  assert.equal(bd.discount.monthlyCapPaise, 34900);
  assert.equal(bd.discount.monthlyRemainingPaise, 32900);
  assert.equal(bd.commission.currentSlab, 1);
  assert.equal(bd.commission.slabs.length, 3);
  assert.equal(bd.commission.slabs[0].current, true);
  assert.equal(bd.commission.slabs[1].current, false);
  assert.equal(bd.commission.slabs[2].toRide, null);
  assert.equal(bd.commission.qualifyingFareFloorPaise, 20000);
  assert.equal(bd.payment.channel, 'online');
  assert.equal(bd.infraReserve.reservePct, 30);
  assert.equal(bd.infraReserve.reservePaise, 5790);
  assert.equal(bd.infraReserve.distributablePaise, 13510);
  assert.equal(fareBreakdownHasSlabs(bd), true);
});

test('builds display copy for lines, summary chip, discount cap, commission and reserve', () => {
  const bd = normalizeFareBreakdown(CAB_SERVER_BREAKDOWN);
  const lines = fareBreakdownLines(bd);
  assert.deepEqual(
    lines.map((line) => line.key),
    ['base', 'distance', 'time', 'platformFee'],
  );
  assert.equal(lines[0].label, 'Base fare');
  assert.equal(lines[1].label, 'Distance fare (₹16/km)');
  assert.equal(lines[2].amountPaise, 2000);
  assert.equal(lines[3].key, 'platformFee');
  assert.equal(lines[3].label, 'Platform fee: Waived (Pass)');
  assert.equal(lines[3].amountPaise, 0);
  assert.equal(lines[3].tone, 'fee');

  assert.equal(fareBreakdownSummaryChip(bd), 'Platform fee waived (Pass) · Discount −₹10 · Pass active');
  assert.equal(
    fareBreakdownDiscountCopy(bd),
    '₹10 discount applied (10% off every ride (Pass)) · ₹329 left of ₹349 monthly cap',
  );
  assert.equal(fareBreakdownDiscountPct(bd), 6);
  assert.equal(
    fareBreakdownCommissionHeadline(bd),
    'Cab · ₹200+ qualifying fare · commission 15% → 12% → 10% · current 15% (slab #1)',
  );
  assert.equal(fareBreakdownCommissionSlabLabel(bd.commission.slabs[0]), '1–4 rides · 15% · current');
  assert.equal(fareBreakdownCommissionSlabLabel(bd.commission.slabs[2]), '9+ rides · 10%');
  assert.equal(fareBreakdownPaymentChannelLabel(bd), 'Online');
  assert.equal(
    fareBreakdownReserveCopy(bd),
    '30% server/infra reserve (₹57.90) on ₹193 · ₹135.10 distributable',
  );
  assert.equal(fareBreakdownDisclosureCopy(bd).length, 5);
});

test('handles no-Pass Rs 3 fee and Rs 149 cap, legacy flat snapshots and empty input', () => {
  const noPass = normalizeFareBreakdown({
    baseFarePaise: 6000,
    fareSubtotalPaise: 6000,
    platformFeeChargePaise: 300,
    totalChargePaise: 6300,
    discountAppliedPaise: 300,
    discount: { appliedPaise: 300, passActive: false, monthlyCapPaise: 14900, monthlyUsedPaise: 14000, monthlyRemainingPaise: 900 },
    platformFee: { feePaise: 300, chargePaise: 300, waived: false, label: 'Platform fee: Rs 3' },
    distance: { roadKm: 2, includedKm: 1, chargeableKm: 1 },
    distanceSlabs: [{ fromKm: 0, toKm: 1, perKmPaise: 0, billable: false, label: '1 km included', amountPaise: 0 }],
  });
  assert.ok(noPass);
  assert.equal(noPass.platformFee.waived, false);
  assert.equal(noPass.platformFee.label, 'Platform fee: ₹3');
  assert.equal(noPass.discount.capLabel, '₹149 monthly cap (No Pass)');
  assert.equal(noPass.discount.monthlyRemainingPaise, 900);
  assert.equal(fareBreakdownSummaryChip(noPass), 'Platform fee ₹3 · Discount −₹3');
  assert.equal(fareBreakdownLines(noPass).find((l) => l.key === 'platformFee')?.amountPaise, 300);
  assert.equal(
    fareBreakdownDiscountCopy(noPass),
    '₹3 discount applied · ₹9 left of ₹149 monthly cap',
  );

  const legacy = normalizeFareBreakdown({
    basePaise: 2000,
    distancePaise: 3600,
    timePaise: 1000,
    waitingPaise: 200,
    platformFeePaise: 300,
    taxPaise: 0,
    totalChargePaise: 7400,
  });
  assert.ok(legacy);
  assert.equal(legacy.baseFarePaise, 2000);
  assert.equal(legacy.distanceFarePaise, 3600);
  assert.equal(legacy.platformFee.chargePaise, 300);
  assert.equal(legacy.discount.monthlyCapPaise, 14900);
  assert.equal(legacy.vehicleCategory, 'cab');
  assert.equal(fareBreakdownHasSlabs(legacy), false);

  assert.equal(normalizeFareBreakdown(null), null);
  assert.equal(normalizeFareBreakdown({}), null);
  assert.equal(normalizeFareBreakdown('not-an-object'), null);
  assert.deepEqual(fareBreakdownLines(null), []);
  assert.equal(fareBreakdownSummaryChip(null), '');
  assert.equal(fareBreakdownDiscountCopy(null), '');
  assert.equal(fareBreakdownCommissionHeadline(null), '');
  assert.equal(fareBreakdownReserveCopy(null), '');
  assert.deepEqual(fareBreakdownDisclosureCopy(null), []);
});

test('normalizes bike and auto tuned slabs and floors', () => {
  const bike = normalizeFareBreakdown({
    vehicleCategory: 'bike',
    baseFarePaise: 3000,
    totalChargePaise: 3000,
    commission: {
      vehicleCategory: 'bike',
      currentSlab: 2,
      rateBps: 1200,
      ratePercent: 12,
      qualifyingFareFloorPaise: 6000,
      slabs: [
        { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500, ratePercent: 15 },
        { slab: 2, fromRide: 11, toRide: 16, rateBps: 1200, ratePercent: 12 },
        { slab: 3, fromRide: 17, toRide: null, rateBps: 1000, ratePercent: 10 },
      ],
    },
  });
  assert.ok(bike);
  assert.equal(bike.vehicleCategory, 'bike');
  assert.equal(bike.vehicleLabel, 'Bike');
  assert.equal(bike.distanceSlabs.length, 0);
  assert.deepEqual(
    bike.commission.slabs.map((s) => [s.fromRide, s.toRide, s.ratePercent, s.current]),
    [
      [1, 10, 15, false],
      [11, 16, 12, true],
      [17, null, 10, false],
    ],
  );
  assert.equal(fareBreakdownCommissionHeadline(bike), 'Bike · ₹60+ qualifying fare · commission 15% → 12% → 10% · current 12% (slab #2)');

  const auto = normalizeFareBreakdown({
    vehicleCategory: 'auto',
    baseFarePaise: 0,
    totalChargePaise: 0,
    commission: {
      vehicleCategory: 'auto',
      currentSlab: 3,
      slabs: [
        { slab: 1, fromRide: 1, toRide: 7, rateBps: 1500 },
        { slab: 2, fromRide: 8, toRide: 11, rateBps: 1200 },
        { slab: 3, fromRide: 12, toRide: null, rateBps: 1000 },
      ],
    },
  });
  assert.ok(auto);
  assert.equal(auto.vehicleLabel, 'Auto');
  assert.equal(auto.commission.slabs[2].current, true);
  assert.equal(auto.commission.slabs[2].ratePercent, 10);
  assert.equal(fareBreakdownCommissionSlabLabel(auto.commission.slabs[1]), '8–11 rides · 12%');
});
