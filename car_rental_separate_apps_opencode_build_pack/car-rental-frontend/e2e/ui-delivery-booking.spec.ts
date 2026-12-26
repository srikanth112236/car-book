import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const DEV_DISCLOSURE =
  'Dev payment adapter (no-op): no real money was charged and no live payment gateway is connected.';

const SERVICEABLE = {
  serviceable: true,
  distanceKm: 6.5,
  durationMin: 18,
  approximate: true,
  distanceSource: 'haversine-dev',
  eligibleVehicleClasses: ['2W', '3W'],
  prohibitedCheck: { allowed: true, flags: [] },
  pickupZoneId: 'zone_blr',
  dropZoneId: 'zone_blr',
  addressConfidence: 0.85,
  etaMinMinutes: 18,
  etaMaxMinutes: 22,
};

function quoteFor(vehicleClass: string) {
  const is3W = vehicleClass === '3W';
  const subtotal = is3W ? 162 : 118;
  const tax = is3W ? 29.16 : 21.24;
  const total = is3W ? 191.16 : 139.24;
  return {
    quoteId: is3W ? 'dq_e2e_3w' : 'dq_e2e_2w',
    quoteToken: is3W ? 'signed.quote.token.3w' : 'signed.quote.token.2w',
    expiresAt: '2026-12-19T10:05:00.000Z',
    vehicleClass,
    distanceKm: 6.5,
    durationMin: 18,
    approximate: true,
    distanceSource: 'haversine-dev',
    lineItems: [
      { code: 'base_fare', label: 'Base fare', amount: is3W ? 45 : 30 },
      { code: 'distance', label: `Road distance (6.50 km × ₹${is3W ? 17 : 12}/km)`, amount: is3W ? 110.5 : 78 },
      { code: 'weight_slab', label: 'Weight slab (up to 2 kg)', amount: is3W ? 6.5 : 10 },
      { code: 'gst', label: 'GST (18%)', amount: tax },
    ],
    subtotal,
    taxPct: 18,
    tax,
    total,
    cancellationSchedule: [
      { stage: 'before_assign', feeType: 'none' },
      { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
      { stage: 'after_pickup', feeType: 'not_allowed' },
    ],
    insurance: {
      active: false,
      disclosure: 'Insurance not yet active — declared value is recorded for disclosure only (D8 pending).',
      declaredValue: 2500,
    },
    capacityFitConfirmed: true,
  };
}

const BOOKING = {
  jobId: 'job_e2e_001',
  jobNumber: 'DEL-20261219-E2E001',
  status: 'booked',
  quoteId: 'dq_e2e_2w',
  total: 139.24,
  paymentStatus: 'pending',
  pickupOtpRequired: true,
  dropOtpRequired: true,
  trackingToken: 'trk.payload.signature',
  trackingUrl: 'https://track.example.test/delivery/track/trk.payload.signature',
  createdAt: '2026-12-19T10:00:00.000Z',
  paymentDisclosure: DEV_DISCLOSURE,
  payment: {
    intentId: 'pi_e2e_001',
    provider: 'dev-payment',
    providerOrderId: 'dev_order_e2e_001',
    amount: 139.24,
    amountPaise: 13924,
    currency: 'INR',
    mode: 'prepaid',
    status: 'pending',
    devMode: true,
    live: false,
    disclosure: DEV_DISCLOSURE,
  },
};

type ApiResult = { status: number; body: any } | any;

interface MockOptions {
  serviceability?: (body: any, callIndex: number) => ApiResult | Promise<ApiResult>;
  quote?: (body: any, callIndex: number) => ApiResult | Promise<ApiResult>;
  book?: (body: any, key: string, callIndex: number) => ApiResult | Promise<ApiResult>;
  lookup?: (body: any, callIndex: number) => ApiResult | Promise<ApiResult>;
  unauthenticated?: boolean;
}

async function mockDeliveryApi(page: Page, options: MockOptions = {}) {
  const captured = {
    serviceability: [] as Array<{ body: any; url: string }>,
    quote: [] as Array<{ body: any; url: string }>,
    book: [] as Array<{ body: any; key: string; url: string }>,
    lookup: [] as Array<{ body: any; url: string }>,
  };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const body = request.postDataJSON?.() ?? {};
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
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: corsHeaders, body: '' });
    }
    const fulfill = async (result: ApiResult) => {
      const status = typeof result?.status === 'number' ? result.status : 200;
      const payload = typeof result?.status === 'number' ? result.body : result;
      await route.fulfill({
        status,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify(payload ?? {}),
      });
    };
    if (path.endsWith('/auth/refresh')) {
      return fulfill(
        options.unauthenticated
          ? { status: 401, body: { message: 'No active customer session' } }
          : { accessToken: 'mock-customer-token' },
      );
    }
    if (path.endsWith('/portal/marketplace/delivery/me')) {
      return fulfill(
        options.unauthenticated
          ? { status: 401, body: { message: 'Sign in to your customer account to continue' } }
          : {
              customerId: 'cust_mock_1',
              name: 'Asha Rao',
              email: 'asha@example.com',
              phone: '9876543210',
              companyId: 'comp_demo_seed01',
            },
      );
    }
    if (path.endsWith('/public/marketplace/delivery/serviceability')) {
      captured.serviceability.push({ body, url: url.toString() });
      const result = options.serviceability
        ? await options.serviceability(body, captured.serviceability.length)
        : SERVICEABLE;
      return fulfill(result);
    }
    if (path.endsWith('/public/marketplace/delivery/quote')) {
      captured.quote.push({ body, url: url.toString() });
      const result = options.quote ? await options.quote(body, captured.quote.length) : quoteFor(body.vehicleClass);
      return fulfill(result);
    }
    if (path.endsWith('/portal/marketplace/delivery/book')) {
      const key = request.headers()['idempotency-key'] ?? '';
      captured.book.push({ body, key, url: url.toString() });
      const result = options.book ? await options.book(body, key, captured.book.length) : { status: 201, body: BOOKING };
      return fulfill(result);
    }
    if (path.endsWith('/public/marketplace/delivery/bookings/lookup')) {
      captured.lookup.push({ body, url: url.toString() });
      const result = options.lookup ? await options.lookup(body, captured.lookup.length) : BOOKING;
      return fulfill(result);
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: corsHeaders,
      body: '{}',
    });
  });
  return captured;
}

async function fillParcelForm(page: Page) {
  await page.getByLabel('Pickup pincode').fill('560001');
  await page.getByLabel('Drop pincode').fill('560034');
  await page.getByLabel('Pickup locality / area').fill('MG Road');
  await page.getByLabel('Drop locality / area').fill('Koramangala');
  await page.getByRole('group', { name: 'Parcel type' }).getByRole('button', { name: 'Small parcel' }).click();
  await page.getByLabel('Weight (kg)').fill('2');
  await page.getByLabel('Length (cm)').fill('20');
  await page.getByLabel('Width (cm)').fill('15');
  await page.getByLabel('Height (cm)').fill('10');
  await page.getByLabel('Declared value').fill('2500');
  await page.getByLabel('Parcel description').fill('Books');
  await page.getByLabel(/I confirm this parcel is not prohibited/).check();
}

async function fillContactForm(page: Page) {
  await page.getByLabel('Contact name').fill('Asha Rao');
  await page.getByLabel('Contact phone').fill('9876543210');
  await page.getByLabel('Email (optional)').fill('asha@example.com');
  await page.getByLabel('Notes for the rider').fill('Ring the bell at gate B');
  await page.getByLabel(/I accept the terms and the cancellation policy/).check();
}

async function reachQuote(page: Page) {
  await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible();
  await fillParcelForm(page);
  await page.getByTestId('delivery-check-submit').click();
  await expect(page.getByTestId('delivery-quote')).toBeVisible();
  await expect(page.getByTestId('delivery-quote-total')).toContainText('139.24');
}

test.describe('delivery customer UI (Chunk 2.9)', () => {
  test('happy path: serviceability → vehicle cards → itemised quote → confirm → tracking link + status lookup', async ({ page }) => {
    const captured = await mockDeliveryApi(page);
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible();
    await expect(page.getByText(/Dev\/staging payments use a no-op adapter/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pickup, drop & parcel details' })).toBeVisible();

    await fillParcelForm(page);
    await page.getByTestId('delivery-check-submit').click();

    // Serviceability request body mirrors the form (prepaid/no slot when "Send now").
    await expect.poll(() => captured.serviceability.length).toBe(1);
    const svcBody = captured.serviceability[0].body;
    expect(svcBody).toEqual({
      pickup: { pincode: '560001', locality: 'MG Road' },
      drop: { pincode: '560034', locality: 'Koramangala' },
      parcel: {
        category: 'small_parcel',
        description: 'Books',
        weightKg: 2,
        dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
        declaredValue: 2500,
        fragile: false,
        coldChain: false,
        loadingHelp: false,
        prohibitedAttestation: true,
      },
    });

    // Serviceability result + approximate distance label + vehicle class cards + initial 2W quote.
    await expect(page.getByTestId('delivery-serviceability-result')).toBeVisible();
    await expect(page.getByTestId('delivery-serviceability-result')).toContainText('Serviceable');
    await expect(page.getByTestId('delivery-serviceability-result')).toContainText('6.5 km');
    await expect(page.getByTestId('delivery-serviceability-result')).toContainText('Approximate road distance');
    await expect(page.getByTestId('delivery-serviceability-result')).toContainText('Source: haversine-dev');
    await expect(page.getByTestId('vehicle-class-2W')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('vehicle-class-3W')).toBeVisible();
    await expect.poll(() => captured.quote.length).toBe(1);
    expect(captured.quote[0].body).toMatchObject({ vehicleClass: '2W', pickup: { pincode: '560001' } });

    // Transparent quote breakdown.
    const quote = page.getByTestId('delivery-quote');
    await expect(quote).toContainText('Transparent quote');
    await expect(quote).toContainText('Base fare');
    await expect(quote).toContainText('Road distance (6.50 km × ₹12/km)');
    await expect(quote).toContainText('GST (18%)');
    await expect(quote).toContainText('₹139.24');
    await expect(quote).toContainText('Before rider assigned');
    await expect(quote).toContainText('20% of base fare');
    await expect(quote).toContainText('Insurance not yet active');
    await expect(quote).toContainText('Not active — no coverage claimed');
    await expect(quote).toContainText('Locked until');

    // Switch vehicle class -> refetch quote for 3W, then back to 2W.
    await page.getByTestId('vehicle-class-3W').click();
    await expect.poll(() => captured.quote.length).toBe(2);
    expect(captured.quote[1].body.vehicleClass).toBe('3W');
    await expect(page.getByTestId('delivery-quote-total')).toContainText('191.16');
    await expect(page.getByTestId('vehicle-class-3W')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('vehicle-class-2W').click();
    await expect.poll(() => captured.quote.length).toBe(3);
    expect(captured.quote[2].body.vehicleClass).toBe('2W');
    await expect(page.getByTestId('delivery-quote-total')).toContainText('139.24');

    // Signed-in customer profile prefills the contact fields.
    await expect(page.getByLabel('Contact name')).toHaveValue('Asha Rao');
    await expect(page.getByLabel('Contact phone')).toHaveValue('9876543210');
    // Clear the prefilled contact fields to verify validation blocks booking.
    await page.getByLabel('Contact name').fill('');
    await page.getByLabel('Contact phone').fill('');
    await page.getByTestId('delivery-book-submit').click();
    await expect(page.getByTestId('delivery-booking-error')).toContainText('Please fix the highlighted');
    expect(captured.book).toHaveLength(0);
    await expect(page.getByText('Accept the terms to confirm the booking.')).toBeVisible();
    await expect(page.getByText('Enter a contact name (2-120 characters).')).toBeVisible();

    await fillContactForm(page);
    await page.getByTestId('delivery-book-submit').click();
    await expect.poll(() => captured.book.length).toBe(1);
    const bookCall = captured.book[0];
    expect(bookCall.key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(bookCall.body).toEqual({
      quoteToken: 'signed.quote.token.2w',
      contact: { name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com' },
      termsAccepted: true,
      paymentMode: 'prepaid',
      notes: 'Ring the bell at gate B',
    });

    // Confirmation card with honest payment disclosure + tracking link.
    const card = page.getByTestId('delivery-booking-card');
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Delivery booked' })).toBeVisible();
    await expect(page.getByTestId('delivery-booking-reference')).toHaveText('DEL-20261219-E2E001');
    await expect(page.getByTestId('delivery-booking-total')).toContainText('139.24');
    const disclosure = page.getByTestId('delivery-payment-disclosure');
    await expect(disclosure).toContainText('Dev payment adapter (no-op)');
    await expect(disclosure).toContainText('no real money was charged');
    await expect(disclosure).toContainText('Dev no-op — no real charge');
    await expect(disclosure).toContainText('Payment status: pending');
    await expect(card).toContainText('Pickup OTP required');
    await expect(card).toContainText('Drop OTP required');
    const trackingLink = page.getByTestId('delivery-tracking-link');
    await expect(trackingLink).toHaveAttribute('href', BOOKING.trackingUrl);
    await expect(trackingLink).toContainText(BOOKING.trackingUrl);
    await expect(card.getByRole('link', { name: /Open tracking page/ })).toHaveAttribute(
      'href',
      `/delivery/track/${encodeURIComponent(BOOKING.trackingToken)}`,
    );

    // Booking status lookup from confirmation card.
    await card.getByRole('button', { name: /Check status \/ track booking/ }).click();
    await expect.poll(() => captured.lookup.length).toBe(1);
    expect(captured.lookup[0].body).toEqual({ reference: 'DEL-20261219-E2E001', phone: '9876543210' });
    await expect(page.getByTestId('delivery-lookup-result')).toBeVisible();
    await expect(page.getByTestId('delivery-lookup-result')).toContainText('DEL-20261219-E2E001');
    await expect(page.getByTestId('delivery-lookup-result').getByTestId('delivery-tracking-link')).toHaveAttribute(
      'href',
      BOOKING.trackingUrl,
    );

    // Book another resets the desk.
    await card.getByRole('button', { name: 'Book another delivery' }).click();
    await expect(page.getByRole('heading', { name: 'Pickup, drop & parcel details' })).toBeVisible();
    await expect(page.getByTestId('delivery-booking-card')).toHaveCount(0);

    // Tracking landing page stays honest when the local mock API has no tracking endpoint payload.
    await page.goto(`/delivery/track/${encodeURIComponent(BOOKING.trackingToken)}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.getByTestId('delivery-tracking-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Tracking link unavailable' })).toBeVisible();
    await expect(page.getByTestId('delivery-tracking-error')).toContainText(
      'Tracking link did not return a valid delivery status.',
    );
    await expect(page.getByTestId('delivery-tracking-error')).toContainText(
      'never fabricate live data',
    );
    await page.getByRole('link', { name: /Look up booking status/ }).click();
    await expect(page).toHaveURL(/\/delivery\?tab=track/);
    await expect(page.locator('#delivery-track')).toBeVisible();
  });

  test('unauthenticated booking desk shows the customer sign-in gate and never renders the booking form', async ({
    page,
  }) => {
    const captured = await mockDeliveryApi(page, { unauthenticated: true });
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible();
    await expect(page.getByTestId('delivery-booking-auth-gate')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('delivery-check-submit')).toHaveCount(0);
    await expect(page.locator('#delivery-form')).toHaveCount(0);
    await expect(page.getByTestId('delivery-auth-sign-in')).toHaveAttribute(
      'href',
      '/customer/login?redirect=%2Fdelivery',
    );
    await expect(page.getByTestId('delivery-auth-register')).toHaveAttribute(
      'href',
      '/customer/register?redirect=%2Fdelivery',
    );
    expect(captured.serviceability).toHaveLength(0);
    expect(captured.quote).toHaveLength(0);
    expect(captured.book).toHaveLength(0);
  });

  test('validation errors block API calls for route/parcel fields and contact/terms', async ({ page }) => {
    const captured = await mockDeliveryApi(page);
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });

    // Empty submit -> field errors + zero network calls.
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByTestId('delivery-form-error')).toContainText('Fix 7 fields to continue');
    await expect(page.getByTestId('delivery-pickup-pincode-error')).toContainText('Enter the pickup pincode.');
    await expect(page.getByTestId('delivery-drop-pincode-error')).toContainText('Enter the drop pincode.');
    await expect(page.getByTestId('delivery-weight-kg-error')).toContainText('Enter the parcel weight in kg.');
    await expect(page.getByTestId('delivery-prohibited-attestation-error')).toContainText('Confirm the parcel is not prohibited.');
    expect(captured.serviceability).toHaveLength(0);
    expect(captured.quote).toHaveLength(0);

    // Invalid values -> precise messages, still no API call.
    await page.getByLabel('Pickup pincode').fill('012345');
    await page.getByLabel('Drop pincode').fill('12345');
    await page.getByLabel('Weight (kg)').fill('0');
    await page.getByLabel('Length (cm)').fill('501');
    await page.getByLabel('Width (cm)').fill('0');
    await page.getByLabel('Height (cm)').fill('501');
    await page.getByLabel('Declared value').fill('-5');
    await page.getByRole('group', { name: 'Parcel type' }).getByRole('button', { name: 'Small parcel' }).click();
    await page.getByLabel('Parcel description').fill('x'.repeat(10));
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByTestId('delivery-pickup-pincode-error')).toContainText('valid 6-digit pickup PIN');
    await expect(page.getByTestId('delivery-drop-pincode-error')).toContainText('valid 6-digit drop PIN');
    await expect(page.getByTestId('delivery-weight-kg-error')).toContainText('between 0.01 and 2000');
    await expect(page.getByTestId('delivery-length-cm-error')).toContainText('between 1 and 500');
    await expect(page.getByTestId('delivery-height-cm-error')).toContainText('between 1 and 500');
    await expect(page.getByTestId('delivery-declared-value-error')).toContainText('Declared value');
    expect(captured.serviceability).toHaveLength(0);

    // Scheduled slot requires a time.
    await page.getByRole('button', { name: 'Schedule pickup' }).click();
    await expect(page.getByLabel('Pickup time (IST)')).toBeVisible();
    await fillParcelForm(page);
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByTestId('delivery-pickup-time-error')).toContainText('Choose a pickup time');
    expect(captured.serviceability).toHaveLength(0);

    // Fix everything and load quote, then verify contact/terms errors before booking.
    await page.getByLabel('Pickup time (IST)').fill('18:30');
    await page.getByRole('button', { name: 'Send now' }).click();
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByTestId('delivery-quote')).toBeVisible();
    await page.getByLabel('Contact name').fill('');
    await page.getByLabel('Contact phone').fill('');
    await page.getByTestId('delivery-book-submit').click();
    await expect(page.getByTestId('delivery-booking-error')).toContainText('Please fix the highlighted');
    await expect(page.getByTestId('delivery-contact-name-error')).toContainText('Enter a contact name');
    await expect(page.getByTestId('delivery-contact-phone-error')).toContainText('10-digit Indian mobile');
    await expect(page.getByTestId('delivery-terms-error')).toContainText('Accept the terms');
    expect(captured.book).toHaveLength(0);
  });

  test('serviceability refusal, scheduled slot payload and quote failure retry states', async ({ page }) => {
    let serviceCalls = 0;
    let quoteCalls = 0;
    const captured = await mockDeliveryApi(page, {
      serviceability: () => {
        serviceCalls += 1;
        if (serviceCalls === 1) {
          return {
            serviceable: false,
            reasonCode: 'OUTSIDE_SERVICE_RADIUS',
            approximate: true,
            distanceSource: 'haversine-dev',
            eligibleVehicleClasses: [],
            prohibitedCheck: { allowed: true, flags: [] },
          };
        }
        return SERVICEABLE;
      },
      quote: () => {
        quoteCalls += 1;
        if (quoteCalls === 1) {
          return {
            status: 422,
            body: { code: 'PRICING_RULE_UNAVAILABLE', message: 'No active pricing rule for zone zone_blr and vehicle class 2W' },
          };
        }
        return quoteFor('2W');
      },
    });
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await fillParcelForm(page);
    await page.getByRole('button', { name: 'Schedule pickup' }).click();
    await page.getByLabel('Pickup time (IST)').fill('18:30');
    await page.getByTestId('delivery-check-submit').click();

    await expect.poll(() => captured.serviceability.length).toBe(1);
    expect(captured.serviceability[0].body.pickupSlotAt).toMatch(/T18:30:00\+05:30$/);
    const svcError = page.getByTestId('delivery-serviceability-error');
    await expect(svcError).toBeVisible();
    await expect(svcError).toContainText('40 km road-distance cap');
    await expect(svcError).toContainText('No quote was generated and no payment was started.');
    await expect(page.getByTestId('delivery-quote')).toHaveCount(0);
    await expect(page.getByTestId('vehicle-class-2W')).toHaveCount(0);
    expect(captured.quote).toHaveLength(0);

    // Editing the drop PIN invalidates the error/result; next check succeeds but quote fails.
    await page.getByLabel('Drop pincode').fill('560068');
    await page.getByLabel('Drop locality / area').fill('Koramangala');
    await page.getByTestId('delivery-check-submit').click();
    await expect.poll(() => captured.serviceability.length).toBe(2);
    await expect(page.getByTestId('delivery-serviceability-result')).toBeVisible();
    const quoteError = page.getByTestId('delivery-quote-error');
    await expect(quoteError).toBeVisible();
    await expect(quoteError).toContainText('No active pricing rule covers this route right now.');
    await expect(page.getByTestId('delivery-quote')).toHaveCount(0);
    expect(captured.quote).toHaveLength(1);

    // Retry quote succeeds and renders the breakdown.
    await quoteError.getByRole('button', { name: /Retry quote/ }).click();
    await expect.poll(() => captured.quote.length).toBe(2);
    await expect(page.getByTestId('delivery-quote')).toBeVisible();
    await expect(page.getByTestId('delivery-quote-total')).toContainText('139.24');
  });

  test('concurrency failure: 409 in-progress shows safe retry, reuses same Idempotency-Key, shows blocking overlay, books once', async ({ page }) => {
    const captured = await mockDeliveryApi(page, {
      book: async (_body, _key, callIndex) => {
        if (callIndex === 1) {
          return {
            status: 409,
            body: { code: 'IDEMPOTENCY_IN_PROGRESS', message: 'A request with this Idempotency-Key is still in progress; retry shortly' },
          };
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
        return { status: 201, body: BOOKING };
      },
    });
    await reachQuote(page);
    await fillContactForm(page);
    await page.getByTestId('delivery-book-submit').click();

    await expect.poll(() => captured.book.length).toBe(1);
    const bookingError = page.getByTestId('delivery-booking-error');
    await expect(bookingError).toBeVisible();
    await expect(bookingError).toContainText('still processing');
    await expect(bookingError).toContainText('safe to retry');
    await expect(page.getByTestId('delivery-booking-card')).toHaveCount(0);

    // Retry from the error panel: overlay appears while the request is in-flight.
    await bookingError.getByRole('button', { name: /Retry booking/ }).click();
    await expect(page.getByTestId('delivery-booking-overlay')).toBeVisible();
    await expect(page.getByTestId('delivery-booking-overlay')).toContainText('Confirming your delivery booking');
    await expect(page.getByTestId('delivery-book-submit')).toBeDisabled();
    await expect(page.getByTestId('delivery-booking-card')).toBeVisible();
    await expect(page.getByTestId('delivery-booking-overlay')).toHaveCount(0);

    expect(captured.book).toHaveLength(2);
    const [first, second] = captured.book;
    expect(first.key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(second.key).toBe(first.key);
    expect(second.body).toEqual(first.body);
    expect(second.body.quoteToken).toBe('signed.quote.token.2w');
    expect(captured.serviceability).toHaveLength(1);
    expect(captured.quote).toHaveLength(1);

    // One booking result rendered; retry after success cannot duplicate.
    await expect(page.getByTestId('delivery-booking-card')).toHaveCount(1);
    await page.getByTestId('delivery-booking-reference').click();
    expect(captured.book).toHaveLength(2);
  });

  test('expired/used quote error offers refresh quote and regenerates a new quote + idempotency key', async ({ page }) => {
    const captured = await mockDeliveryApi(page, {
      quote: (body, callIndex) => ({
        ...quoteFor(body.vehicleClass),
        quoteId: callIndex === 1 ? 'dq_expiring' : 'dq_fresh',
        quoteToken: callIndex === 1 ? 'signed.quote.token.expired' : 'signed.quote.token.fresh',
      }),
      book: (_body, _key, callIndex) => {
        if (callIndex === 1) {
          return { status: 409, body: { code: 'CONFLICT', message: 'Quote token has already been used' } };
        }
        return { status: 201, body: { ...BOOKING, quoteId: 'dq_fresh' } };
      },
    });
    await reachQuote(page);
    await fillContactForm(page);
    await page.getByTestId('delivery-book-submit').click();
    await expect.poll(() => captured.book.length).toBe(1);
    await expect(page.getByTestId('delivery-booking-error')).toContainText('already used for a booking');

    await page.getByTestId('delivery-refresh-quote').click();
    await expect.poll(() => captured.quote.length).toBe(2);
    await expect(page.getByTestId('delivery-quote')).toBeVisible();
    await expect(page.getByTestId('delivery-quote-error')).toHaveCount(0);

    await page.getByTestId('delivery-book-submit').click();
    await expect.poll(() => captured.book.length).toBe(2);
    expect(captured.book[1].key).not.toBe(captured.book[0].key);
    expect(captured.book[1].body.quoteToken).toBe('signed.quote.token.fresh');
    await expect(page.getByTestId('delivery-booking-card')).toBeVisible();
  });

  test('tracking lookup: wrong credentials 404, valid reference + phone shows status and tracking link', async ({ page }) => {
    const captured = await mockDeliveryApi(page, {
      lookup: (body) => {
        if (body.phone !== '9876543210') {
          return { status: 404, body: { message: 'Booking not found for the provided reference and phone' } };
        }
        return {
          ...BOOKING,
          status: 'searching_rider',
          jobNumber: body.reference === 'job_e2e_001' ? BOOKING.jobNumber : body.reference,
        };
      },
    });
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#delivery-track')).toBeVisible();
    await page.getByLabel('Booking reference').fill('DEL-20261219-E2E001');
    await page.getByLabel('Phone used to book').fill('9000000000');
    await page.getByTestId('delivery-lookup-submit').click();
    await expect(page.getByTestId('delivery-lookup-error')).toContainText('No booking found for that reference and phone');
    await expect(page.getByTestId('delivery-lookup-result')).toHaveCount(0);

    await page.getByLabel('Phone used to book').fill('9876543210');
    await page.getByTestId('delivery-lookup-submit').click();
    await expect.poll(() => captured.lookup.length).toBe(2);
    const result = page.getByTestId('delivery-lookup-result');
    await expect(result).toBeVisible();
    await expect(result).toContainText('Latest booking status');
    await expect(result).toContainText('DEL-20261219-E2E001');
    await expect(result).toContainText('searching_rider');
    await expect(result.getByTestId('delivery-tracking-link')).toHaveAttribute('href', BOOKING.trackingUrl);

    // Client-side validation keeps lookup offline.
    await page.getByLabel('Booking reference').fill('ab');
    await page.getByLabel('Phone used to book').fill('123');
    await page.getByTestId('delivery-lookup-submit').click();
    await expect(page.getByTestId('delivery-lookup-error')).toContainText('Enter the booking reference');
    expect(captured.lookup).toHaveLength(2);
  });

  test('marketplace local-delivery shell links to the live delivery desk with prefilled PIN/parcel', async ({ page }) => {
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const origin = request.headers()['origin'];
      const headers = origin
        ? {
            'access-control-allow-origin': origin,
            'access-control-allow-credentials': 'true',
            'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
            'access-control-allow-headers':
              'authorization,content-type,idempotency-key,x-api-key,x-correlation-id,x-api-version',
            vary: 'Origin',
          }
        : {};
      const respond = (body: unknown, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
      if (path.endsWith('/auth/refresh')) return respond({ accessToken: 'mock-customer-token' });
      if (path.endsWith('/portal/marketplace/delivery/me')) {
        return respond({
          customerId: 'cust_mock_1',
          name: 'Asha Rao',
          email: 'asha@example.com',
          phone: '9876543210',
          companyId: 'comp_demo_seed01',
        });
      }
      if (path.endsWith('/public/marketplace/facets')) {
        return respond({ assetClasses: [], price: { min: 0, max: 10000 }, flags: {}, priceBands: [] });
      }
      if (path.endsWith('/public/marketplace/listings')) return respond({ rows: [], total: 0 });
      if (path.endsWith('/public/marketplace/segments')) return respond([]);
      if (path.endsWith('/public/marketplace/locations')) {
        return respond({ countries: [], states: [], cities: [], popularPincodes: [] });
      }
      if (path.includes('/public/marketplace/suggest')) {
        return respond({
          categories: [],
          places: [],
          cities: [],
          pincodes: [],
          localities: [],
          vehicles: [],
          countries: [],
          states: [],
        });
      }
      if (path.endsWith('/public/marketplace/pincodes')) return respond({ rows: [], total: 0 });
      return respond({});
    });
    await page.goto('/marketplace?mode=delivery&pickupPincode=560001&dropPincode=560034&weightKg=2&itemType=fragile', {
      waitUntil: 'domcontentloaded',
    });
    const cta = page.getByTestId('open-delivery-desk');
    await expect(cta).toBeVisible();
    await expect(page.getByText('Live · open delivery desk')).toBeVisible();
    await cta.click();
    await expect(page).toHaveURL(/\/delivery\?pickupPincode=560001&dropPincode=560034&weightKg=2&itemType=fragile/);
    const deskForm = page.locator('#delivery-form');
    await expect(deskForm.getByLabel('Pickup pincode')).toHaveValue('560001');
    await expect(deskForm.getByLabel('Drop pincode')).toHaveValue('560034');
    await expect(deskForm.getByLabel('Weight (kg)')).toHaveValue('2');
    await expect(
      deskForm.getByRole('group', { name: 'Parcel type' }).getByRole('button', { name: 'Fragile' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('delivery customer UI on mobile viewport', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('mobile layout has no horizontal overflow across form, quote and confirmation', async ({ page }) => {
    const captured = await mockDeliveryApi(page);
    const noOverflow = async () => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    };
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible();
    await noOverflow();
    await expect(page.getByTestId('delivery-check-submit')).toBeVisible();
    await noOverflow();

    await fillParcelForm(page);
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByTestId('delivery-quote')).toBeVisible();
    await expect(page.getByTestId('vehicle-class-2W')).toBeVisible();
    await expect(page.getByTestId('vehicle-class-3W')).toBeVisible();
    await noOverflow();

    await fillContactForm(page);
    await expect(page.getByTestId('delivery-book-submit')).toBeVisible();
    await page.getByTestId('delivery-book-submit').click();
    await expect.poll(() => captured.book.length).toBe(1);
    const card = page.getByTestId('delivery-booking-card');
    await expect(card).toBeVisible();
    await expect(card.getByTestId('delivery-payment-disclosure')).toBeVisible();
    await expect(card.getByTestId('delivery-tracking-link')).toBeVisible();
    await noOverflow();
    // Touch targets stay usable on mobile.
    const buttonBox = await page.getByRole('button', { name: 'Book another delivery' }).boundingBox();
    expect(buttonBox?.height ?? 0).toBeGreaterThanOrEqual(32);
  });
});
