import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCreateRidePayload,
  buildDeviceLocation,
  buildFareLines,
  buildPincodeLocation,
  buildRatingPayload,
  buildRidePoint,
  buildRideProgress,
  buildRideSharePath,
  buildTimelineForRide,
  canCustomerCancelRide,
  canPayOnline,
  canRateRide,
  canShowCompanyQr,
  clearStoredPickupOtp,
  describeCancellationPolicy,
  describeRouteApproximation,
  effectiveDiscountPaise,
  formatPaise,
  formatQuoteEtaLabel,
  formatRideEtaLabel,
  formatVehicleClass,
  isPaymentPendingRide,
  isQuoteExpired,
  isRideActiveStatus,
  locationAccuracyLabel,
  newRideIdempotencyKey,
  orderedVehicleClasses,
  paymentModeReasonLabel,
  pickupOtpVisible,
  quoteClassErrorMessage,
  quotePayableTotalPaise,
  quotePaymentModeOptions,
  quoteSecondsRemaining,
  readStoredPickupOtp,
  receiptFareLines,
  rideErrorMessage,
  rideStatusDescription,
  rideStatusLabel,
  rideStatusTone,
  serviceabilityReasonMessage,
  shouldClearStoredPickupOtp,
  shouldShowPaymentSection,
  storePickupOtp,
  validateCancelInput,
  validateQuoteNotes,
  validateRatingInput,
} from './rides-customer-view';
import type { RideQuoteResponse, RideReceipt, RideView } from '../types';

function quota(overrides: Partial<RideQuoteResponse> = {}): RideQuoteResponse {
  return {
    quoteId: 'rq_1',
    quoteToken: 'signed.quote.token',
    expiresAt: '2026-12-21T10:05:00.000Z',
    zoneId: 'zone_a',
    vehicleClass: 'BIKE',
    distanceKm: 6.5,
    durationMin: 18,
    approximate: true,
    fare: {
      baseFarePaise: 3000,
      distanceFarePaise: 5000,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 9000,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 450,
      passThroughPaise: 0,
      totalChargePaise: 9750,
      currency: 'INR',
    },
    rateCardId: 'rc_1',
    rateCardVersion: 1,
    passApplied: false,
    allowedPaymentModes: ['online', 'cash'],
    cancellationPolicy: {
      freeWindowMinutes: 3,
      customerFeeMatrix: { afterAssignBeforeArrivalPaise: 2000, arrivedPickupNoShowPaise: 5000 },
    },
    ...overrides,
  };
}

function ride(overrides: Partial<RideView> = {}): RideView {
  return {
    rideId: 'rd_1',
    status: 'searching_driver',
    vehicleClass: 'BIKE',
    pickup: { lat: 17.44, lng: 78.44, pincode: '500081', addressLabel: 'Hitech City' },
    drop: { lat: 17.45, lng: 78.46, pincode: '500032', addressLabel: 'Jubilee Hills' },
    fare: {
      baseFarePaise: 3000,
      distanceFarePaise: 5000,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 9000,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 450,
      passThroughPaise: 0,
      totalChargePaise: 9750,
      currency: 'INR',
    },
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('customer ride view helpers (Phase 7.1)', () => {
  it('formats paise, statuses and vehicle classes without inventing data', () => {
    expect(formatPaise(6900)).toContain('69.00');
    expect(formatPaise(undefined)).toContain('0.00');
    expect(rideStatusLabel('searching_driver')).toBe('Finding a driver');
    expect(rideStatusLabel('payment_pending')).toBe('Payment pending');
    expect(rideStatusLabel('')).toBe('Status unavailable');
    expect(rideStatusTone('completed')).toBe('ok');
    expect(rideStatusTone('payment_pending')).toBe('warn');
    expect(rideStatusTone('cancelled_by_customer')).toBe('danger');
    expect(rideStatusDescription('arrived_pickup')).toContain('OTP');
    expect(rideStatusDescription('unknown')).toContain('server');
    expect(formatVehicleClass('CAB_PRIME')).toBe('Cab Prime');
    expect(formatVehicleClass('CAB_SUV')).toBe('Cab SUV');
    expect(formatVehicleClass('UNKNOWN')).toBe('UNKNOWN');
    expect(orderedVehicleClasses(['CAB_SUV', 'BIKE', 'AUTO', 'UNKNOWN'])).toEqual(['BIKE', 'AUTO', 'CAB_SUV']);
    expect(orderedVehicleClasses(null)).toEqual([]);
  });

  it('labels approximate ETA explicitly and never labels an estimate as live', () => {
    expect(formatRideEtaLabel({ etaMin: 7, approximate: true, status: 'en_route_pickup' })).toBe(
      'Approx. ETA ~7 min (approximate estimate)',
    );
    expect(formatRideEtaLabel({ etaMin: 7, approximate: false, status: 'en_route_pickup' })).toBe(
      'Estimated ETA ~7 min',
    );
    expect(formatRideEtaLabel({ status: 'searching_driver' })).toBe('ETA pending \u2014 no driver assigned yet');
    expect(formatRideEtaLabel(null)).toBe('ETA unavailable');
    expect(formatQuoteEtaLabel({ durationMin: 18, approximate: true })).toBe(
      'Approx. ETA ~18 min (approximate route estimate)',
    );
    expect(formatQuoteEtaLabel({ durationMin: 18, approximate: false })).toBe('Estimated travel ~18 min');
    expect(formatQuoteEtaLabel({ durationMin: undefined, approximate: false })).toBe('Estimated travel ~0 min');

    const approx = describeRouteApproximation({ approximate: true, distanceSource: 'haversine-dev' });
    expect(approx.label).toContain('Approximate');
    expect(approx.detail).toContain('not a live-traffic guarantee');
    const verified = describeRouteApproximation({ approximate: false, distanceSource: 'road' });
    expect(verified.label).toContain('ETA is still an estimate');
  });

  it('formats server fare fields only, including pass-waived platform fees', () => {
    const lines = buildFareLines(quota().fare);
    expect(lines.map((line) => line.key)).toEqual([
      'base',
      'distance',
      'time',
      'subtotal',
      'platform_fee',
      'tax',
      'total',
    ]);
    expect(lines.find((line) => line.key === 'total')?.amountPaise).toBe(9750);

    const waived = buildFareLines({
      ...quota().fare,
      platformFeePaise: 300,
      platformFeeChargePaise: 0,
      totalChargePaise: 9450,
    });
    const platform = waived.find((line) => line.key === 'platform_fee');
    expect(platform).toMatchObject({ label: 'Platform fee (waived)', amountPaise: 0 });
    expect(platform?.hint).toContain('3.00');

    const withConditional = buildFareLines({
      ...quota().fare,
      waitingFarePaise: 500,
      pickupCompensationPaise: 1500,
      passThroughPaise: 2500,
    });
    expect(withConditional.find((line) => line.key === 'waiting')?.label).toContain('verified');
    expect(withConditional.find((line) => line.key === 'pickup_compensation')?.amountPaise).toBe(1500);
    expect(withConditional.find((line) => line.key === 'pass_through')?.amountPaise).toBe(2500);

    const receipt = {
      fareBreakdown: quota().fare,
    } as unknown as RideReceipt;
    expect(receiptFareLines(receipt).some((line) => line.key === 'total')).toBe(true);
    expect(receiptFareLines(null)).toEqual([]);
  });

  it('shows v3 instant discount line and net payable from server fields', () => {
    const discountedQuote = quota({
      discountAppliedPaise: 750,
      discountRuleLabel: '5% off on rides 1, 3, 5 (up to ₹30/ride, ₹199/month)',
      savingsLines: [
        {
          code: 'RIDE_DISCOUNT',
          label: 'Ride discount — 5% off on rides 1, 3, 5',
          amountPaise: 750,
        },
      ],
      payableTotalPaise: 9000,
    });
    expect(effectiveDiscountPaise(discountedQuote)).toBe(750);
    expect(quotePayableTotalPaise(discountedQuote)).toBe(9000);
    expect(quotePayableTotalPaise(quota())).toBe(9750);
    expect(effectiveDiscountPaise({ cashbackAppliedPaise: 500 })).toBe(500);
    expect(effectiveDiscountPaise({ discountAppliedPaise: 750, cashbackAppliedPaise: 500 })).toBe(750);

    const lines = buildFareLines(discountedQuote.fare, discountedQuote);
    const discountLine = lines.find((line) => line.key === 'ride_discount');
    expect(discountLine).toMatchObject({
      label: 'Ride discount — 5% off on rides 1, 3, 5',
      amountPaise: -750,
    });
    expect(lines.find((line) => line.key === 'total')).toMatchObject({
      label: 'Total payable after discount',
      amountPaise: 9000,
    });

    const receipt = {
      fareBreakdown: discountedQuote.fare,
      discountAppliedPaise: 750,
      savingsLines: discountedQuote.savingsLines,
    } as unknown as RideReceipt;
    const receiptLines = receiptFareLines(receipt);
    expect(receiptLines.some((line) => line.key === 'ride_discount' && line.amountPaise === -750)).toBe(true);
    expect(receiptLines.find((line) => line.key === 'total')?.amountPaise).toBe(9000);
  });

  it('describes cancellation policy snapshots in honest server terms', () => {
    const lines = describeCancellationPolicy(quota().cancellationPolicy);
    expect(lines.join(' ')).toContain('Free cancellation window: 3 minutes');
    expect(lines.join(' ')).toContain('20.00');
    expect(lines.join(' ')).toContain('50.00');
    expect(lines.join(' ')).toContain('server records the final fee/refund snapshot');
    expect(describeCancellationPolicy(null).join(' ')).toContain('no fee in the zone default');
  });

  it('builds quote expiry and payment-option gates from server values', () => {
    const now = Date.parse('2026-12-21T10:00:00.000Z');
    expect(isQuoteExpired(quota({ expiresAt: '2026-12-21T10:05:00.000Z' }), now)).toBe(false);
    expect(isQuoteExpired(quota({ expiresAt: '2026-12-21T09:59:59.000Z' }), now)).toBe(true);
    expect(isQuoteExpired(null, now)).toBe(true);
    expect(quoteSecondsRemaining(quota({ expiresAt: '2026-12-21T10:05:00.000Z' }), now)).toBe(300);

    expect(quotePaymentModeOptions(quota({ allowedPaymentModes: ['cash', 'online', 'company_qr'] }))).toEqual([
      'online',
      'company_qr',
      'cash',
    ]);
    expect(quotePaymentModeOptions(quota({ allowedPaymentModes: ['cash'] }))).toEqual(['cash']);
    expect(quotePaymentModeOptions(null)).toEqual([]);
  });

  it('gates payment actions strictly from server availability and status', () => {
    const payment = {
      rideId: 'rd_1',
      status: 'pending',
      amountDuePaise: 9750,
      amountPaidPaise: 0,
      mode: 'online',
      paymentModeAvailability: [
        { mode: 'online', available: true, label: 'Pay online' },
        { mode: 'company_qr', available: false, reasonCode: 'UPI_QR_PROVIDER_NOT_CONFIGURED', label: 'QR' },
        { mode: 'cash', available: false, reasonCode: 'CASH_MODE_DISABLED', label: 'Cash' },
      ],
    };
    expect(canPayOnline(ride({ status: 'payment_pending' }), payment)).toBe(true);
    expect(canPayOnline(ride({ status: 'in_progress' }), payment)).toBe(false);
    expect(canPayOnline(ride({ status: 'payment_pending' }), { ...payment, status: 'paid' })).toBe(false);
    expect(
      canPayOnline(ride({ status: 'payment_pending' }), {
        ...payment,
        paymentModeAvailability: [{ mode: 'online', available: false, reasonCode: 'PROVIDER_NOT_CONFIGURED', label: 'Pay online' }],
      }),
    ).toBe(false);
    expect(
      canPayOnline(ride({ status: 'payment_pending' }), {
        ...payment,
        paymentModeAvailability: undefined,
      }),
    ).toBe(true);
    expect(canPayOnline(null, payment)).toBe(false);

    expect(isPaymentPendingRide(ride({ status: 'payment_pending' }))).toBe(true);
    expect(isPaymentPendingRide(ride({ status: 'completed' }))).toBe(false);
    expect(shouldShowPaymentSection(ride({ status: 'completed' }), null)).toBe(true);
    expect(shouldShowPaymentSection(ride({ status: 'payment_pending' }), null)).toBe(true);
    expect(shouldShowPaymentSection(ride({ status: 'in_progress' }), null)).toBe(false);
    expect(
      canShowCompanyQr(
        ride({ qr: { qrId: 'q', rideId: 'rd_1', provider: 'dev', upiUri: 'upi://pay?pa=company', amountPaise: 100, currency: 'INR', expiresAt: '2026-12-21T10:15:00.000Z' } }),
        null,
      ),
    ).toBe(true);
    expect(paymentModeReasonLabel('UPI_QR_PROVIDER_NOT_CONFIGURED')).toContain('QR provider');
    expect(paymentModeReasonLabel('SOMETHING_NEW')).toBe('Unavailable right now');
  });

  it('validates notes, cancellation, rating and builds trimmed/deduped payloads', () => {
    expect(validateQuoteNotes('Gate 2', '')).toEqual({ ok: true, errors: {} });
    expect(validateQuoteNotes('x'.repeat(201), 'y'.repeat(201))).toEqual({
      ok: false,
      errors: {
        pickupNote: 'Pickup note must be 200 characters or fewer.',
        dropNote: 'Drop note must be 200 characters or fewer.',
      },
    });

    expect(validateCancelInput({ reasonCode: 'changed_plan' })).toEqual({ ok: true, errors: {} });
    expect(validateCancelInput({ reasonCode: '', note: 'n'.repeat(501) })).toEqual({
      ok: false,
      errors: {
        reasonCode: 'Choose a cancellation reason.',
        note: 'Cancellation note must be 500 characters or fewer.',
      },
    });

    expect(validateRatingInput({ rating: 5, comment: 'Great', tags: ['safe_driving'] })).toEqual({
      ok: true,
      errors: {},
    });
    expect(validateRatingInput({ rating: null, comment: 'c'.repeat(501), tags: [] })).toEqual({
      ok: false,
      errors: {
        rating: 'Choose a rating from 1 to 5 stars.',
        comment: 'Review comment must be 500 characters or fewer.',
      },
    });
    expect(validateRatingInput({ rating: 4, tags: Array.from({ length: 11 }, (_, i) => `tag_${i}`) }).errors.tags).toBe(
      'Choose up to 10 tags.',
    );

    expect(buildRatingPayload({ rating: 5, comment: '  Smooth  ', tags: [' Safe_Driving ', 'safe_driving', ''] })).toEqual({
      rating: 5,
      comment: 'Smooth',
      tags: ['safe_driving'],
    });
    expect(buildRatingPayload({ rating: 4 })).toEqual({ rating: 4 });

    expect(
      buildCreateRidePayload({
        quoteToken: 'tok',
        paymentMode: 'online',
        pickupNote: '  Gate 2 ',
        dropNote: '   ',
      }),
    ).toEqual({ quoteToken: 'tok', paymentMode: 'online', pickupNote: 'Gate 2' });
    expect(buildCreateRidePayload({ quoteToken: 'tok', paymentMode: 'bad' as any })).toEqual({ quoteToken: 'tok' });
  });

  it('builds geo points and labelled pincode/device locations without fabricating coordinates', () => {
    const pincode = buildPincodeLocation(
      { pincode: '500081', city: 'Hyderabad', state: 'Telangana' },
      { pincode: '500081', lat: 17.4483, lng: 78.3915, accuracyKm: 1, precision: 'post-office' },
    );
    expect(pincode).toMatchObject({
      pincode: '500081',
      lat: 17.4483,
      lng: 78.3915,
      source: 'pincode_centroid',
      approximate: true,
      city: 'Hyderabad',
      state: 'Telangana',
    });
    expect(pincode?.addressLabel).toContain('pincode centroid');
    expect(locationAccuracyLabel(pincode)).toContain('approximate area, not an exact address');
    expect(buildPincodeLocation({ pincode: '500081' }, { pincode: '500081', lat: 999, lng: 78 })).toBeNull();
    expect(buildPincodeLocation({ pincode: '012345' }, { pincode: '012345', lat: 17, lng: 78 })).toBeNull();

    const device = buildDeviceLocation({
      lat: 17.44,
      lng: 78.44,
      accuracyM: 12.4,
      nearest: { pincode: '500081', distanceKm: 0.4 },
    });
    expect(device).toMatchObject({
      lat: 17.44,
      lng: 78.44,
      pincode: '500081',
      source: 'device_geolocation',
      approximate: false,
      accuracyM: 12,
    });
    expect(device?.addressLabel).toContain('near PIN 500081');
    expect(locationAccuracyLabel(device)).toContain('Device GPS');
    expect(buildDeviceLocation({ lat: 17.44, lng: 78.44, nearest: { pincode: 'bad' } })?.pincode).toBeUndefined();
    expect(buildDeviceLocation({ lat: 200, lng: 78 })).toBeNull();

    expect(buildRidePoint(pincode!)).toEqual({
      lat: 17.4483,
      lng: 78.3915,
      pincode: '500081',
      addressLabel: pincode!.addressLabel,
    });
    expect(() => buildRidePoint(null)).toThrow(/valid coordinates/i);
  });

  it('stores transient pickup OTP only in session storage and clears it safely', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    });
    storePickupOtp('rd_1', '1234');
    expect(readStoredPickupOtp('rd_1')).toBe('1234');
    storePickupOtp('rd_1', 'not-an-otp');
    expect(readStoredPickupOtp('rd_1')).toBe('1234');
    clearStoredPickupOtp('rd_1');
    expect(readStoredPickupOtp('rd_1')).toBe('');
    clearStoredPickupOtp('');
    expect(readStoredPickupOtp('missing')).toBe('');

    expect(pickupOtpVisible(ride({ status: 'arrived_pickup' }))).toBe(true);
    expect(pickupOtpVisible(ride({ status: 'in_progress' }))).toBe(false);
    expect(shouldClearStoredPickupOtp(ride({ status: 'in_progress' }))).toBe(true);
    expect(shouldClearStoredPickupOtp(ride({ status: 'searching_driver' }))).toBe(false);
  });

  it('gates cancel/rate/active statuses and progress stepper from ride status', () => {
    expect(isRideActiveStatus('searching_driver')).toBe(true);
    expect(isRideActiveStatus('completed')).toBe(false);
    expect(canCustomerCancelRide(ride({ status: 'arrived_pickup' }))).toBe(true);
    expect(canCustomerCancelRide(ride({ status: 'in_progress' }))).toBe(false);
    expect(canRateRide(ride({ status: 'completed' }))).toBe(true);
    expect(canRateRide(ride({ status: 'completed', rating: 5 }))).toBe(false);
    expect(canRateRide(ride({ status: 'payment_pending' }))).toBe(false);

    const searching = buildRideProgress(ride({ status: 'searching_driver' }));
    expect(searching.exception).toBe(false);
    expect(searching.steps.find((step) => step.key === 'requested')?.state).toBe('current');
    expect(searching.steps.find((step) => step.key === 'assigned')?.state).toBe('upcoming');

    const enRoute = buildRideProgress(ride({ status: 'en_route_pickup', assignedAt: '2026-12-21T10:01:00.000Z' }));
    expect(enRoute.steps.find((step) => step.key === 'requested')?.state).toBe('done');
    expect(enRoute.steps.find((step) => step.key === 'assigned')?.state).toBe('current');

    const inProgress = buildRideProgress(ride({ status: 'in_progress', assignedAt: '2026-12-21T10:01:00.000Z', arrivedPickupAt: '2026-12-21T10:02:00.000Z', startedAt: '2026-12-21T10:03:00.000Z' }));
    expect(inProgress.steps.find((step) => step.key === 'pickup')?.state).toBe('done');
    expect(inProgress.steps.find((step) => step.key === 'trip')?.state).toBe('current');

    const pending = buildRideProgress(ride({ status: 'payment_pending', assignedAt: '2026-12-21T10:01:00.000Z', arrivedPickupAt: '2026-12-21T10:02:00.000Z', startedAt: '2026-12-21T10:03:00.000Z', arrivedDropAt: '2026-12-21T10:20:00.000Z' }));
    expect(pending.steps.find((step) => step.key === 'trip')?.state).toBe('done');
    expect(pending.steps.find((step) => step.key === 'complete')?.state).toBe('current');

    const completed = buildRideProgress(ride({ status: 'closed', completedAt: '2026-12-21T10:21:00.000Z' }));
    expect(completed.steps.every((step) => step.state === 'done')).toBe(true);

    const cancelled = buildRideProgress(ride({ status: 'cancelled_by_customer', cancelledAt: '2026-12-21T10:05:00.000Z' }));
    expect(cancelled.exception).toBe(true);
  });

  it('builds server-fact timeline, share path and idempotency keys', () => {
    const timeline = buildTimelineForRide(
      ride({
        createdAt: '2026-12-21T10:00:00.000Z',
        assignedAt: '2026-12-21T10:01:00.000Z',
        startedAt: '2026-12-21T10:03:00.000Z',
        completedAt: '2026-12-21T10:20:00.000Z',
        ratedAt: '2026-12-21T10:21:00.000Z',
      }),
    );
    expect(timeline.map((entry) => entry.label)).toEqual([
      'Requested',
      'Driver assigned',
      'Ride started (OTP verified)',
      'Completed',
      'Rated',
    ]);
    expect(buildRideSharePath('abc.def/ghi')).toBe('/rides/track/abc.def%2Fghi');
    const key = newRideIdempotencyKey('rides-book');
    expect(key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(key.startsWith('rides-book-')).toBe(true);
    expect(newRideIdempotencyKey('bad prefix!')).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
  });

  it('maps serviceability/quote/booking errors to honest user messages', () => {
    expect(serviceabilityReasonMessage('PICKUP_OUTSIDE_ZONE')).toContain('Pickup is outside');
    expect(serviceabilityReasonMessage('DIFFERENT_ZONES')).toContain('different ride zones');
    expect(serviceabilityReasonMessage('MAX_ROAD_KM_EXCEEDED')).toContain('longer');
    expect(serviceabilityReasonMessage('UNKNOWN_CODE')).toContain('UNKNOWN_CODE');

    expect(rideErrorMessage({ status: 409, code: 'RIDE_QUOTE_EXPIRED' })).toContain('expired');
    expect(rideErrorMessage({ status: 409, code: 'RIDE_INVALID_TRANSITION', reasonCode: 'RIDE_ALREADY_RATED' })).toContain(
      'already been rated',
    );
    expect(rideErrorMessage({ status: 422, code: 'RIDE_PASS_NOT_ACTIVE', reasonCode: 'PASS_LIMIT_REACHED' })).toContain(
      'fee-waiver limit',
    );
    expect(rideErrorMessage({ status: 429, message: 'slow down' })).toContain('Too many requests');
    expect(rideErrorMessage({ status: 401 })).toContain('session expired');
    expect(rideErrorMessage({ status: 503 })).toContain('temporarily unavailable');
    expect(rideErrorMessage(null)).toContain('Cannot reach the rides service');
    expect(rideErrorMessage({ status: 400 })).toContain('Something went wrong');
    expect(quoteClassErrorMessage({ code: 'RIDE_RATE_CARD_NOT_CONFIGURED' }, 'CAB_SUV')).toContain('Cab SUV');
    expect(quoteClassErrorMessage({ code: 'RIDE_ROUTING_UNAVAILABLE' }, 'BIKE')).toContain('routing is unavailable');
  });
});
