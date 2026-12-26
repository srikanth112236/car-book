import { describe, expect, it } from 'vitest';
import {
  activeRideOffers,
  buildRideDevMapPreview,
  buildRideNavigationHandoff,
  buildRideWaitingDisplay,
  buildRiderSlabProgress,
  buildRiderOnlineShareView,
  buildRiderPaymentWarnings,
  canArriveDrop,
  canArrivePickup,
  canCancelRide,
  canEndRide,
  canSelectRiderPaymentMode,
  canVerifyDrop,
  canVerifyPickup,
  offerCountdownLabel,
  offerRemainingSeconds,
  formatPaise,
  formatRideCountdown,
  isRideOfferExpired,
  resolveRideDevGeo,
  rideLockedFarePaise,
  rideNavigationStageForStatus,
  rideStatusLabel,
  rideStatusTone,
  shouldPlayRiderPaymentChime,
  validateRideCancelReason,
  validateRideOtp,
  buildRiderStatementBreakdownRows,
  riderPayoutBlockerLabel,
  riderPayoutStatusLabel,
  riderReferralProgressLabel,
  riderReferralStatusLabel,
  riderShiftSuggestionLabel,
  riderStatementRangeForPreset,
  type RideOfferView,
  type RidePaymentStatusView,
  type RideView,
  type RiderFinanceSummaryView,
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

function offer(overrides: Partial<RideOfferView> = {}): RideOfferView {
  return {
    offerId: 'offer_1',
    rideId: 'rd_offer_1',
    vehicleClass: 'BIKE',
    expiresAt: new Date(Date.UTC(2026, 11, 21, 10, 0, 30)).toISOString(),
    pickupAreaLabel: 'Hitech City',
    dropAreaLabel: 'Jubilee Hills',
    pickupDistanceKm: 1.4,
    roadKm: 6.8,
    estimatedDurationMin: 18,
    paymentMode: 'online',
    netEarningsPaise: 5600,
    ...overrides,
  };
}

const NOW_MS = Date.UTC(2026, 11, 21, 10, 0, 0);

function summary(overrides: Partial<RiderFinanceSummaryView> = {}): RiderFinanceSummaryView {
  return {
    currency: 'INR',
    payablePaise: 0,
    duesPaise: 0,
    todayEarningsPaise: 12600,
    todayRideCount: 10,
    todayCommissionPaise: 2100,
    slabNumber: 2,
    rateBps: 1200,
    nextSlabRidesRemaining: 10,
    onlineSharePct: 50,
    rollingWindowRides: 10,
    paymentPolicy: 'standard',
    paymentPolicyLabel: 'FULL',
    duesCaps: {
      BIKE: { softPaise: 10000, hardPaise: 15000 },
      AUTO: { softPaise: 10000, hardPaise: 15000 },
      CAB_MINI: { softPaise: 25000, hardPaise: 35000 },
      CAB_PRIME: { softPaise: 25000, hardPaise: 35000 },
      CAB_SUV: { softPaise: 25000, hardPaise: 35000 },
    },
    commissionSlabs: [
      { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500, ratePercent: 15, label: 'slab_1_1-10', current: false },
      { slab: 2, fromRide: 11, toRide: 15, rateBps: 1200, ratePercent: 12, label: 'slab_2_11-15', current: true },
      { slab: 3, fromRide: 21, toRide: null, rateBps: 1000, ratePercent: 10, label: 'slab_3_21-plus', current: false },
    ],
    onlinePolicy: {
      windowRides: 10,
      minSampleRides: 10,
      minOnlineSharePct: 40,
      recoveryHysteresisPct: 45,
      rollingWindowRides: 10,
      onlineSharePct: 50,
      enforced: true,
      policy: 'standard',
      label: 'FULL',
    },
    ...overrides,
  };
}

function paymentStatus(overrides: Partial<RidePaymentStatusView> = {}): RidePaymentStatusView {
  return {
    rideId: 'rd_1',
    mode: 'company_qr',
    status: 'pending',
    amountDuePaise: 6900,
    amountPaidPaise: 0,
    qrStatus: 'active',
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

describe('rider ride mode Phase 7.2 helpers', () => {
  it('counts down server offer expiry and filters expired offers', () => {
    expect(offerRemainingSeconds(offer().expiresAt, NOW_MS)).toBe(30);
    expect(offerRemainingSeconds(offer().expiresAt, NOW_MS + 29_800)).toBe(1);
    expect(offerRemainingSeconds(offer().expiresAt, NOW_MS + 30_000)).toBe(0);
    expect(offerRemainingSeconds('not-a-date', NOW_MS)).toBe(0);
    expect(offerRemainingSeconds(undefined, NOW_MS)).toBe(0);
    expect(formatRideCountdown(30)).toBe('0:30');
    expect(formatRideCountdown(125)).toBe('2:05');
    expect(formatRideCountdown(-5)).toBe('0:00');
    expect(offerCountdownLabel(offer().expiresAt, NOW_MS)).toBe('0:30 left');
    expect(isRideOfferExpired(offer().expiresAt, NOW_MS)).toBe(false);
    expect(isRideOfferExpired(offer().expiresAt, NOW_MS + 30_000)).toBe(true);
    expect(isRideOfferExpired('bad', NOW_MS)).toBe(true);
    expect(offerCountdownLabel('bad', NOW_MS)).toBe('Expired');
    expect(offerCountdownLabel(offer().expiresAt, NOW_MS + 31_000)).toBe('Expired');

    const list = activeRideOffers(
      [
        offer({ offerId: 'live' }),
        offer({ offerId: 'expired', expiresAt: new Date(NOW_MS - 1).toISOString() }),
        offer({ offerId: 'bad', expiresAt: 'bad' }),
      ],
      NOW_MS,
    );
    expect(list.map((item) => item.offerId)).toEqual(['live']);
    expect(activeRideOffers(null, NOW_MS)).toEqual([]);
  });

  it('builds navigation handoff only from server coordinates or address label', () => {
    const pickup = buildRideNavigationHandoff(ride(), 'pickup');
    expect(pickup.source).toBe('server_coordinates');
    expect(pickup.url).toContain('https://www.google.com/maps/dir/?api=1&destination=');
    expect(decodeURIComponent(pickup.url || '')).toContain('17.440000,78.440000');
    expect(pickup.destinationLabel).toBe('Hitech City');
    expect(pickup.note).toContain('pickup coordinates');

    const labelOnly = buildRideNavigationHandoff(
      ride({ drop: { addressLabel: 'Jubilee Hills check post' } }),
      'drop',
    );
    expect(labelOnly.source).toBe('server_address');
    expect(labelOnly.url).toContain('https://www.google.com/maps/search/?api=1&query=');
    expect(decodeURIComponent(labelOnly.url || '')).toContain('Jubilee Hills check post');
    expect(labelOnly.note).toContain('server-provided drop address label');

    const missing = buildRideNavigationHandoff(ride({ pickup: {} }), 'pickup');
    expect(missing.source).toBe('unavailable');
    expect(missing.url).toBeNull();
    expect(missing.note).toContain('did not provide pickup coordinates');

    const invalidCoords = buildRideNavigationHandoff(
      ride({ pickup: { lat: 999, lng: 78.44, addressLabel: 'Hitech City' } }),
      'pickup',
    );
    expect(invalidCoords.source).toBe('server_address');
    expect(rideNavigationStageForStatus('en_route_pickup')).toBe('pickup');
    expect(rideNavigationStageForStatus('in_progress')).toBe('drop');
    expect(rideNavigationStageForStatus('payment_pending')).toBeNull();
  });

  it('derives the waiting clock from server waiting facts', () => {
    const arrivedAt = new Date(NOW_MS - 90_000).toISOString();
    const waitingRide = ride({
      status: 'arrived_pickup',
      arrivedPickupAt: arrivedAt,
      waiting: {
        status: 'running',
        running: true,
        arrivalVerified: true,
        timerStartedAt: arrivedAt,
        arrivedAt,
        graceEndsAt: new Date(NOW_MS + 30_000).toISOString(),
        freeMinutes: 5,
        perMinutePaise: 200,
        waitedSeconds: 90,
        billablePaise: 0,
      },
    });
    const running = buildRideWaitingDisplay(waitingRide, NOW_MS);
    expect(running).toMatchObject({
      running: true,
      arrivalVerified: true,
      elapsedSeconds: 90,
      elapsedLabel: '1:30',
      freeMinutes: 5,
      perMinutePaise: 200,
      graceRemainingSeconds: 30,
      graceLabel: 'Free grace: 0:30 left',
    });
    expect(running?.sourceLabel).toContain('geofence-verified pickup arrival');
    const later = buildRideWaitingDisplay(waitingRide, NOW_MS + 30_000);
    expect(later?.elapsedSeconds).toBe(120);
    expect(later?.graceRemainingSeconds).toBe(0);
    expect(later?.graceLabel).toContain('Free grace ended');

    const stopped = buildRideWaitingDisplay(
      ride({
        status: 'in_progress',
        waiting: {
          status: 'stopped',
          running: false,
          arrivalVerified: true,
          waitedSeconds: 360,
          waitedMinutes: 6,
          freeMinutes: 5,
          billableMinutes: 1,
          perMinutePaise: 200,
          billablePaise: 200,
        },
      }),
      NOW_MS,
    );
    expect(stopped).toMatchObject({
      running: false,
      elapsedSeconds: 360,
      elapsedLabel: '6:00',
      billableMinutes: 1,
      billablePaise: 200,
      graceLabel: '',
    });

    const unverified = buildRideWaitingDisplay(
      ride({
        status: 'arrived_pickup',
        waiting: { status: 'unverified', running: false, arrivalVerified: false, reason: 'ARRIVAL_NOT_VERIFIED' },
      }),
      NOW_MS,
    );
    expect(unverified?.running).toBe(false);
    expect(unverified?.sourceLabel).toContain('unverified');
    expect(buildRideWaitingDisplay(ride({ status: 'en_route_pickup' }), NOW_MS)).toBeNull();
    expect(buildRideWaitingDisplay(null, NOW_MS)).toBeNull();
  });

  it('builds payment warnings from dues caps, ONLINE_ONLY policy and online ratio', () => {
    const onlineOnly = buildRiderPaymentWarnings(
      summary({
        paymentPolicy: 'online_only',
        paymentPolicyLabel: 'ONLINE_ONLY',
        duesPaise: 16000,
      }),
      'BIKE',
    );
    expect(onlineOnly.cashPolicyBlocked).toBe(true);
    expect(onlineOnly.cashCapBlocked).toBe(true);
    expect(onlineOnly.cashBlocked).toBe(true);
    expect(onlineOnly.cashBlockedReason).toContain('ONLINE_ONLY');
    expect(onlineOnly.duesAtOrAboveHardCap).toBe(true);
    expect(onlineOnly.warnings.map((item) => item.code)).toEqual(
      expect.arrayContaining(['ONLINE_ONLY_POLICY', 'DUES_HARD_CAP']),
    );

    const soft = buildRiderPaymentWarnings(
      summary({
        duesPaise: 10000,
        onlineSharePct: 30,
        rollingWindowRides: 4,
        onlinePolicy: {
          windowRides: 10,
          minSampleRides: 10,
          minOnlineSharePct: 40,
          recoveryHysteresisPct: 45,
          enforced: false,
        },
      }),
      'BIKE',
    );
    expect(soft.cashCapBlocked).toBe(false);
    expect(soft.duesAtOrAboveSoftCap).toBe(true);
    expect(soft.onlinePolicyEnforced).toBe(false);
    expect(soft.warnings.map((item) => item.code)).toEqual(
      expect.arrayContaining(['DUES_SOFT_CAP', 'ONLINE_SHARE_SAMPLE_INCOMPLETE']),
    );

    const ratio = buildRiderPaymentWarnings(
      summary({ onlineSharePct: 20, rollingWindowRides: 10 }),
      'AUTO',
    );
    expect(ratio.onlinePolicyEnforced).toBe(true);
    expect(ratio.onlineShareBelowMinimum).toBe(true);
    expect(ratio.warnings.some((item) => item.code === 'ONLINE_SHARE_BELOW_MINIMUM')).toBe(true);

    const override = buildRiderPaymentWarnings(
      summary({
        duesCaps: {
          BIKE: { softPaise: 10000, hardPaise: 15000 },
          override: { softPaise: 2000, hardPaise: 4000 },
        },
        duesPaise: 4500,
      }),
      'BIKE',
    );
    expect(override.softCapPaise).toBe(2000);
    expect(override.hardCapPaise).toBe(4000);
    expect(override.cashCapBlocked).toBe(true);

    const unknown = buildRiderPaymentWarnings(summary({ paymentPolicy: 'unexpected' }), 'BIKE');
    expect(unknown.policy).toBe('unknown');
    expect(unknown.cashBlocked).toBe(false);

    const missing = buildRiderPaymentWarnings(null, 'BIKE');
    expect(missing.summaryAvailable).toBe(false);
    expect(missing.cashBlocked).toBe(false);
    expect(missing.warnings[0].code).toBe('FINANCE_SUMMARY_UNAVAILABLE');
  });

  it('summarises today slab progress and the rolling 40% online share indicator', () => {
    const slabs = buildRiderSlabProgress(summary());
    expect(slabs).toMatchObject({
      hasSummary: true,
      todayRideCount: 10,
      todayEarningsPaise: 12600,
      todayCommissionPaise: 2100,
      slabNumber: 2,
      rateBps: 1200,
      ratePercent: 12,
      nextSlabRidesRemaining: 10,
      slabRangeLabel: 'Rides 11-15 @ 12%',
      nextSlabLabel: 'Next: rides 21-plus @ 10%',
    });
    expect(slabs.currentSlab?.slab).toBe(2);
    expect(slabs.nextSlab?.slab).toBe(3);
    expect(slabs.progressLabel).toContain('10 more completed rides at 12%');
    expect(slabs.slabs).toHaveLength(3);

    const finalSlab = buildRiderSlabProgress(
      summary({
        slabNumber: 3,
        rateBps: 1000,
        nextSlabRidesRemaining: 0,
        todayRideCount: 21,
        commissionSlabs: [
          { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500, ratePercent: 15, current: false },
          { slab: 2, fromRide: 11, toRide: 20, rateBps: 1200, ratePercent: 12, current: false },
          { slab: 3, fromRide: 21, toRide: null, rateBps: 1000, ratePercent: 10, current: true },
        ],
      }),
    );
    expect(finalSlab.slabRangeLabel).toBe('Rides 21-plus @ 10%');
    expect(finalSlab.progressLabel).toContain('Final slab (10%)');
    expect(finalSlab.nextSlabLabel).toBe('No further slab today');

    const missingSlabs = buildRiderSlabProgress(null);
    expect(missingSlabs.hasSummary).toBe(false);
    expect(missingSlabs.progressLabel).toContain('unavailable');

    const share = buildRiderOnlineShareView(summary({ onlineSharePct: 50 }));
    expect(share).toMatchObject({
      hasSummary: true,
      pct: 50,
      minPct: 40,
      recoveryPct: 45,
      windowRides: 10,
      rollingWindowRides: 10,
      sampleComplete: true,
      belowMinimum: false,
      policyLabel: 'FULL',
    });
    expect(share.statusCopy).toContain('50% online');
    expect(share.statusCopy).toContain('Effective policy: FULL');

    const low = buildRiderOnlineShareView(
      summary({
        onlineSharePct: 20,
        paymentPolicy: 'online_only',
        paymentPolicyLabel: 'ONLINE_ONLY',
      }),
    );
    expect(low.belowMinimum).toBe(true);
    expect(low.policyLabel).toBe('ONLINE_ONLY');
    expect(low.statusCopy).toContain('Effective policy: ONLINE_ONLY');

    const partial = buildRiderOnlineShareView(summary({ onlineSharePct: 0, rollingWindowRides: 3 }));
    expect(partial.sampleComplete).toBe(false);
    expect(partial.statusCopy).toContain('not enforced until 10 rides');
    expect(buildRiderOnlineShareView(null).hasSummary).toBe(false);
  });

  it('gates payment selection, locked fare and end-ride actions', () => {
    const pendingRide = ride({ status: 'payment_pending', paymentStatus: 'pending', lockedFarePaise: 6900 });
    expect(canSelectRiderPaymentMode(pendingRide, paymentStatus())).toBe(true);
    expect(canSelectRiderPaymentMode(pendingRide, paymentStatus({ status: 'paid' }))).toBe(false);
    expect(canSelectRiderPaymentMode({ ...pendingRide, paymentStatus: 'paid' }, null)).toBe(false);
    expect(canSelectRiderPaymentMode(ride({ status: 'in_progress' }), null)).toBe(false);
    expect(canSelectRiderPaymentMode(null, null)).toBe(false);
    expect(canEndRide(ride({ status: 'in_progress' }))).toBe(true);
    expect(canEndRide(ride({ status: 'arrived_drop' }))).toBe(true);
    expect(canEndRide(ride({ status: 'arrived_pickup' }))).toBe(false);
    expect(rideLockedFarePaise(ride({ lockedFarePaise: 6900 }))).toBe(6900);
    expect(rideLockedFarePaise(ride({ fare: { totalChargePaise: 7400 } }))).toBe(7400);
    expect(rideLockedFarePaise(null)).toBeUndefined();
  });

  it('triggers the voice chime once only when the server reports a paid company QR', () => {
    const pending = paymentStatus({ status: 'pending', mode: 'company_qr', qrStatus: 'active' });
    const paidQr = paymentStatus({ status: 'paid', mode: 'company_qr', qrStatus: 'paid' });
    expect(shouldPlayRiderPaymentChime(pending, paidQr, false)).toBe(true);
    expect(shouldPlayRiderPaymentChime(pending, paidQr, true)).toBe(false);
    expect(shouldPlayRiderPaymentChime(paidQr, paidQr, false)).toBe(false);
    expect(
      shouldPlayRiderPaymentChime(
        pending,
        paymentStatus({ status: 'paid', mode: 'online', qrStatus: undefined }),
        false,
      ),
    ).toBe(false);
    expect(
      shouldPlayRiderPaymentChime(
        pending,
        paymentStatus({ status: 'paid', mode: 'cash', qrStatus: undefined }),
        false,
      ),
    ).toBe(false);
    expect(
      shouldPlayRiderPaymentChime(
        pending,
        paymentStatus({ status: 'paid', mode: 'online', qrStatus: 'paid' }),
        false,
      ),
    ).toBe(true);
    expect(shouldPlayRiderPaymentChime(pending, paymentStatus({ status: 'pending' }), false)).toBe(false);
    expect(shouldPlayRiderPaymentChime(null, null, false)).toBe(false);
  });
});

describe('rider instant payout + statement helpers (P1.1)', () => {
  it('labels blockers and payout statuses in plain language', () => {
    expect(riderPayoutStatusLabel('paid')).toBe('Paid');
    expect(riderPayoutStatusLabel('processing')).toBe('Processing');
    expect(riderPayoutBlockerLabel('LINKED_ACCOUNT_MISSING')).toMatch(/payout account/);
    expect(riderPayoutBlockerLabel('SOME_NEW_CODE')).toBe('some new code');
  });

  it('builds signed statement breakdown rows', () => {
    const rows = buildRiderStatementBreakdownRows({
      grossFarePaise: 14200,
      commissionPaise: 1065,
      bonusesPaise: 500,
      freeDayCommissionSavedPaise: 852,
      slabSavingsVs15Paise: 1065,
      penaltiesPaise: 200,
      adjustmentsPaise: -50,
      payoutFeesPaise: 500,
      payoutsPaise: 3000,
    });
    expect(Object.fromEntries(rows.map((r) => [r.key, r.amountPaise]))).toEqual({
      gross: 14200,
      commission: -1065,
      bonuses: 500,
      freeDay: 852,
      slab: 1065,
      penalties: -200,
      adjustments: -50,
      fees: -500,
      payouts: -3000,
    });
  });

  it('computes IST week/month statement ranges', () => {
    const now = new Date('2026-12-23T07:00:00.000Z');
    expect(riderStatementRangeForPreset('week', now)).toEqual({
      from: '2026-12-20T18:30:00.000Z',
      to: '2026-12-23T18:30:00.000Z',
    });
    expect(riderStatementRangeForPreset('month', now).from).toBe('2026-11-30T18:30:00.000Z');
    expect(riderStatementRangeForPreset('statement', now)).toEqual(
      riderStatementRangeForPreset('month', now),
    );
  });
});

describe('rider referral helpers (P1.2)', () => {
  it('labels statuses and progress', () => {
    expect(riderReferralStatusLabel('pending')).toBe('In progress');
    expect(riderReferralStatusLabel('rewarded')).toBe('Reward credited');
    const base = {
      eventId: 'e1', code: 'ABCD2345', referrerType: 'captain', refereeType: 'captain', relation: 'referrer',
      qualificationRule: 'captain_10_trips_in_30_days', referrerRewardPaise: 20000, refereeRewardPaise: 10000,
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    expect(riderReferralProgressLabel({ ...base, status: 'pending', qualificationProgress: 4, qualificationRequired: 10 })).toBe('4 of 10 trips');
    expect(riderReferralProgressLabel({ ...base, status: 'pending', refereeType: 'customer', qualificationProgress: 0, qualificationRequired: 1 })).toBe('Waiting for first paid ride');
    expect(riderReferralProgressLabel({ ...base, status: 'rejected', rejectionReason: 'QUALIFICATION_WINDOW_EXPIRED', qualificationProgress: 2, qualificationRequired: 10 })).toBe('Qualification window expired');
  });
});

describe('rider shift suggestion label (P1.3)', () => {
  it('formats weekday window labels', () => {
    expect(
      riderShiftSuggestionLabel({ dayOfWeek: 3, hourIst: 6, windowLabel: '06:00-09:00', demandCount: 6, completedCount: 4, avgNetEarningsPaise: 60000, expectedEarningsPaise: 360000, score: 360000 }),
    ).toBe('Wednesday ' + String.fromCharCode(183) + ' 06:00-09:00 IST');
  });
});
