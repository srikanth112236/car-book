import { test, expect, type Page } from '@playwright/test';
import { auditRidesPage, expectHonestRidesCopy, expectReducedMotion } from './helpers/rides-a11y';

test.use({ serviceWorkers: 'block' });

const PINS: Record<string, { pincode: string; city: string; state: string; lat: number; lng: number }> = {
  '500081': { pincode: '500081', city: 'Hyderabad', state: 'Telangana', lat: 17.4483, lng: 78.3915 },
  '560034': { pincode: '560034', city: 'Bengaluru', state: 'Karnataka', lat: 12.9352, lng: 77.6245 },
};

function fare(totalChargePaise: number, base: number, distance: number, tax: number) {
  return {
    baseFarePaise: base,
    distanceFarePaise: distance,
    timeFarePaise: 500,
    nightFarePaise: 0,
    waitingFarePaise: 0,
    pickupCompensationPaise: 0,
    extraStopFarePaise: 0,
    fareSubtotalPaise: totalChargePaise - tax,
    platformFeePaise: 300,
    platformFeeChargePaise: 300,
    taxPaise: tax,
    passThroughPaise: 0,
    totalChargePaise,
    currency: 'INR',
  };
}

function quoteFor(vehicleClass: string) {
  const total = vehicleClass === 'BIKE' ? 9750 : vehicleClass === 'AUTO' ? 14500 : 21000;
  const base = vehicleClass === 'BIKE' ? 3000 : vehicleClass === 'AUTO' ? 4500 : 7000;
  const distance = total - base - 500 - 300 - 450;
  return {
    quoteId: `rq_${vehicleClass}`,
    quoteToken: `signed.quote.${vehicleClass}.token`,
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    zoneId: 'zone_test',
    vehicleClass,
    distanceKm: 6.5,
    durationMin: 18,
    approximate: true,
    fare: fare(total, base, distance, 450),
    rateCardId: 'rc_test',
    rateCardVersion: 1,
    passApplied: false,
    allowedPaymentModes: ['online', 'company_qr', 'cash'],
    cancellationPolicy: {
      freeWindowMinutes: 3,
      customerFeeMatrix: { afterAssignBeforeArrivalPaise: 2000, arrivedPickupNoShowPaise: 5000 },
    },
    contractVersion: '2026-12-01',
  };
}

function baseRide(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_e2e_1',
    companyId: 'comp_demo_seed01',
    status: 'searching_driver',
    vehicleClass: 'AUTO',
    zoneId: 'zone_test',
    pickup: { lat: 17.4483, lng: 78.3915, pincode: '500081', addressLabel: '500081 · Hyderabad, Telangana (pincode centroid)' },
    drop: { lat: 12.9352, lng: 77.6245, pincode: '560034', addressLabel: '560034 · Bengaluru, Karnataka (pincode centroid)' },
    fare: fare(14500, 4500, 8750, 450),
    lockedFarePaise: 14500,
    paymentMode: 'online',
    paymentStatus: 'pending',
    distanceKm: 6.5,
    durationMin: 18,
    approximate: true,
    createdAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  };
}

const GUARDRAILS = {
  tipPromptPolicy: 'disabled',
  advanceTipPrompts: false,
  postBookingFeePrompts: false,
  midCheckoutPriceChanges: false,
  fareLockedAtStart: true,
  fareLockedAtEnd: true,
  showExactLockedFare: true,
  personalQrWarning: 'Pay only the exact locked fare shown in the app. Never pay a driver personal QR/UPI.',
  policyCopy: 'The fare shown is the exact locked fare. No advance tip prompts, no post-booking fee prompts and no mid-checkout price changes.',
};

function receiptFor(rideId: string, totalPaise: number) {
  return {
    receiptId: 'rcpt_e2e_1',
    kind: 'ride',
    rideId,
    issuedAt: '2026-12-21T10:30:00.000Z',
    rideStatus: 'completed',
    paymentStatus: 'paid',
    mode: 'online',
    currency: 'INR',
    totalChargePaise: totalPaise,
    amountPaidPaise: totalPaise,
    amountDuePaise: 0,
    lockedFarePaise: totalPaise,
    paidAt: '2026-12-21T10:30:00.000Z',
    paymentReference: 'pay_ref_1',
    provider: 'rides-dev-gateway',
    live: false,
    devMode: true,
    disclosure: 'Dev payment adapter (rides): no real money was charged.',
    tipPaise: 0,
    tipPrompted: false,
    personalQrWarning: GUARDRAILS.personalQrWarning,
    guardrails: GUARDRAILS,
    fareBreakdown: fare(totalPaise, 4500, totalPaise - 4500 - 500 - 300 - 450, 450),
  };
}

interface Scenario {
  ride?: Record<string, any> | null;
  payment?: Record<string, any> | null;
  receipt?: Record<string, any> | null;
  tracking?: Record<string, any> | null;
  createResponse?: Record<string, any>;
}

interface Captured {
  serviceability: Array<{ body: any; url: string }>;
  quote: Array<{ body: any; url: string; auth?: string }>;
  create: Array<{ body: any; key: string; auth?: string }>;
  cancel: Array<{ body: any; key: string }>;
  paymentOrder: Array<{ body: any; key: string }>;
  rate: Array<{ body: any; key: string }>;
  share: Array<{ body: any; key: string }>;
}

async function seedCustomerSession(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'wh-customer-identity',
      JSON.stringify({
        user: {
          _id: 'cust_1',
          name: 'Asha Rao',
          email: 'asha@example.com',
          phone: '9876543210',
          companyId: 'comp_demo_seed01',
        },
        companyId: 'comp_demo_seed01',
        phone: '9876543210',
        customerId: 'cust_1',
      }),
    );
    localStorage.setItem('wh-portal', '9876543210');
  });
}

async function mockRidesApi(page: Page, scenario: Scenario = {}) {
  const captured: Captured = {
    serviceability: [],
    quote: [],
    create: [],
    cancel: [],
    paymentOrder: [],
    rate: [],
    share: [],
  };
  let state: Scenario = { ...scenario };
  let cancelFailuresRemaining = 0;
  const set = (patch: Partial<Scenario>) => {
    state = { ...state, ...patch };
  };
  const setCancelFailures = (count: number) => {
    cancelFailuresRemaining = Math.max(0, Math.trunc(Number(count) || 0));
  };

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body = method === 'GET' ? {} : request.postDataJSON?.() ?? {};
    const corsOrigin = request.headers()['origin'];
    const corsHeaders: Record<string, string> = corsOrigin
      ? {
          'access-control-allow-origin': corsOrigin,
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
          'access-control-allow-headers':
            'authorization,content-type,idempotency-key,x-api-key,x-correlation-id,x-api-version',
          vary: 'Origin',
        }
      : {};
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: corsHeaders, body: '' });
    const fulfill = async (payload: any, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(payload ?? {}),
      });

    if (path.endsWith('/auth/refresh')) return fulfill({ accessToken: 'mock-customer-token' });

    if (path.endsWith('/public/track')) {
      return fulfill({
        success: true,
        customer: {
          _id: 'cust_1',
          name: 'Asha Rao',
          phone: '9876543210',
          customerNumber: 'CUST-1',
          companyId: 'comp_demo_seed01',
        },
        bookings: [],
        invoices: [],
        rewards: { balance: 0, recent: [] },
        referrals: { code: 'WH1', rewarded: 0, pending: 0 },
      });
    }

    if (path.endsWith('/portal/notifications') && method === 'GET') return fulfill([]);

    if (path.includes('/public/marketplace/pincodes') && !path.includes('/geo/')) {
      const q = url.searchParams.get('q') || '';
      const match = Object.values(PINS).find(
        (pin) => pin.pincode.startsWith(q) || pin.city.toLowerCase().includes(q.toLowerCase()),
      );
      return fulfill({
        rows: match
          ? [
              {
                pincode: match.pincode,
                city: match.city,
                state: match.state,
                district: match.city,
                placeType: 'urban',
                places: [`${match.city} GPO`],
                hint: `${match.city}, ${match.state} · Urban`,
              },
            ]
          : [],
        total: match ? 1 : 0,
      });
    }

    if (path.includes('/public/marketplace/geo/pincodes/near')) {
      return fulfill({ items: [] });
    }

    if (path.includes('/public/marketplace/geo/pincodes/')) {
      const pin = decodeURIComponent(path.split('/').pop() || '');
      const record = PINS[pin];
      if (!record) return fulfill({ message: 'Unknown pincode' }, 400);
      return fulfill({
        pincode: record.pincode,
        lat: record.lat,
        lng: record.lng,
        accuracyKm: 1,
        precision: 'post-office',
        source: 'indiapin-indi-post',
      });
    }

    if (path.endsWith('/public/rides/serviceability')) {
      captured.serviceability.push({ body, url: url.toString() });
      return fulfill({
        serviceable: true,
        zoneId: 'zone_test',
        distanceKm: 6.5,
        durationMin: 18,
        distanceSource: 'haversine_approx',
        approximate: true,
        currency: 'INR',
        enabledVehicleClasses: ['BIKE', 'AUTO', 'CAB_MINI'],
      });
    }

    if (path.endsWith('/public/rides/quote')) {
      captured.quote.push({ body, url: url.toString(), auth: request.headers().authorization });
      return fulfill(quoteFor(body.vehicleClass));
    }

    if (path.endsWith('/portal/rides') && method === 'GET') {
      return fulfill(state.ride ? [state.ride] : []);
    }

    if (path.endsWith('/portal/rides') && method === 'POST') {
      captured.create.push({
        body,
        key: request.headers()['idempotency-key'] || '',
        auth: request.headers().authorization,
      });
      const created = state.createResponse || {
        ...baseRide({ rideId: 'rd_e2e_1', status: 'searching_driver' }),
        pickupOtp: '4821',
      };
      set({ ride: { ...created } });
      return fulfill(created, 201);
    }

    const portalRide = path.match(/\/portal\/rides\/([^/]+)(\/.*)?$/);
    if (portalRide) {
      const rideId = decodeURIComponent(portalRide[1]);
      const sub = portalRide[2] || '';
      if (method === 'GET' && sub === '') {
        return state.ride ? fulfill({ ...state.ride, rideId }) : fulfill({ message: 'Ride not found', code: 'RIDE_NOT_FOUND' }, 404);
      }
      if (method === 'GET' && sub === '/payment') {
        return state.payment
          ? fulfill({ ...state.payment, rideId })
          : fulfill({ rideId, status: 'pending', amountDuePaise: 14500, amountPaidPaise: 0 });
      }
      if (method === 'GET' && sub === '/receipt') {
        return state.receipt ? fulfill(state.receipt) : fulfill({ message: 'Receipt unavailable' }, 404);
      }
      if (method === 'POST' && sub === '/payment/order') {
        captured.paymentOrder.push({ body, key: request.headers()['idempotency-key'] || '' });
        return fulfill(
          {
            paymentId: 'pay_e2e_1',
            intentId: 'pi_e2e_1',
            rideId,
            provider: 'rides-dev-gateway',
            providerOrderId: 'dev_order_e2e_1',
            amountPaise: 14500,
            currency: 'INR',
            status: 'pending',
            paymentStage: 'end_of_ride',
            live: false,
            devMode: true,
            disclosure:
              'Dev payment adapter (rides): simulated order only. No real money was charged and no live gateway is connected.',
          },
          201,
        );
      }
      if (method === 'POST' && sub === '/cancel') {
        captured.cancel.push({ body, key: request.headers()['idempotency-key'] || '' });
        if (cancelFailuresRemaining > 0) {
          cancelFailuresRemaining -= 1;
          return route.abort('failed');
        }
        const cancelled = baseRide({
          ...(state.ride || {}),
          rideId,
          status: 'cancelled_by_customer',
          cancelledAt: '2026-12-21T10:05:00.000Z',
        });
        set({ ride: cancelled });
        return fulfill({
          ride: cancelled,
          cancelledBy: 'customer',
          feePaise: 2000,
          refundDuePaise: 0,
          policySnapshot: { freeWindowMinutes: 3 },
        });
      }
      if (method === 'POST' && sub === '/share-link') {
        captured.share.push({ body, key: request.headers()['idempotency-key'] || '' });
        return fulfill(
          {
            url: 'https://app.example.test/rides/track/tok.en',
            token: 'tok.en',
            expiresAt: '2026-12-21T14:00:00.000Z',
          },
          201,
        );
      }
      if (method === 'POST' && sub === '/rate') {
        captured.rate.push({ body, key: request.headers()['idempotency-key'] || '' });
        if (state.ride) {
          set({
            ride: {
              ...state.ride,
              rating: Number(body.rating),
              ratedAt: '2026-12-21T10:31:00.000Z',
              ratingComment: body.comment,
              ratingTags: body.tags,
            },
          });
        }
        return fulfill({ ok: true, rideId, status: 'rated', message: 'Rating submitted' }, 201);
      }
    }

    if (path.includes('/public/rides/track/') && path.endsWith('/stream')) {
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: corsHeaders,
        body: `event: realtime:ready\ndata: ${JSON.stringify({ rideId: 'rd_share_1', fromSeq: 0 })}\n\n`,
      });
    }
    if (path.includes('/public/rides/track/') && path.endsWith('/events')) {
      return fulfill({ events: [], nextSeq: 0, hasMore: false });
    }
    if (path.includes('/public/rides/track/')) {
      return state.tracking
        ? fulfill(state.tracking)
        : fulfill({ message: 'Tracking token invalid or expired', code: 'RIDE_TRACKING_TOKEN_INVALID' }, 400);
    }

    return fulfill({});
  });

  return { captured, set, setCancelFailures, getState: () => state };
}

test.describe('customer web/PWA ride flow (Phase 7.1)', () => {
  test('search -> upfront category cards -> confirm -> searching waves/OTP -> driver snapshot -> cancel', async ({ page }) => {
    await seedCustomerSession(page);
    const api = await mockRidesApi(page);
    await page.goto('/customer/rides', { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('customer-ride-book-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Book a local ride' })).toBeVisible();
    await expect(page.getByTestId('ride-recent-empty')).toBeVisible();

    // Real pincode suggestions + centroid coordinate resolution.
    await page.getByTestId('ride-pickup-search').fill('500081');
    await expect(page.getByTestId('ride-pickup-suggestion-500081')).toBeVisible();
    await expect(page.getByTestId('ride-pickup-suggestion-500081')).toContainText('Approx. centroid');
    await page.getByTestId('ride-pickup-suggestion-500081').click();
    await expect(page.getByTestId('ride-pickup-selected')).toContainText('500081');
    await expect(page.getByTestId('ride-pickup-selected')).toContainText('approximate area, not an exact address');

    await page.getByTestId('ride-drop-search').fill('560034');
    await expect(page.getByTestId('ride-drop-suggestion-560034')).toBeVisible();
    await page.getByTestId('ride-drop-suggestion-560034').click();
    await expect(page.getByTestId('ride-drop-selected')).toContainText('560034');

    await page.getByTestId('ride-search-submit').click();
    await expect(page.getByTestId('ride-serviceability-summary')).toBeVisible();
    await expect(page.getByTestId('ride-serviceability-summary')).toContainText('Approximate road distance & ETA');
    await expect(page.getByTestId('ride-serviceability-summary')).toContainText('Distance source: haversine_approx');

    await expect.poll(() => api.captured.quote.length).toBe(3);
    const quoteBodies = api.captured.quote.map((call) => call.body.vehicleClass).sort();
    expect(quoteBodies).toEqual(['AUTO', 'BIKE', 'CAB_MINI']);
    expect(api.captured.quote[0].url).toContain('companyId=comp_demo_seed01');
    expect(api.captured.quote[0].auth).toBe('Bearer mock-customer-token');
    expect(api.captured.serviceability[0].body.pickup).toMatchObject({
      pincode: '500081',
      lat: 17.4483,
      lng: 78.3915,
    });

    await expect(page.getByTestId('ride-category-BIKE')).toContainText('97.50');
    await expect(page.getByTestId('ride-category-AUTO')).toContainText('145.00');
    await expect(page.getByTestId('ride-category-CAB_MINI')).toContainText('210.00');
    await expect(page.getByTestId('ride-category-AUTO')).toContainText('Approx. ETA ~18 min (approximate route estimate)');
    await expect(page.getByTestId('ride-category-AUTO')).toContainText('Approximate route');

    // Choose category + payment preference, add a note and confirm.
    await page.getByTestId('ride-category-AUTO').click();
    await expect(page.getByTestId('ride-category-AUTO')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('ride-quote-panel')).toContainText('145.00');
    await page.getByTestId('ride-payment-mode-cash').click();
    await expect(page.getByTestId('ride-payment-mode-cash')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('ride-payment-mode-online').click();
    await expect(page.getByTestId('ride-payment-mode-online')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('ride-pickup-note').fill('Gate 2');
    await page.getByTestId('ride-confirm-submit').click();

    await expect.poll(() => api.captured.create.length).toBe(1);
    const createCall = api.captured.create[0];
    expect(createCall.key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(createCall.auth).toBe('Bearer mock-customer-token');
    expect(createCall.body).toEqual({
      quoteToken: 'signed.quote.AUTO.token',
      paymentMode: 'online',
      pickupNote: 'Gate 2',
    });

    // Searching/waves state with transient OTP and no fake driver data.
    await expect(page).toHaveURL(/\/customer\/rides\/rd_e2e_1$/);
    await expect(page.getByTestId('ride-searching-waves')).toBeVisible();
    await expect(page.getByTestId('ride-pickup-otp-value')).toHaveText('4821');
    await expect(page.getByTestId('ride-driver-unavailable')).toContainText('No driver assigned yet');
    await expect(page.getByTestId('ride-eta-label')).toContainText('ETA pending');
    await expect(page.locator('body')).not.toContainText('Ravi Kumar');

    // Server later confirms driver at pickup; OTP remains from the create response.
    api.set({
      ride: baseRide({
        rideId: 'rd_e2e_1',
        status: 'arrived_pickup',
        assignedAt: '2026-12-21T10:01:00.000Z',
        arrivedPickupAt: '2026-12-21T10:04:00.000Z',
        driver: {
          riderId: 'rider_1',
          displayName: 'Ravi Kumar',
          vehicleClass: 'AUTO',
          vehicleNumber: 'TS09AB1234',
          vehicleModel: 'Bajaj RE',
          rating: 4.8,
        },
      }),
    });
    await page.getByTestId('ride-detail-refresh').click();
    await expect(page.getByTestId('ride-driver-card')).toContainText('Ravi Kumar');
    await expect(page.getByTestId('ride-driver-card')).toContainText('TS09AB1234');
    await expect(page.getByTestId('ride-driver-card')).toContainText('4.8 rating');
    await expect(page.getByTestId('ride-pickup-otp-value')).toHaveText('4821');
    await expect(page.getByTestId('ride-status')).toHaveAttribute('data-status', 'arrived_pickup');

    // Cancel with reason: exact server fee snapshot, no client-side fee math.
    await page.getByTestId('ride-cancel-open').click();
    await page.getByTestId('ride-cancel-reason-driver_too_far').check();
    await page.getByTestId('ride-cancel-note').fill('Driver was far away');
    await page.getByTestId('ride-cancel-submit').click();
    await expect.poll(() => api.captured.cancel.length).toBe(1);
    expect(api.captured.cancel[0].key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(api.captured.cancel[0].body).toEqual({
      reasonCode: 'driver_too_far',
      note: 'Driver was far away',
    });
    await expect(page.getByTestId('ride-cancel-result')).toContainText('20.00');
    await expect(page.getByTestId('ride-status')).toHaveAttribute('data-status', 'cancelled_by_customer');
    await expect(page.getByTestId('ride-cancel-section')).toHaveCount(0);
  });

  test('payment choice/pay -> dev order stays pending -> paid status -> rating -> receipt', async ({ page }) => {
    await seedCustomerSession(page);
    const api = await mockRidesApi(page, {
      ride: baseRide({ rideId: 'rd_pay_1', status: 'payment_pending', paymentMode: 'online' }),
      payment: {
        rideId: 'rd_pay_1',
        mode: 'online',
        status: 'pending',
        amountDuePaise: 14500,
        amountPaidPaise: 0,
        lockedFarePaise: 14500,
        personalQrWarning: GUARDRAILS.personalQrWarning,
        guardrails: GUARDRAILS,
        paymentModeAvailability: [
          { mode: 'online', available: true, label: 'Pay online in app' },
          { mode: 'company_qr', available: false, reasonCode: 'UPI_QR_PROVIDER_NOT_CONFIGURED', label: 'Scan company UPI QR' },
          { mode: 'cash', available: false, reasonCode: 'CASH_MODE_DISABLED', label: 'Pay cash to driver' },
        ],
      },
      receipt: receiptFor('rd_pay_1', 14500),
    });

    await page.goto('/customer/rides/rd_pay_1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('customer-ride-detail-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ride-payment-card')).toBeVisible();
    await expect(page.getByTestId('ride-payment-card')).toContainText('145.00');
    await expect(page.getByTestId('ride-personal-qr-warning')).toContainText('Never pay a driver personal QR');
    await expect(page.getByTestId('ride-payment-mode-status-online')).toHaveAttribute('data-available', 'true');
    await expect(page.getByTestId('ride-payment-mode-status-cash')).toContainText('Cash mode is disabled');
    await expect(page.getByTestId('ride-rating-section')).toHaveCount(0);

    await page.getByTestId('ride-pay-online').click();
    await expect.poll(() => api.captured.paymentOrder.length).toBe(1);
    expect(api.captured.paymentOrder[0].key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(api.captured.paymentOrder[0].body).toEqual({ mode: 'online' });
    await expect(page.getByTestId('ride-payment-order')).toContainText('Dev adapter — no real charge');
    await expect(page.getByTestId('ride-payment-order-note')).toContainText('No real money was charged');
    await expect(page.getByTestId('ride-payment-status')).toContainText('Payment pending');
    await expect(page.getByTestId('ride-paid-note')).toHaveCount(0);

    // Verified webhook later records payment + completion; refresh shows paid + rating + receipt.
    api.set({
      ride: baseRide({
        rideId: 'rd_pay_1',
        status: 'completed',
        paymentStatus: 'paid',
        completedAt: '2026-12-21T10:30:00.000Z',
      }),
      payment: {
        rideId: 'rd_pay_1',
        mode: 'online',
        status: 'paid',
        amountDuePaise: 14500,
        amountPaidPaise: 14500,
        lockedFarePaise: 14500,
        paidAt: '2026-12-21T10:30:00.000Z',
        paymentReference: 'pay_ref_1',
        personalQrWarning: GUARDRAILS.personalQrWarning,
        guardrails: GUARDRAILS,
        paymentModeAvailability: [
          { mode: 'online', available: true, label: 'Pay online in app' },
          { mode: 'company_qr', available: false, reasonCode: 'UPI_QR_PROVIDER_NOT_CONFIGURED', label: 'Scan company UPI QR' },
          { mode: 'cash', available: false, reasonCode: 'CASH_MODE_DISABLED', label: 'Pay cash to driver' },
        ],
      },
    });
    await page.getByTestId('ride-detail-refresh').click();
    await expect(page.getByTestId('ride-payment-status')).toContainText('Paid');
    await expect(page.getByTestId('ride-paid-note')).toContainText('verified payment facts');
    await expect(page.getByTestId('ride-rating-section')).toBeVisible();
    await expect(page.getByTestId('ride-receipt-card')).toBeVisible();
    await expect(page.getByTestId('ride-receipt-card')).toContainText('rcpt_e2e_1');
    await expect(page.getByTestId('ride-receipt-card')).toContainText('145.00');
    await expect(page.getByTestId('ride-receipt-card')).toContainText('Tip recorded:');

    await page.getByTestId('ride-rating-star-5').click();
    await page.getByTestId('ride-rating-tag-safe_driving').click();
    await page.getByTestId('ride-rating-comment').fill('Smooth and safe ride');
    await page.getByTestId('ride-rating-submit').click();
    await expect.poll(() => api.captured.rate.length).toBe(1);
    expect(api.captured.rate[0].key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(api.captured.rate[0].body).toEqual({
      rating: 5,
      comment: 'Smooth and safe ride',
      tags: ['safe_driving'],
    });
    await expect(page.getByTestId('ride-rating-section')).toContainText('Your rating');
    await expect(page.getByTestId('ride-rating-section')).toContainText('5/5');
    await expect(page.getByTestId('ride-rating-section')).toContainText('Smooth and safe ride');
  });

  test('offline cancellation is queued and replays with the same idempotency key on reconnect', async ({
    page,
  }) => {
    await seedCustomerSession(page);
    const api = await mockRidesApi(page, {
      ride: baseRide({
        rideId: 'rd_cancel_offline_1',
        status: 'en_route_pickup',
        assignedAt: '2026-12-21T10:01:00.000Z',
      }),
      payment: null,
      receipt: null,
    });
    api.setCancelFailures(1);
    await page.goto('/customer/rides/rd_cancel_offline_1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('customer-ride-detail-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ride-status')).toHaveAttribute('data-status', 'en_route_pickup');

    await page.getByTestId('ride-cancel-open').click();
    await page.getByTestId('ride-cancel-reason-changed_plan').check();
    await page.getByTestId('ride-cancel-submit').click();

    await expect(page.getByTestId('ride-detail-notice')).toContainText('Cancellation saved offline');
    await expect(page.getByTestId('rides-offline-banner')).toHaveAttribute('data-pending', '1');
    // No local status change or fabricated fee until the server confirms.
    await expect(page.getByTestId('ride-status')).toHaveAttribute('data-status', 'en_route_pickup');
    await expect(page.getByTestId('ride-cancel-result')).toHaveCount(0);
    expect(api.captured.cancel).toHaveLength(1);
    const queuedKey = api.captured.cancel[0].key;
    expect(queuedKey).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(api.captured.cancel[0].body).toEqual({ reasonCode: 'changed_plan' });

    await page.getByTestId('rides-offline-sync').click();
    await expect(page.getByTestId('ride-status')).toHaveAttribute(
      'data-status',
      'cancelled_by_customer',
    );
    await expect(page.getByTestId('ride-cancel-section')).toHaveCount(0);
    await expect(page.getByTestId('rides-offline-banner')).toHaveCount(0);
    expect(api.captured.cancel).toHaveLength(2);
    expect(api.captured.cancel[1].key).toBe(queuedKey);
    expect(api.captured.cancel[1].body).toEqual({ reasonCode: 'changed_plan' });
  });

  test('share live trip link -> public no-app tracking page stays privacy-safe and honest', async ({ page }) => {
    await seedCustomerSession(page);
    const ride = baseRide({
      rideId: 'rd_share_1',
      status: 'in_progress',
      paymentMode: 'online',
      etaMin: 6,
      approximate: true,
      startedAt: '2026-12-21T10:03:00.000Z',
      driver: {
        riderId: 'rider_1',
        displayName: 'Ravi Kumar',
        vehicleClass: 'AUTO',
        vehicleNumber: 'TS09AB1234',
        vehicleModel: 'Bajaj RE',
        rating: 4.8,
      },
    });
    const api = await mockRidesApi(page, {
      ride,
      payment: null,
      tracking: {
        rideId: 'rd_share_1',
        status: 'in_progress',
        etaMin: 6,
        approximate: true,
        driver: ride.driver,
        pickup: ride.pickup,
        drop: ride.drop,
        timeline: [
          { status: 'searching_driver', at: '2026-12-21T10:00:00.000Z', actor: { type: 'customer' } },
          { status: 'in_progress', at: '2026-12-21T10:03:00.000Z', actor: { type: 'rider' } },
        ],
      },
    });

    await page.goto('/customer/rides/rd_share_1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('customer-ride-detail-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ride-pickup-otp-card')).toHaveCount(0);
    await expect(page.getByTestId('ride-eta-label')).toContainText('Approx. ETA ~6 min (approximate estimate)');
    await expect(page.getByTestId('ride-tracking-map')).toBeVisible();

    await page.getByTestId('ride-share-link').click();
    await expect.poll(() => api.captured.share.length).toBe(1);
    expect(api.captured.share[0].key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(api.captured.share[0].body).toEqual({});
    await expect(page.getByTestId('ride-share-url')).toHaveValue('https://app.example.test/rides/track/tok.en');
    await expect(page.getByTestId('ride-share-open')).toHaveAttribute('href', '/rides/track/tok.en');

    // Shared recipient: fresh browser context with no customer session, no app,
    // only the ride-scoped token.
    const recipientContext = await page.context().browser()!.newContext();
    const recipient = await recipientContext.newPage();
    await mockRidesApi(recipient, { tracking: api.getState().tracking });
    await recipient.goto('/rides/track/tok.en', { waitUntil: 'domcontentloaded' });
    await expect(recipient.getByTestId('ride-public-tracking-page')).toBeVisible({ timeout: 20_000 });
    await expect(recipient.getByTestId('ride-public-status')).toHaveAttribute('data-status', 'in_progress');
    await expect(recipient.getByTestId('ride-public-status')).toContainText('On trip');
    await expect(recipient.getByTestId('ride-public-eta')).toContainText('Approx. ETA ~6 min (approximate estimate)');
    await expect(recipient.getByTestId('ride-public-driver')).toContainText('Ravi Kumar');
    await expect(recipient.getByTestId('ride-public-driver')).toContainText('TS09AB1234');
    await expect(recipient.getByTestId('ride-public-map')).toBeVisible();
    await expect(recipient.getByTestId('ride-public-timeline')).toContainText('On trip');
    await expect(recipient.getByTestId('ride-public-timeline')).toContainText('Finding a driver');

    const bodyText = await recipient.locator('body').innerText();
    expect(bodyText).not.toContain('145.00');
    expect(bodyText).not.toContain('4821');
    expect(bodyText).not.toContain('Personal QR');
    expect(bodyText).not.toContain('Safe driving');
    await expect(recipient.getByTestId('ride-pay-online')).toHaveCount(0);
    await recipient.close();
    await recipientContext.close();
  });

  test('P7.5 booking desk: mocked clock expires quote; landmarks, touch targets and copy audit at mobile/tablet/desktop', async ({
    page,
  }) => {
    await seedCustomerSession(page);
    await mockRidesApi(page);
    await page.clock.install();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/customer/rides', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('customer-ride-book-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Book a local ride' })).toBeVisible();
    await auditRidesPage(page, 'customer booking desk (mobile)');
    await expectHonestRidesCopy(page, 'customer booking desk');

    await page.getByTestId('ride-pickup-search').fill('500081');
    await expect(page.getByTestId('ride-pickup-suggestion-500081')).toBeVisible();
    await page.getByTestId('ride-pickup-suggestion-500081').click();
    await page.getByTestId('ride-drop-search').fill('560034');
    await expect(page.getByTestId('ride-drop-suggestion-560034')).toBeVisible();
    await page.getByTestId('ride-drop-suggestion-560034').click();
    await page.getByTestId('ride-search-submit').click();
    await expect(page.getByTestId('ride-category-AUTO')).toBeVisible();
    await page.getByTestId('ride-category-AUTO').click();
    await expect(page.getByTestId('ride-quote-panel')).toBeVisible();
    await expect(page.getByTestId('ride-confirm-submit')).toBeEnabled();
    await auditRidesPage(page, 'customer booking desk quote (mobile)');

    await page.setViewportSize({ width: 768, height: 1024 });
    await auditRidesPage(page, 'customer booking desk (tablet)');
    await page.setViewportSize({ width: 1440, height: 900 });
    await auditRidesPage(page, 'customer booking desk (desktop)');

    // The mocked browser clock passes the 5 minute quote lock window.
    await page.clock.fastForward(5 * 60_000 + 3_000);
    await page.clock.runFor(1_000);
    await expect(page.getByTestId('ride-quote-expired')).toBeVisible();
    await expect(page.getByTestId('ride-quote-panel').getByRole('alert')).toContainText(
      'past its lock window',
    );
    await expect(page.getByTestId('ride-confirm-submit')).toBeDisabled();
    await auditRidesPage(page, 'customer booking desk expired quote');
  });

  test('P7.5 ride detail: single main/h1, cancel form focus management, mocked offline network banner and reduced motion', async ({
    page,
  }) => {
    await seedCustomerSession(page);
    const api = await mockRidesApi(page, {
      ride: baseRide({
        rideId: 'rd_a11y_1',
        status: 'en_route_pickup',
        assignedAt: '2026-12-21T10:01:00.000Z',
        driver: {
          riderId: 'rider_1',
          displayName: 'Ravi Kumar',
          vehicleClass: 'AUTO',
          vehicleNumber: 'TS09AB1234',
          vehicleModel: 'Bajaj RE',
          rating: 4.8,
        },
      }),
      payment: null,
      receipt: null,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/customer/rides/rd_a11y_1', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('customer-ride-detail-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ride-status')).toHaveAttribute('data-status', 'en_route_pickup');
    await expect(page.locator('main')).toHaveCount(1);
    await auditRidesPage(page, 'customer ride detail (mobile)');
    await expectHonestRidesCopy(page, 'customer ride detail');
    expect(await page.locator('main .animate-pulse, main .animate-ping').count()).toBeGreaterThan(0);
    await expectReducedMotion(page, 'customer ride detail');

    await page.setViewportSize({ width: 1440, height: 900 });
    await auditRidesPage(page, 'customer ride detail (desktop)');

    // Mocked network offline -> last verified snapshot stays, banner is announced.
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByTestId('ride-offline-banner')).toBeVisible();
    await expect(page.getByTestId('ride-offline-banner')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('ride-status')).toHaveAttribute('data-status', 'en_route_pickup');
    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('ride-offline-banner')).toHaveCount(0);

    // Cancel form focuses the first reason and restores focus to the trigger on close.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('ride-cancel-open').click();
    await expect(page.getByTestId('ride-cancel-reason-changed_plan')).toBeFocused();
    await expect(page.getByTestId('ride-cancel-section')).toContainText('computed by the server');
    await page.getByTestId('ride-cancel-close').click();
    await expect(page.getByTestId('ride-cancel-open')).toBeFocused();
    expect(api.getState().ride?.rideId).toBe('rd_a11y_1');
  });

  test('P7.5 public shared tracking: single main/h1, responsive touch audit, reduced-motion-safe loading and honest error state', async ({
    page,
  }) => {
    const ride = baseRide({ rideId: 'rd_share_a11y', status: 'searching_driver' });
    const api = await mockRidesApi(page, {
      ride: null,
      payment: null,
      receipt: null,
      tracking: {
        rideId: 'rd_share_a11y',
        status: 'searching_driver',
        etaMin: null,
        approximate: true,
        pickup: ride.pickup,
        drop: ride.drop,
        timeline: [
          { status: 'searching_driver', at: '2026-12-21T10:00:00.000Z', actor: { type: 'customer' } },
        ],
      },
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/rides/track/tok.a11y', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('ride-public-tracking-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ride-public-status')).toHaveAttribute('data-status', 'searching_driver');
    await expect(page.locator('main')).toHaveCount(1);
    await auditRidesPage(page, 'public ride tracking (mobile)');
    await expectHonestRidesCopy(page, 'public ride tracking');
    await expectReducedMotion(page, 'public ride tracking');

    await page.setViewportSize({ width: 768, height: 1024 });
    await auditRidesPage(page, 'public ride tracking (tablet)');
    await page.setViewportSize({ width: 1440, height: 900 });
    await auditRidesPage(page, 'public ride tracking (desktop)');

    // Expired/invalid link: honest error state, no fabricated status or driver.
    api.set({ tracking: null });
    await page.goto('/rides/track/tok.expired', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('ride-public-tracking-error')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ride-public-tracking-error')).toContainText(
      'No ride status, driver or location is fabricated',
    );
    await expect(page.locator('main')).toHaveCount(1);
    await auditRidesPage(page, 'public ride tracking error (desktop)');
  });
});
