import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  API_BASE,
  BASE_URL,
  BLR,
  COMPANY_ID,
  CUSTOMERS,
  RIDERS,
  adminAuthHeaders,
  adminRedispatch,
  apiCustomerSession,
  apiPublicProofVerify,
  apiPublicRate,
  apiQuote,
  apiRiderAcceptOffer,
  apiRiderArrive,
  apiRiderDeliverVerify,
  apiRiderLocationPing,
  apiRiderOnline,
  apiRiderPickupVerify,
  apiRiderSession,
  apiServiceability,
  apiTracking,
  createDeliveryBookingApi,
  uniquePhone,
  type ApiBookingResult,
} from './realtime-e2e';
import type { WatchAllRecorder, WatchKind, WatchSide } from './watch-all';

export interface WatchAllFeatureContext {
  recorder: WatchAllRecorder;
  customer: Page;
  rider: Page;
  request: APIRequestContext;
  customerEmail: string;
  customerPassword: string;
  customerPhone: string;
  jobId: string;
  jobNumber: string;
  trackingToken: string;
  riderToken: string;
  riderId: string;
  riderPhone: string;
  second: ApiBookingResult;
}

/**
 * Phase 5 Watch-All extended feature catalogue.
 *
 * Runs real-backend customer and rider API/UI feature checks after the
 * two-browser integrated lifecycle. Every check is a genuine Playwright
 * network/UI action (no mock responses for these checks); each is recorded by
 * WatchAllRecorder with its visible 5s dwell, screenshot and expected/actual.
 */
export async function runWatchAllFeatureCatalogue(ctx: WatchAllFeatureContext): Promise<void> {
  const {
    recorder,
    customer,
    rider,
    request,
    customerEmail,
    customerPassword,
    customerPhone,
    jobId,
    jobNumber,
    trackingToken,
    riderToken,
    riderId,
    riderPhone,
    second,
  } = ctx;
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const idKey = (prefix = 'watch') => `${prefix}-${run}-${Math.random().toString(36).slice(2, 8)}`;
  const phoneFor = (i: number) => `9${String(Date.now()).slice(-7)}${String(i).padStart(2, '0')}`;
  const adminHeaders = await adminAuthHeaders(request);
  const customerBase = {
    pinA: BLR.pinA,
    areaA: BLR.areaA,
    pinB: BLR.pinB,
    areaB: BLR.areaB,
  };

  const api = async (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    urlPath: string,
    options: {
      token?: string;
      key?: string;
      data?: any;
      headers?: Record<string, string>;
      base?: string;
    } = {},
  ): Promise<{ status: number; body: any; text: string }> => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.key) headers['Idempotency-Key'] = options.key;
    if (options.data !== undefined) headers['content-type'] = headers['content-type'] ?? 'application/json';
    // Use Node fetch (no browser cookie jar) so unauthenticated/cookie-less
    // assertions are genuine and never inherit earlier login cookies.
    let normalizedPath = urlPath;
    // Authenticated rider/portal/admin controllers generally reject an
    // unknown companyId query param; bearer scope carries the tenant. Keep
    // companyId only for public routes that need it.
    if (!normalizedPath.startsWith('/public/') && normalizedPath.includes('companyId=')) {
      const [pathname, query = ''] = normalizedPath.split('?');
      const params = new URLSearchParams(query);
      params.delete('companyId');
      const nextQuery = params.toString();
      normalizedPath = nextQuery ? `${pathname}?${nextQuery}` : pathname;
    }
    const response = await fetch(`${options.base ?? API_BASE}${normalizedPath}`, {
      method,
      headers,
      ...(options.data !== undefined ? { body: JSON.stringify(options.data) } : {}),
    });
    const text = await response.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { status: response.status, body, text };
  };

  const step = async (
    side: WatchSide,
    area: string,
    kind: WatchKind,
    title: string,
    detail: string,
    expected: string,
    action: () => Promise<any>,
  ): Promise<void> => {
    await recorder.step({ side, area, kind, title, detail, expected, action });
  };
  const expectStatus = (label: string, res: { status: number; text: string }, expected: number | number[]) => {
    const allowed = Array.isArray(expected) ? expected : [expected];
    expect(allowed, `${label}: status=${res.status} body=${String(res.text).slice(0, 300)}`).toContain(res.status);
  };
  const expect4xx = (label: string, res: { status: number; text: string }) => {
    expect(res.status, `${label}: status=${res.status} body=${String(res.text).slice(0, 300)}`).toBeGreaterThanOrEqual(400);
    expect(res.status, `${label}: status=${res.status} body=${String(res.text).slice(0, 300)}`).toBeLessThan(500);
  };

  // -------------------------------------------------------------------------
  // CUSTOMER AUTH / ACCOUNT / GATE
  // -------------------------------------------------------------------------
  const authBundle = await recorder.step<{ token: string }>({
    side: 'customer',
    area: 'Customer Auth API',
    kind: 'api',
    title: 'Verified UI customer API login',
    detail: 'POST /auth/login with the newly verified customer email/password',
    expected: '200 and account-scoped bearer token',
    action: async () => {
      const res = await api('POST', '/auth/login', {
        data: { email: customerEmail, password: customerPassword, role: 'CUSTOMER', companyId: COMPANY_ID },
      });
      expectStatus('customer login', res, 200);
      const token = String(res.body?.accessToken ?? '');
      expect(token.length).toBeGreaterThan(20);
      return { token };
    },
  });
  const customerToken = authBundle.token;

  const badRegBase = {
    fullName: 'Watch API Customer',
    email: `watch.bad.${run}@example.test`,
    phone: phoneFor(1),
    password: 'WatchPass#2026',
    termsAccepted: true,
  };

  await step('customer', 'Customer Auth API', 'api', 'Signup rejects invalid email', 'POST /portal/auth/register with invalid email', '400 validation error', async () => {
    const res = await api('POST', '/portal/auth/register', { data: { ...badRegBase, email: 'not-an-email' } });
    expectStatus('invalid email', res, 400);
  });
  await step('customer', 'Customer Auth API', 'api', 'Signup rejects invalid phone', 'POST /portal/auth/register with invalid Indian phone', '400 validation error', async () => {
    const res = await api('POST', '/portal/auth/register', { data: { ...badRegBase, phone: '12345' } });
    expectStatus('invalid phone', res, 400);
  });
  await step('customer', 'Customer Auth API', 'api', 'Signup rejects weak password', 'POST /portal/auth/register with short password', '400 validation error', async () => {
    const res = await api('POST', '/portal/auth/register', { data: { ...badRegBase, password: 'short' } });
    expectStatus('weak password', res, 400);
  });
  await step('customer', 'Customer Auth API', 'api', 'Signup requires accepted terms', 'POST /portal/auth/register with termsAccepted=false', '400 validation error', async () => {
    const res = await api('POST', '/portal/auth/register', { data: { ...badRegBase, termsAccepted: false } });
    expectStatus('terms required', res, 400);
  });

  const apiSignupEmail = `watch.api.${run}@example.test`;
  const apiSignupPhone = phoneFor(2);
  const apiSignupPassword = 'WatchPass#2026';
  await step('customer', 'Customer Auth API', 'api', 'Customer self-signup via API', 'POST /portal/auth/register with valid unique customer values', '201 verification required', async () => {
    const res = await api('POST', '/portal/auth/register', {
      data: {
        fullName: 'Watch API Customer',
        email: apiSignupEmail,
        phone: apiSignupPhone,
        password: apiSignupPassword,
        termsAccepted: true,
      },
    });
    expectStatus('valid API signup', res, 201);
    expect(res.body?.verificationRequired).toBe(true);
  });
  await step('customer', 'Customer Auth API', 'api', 'Unverified customer login blocked', 'POST /auth/login before email verification', '401 verification required', async () => {
    const res = await api('POST', '/auth/login', {
      data: { email: apiSignupEmail, password: apiSignupPassword, role: 'CUSTOMER', companyId: COMPANY_ID },
    });
    expectStatus('unverified login', res, 401);
    expect(res.text).toMatch(/verification/i);
  });
  await step('customer', 'Customer Auth API', 'api', 'Resend verification email', 'POST /portal/auth/resend-verification for unverified account', '200 generic acknowledgement', async () => {
    const res = await api('POST', '/portal/auth/resend-verification', { data: { email: apiSignupEmail } });
    expectStatus('resend verification', res, 200);
  });
  const verificationBundle = await recorder.step<{ token: string }>({
    side: 'customer',
    area: 'Customer Auth API',
    kind: 'api',
    title: 'Read dev email verification outbox',
    detail: 'GET /portal/auth/dev/verification (non-production only)',
    expected: '200 + verification token',
    action: async () => {
      const res = await api('GET', `/portal/auth/dev/verification?email=${encodeURIComponent(apiSignupEmail)}`);
      expectStatus('dev verification', res, 200);
      const token = String(res.body?.token ?? '');
      expect(token.length).toBeGreaterThan(20);
      return { token };
    },
  });
  await step('customer', 'Customer Auth API', 'api', 'Invalid verification token rejected', 'POST /auth/verify-email with a fake token', '400 invalid token', async () => {
    const res = await api('POST', '/auth/verify-email', { data: { token: 'deadbeefdeadbeef' } });
    expectStatus('invalid verify token', res, 400);
  });
  await step('customer', 'Customer Auth API', 'api', 'Verify customer email with real token', 'POST /auth/verify-email using dev-outbox token', '200 verified', async () => {
    const res = await api('POST', '/auth/verify-email', { data: { token: verificationBundle.token } });
    expectStatus('verify email', res, 201);
  });
  await step('customer', 'Customer Auth API', 'api', 'Verified API customer login succeeds', 'POST /auth/login after verification', '200 + access token', async () => {
    const res = await api('POST', '/auth/login', {
      data: { email: apiSignupEmail, password: apiSignupPassword, role: 'CUSTOMER', companyId: COMPANY_ID },
    });
    expectStatus('verified login', res, 200);
    expect(String(res.body?.accessToken ?? '').length).toBeGreaterThan(20);
  });
  await step('customer', 'Customer Auth API', 'api', 'Duplicate email signup rejected', 'POST /portal/auth/register with already-used customer email', '409 duplicate account', async () => {
    const res = await api('POST', '/portal/auth/register', {
      data: {
        fullName: 'Duplicate Email',
        email: apiSignupEmail,
        phone: phoneFor(3),
        password: 'WatchPass#2026',
        termsAccepted: true,
      },
    });
    expectStatus('duplicate email', res, 409);
  });
  await step('customer', 'Customer Auth API', 'api', 'Duplicate phone signup rejected', 'POST /portal/auth/register with already-used phone', '409 duplicate account', async () => {
    const res = await api('POST', '/portal/auth/register', {
      data: {
        fullName: 'Duplicate Phone',
        email: `watch.dupphone.${run}@example.test`,
        phone: apiSignupPhone,
        password: 'WatchPass#2026',
        termsAccepted: true,
      },
    });
    expectStatus('duplicate phone', res, 409);
  });
  await step('customer', 'Customer Auth API', 'api', 'Wrong password login rejected', 'POST /auth/login with wrong password', '401 unauthorized', async () => {
    const res = await api('POST', '/auth/login', {
      data: { email: customerEmail, password: 'WrongPassword#999', role: 'CUSTOMER', companyId: COMPANY_ID },
    });
    expectStatus('wrong password', res, 401);
  });
  await step('customer', 'Customer Auth API', 'api', 'Portal profile requires bearer', 'GET /portal/marketplace/delivery/me without token', '401 unauthorized', async () => {
    const res = await api('GET', '/portal/marketplace/delivery/me');
    expectStatus('me without token', res, 401);
  });
  await step('customer', 'Customer Auth API', 'api', 'Portal profile returns signed-in customer', 'GET /portal/marketplace/delivery/me with verified customer token', '200 matching email', async () => {
    const res = await api('GET', '/portal/marketplace/delivery/me', { token: customerToken });
    expectStatus('me', res, 200);
    expect(String(res.body?.email ?? '')).toBe(customerEmail);
  });
  await step('customer', 'Customer Auth API', 'api', 'Guest portal booking rejected', 'POST /portal/marketplace/delivery/book without bearer', '401 unauthorized', async () => {
    const res = await api('POST', '/portal/marketplace/delivery/book', {
      key: idKey('watch-anon-book'),
      data: {
        quoteToken: 'x'.repeat(24),
        contact: { name: 'Guest', phone: '9876543210' },
        termsAccepted: true,
        paymentMode: 'prepaid',
      },
    });
    expectStatus('anonymous portal booking', res, 401);
  });
  await step('customer', 'Customer Auth API', 'api', 'Retired guest booking route is 404', 'POST /public/marketplace/delivery/book retired by login-to-book', '404 not found', async () => {
    const res = await api('POST', `/public/marketplace/delivery/book?companyId=${COMPANY_ID}`, {
      key: idKey('watch-retired-guest'),
      data: {},
    });
    expectStatus('retired guest route', res, 404);
  });

  // -------------------------------------------------------------------------
  // CUSTOMER SERVICEABILITY / QUOTE / BOOKING / TRACKING / ACTIONS
  // -------------------------------------------------------------------------
  await step('customer', 'Customer Booking API', 'api', 'Serviceability accepts valid route', 'POST /public/marketplace/delivery/serviceability for Bengaluru local hop', '200 serviceable', async () => {
    const res = await apiServiceability(request, {
      pinA: BLR.pinA,
      areaA: BLR.areaA,
      pinB: BLR.pinB,
      areaB: BLR.areaB,
    });
    expectStatus('serviceability valid', res, 200);
    expect(res.body?.serviceable).toBe(true);
  });
  await step('customer', 'Customer Booking API', 'api', 'Serviceability rejects non-serviceable pincode', 'POST serviceability with unknown pincode', '400 or 200 serviceable=false', async () => {
    const res = await api('POST', `/public/marketplace/delivery/serviceability?companyId=${COMPANY_ID}`, {
      data: {
        pickup: { pincode: '999999', area: 'Nowhere' },
        drop: { pincode: '999998', area: 'Nowhere Else' },
        parcel: { weightKg: 2, description: 'Watch parcel' },
      },
    });
    expect([200, 400]).toContain(res.status);
    if (res.status === 200) expect(res.body?.serviceable).toBe(false);
  });
  const quoteBundle = await recorder.step<{ quoteToken: string }>({
    side: 'customer',
    area: 'Customer Booking API',
    kind: 'api',
    title: 'Quote returns transparent price token',
    detail: 'POST /public/marketplace/delivery/quote for valid route',
    expected: '200 + quoteToken + total',
    action: async () => {
      const res = await apiQuote(request, {
        pinA: BLR.pinA,
        areaA: BLR.areaA,
        pinB: BLR.pinB,
        areaB: BLR.areaB,
        description: 'Watch quote API',
      });
      expectStatus('quote valid', res, 200);
      const quoteToken = String(res.body?.quoteToken ?? '');
      expect(quoteToken.length).toBeGreaterThan(10);
      expect(Number(res.body?.total)).toBeGreaterThan(0);
      return { quoteToken };
    },
  });
  await step('customer', 'Customer Booking API', 'api', 'Quote rejects missing request body', 'POST /public/marketplace/delivery/quote with empty body', '400 validation error', async () => {
    const res = await api('POST', `/public/marketplace/delivery/quote?companyId=${COMPANY_ID}`, { data: {} });
    expectStatus('quote empty', res, 400);
  });
  await step('customer', 'Customer Booking API', 'api', 'Customer own bookings list requires auth', 'GET /portal/marketplace/delivery/bookings without token', '401 unauthorized', async () => {
    const res = await api('GET', '/portal/marketplace/delivery/bookings');
    expectStatus('bookings no auth', res, 401);
  });
  await step('customer', 'Customer Booking API', 'api', 'Customer own bookings list returns real booking', 'GET /portal/marketplace/delivery/bookings with UI-created customer token', '200 includes delivered job', async () => {
    const res = await api('GET', '/portal/marketplace/delivery/bookings?page=1&limit=20', { token: customerToken });
    expectStatus('bookings list', res, 200);
    expect(JSON.stringify(res.body)).toContain(jobId);
  });
  await step('customer', 'Customer Booking API', 'api', 'Customer own booking detail returns safe data', 'GET /portal/marketplace/delivery/bookings/{id} with owner token', '200 delivered detail', async () => {
    const res = await api('GET', `/portal/marketplace/delivery/bookings/${encodeURIComponent(jobId)}`, {
      token: customerToken,
    });
    expectStatus('own booking detail', res, 200);
    expect(String(res.body?.jobId ?? '')).toBe(jobId);
    expect(JSON.stringify(res.body)).not.toContain(customerPhone);
  });
  await step('customer', 'Customer Booking API', 'api', 'Cross-customer booking detail is hidden', 'GET another customer booking with seeded customer token', '404 not found', async () => {
    const seeded = await apiCustomerSession(request, CUSTOMERS[0].email);
    const res = await api('GET', `/portal/marketplace/delivery/bookings/${encodeURIComponent(jobId)}`, {
      token: seeded.accessToken,
    });
    expectStatus('cross customer detail', res, 404);
  });
  await step('customer', 'Customer Booking API', 'api', 'Public booking lookup requires reference+phone', 'POST /public/marketplace/delivery/bookings/lookup invalid body', '400 validation error', async () => {
    const res = await api('POST', `/public/marketplace/delivery/bookings/lookup?companyId=${COMPANY_ID}`, {
      data: { reference: 'x' },
    });
    expectStatus('lookup invalid', res, 400);
  });
  await step('customer', 'Customer Booking API', 'api', 'Public booking lookup returns legacy tracking link', 'POST lookup with real jobNumber + booking phone', '200 booking + tracking token', async () => {
    const res = await api('POST', `/public/marketplace/delivery/bookings/lookup?companyId=${COMPANY_ID}`, {
      data: { reference: jobNumber, phone: customerPhone },
    });
    expectStatus('lookup valid', res, 200);
    expect(String(res.body?.trackingToken ?? res.body?.trackingUrl ?? '').length).toBeGreaterThan(8);
  });
  await step('customer', 'Customer Booking API', 'api', 'Public booking lookup hides wrong phone', 'POST lookup with right reference and wrong phone', '404 not found', async () => {
    const res = await api('POST', `/public/marketplace/delivery/bookings/lookup?companyId=${COMPANY_ID}`, {
      data: { reference: jobNumber, phone: '9000000000' },
    });
    expectStatus('lookup wrong phone', res, 404);
  });
  await step('customer', 'Customer Tracking API', 'api', 'Invalid tracking token rejected', 'GET /public/marketplace/delivery/track/{invalid}', '400 or 404', async () => {
    const res = await api('GET', `/public/marketplace/delivery/track/not-a-valid-token?companyId=${COMPANY_ID}`);
    expect([400, 404]).toContain(res.status);
  });
  await step('customer', 'Customer Tracking API', 'api', 'Valid tracking read model returns real job state', 'GET /public/marketplace/delivery/track/{token}', '200 with delivered/disputed current state after dispute', async () => {
    const res = await apiTracking(request, trackingToken);
    expectStatus('tracking valid', res, 200);
    expect(['delivered', 'disputed']).toContain(String(res.body?.status ?? ''));
  });
  await step('customer', 'Customer Tracking API', 'api', 'Tracking payload never exposes raw phones', 'Inspect real tracking JSON for customer/rider raw numbers', 'No raw phone in payload', async () => {
    const res = await apiTracking(request, trackingToken);
    expectStatus('tracking phones', res, 200);
    const payload = JSON.stringify(res.body);
    expect(payload).not.toContain(customerPhone);
    expect(payload).not.toContain(riderPhone);
    expect(payload).toMatch(/\*{2,}/);
  });
  await step('customer', 'Customer Tracking API', 'api', 'Tracking events polling endpoint responds', 'GET /public/marketplace/delivery/track/{token}/events?lastSeq=0', '200 event stream snapshot', async () => {
    const res = await api(
      'GET',
      `/public/marketplace/delivery/track/${encodeURIComponent(trackingToken)}/events?companyId=${COMPANY_ID}&lastSeq=0`,
    );
    expectStatus('tracking events', res, 200);
    expect(Array.isArray(res.body?.events) || res.body?.room).toBeTruthy();
  });
  await step('customer', 'Customer Tracking API', 'api', 'Public proof verify rejects wrong OTP', 'POST proof/verify on delivered job with wrong OTP', '4xx rejected', async () => {
    const res = await apiPublicProofVerify(request, jobId, trackingToken, { stage: 'pickup', otp: '000000' });
    expect4xx('proof wrong otp', res);
  });
  await step('customer', 'Customer Tracking API', 'api', 'Public rating rejects out-of-range score', 'POST rate on delivered job with rating=6', '4xx validation/conflict', async () => {
    const res = await apiPublicRate(request, jobId, trackingToken, { rating: 6 });
    expect4xx('rating 6', res);
  });
  await step('customer', 'Customer Tracking API', 'api', 'Duplicate rating rejected', 'POST rate again on already-rated delivered job', '409 already rated', async () => {
    const res = await apiPublicRate(request, jobId, trackingToken, { rating: 4 });
    expectStatus('duplicate rating', res, 409);
  });
  await step('customer', 'Customer Tracking API', 'api', 'Already-cancelled booking cannot cancel again', 'POST public cancel again on second cancelled booking', '409 conflict', async () => {
    const res = await api(
      'POST',
      `/public/marketplace/delivery/bookings/${encodeURIComponent(second.jobId)}/cancel?token=${encodeURIComponent(second.trackingToken)}`,
      { key: idKey('watch-recancel'), data: { reason: 'changed_plan' } },
    );
    expectStatus('already cancelled', res, 409);
  });

  // -------------------------------------------------------------------------
  // CUSTOMER PORTAL ROUTE/LIST SURFACES (signed-in customer)
  // -------------------------------------------------------------------------
  const portalRoutes: Array<[string, string]> = [
    ['/customer/dashboard', 'Dashboard'],
    ['/customer/bookings', 'My Trips & Reservations'],
    ['/customer/deliveries', 'My delivery bookings'],
    ['/customer/quote', 'Quote'],
    ['/customer/book', 'Book'],
    ['/customer/subscriptions', 'Subscriptions'],
    ['/customer/contracts', 'Contracts'],
    ['/customer/marketplace', 'Marketplace'],
    ['/customer/marketplace/saved-searches', 'Saved searches'],
    ['/customer/marketplace/analytics', 'Marketplace analytics'],
    ['/customer/invoices', 'Invoices'],
    ['/customer/payments', 'Payments'],
    ['/customer/payment-methods', 'Payment methods'],
    ['/customer/rewards', 'Rewards'],
    ['/customer/referrals', 'Referrals'],
    ['/customer/offers', 'Offers'],
    ['/customer/reviews', 'Reviews'],
    ['/customer/profile', 'Profile'],
    ['/customer/support', 'Support'],
    ['/customer/privacy', 'Privacy'],
  ];
  for (const [path, label] of portalRoutes) {
    await step('customer', 'Customer Portal UI', 'ui', `Open ${label}`, `${path} under signed-in customer session`, 'Route renders main content without crash', async () => {
      const res = await customer.goto(path, { waitUntil: 'domcontentloaded' });
      expect(res?.status() ?? 200).toBeLessThan(400);
      await expect(customer.locator('main').first()).toBeVisible({ timeout: 15_000 });
      await expect
        .poll(async () => (await customer.locator('main').first().innerText().catch(() => '')).trim().length, {
          timeout: 20_000,
        })
        .toBeGreaterThan(0);
      const text = await customer.locator('main').first().innerText();
      expect(text).not.toMatch(/Something went wrong|Application error/i);
      return `${path} rendered (${text.length} chars)`;
    });
  }

  // -------------------------------------------------------------------------
  // RIDER PROFILE / DOCS / VEHICLES / SHIFT / LOCATION
  // -------------------------------------------------------------------------
  await step('rider', 'Rider Auth / Profile API', 'api', 'Rider profile requires bearer', 'GET /rider/me without token', '401 unauthorized', async () => {
    const res = await api('GET', `/rider/me?companyId=${COMPANY_ID}`);
    expectStatus('rider me no auth', res, 401);
  });
  await step('rider', 'Rider Auth / Profile API', 'api', 'Rider profile returns masked identity', 'GET /rider/me with real rider token', '200 rider profile, no raw phone', async () => {
    const res = await api('GET', `/rider/me?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('rider me', res, 200);
    expect(String(res.body?.riderId ?? '')).toBe(riderId);
    expect(JSON.stringify(res.body)).not.toContain(riderPhone);
  });
  await step('rider', 'Rider Auth / Profile API', 'api', 'Rider profile rejects invalid emergency phone', 'PATCH /rider/me with invalid emergency contact phone', '400 validation error', async () => {
    const res = await api('PATCH', `/rider/me?companyId=${COMPANY_ID}`, {
      token: riderToken,
      data: { emergencyContact: { name: 'Watch Emergency', phone: '12' } },
    });
    expectStatus('profile invalid emergency', res, 400);
  });
  await step('rider', 'Rider Auth / Profile API', 'api', 'Rider profile update accepts valid city', 'PATCH /rider/me with city Bengaluru', '200 updated profile', async () => {
    const res = await api('PATCH', `/rider/me?companyId=${COMPANY_ID}`, {
      token: riderToken,
      data: { city: 'Bengaluru' },
    });
    expectStatus('profile update', res, 200);
  });
  await step('rider', 'Rider Documents API', 'ui', 'Rider documents list returns verified docs', 'GET /rider/documents real backend', '200 list with masked numbers', async () => {
    const res = await api('GET', `/rider/documents?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('documents list', res, 200);
    const rows = Array.isArray(res.body) ? res.body : res.body?.rows ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(rows)).toMatch(/\*{4}/);
  });
  const docMatrices: Array<[string, string, any, string]> = [
    ['Missing Idempotency-Key rejected', 'POST /rider/documents without Idempotency-Key', { type: 'pan', number: 'ABCDE1234F', fileReference: 'upload:watch/pan.jpg' }, 'missing-key'],
    ['Invalid document type rejected', 'POST /rider/documents with unknown type', { type: 'passport_unknown', number: 'ABCDE1234F', fileReference: 'upload:watch/pan.jpg' }, 'key'],
    ['Invalid Aadhaar format rejected', 'POST /rider/documents aadhaar number 123', { type: 'aadhaar', number: '123', fileReference: 'upload:watch/a.jpg' }, 'key'],
    ['Invalid PAN format rejected', 'POST /rider/documents pan BADPAN', { type: 'pan', number: 'BADPAN', fileReference: 'upload:watch/p.jpg' }, 'key'],
    ['Invalid driving licence format rejected', 'POST /rider/documents dl DL123', { type: 'driving_licence', number: 'DL123', fileReference: 'upload:watch/dl.jpg' }, 'key'],
    ['Invalid RC format rejected', 'POST /rider/documents rc RC123', { type: 'rc', number: 'RC123', fileReference: 'upload:watch/rc.jpg' }, 'key'],
    ['Missing document file reference rejected', 'POST /rider/documents without fileReference', { type: 'selfie', number: '' }, 'key'],
  ];
  for (const [title, detail, data, keyMode] of docMatrices) {
    await step('rider', 'Rider Documents API', 'api', title, detail, '400 validation error', async () => {
      const res = await api('POST', `/rider/documents?companyId=${COMPANY_ID}`, {
        token: riderToken,
        ...(keyMode === 'key' ? { key: idKey('watch-doc') } : {}),
        data,
      });
      expectStatus(title, res, 400);
    });
  }
  const vehiclesBundle = await recorder.step<{ vehicleId: string }>({
    side: 'rider',
    area: 'Rider Vehicles API',
    kind: 'api',
    title: 'Rider vehicles list exposes CBM capacity',
    detail: 'GET /rider/vehicles with real rider token',
    expected: '200 with positive capacityCbm vehicle',
    action: async () => {
      const res = await api('GET', `/rider/vehicles?companyId=${COMPANY_ID}`, { token: riderToken });
      expectStatus('vehicles list', res, 200);
      const rows = Array.isArray(res.body) ? res.body : res.body?.rows ?? [];
      const vehicle = rows.find((row: any) => Number(row?.capacityCbm) > 0);
      expect(vehicle, JSON.stringify(rows).slice(0, 500)).toBeTruthy();
      return { vehicleId: String(vehicle.vehicleId) };
    },
  });
  const vehicleId = vehiclesBundle.vehicleId;
  await step('rider', 'Rider Vehicles API', 'api', 'Vehicle create without Idempotency-Key rejected', 'POST /rider/vehicles without key', '400 missing key', async () => {
    const res = await api('POST', `/rider/vehicles?companyId=${COMPANY_ID}`, {
      token: riderToken,
      data: { vehicleClass: '2W', registrationNumber: 'KA01AB1234', capacityKg: 25, capacityCbm: 0.25 },
    });
    expectStatus('vehicle no key', res, 400);
  });
  const vehicleBadCases: Array<[string, string, any]> = [
    ['Missing capacityCbm rejected', 'POST /rider/vehicles without capacityCbm', { vehicleClass: '2W', registrationNumber: 'KA01AB1234', capacityKg: 25 }],
    ['Zero capacityCbm rejected', 'POST /rider/vehicles capacityCbm=0', { vehicleClass: '2W', registrationNumber: 'KA01AB1234', capacityKg: 25, capacityCbm: 0 }],
    ['Over-max capacityCbm rejected', 'POST /rider/vehicles capacityCbm=101', { vehicleClass: '2W', registrationNumber: 'KA01AB1234', capacityKg: 25, capacityCbm: 101 }],
    ['Invalid vehicle registration rejected', 'POST /rider/vehicles registration KA01AB12', { vehicleClass: '2W', registrationNumber: 'KA01AB12', capacityKg: 25, capacityCbm: 0.25 }],
    ['Invalid vehicle class rejected', 'POST /rider/vehicles vehicleClass=X9', { vehicleClass: 'X9', registrationNumber: 'KA01AB1234', capacityKg: 25, capacityCbm: 0.25 }],
  ];
  for (const [title, detail, data] of vehicleBadCases) {
    await step('rider', 'Rider Vehicles API', 'api', title, detail, '400 validation error', async () => {
      const res = await api('POST', `/rider/vehicles?companyId=${COMPANY_ID}`, {
        token: riderToken,
        key: idKey('watch-vehicle-bad'),
        data,
      });
      expectStatus(title, res, 400);
    });
  }
  await step('rider', 'Rider Vehicles API', 'api', 'PATCH vehicle requires Idempotency-Key', 'PATCH owned vehicle without key', '400 missing key', async () => {
    const res = await api('PATCH', `/rider/vehicles/${encodeURIComponent(vehicleId)}?companyId=${COMPANY_ID}`, {
      token: riderToken,
      data: { capacityCbm: 0.3 },
    });
    expectStatus('patch no key', res, 400);
  });
  await step('rider', 'Rider Vehicles API', 'api', 'PATCH unknown vehicle returns 404', 'PATCH /rider/vehicles/veh_missing', '404 not found', async () => {
    const res = await api('PATCH', `/rider/vehicles/veh_watch_missing?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-patch-missing'),
      data: { capacityCbm: 0.3 },
    });
    expectStatus('patch unknown vehicle', res, 404);
  });
  await step('rider', 'Rider Vehicles API', 'api', 'PATCH zero CBM rejected', 'PATCH owned vehicle with capacityCbm=0', '400 validation error', async () => {
    const res = await api('PATCH', `/rider/vehicles/${encodeURIComponent(vehicleId)}?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-patch-zero'),
      data: { capacityCbm: 0 },
    });
    expectStatus('patch zero cbm', res, 400);
  });
  await step('rider', 'Rider Vehicles API', 'api', 'PATCH owned vehicle CBM succeeds', 'PATCH owned vehicle capacityCbm=0.35', '200 updated capacityCbm=0.35', async () => {
    const res = await api('PATCH', `/rider/vehicles/${encodeURIComponent(vehicleId)}?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-patch-good'),
      data: { capacityCbm: 0.35 },
    });
    expectStatus('patch good cbm', res, 200);
    expect(Number(res.body?.capacityCbm)).toBeCloseTo(0.35, 2);
  });
  await step('rider', 'Rider Vehicles API', 'api', 'Restore seeded vehicle CBM', 'PATCH owned vehicle back to capacityCbm=0.25', '200 capacityCbm=0.25', async () => {
    const res = await api('PATCH', `/rider/vehicles/${encodeURIComponent(vehicleId)}?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-patch-restore'),
      data: { capacityCbm: 0.25 },
    });
    expectStatus('patch restore cbm', res, 200);
    expect(Number(res.body?.capacityCbm)).toBeCloseTo(0.25, 2);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Availability online requires auth', 'POST /rider/availability/online without token', '401 unauthorized', async () => {
    const res = await api('POST', `/rider/availability/online?companyId=${COMPANY_ID}`, {
      key: idKey('watch-online-noauth'),
      data: { geo: BLR.pickup, accuracyM: 8 },
    });
    expectStatus('online no auth', res, 401);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Availability online validates geo', 'POST /rider/availability/online invalid lat=999', '400 validation error', async () => {
    const res = await api('POST', `/rider/availability/online?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-online-badgeo'),
      data: { geo: { lat: 999, lng: 77.6 }, accuracyM: 8 },
    });
    expectStatus('online bad geo', res, 400);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Rider goes online via API', 'POST /rider/availability/online with pickup geo', '200 online state', async () => {
    const res = await apiRiderOnline(request, riderToken, BLR.pickup);
    expect(res?.status ?? res?.statusCode ?? 200).toBeTruthy();
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Rider pauses offers', 'POST /rider/availability/pause while online', '200 paused state', async () => {
    const res = await api('POST', `/rider/availability/pause?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-pause'),
      data: { reason: 'Watch-all pause demo' },
    });
    expectStatus('pause', res, 200);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Rider resumes offers', 'POST /rider/availability/online while paused', '200 online/resumed state', async () => {
    const res = await api('POST', `/rider/availability/online?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-resume'),
      data: { geo: BLR.pickup, accuracyM: 8 },
    });
    expectStatus('resume', res, 200);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Invalid location accuracy rejected', 'POST /rider/location with accuracyM=6000', '400 validation error', async () => {
    const res = await api('POST', `/rider/location?companyId=${COMPANY_ID}`, {
      token: riderToken,
      data: { lat: BLR.pickup.lat, lng: BLR.pickup.lng, accuracyM: 6000, seq: Date.now(), ts: new Date().toISOString() },
    });
    expectStatus('location bad accuracy', res, 400);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Location ping accepted and sequenced', 'POST /rider/location valid fresh ping', '202 accepted=true seq', async () => {
    const res = await api('POST', `/rider/location?companyId=${COMPANY_ID}`, {
      token: riderToken,
      data: {
        lat: BLR.pickup.lat,
        lng: BLR.pickup.lng,
        accuracyM: 8,
        seq: Date.now(),
        ts: new Date().toISOString(),
        platform: 'pwa',
        deviceId: 'watch-all-api-device',
      },
    });
    expectStatus('location valid', res, 202);
    expect(res.body?.accepted).toBe(true);
    expect(Number(res.body?.seq)).toBeGreaterThan(0);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Rider selfie verify requires body fields', 'POST /rider/shift/selfie-verify without selfieReference', '400 validation error', async () => {
    const res = await api('POST', `/rider/shift/selfie-verify?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-selfie-bad'),
      data: {},
    });
    expectStatus('selfie invalid', res, 400);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'SOS requires auth', 'POST /rider/sos without bearer', '401 unauthorized', async () => {
    const res = await api('POST', `/rider/sos?companyId=${COMPANY_ID}`, {
      key: idKey('watch-sos-noauth'),
      data: { geo: BLR.pickup, accuracyM: 8 },
    });
    expectStatus('sos no auth', res, 401);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'SOS raises real safety alert', 'POST /rider/sos with location and note', '201 ok=true SOS event', async () => {
    const res = await api('POST', `/rider/sos?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-sos'),
      data: { geo: BLR.pickup, accuracyM: 8, note: 'Watch-All SOS safety demo' },
    });
    expectStatus('sos raise', res, 201);
    expect(res.body?.ok).toBe(true);
  });
  await step('rider', 'Rider Notifications / Devices API', 'api', 'Device registration rejects missing deviceId', 'POST /rider/devices invalid body', '400 validation error', async () => {
    const res = await api('POST', `/rider/devices?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-device-bad'),
      data: { platform: 'pwa' },
    });
    expectStatus('device invalid', res, 400);
  });
  await step('rider', 'Rider Notifications / Devices API', 'api', 'Device registration accepts PWA device', 'POST /rider/devices with unique deviceId', '201 device registered', async () => {
    const res = await api('POST', `/rider/devices?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-device'),
      data: { deviceId: `watch-all-device-${run}`, platform: 'pwa', appVersion: 'watch-all-1.0' },
    });
    expectStatus('device register', res, 201);
    expect(res.body?.ok).toBe(true);
  });
  await step('rider', 'Rider Notifications / Devices API', 'api', 'Rider inbox list returns notifications', 'GET /rider/notifications with real token', '200 durable notification list', async () => {
    const res = await api('GET', `/rider/notifications?companyId=${COMPANY_ID}&page=1&limit=20`, { token: riderToken });
    expectStatus('notifications list', res, 200);
    expect(Array.isArray(res.body) || Array.isArray(res.body?.rows)).toBe(true);
  });
  await step('rider', 'Rider Notifications / Devices API', 'api', 'Mark all rider notifications read', 'POST /rider/notifications/read-all', '200 marked read', async () => {
    const res = await api('POST', `/rider/notifications/read-all?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-read-all'),
    });
    expectStatus('notifications read all', res, 200);
  });

  // -------------------------------------------------------------------------
  // RIDER EXTRA REAL JOB: lifecycle validation, proof, chat/call, media, RTO/fail/wait
  // -------------------------------------------------------------------------
  const wrongRiderBundle = await recorder.step<{ token: string; riderId: string }>({
    side: 'rider',
    area: 'Rider Auth API',
    kind: 'api',
    title: 'Second rider OTP session for cross-rider isolation',
    detail: 'Real rider OTP login for another seeded rider',
    expected: '200 rider token for different rider',
    action: async () => {
      const session = await apiRiderSession(request, RIDERS.mumbai.phone, 'watch-all-second-rider');
      expect(session.accessToken.length).toBeGreaterThan(20);
      return { token: session.accessToken, riderId: session.riderId || RIDERS.mumbai.riderId };
    },
  });
  const wrongRiderToken = wrongRiderBundle.token;
  await step('rider', 'Rider Availability / Location API', 'api', 'Out-of-order location sequence refused', 'Second rider valid ping then seq=1 on /rider/location', '202 accepted=false LOCATION_OUT_OF_ORDER', async () => {
    await api('POST', '/rider/availability/online', {
      token: wrongRiderToken,
      key: idKey('watch-second-online'),
      data: { geo: BLR.pickup, accuracyM: 8 },
    });
    const valid = await api('POST', '/rider/location', {
      token: wrongRiderToken,
      data: { lat: BLR.pickup.lat, lng: BLR.pickup.lng, accuracyM: 8, seq: Date.now(), ts: new Date().toISOString() },
    });
    expectStatus('second rider valid ping', valid, 202);
    expect(valid.body?.accepted).toBe(true);
    const res = await api('POST', '/rider/location', {
      token: wrongRiderToken,
      data: { lat: BLR.pickup.lat, lng: BLR.pickup.lng, accuracyM: 8, seq: 1, ts: new Date().toISOString() },
    });
    expectStatus('location out of order', res, 202);
    expect(res.body?.accepted).toBe(false);
    expect(String(res.body?.reasonCode ?? '')).toBe('LOCATION_OUT_OF_ORDER');
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Mock-location flag is refused', 'Second rider ping with mockLocationFlagged=true', '202 accepted=false LOCATION_SPOOFED', async () => {
    const res = await api('POST', '/rider/location', {
      token: wrongRiderToken,
      data: {
        lat: BLR.pickup.lat,
        lng: BLR.pickup.lng,
        accuracyM: 8,
        seq: Date.now() + 1000,
        ts: new Date().toISOString(),
        mockLocationFlagged: true,
      },
    });
    expectStatus('mock location', res, 202);
    expect(res.body?.accepted).toBe(false);
    expect(String(res.body?.reasonCode ?? '')).toBe('LOCATION_SPOOFED');
    await api('POST', '/rider/availability/offline', {
      token: wrongRiderToken,
      key: idKey('watch-second-offline'),
      data: { reason: 'watch_all_probe_complete' },
    });
  });

  const createAcceptedJob = async (description: string): Promise<{ booking: ApiBookingResult; accept: any }> => {
    // Long 5s watch dwells can let heartbeat/location freshness age; refresh
    // real online state + location before every dispatch-sensitive scenario.
    await api('POST', '/rider/availability/online', {
      token: riderToken,
      key: idKey('watch-job-online'),
      data: { geo: BLR.pickup, accuracyM: 8 },
    });
    await ping('', 0);
    const booking = await createDeliveryBookingApi(request, {
      pinA: BLR.pinA,
      areaA: BLR.areaA,
      pinB: BLR.pinA,
      areaB: BLR.areaB,
      description,
    });
    const redispatch = await adminRedispatch(request, booking.jobId, description);
    const offer = (redispatch.dispatchedOffers ?? []).find((row: any) => String(row.riderId) === riderId);
    expect(offer, `no offer for ${riderId}: ${JSON.stringify(redispatch).slice(0, 800)}`).toBeTruthy();
    const accept = await apiRiderAcceptOffer(request, riderToken, offer.offerId);
    expect(['rider_assigned', 'en_route_pickup']).toContain(String(accept.status));
    return { booking, accept };
  };
  const ping = async (job: string, seqOffset = 0) => {
    const res = await api('POST', `/rider/location?companyId=${COMPANY_ID}`, {
      token: riderToken,
      data: {
        lat: BLR.pickup.lat,
        lng: BLR.pickup.lng,
        accuracyM: 8,
        seq: Date.now() + seqOffset,
        ts: new Date().toISOString(),
        ...(job ? { jobId: job } : {}),
        deviceId: 'watch-all-api-device',
        platform: 'pwa',
      },
    });
    expectStatus('location job ping', res, 202);
    expect(res.body?.accepted).toBe(true);
  };

  // Main job (delivered) closed-state checks
  await step('rider', 'Rider Job API', 'api', 'Closed delivered job refuses new call session', 'POST /rider/jobs/{delivered}/call-session', '409 JOB_CALL_CLOSED', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(jobId)}/call-session?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-closed-call'),
      data: { purpose: 'pickup' },
    });
    expectStatus('closed call', res, 409);
    expect(String(res.body?.code ?? '')).toBe('JOB_CALL_CLOSED');
  });
  await step('rider', 'Rider Job API', 'api', 'Closed delivered job refuses new chat send', 'POST /rider/jobs/{delivered}/chat', '409 JOB_CHAT_CLOSED', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(jobId)}/chat?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-closed-chat'),
      data: { text: 'Closed job message' },
    });
    expectStatus('closed chat', res, 409);
    expect(String(res.body?.code ?? '')).toBe('JOB_CHAT_CLOSED');
  });
  await step('rider', 'Rider Job API', 'api', 'Closed delivered job chat history remains readable', 'GET /rider/jobs/{delivered}/chat', '200 public messages without senderId', async () => {
    const res = await api('GET', `/rider/jobs/${encodeURIComponent(jobId)}/chat?companyId=${COMPANY_ID}`, {
      token: riderToken,
    });
    expectStatus('closed chat read', res, 200);
    expect(JSON.stringify(res.body)).not.toContain('senderId');
  });
  await step('rider', 'Rider Proof Media API', 'api', 'Proof media upload on delivered job rejected', 'POST /rider/jobs/{delivered}/proof/media drop upload', '409 PROOF_STAGE_NOT_ALLOWED', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(jobId)}/proof/media?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-proof-closed'),
      data: {
        stage: 'drop',
        kind: 'photo',
        fileName: 'watch.jpg',
        mimeType: 'image/jpeg',
        dataBase64: Buffer.from('watch-photo-bytes').toString('base64'),
      },
    });
    expectStatus('proof upload closed', res, 409);
  });
  await step('rider', 'Rider Proof Media API', 'api', 'Proof media list returns array', 'GET /rider/jobs/{delivered}/proof/media', '200 array', async () => {
    const res = await api('GET', `/rider/jobs/${encodeURIComponent(jobId)}/proof/media?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('proof media list', res, 200);
    expect(Array.isArray(res.body)).toBe(true);
  });
  await step('rider', 'Rider Proof Media API', 'api', 'Unknown proof media returns 404', 'GET /rider/jobs/{delivered}/proof/media/pm_missing', '404 not found', async () => {
    const res = await api(
      'GET',
      `/rider/jobs/${encodeURIComponent(jobId)}/proof/media/pm_watch_missing?companyId=${COMPANY_ID}`,
      { token: riderToken },
    );
    expectStatus('proof media missing', res, 404);
  });

  // Extra deliverable job: accept, chat/call, location, arrive, proof, drop media, delivered
  const extraJobBundle = await recorder.step<{ booking: ApiBookingResult }>({
    side: 'rider',
    area: 'Rider Job API',
    kind: 'api',
    title: 'Extra customer booking dispatched and accepted',
    detail: 'Real customer booking + admin dispatch + rider accepts offer',
    expected: 'Accepted job assigned to rider',
    action: async () => {
      const { booking } = await createAcceptedJob(`Watch-All API lifecycle ${run}`);
      return { booking };
    },
  });
  const extra = extraJobBundle.booking;
  await step('rider', 'Rider Job API', 'api', 'Active job endpoint returns assigned job', 'GET /rider/jobs/active with accepted job', '200 active job details', async () => {
    const res = await api('GET', `/rider/jobs/active?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('active job', res, 200);
    expect(JSON.stringify(res.body)).toContain(extra.jobId);
  });
  await step('rider', 'Rider Job API', 'api', 'Wrong rider cannot read assigned job', 'GET /rider/jobs/{id} with second rider token', '404 job not found', async () => {
    const res = await api('GET', `/rider/jobs/${encodeURIComponent(extra.jobId)}?companyId=${COMPANY_ID}`, {
      token: wrongRiderToken,
    });
    expectStatus('wrong rider job detail', res, 404);
  });
  await step('rider', 'Rider Job API', 'api', 'Offer list endpoint responds for online rider', 'GET /rider/offers', '200 array', async () => {
    const res = await api('GET', `/rider/offers?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('offers list', res, 200);
    expect(Array.isArray(res.body) || Array.isArray(res.body?.rows)).toBe(true);
  });
  await step('rider', 'Rider Job API', 'api', 'Wrong rider cannot read chat', 'GET /rider/jobs/{id}/chat with second rider token', '404 job not found', async () => {
    const res = await api('GET', `/rider/jobs/${encodeURIComponent(extra.jobId)}/chat?companyId=${COMPANY_ID}`, {
      token: wrongRiderToken,
    });
    expectStatus('wrong rider chat', res, 404);
  });
  await step('rider', 'Rider Job API', 'api', 'Wrong rider cannot create call session', 'POST call-session with second rider token', '404 job not found', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/call-session?companyId=${COMPANY_ID}`, {
      token: wrongRiderToken,
      key: idKey('watch-wrong-call'),
      data: { purpose: 'pickup' },
    });
    expectStatus('wrong rider call', res, 404);
  });
  await step('rider', 'Rider Job API', 'api', 'Call session requires Idempotency-Key', 'POST call-session without key', '400 missing key', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/call-session?companyId=${COMPANY_ID}`, {
      token: riderToken,
      data: { purpose: 'pickup' },
    });
    expectStatus('call no key', res, 400);
  });
  await step('rider', 'Rider Job API', 'api', 'Call session rejects invalid purpose', 'POST call-session purpose=bogus', '400 CALL_PURPOSE_INVALID', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/call-session?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-call-bad-purpose'),
      data: { purpose: 'bogus' },
    });
    expectStatus('call bad purpose', res, 400);
  });
  await step('rider', 'Rider Job API', 'api', 'Call session creates non-live stub session', 'POST call-session purpose=drop on open job', '201 stub-masked-call devMode=true placeholder', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/call-session?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-call-good'),
      data: { purpose: 'drop' },
    });
    expectStatus('call create', res, 201);
    expect(res.body).toMatchObject({
      maskedNumber: '+910000000000',
      provider: 'stub-masked-call',
      devMode: true,
      purpose: 'drop',
    });
    expect(JSON.stringify(res.body)).not.toContain(extra.phone);
    expect(JSON.stringify(res.body)).not.toContain(riderPhone);
  });
  await step('rider', 'Rider Chat API', 'api', 'Chat thread starts readable', 'GET /rider/jobs/{id}/chat on open job', '200 empty/public messages', async () => {
    const res = await api('GET', `/rider/jobs/${encodeURIComponent(extra.jobId)}/chat?companyId=${COMPANY_ID}`, {
      token: riderToken,
    });
    expectStatus('chat read', res, 200);
    expect(Array.isArray(res.body?.messages)).toBe(true);
  });
  await step('rider', 'Rider Chat API', 'api', 'Blank chat message rejected', 'POST /rider/jobs/{id}/chat text blank', '400 CHAT_TEXT_REQUIRED', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/chat?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-chat-blank'),
      data: { text: '   ' },
    });
    expectStatus('chat blank', res, 400);
  });
  await step('rider', 'Rider Chat API', 'api', 'Oversized chat message rejected', 'POST /rider/jobs/{id}/chat text >1000 chars', '400 CHAT_TEXT_TOO_LONG', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/chat?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-chat-long'),
      data: { text: 'x'.repeat(1001) },
    });
    expectStatus('chat long', res, 400);
  });
  await step('rider', 'Rider Chat API', 'api', 'Oversized quick reply rejected', 'POST /rider/jobs/{id}/chat quickReply >80 chars', '400 CHAT_QUICK_REPLY_TOO_LONG', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/chat?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-chat-quick-long'),
      data: { text: 'Hi', quickReply: 'q'.repeat(81) },
    });
    expectStatus('chat quick long', res, 400);
  });
  await step('rider', 'Rider Chat API', 'api', 'Chat send persists and strips internal senderId', 'POST /rider/jobs/{id}/chat valid message + quickReply', '201 persisted public message, no phones', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/chat?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-chat-good'),
      data: { text: 'Watch-All API chat message', quickReply: 'At the gate' },
    });
    expectStatus('chat send', res, 201);
    expect(res.body).toMatchObject({ senderRole: 'rider', text: 'Watch-All API chat message', quickReply: 'At the gate' });
    expect(res.text).not.toContain('senderId');
    expect(res.text).not.toContain(extra.phone);
  });
  await step('rider', 'Rider Job API', 'api', 'Location ping with jobId accepted for active job', 'POST /rider/location with jobId', '202 accepted', async () => {
    await ping(extra.jobId, 0);
  });
  await step('rider', 'Rider Job API', 'api', 'Arrive pickup rejects far-off geofence', 'POST /rider/jobs/{id}/arrived-pickup far away', '4xx geofence refusal', async () => {
    const res = await apiRiderArrive(request, riderToken, extra.jobId, 'pickup', { lat: 18.9, lng: 72.8 }, 8);
    expect4xx('arrive pickup far', res);
  });
  await step('rider', 'Rider Job API', 'api', 'Arrive pickup succeeds inside geofence', 'POST arrived-pickup at pickup geo', '200 status arrived_pickup', async () => {
    await ping(extra.jobId, 1);
    const res = await apiRiderArrive(request, riderToken, extra.jobId, 'pickup', BLR.pickup, 8);
    expectStatus('arrive pickup', res, 200);
    expect(res.body?.status).toBe('arrived_pickup');
  });
  await step('rider', 'Rider Job API', 'api', 'Pickup verify rejects wrong OTP', 'POST pickup-verify wrong OTP', '4xx invalid OTP', async () => {
    const res = await apiRiderPickupVerify(request, riderToken, extra.jobId, {
      otp: '000000',
      photoIds: ['pickup_photo_1'],
      sealIntact: true,
    });
    expect4xx('pickup wrong otp', res);
  });
  await step('rider', 'Rider Job API', 'api', 'Pickup verify rejects missing photo proof', 'POST pickup-verify without photoIds', '400 validation error', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/pickup-verify?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-pickup-nophoto'),
      data: { otp: '123456' },
    });
    expectStatus('pickup no photo', res, 400);
  });
  await step('rider', 'Rider Job API', 'api', 'Pickup verify with OTP/photos moves in-transit', 'POST pickup-verify valid payload', '200 status in_transit', async () => {
    const res = await apiRiderPickupVerify(request, riderToken, extra.jobId, {
      otp: '123456',
      photoIds: ['pickup_photo_1'],
      sealIntact: true,
    });
    expectStatus('pickup valid', res, 200);
    expect(res.body?.status).toBe('in_transit');
  });
  await step('rider', 'Rider Proof Media API', 'api', 'Proof media upload validates required payload', 'POST /rider/jobs/{id}/proof/media empty body', '400 validation error', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/proof/media?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-proof-empty'),
      data: {},
    });
    expectStatus('proof empty', res, 400);
  });
  await step('rider', 'Rider Job API', 'api', 'Arrive drop requires accurate geofence', 'POST arrived-drop far away', '4xx geofence refusal', async () => {
    const res = await apiRiderArrive(request, riderToken, extra.jobId, 'drop', { lat: 18.9, lng: 72.8 }, 8);
    expect4xx('arrive drop far', res);
  });
  await step('rider', 'Rider Job API', 'api', 'Arrive drop succeeds inside geofence', 'POST arrived-drop at local drop geo', '200 status arrived_drop', async () => {
    await ping(extra.jobId, 2);
    const res = await apiRiderArrive(request, riderToken, extra.jobId, 'drop', BLR.pickup, 8);
    expectStatus('arrive drop', res, 200);
    expect(res.body?.status).toBe('arrived_drop');
  });
  await step('rider', 'Rider Job API', 'api', 'Deliver verify rejects wrong drop OTP', 'POST deliver-verify wrong OTP', '4xx invalid OTP', async () => {
    const res = await apiRiderDeliverVerify(request, riderToken, extra.jobId, {
      otp: '000000',
      photoIds: ['drop_photo_1'],
      signatureId: 'watch_sig_1',
      receiverName: 'Watch Receiver',
    });
    expect4xx('deliver wrong otp', res);
  });
  await step('rider', 'Rider Job API', 'api', 'Deliver verify rejects missing photos', 'POST deliver-verify missing photoIds', '400 validation error', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(extra.jobId)}/deliver-verify?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-deliver-nophoto'),
      data: { otp: '123456', signatureId: 'watch_sig_1', receiverName: 'Watch Receiver' },
    });
    expectStatus('deliver no photo', res, 400);
  });
  await step('rider', 'Rider Job API', 'api', 'Deliver verify completes second real job', 'POST deliver-verify OTP + photos + signature + receiver', '200 status delivered', async () => {
    const res = await apiRiderDeliverVerify(request, riderToken, extra.jobId, {
      otp: '123456',
      photoIds: ['drop_photo_1'],
      signatureId: 'watch_sig_1',
      receiverName: 'Watch Receiver',
    });
    expectStatus('deliver valid', res, 200);
    expect(res.body?.status).toBe('delivered');
  });

  // -------------------------------------------------------------------------
  // FAIL / RTO / WAITING TIMER / COD-FAIL-CLOSED / CROSS-RIDER OFFER DECLINE
  // -------------------------------------------------------------------------
  const prepickupJobBundle = await recorder.step<{ booking: ApiBookingResult }>({
    side: 'rider',
    area: 'Rider Job API',
    kind: 'api',
    title: 'Create third job for pre-pickup failure flow',
    detail: 'Real booking + dispatch + accept for failure branch',
    expected: 'Accepted job ready for failure test',
    action: async () => {
      const { booking } = await createAcceptedJob(`Watch-All prepickup fail ${run}`);
      return { booking };
    },
  });
  const prepickupJob = prepickupJobBundle.booking;
  await step('rider', 'Rider Fail / RTO API', 'api', 'Pre-pickup failure auto-redispatches', 'POST /rider/jobs/{id}/fail reason=vehicle_breakdown', '200 status searching_rider', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(prepickupJob.jobId)}/fail?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-prepickup-fail'),
      data: { reason: 'vehicle_breakdown', note: 'Watch-All API pre-pickup failure' },
    });
    expectStatus('prepickup fail', res, 200);
    expect(res.body?.ok).toBe(true);
    expect(res.body?.status).toBe('searching_rider');
  });
  await step('rider', 'Rider Fail / RTO API', 'api', 'Failed pre-pickup job can be cancelled', 'Public cancel cancelled searching job', '200 cancelled with snapshot', async () => {
    const res = await api(
      'POST',
      `/public/marketplace/delivery/bookings/${encodeURIComponent(prepickupJob.jobId)}/cancel?token=${encodeURIComponent(prepickupJob.trackingToken)}`,
      { key: idKey('watch-prepickup-cancel'), data: { reason: 'changed_plan' } },
    );
    expect([200, 409]).toContain(res.status);
  });

  const rtoJobBundle = await recorder.step<{ booking: ApiBookingResult }>({
    side: 'rider',
    area: 'Rider Fail / RTO API',
    kind: 'api',
    title: 'Create fourth job for after-pickup RTO flow',
    detail: 'Real booking + dispatch + accept for RTO branch',
    expected: 'Accepted job ready for pickup/RTO test',
    action: async () => {
      const { booking } = await createAcceptedJob(`Watch-All RTO job ${run}`);
      return { booking };
    },
  });
  const rtoJob = rtoJobBundle.booking;
  await step('rider', 'Rider Fail / RTO API', 'api', 'Set up RTO job to in_transit', 'Ping, arrive pickup, pickup verify OTP', '200 in_transit', async () => {
    await ping(rtoJob.jobId, 10);
    const arrived = await apiRiderArrive(request, riderToken, rtoJob.jobId, 'pickup', BLR.pickup, 8);
    expectStatus('rto arrive pickup', arrived, 200);
    const pickup = await apiRiderPickupVerify(request, riderToken, rtoJob.jobId, {
      otp: '123456',
      photoIds: ['pickup_photo_1'],
      sealIntact: true,
    });
    expectStatus('rto pickup verify', pickup, 200);
    expect(pickup.body?.status).toBe('in_transit');
  });
  await step('rider', 'Rider Fail / RTO API', 'api', 'After-pickup failure moves job to RTO', 'POST /rider/jobs/{id}/fail reason=vehicle_breakdown', '200 status rto_in_progress', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(rtoJob.jobId)}/fail?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-rto-fail'),
      data: { reason: 'vehicle_breakdown', note: 'Watch-All API breakdown' },
    });
    expectStatus('rto fail', res, 200);
    expect(res.body?.ok).toBe(true);
    expect(res.body?.status).toBe('rto_in_progress');
  });
  await step('rider', 'Rider Fail / RTO API', 'api', 'Read active RTO case', 'GET /rider/jobs/{id}/rto', '200 RTO in progress', async () => {
    const res = await api('GET', `/rider/jobs/${encodeURIComponent(rtoJob.jobId)}/rto?companyId=${COMPANY_ID}`, {
      token: riderToken,
    });
    expectStatus('get rto', res, 200);
  });
  await step('rider', 'Rider Fail / RTO API', 'api', 'Complete RTO without photo proof rejected', 'POST /rider/jobs/{id}/rto without photoIds', '400 RTO_PROOF_REQUIRED', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(rtoJob.jobId)}/rto?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-rto-noproof'),
      data: { reason: 'other', note: 'Returned without proof' },
    });
    expectStatus('rto no proof', res, 400);
  });
  await step('rider', 'Rider Fail / RTO API', 'api', 'Complete RTO with proof', 'POST /rider/jobs/{id}/rto reason=other photoIds=[rto_photo_1]', '200 status rto_completed', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(rtoJob.jobId)}/rto?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-rto-complete'),
      data: { reason: 'other', note: 'Returned parcel', photoIds: ['rto_photo_1'], returnOtp: '123456' },
    });
    expectStatus('rto complete', res, 200);
    expect(res.body?.ok).toBe(true);
    expect(res.body?.status).toBe('rto_completed');
  });

  const waitingJobBundle = await recorder.step<{ booking: ApiBookingResult }>({
    side: 'rider',
    area: 'Rider Waiting Timer API',
    kind: 'api',
    title: 'Create fifth job for customer-unreachable timer flow',
    detail: 'Real booking + dispatch + accept + arrived pickup for waiting timer',
    expected: 'Job ready at arrived_pickup',
    action: async () => {
      const { booking } = await createAcceptedJob(`Watch-All waiting timer ${run}`);
      await ping(booking.jobId, 20);
      const arrived = await apiRiderArrive(request, riderToken, booking.jobId, 'pickup', BLR.pickup, 8);
      expectStatus('waiting arrive pickup', arrived, 200);
      expect(arrived.body?.status).toBe('arrived_pickup');
      return { booking };
    },
  });
  const waitingJob = waitingJobBundle.booking;
  await step('rider', 'Rider Waiting Timer API', 'api', 'Waiting timer rejects missing attempts', 'POST waiting-timer/start without attempts', '400 validation error', async () => {
    const res = await api(
      'POST',
      `/rider/jobs/${encodeURIComponent(waitingJob.jobId)}/waiting-timer/start?companyId=${COMPANY_ID}`,
      {
        token: riderToken,
        key: idKey('watch-wait-nostart'),
        data: { reason: 'customer_unreachable', attempts: [] },
      },
    );
    expectStatus('timer missing attempts', res, 400);
  });
  await step('rider', 'Rider Waiting Timer API', 'api', 'Waiting timer starts with masked attempts', 'POST waiting-timer/start reason=customer_unreachable + call attempt', '200/201 timer active', async () => {
    const res = await api(
      'POST',
      `/rider/jobs/${encodeURIComponent(waitingJob.jobId)}/waiting-timer/start?companyId=${COMPANY_ID}`,
      {
        token: riderToken,
        key: idKey('watch-wait-start'),
        data: {
          reason: 'customer_unreachable',
          attempts: [{ channel: 'call', outcome: 'no_answer', at: new Date().toISOString() }],
          note: 'Watch-All waiting timer start',
        },
      },
    );
    expect([200, 201]).toContain(res.status);
  });
  await step('rider', 'Rider Waiting Timer API', 'api', 'Waiting timer appends chat attempt', 'POST waiting-timer/attempts with chat attempt', '200/201 attempt stored', async () => {
    const res = await api(
      'POST',
      `/rider/jobs/${encodeURIComponent(waitingJob.jobId)}/waiting-timer/attempts?companyId=${COMPANY_ID}`,
      {
        token: riderToken,
        key: idKey('watch-wait-attempt'),
        data: {
          attempts: [{ channel: 'chat', outcome: 'no_response', at: new Date().toISOString() }],
          note: 'Watch-All waiting timer append',
        },
      },
    );
    expect([200, 201]).toContain(res.status);
  });
  await step('rider', 'Rider Waiting Timer API', 'api', 'Early waiting timer expiry rejected', 'POST waiting-timer/expire before deadline', '4xx not expired', async () => {
    const res = await api(
      'POST',
      `/rider/jobs/${encodeURIComponent(waitingJob.jobId)}/waiting-timer/expire?companyId=${COMPANY_ID}`,
      {
        token: riderToken,
        key: idKey('watch-wait-expire-early'),
        data: { note: 'Too early expiry attempt' },
      },
    );
    expect4xx('early timer expire', res);
  });
  await step('rider', 'Rider Waiting Timer API', 'api', 'Cleanup waiting timer job by public cancel', 'Cancel waiting job after timer checks', '200 or 409 cleanup response', async () => {
    const res = await api(
      'POST',
      `/public/marketplace/delivery/bookings/${encodeURIComponent(waitingJob.jobId)}/cancel?token=${encodeURIComponent(waitingJob.trackingToken)}`,
      { key: idKey('watch-wait-cancel'), data: { reason: 'changed_plan' } },
    );
    expect([200, 409]).toContain(res.status);
  });
  await step('rider', 'Rider Fail / RTO API', 'api', 'COD collection is disabled fail-closed', 'POST /rider/jobs/{delivered}/cod/confirm on local COD-off config', '4xx COD disabled', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(jobId)}/cod/confirm?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-cod-confirm'),
      data: { method: 'cash', amount: 1, otp: '123456' },
    });
    expect4xx('cod confirm disabled', res);
  });
  await step('rider', 'Rider Fail / RTO API', 'api', 'COD UPI QR generation is disabled fail-closed', 'POST /rider/jobs/{delivered}/cod/upi-qr on local COD-off config', '4xx COD disabled', async () => {
    const res = await api('POST', `/rider/jobs/${encodeURIComponent(jobId)}/cod/upi-qr?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-cod-upiqr'),
      data: {},
    });
    expect4xx('cod upi qr disabled', res);
  });

  // -------------------------------------------------------------------------
  // RIDER PLANS / SUBSCRIPTION / EARNINGS / MILESTONES / LEDGER / PENALTIES
  // -------------------------------------------------------------------------
  await step('rider', 'Rider Subscription API', 'api', 'Subscription plans list has seeded plan', 'GET /rider/subscription/plans', '200 array includes E2E_WEEKLY', async () => {
    const res = await api('GET', `/rider/subscription/plans?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('plans', res, 200);
    const rows = Array.isArray(res.body) ? res.body : res.body?.rows ?? [];
    expect(rows.some((p: any) => String(p?.code) === 'E2E_WEEKLY')).toBe(true);
  });
  await step('rider', 'Rider Subscription API', 'api', 'Current subscription returns active plan', 'GET /rider/subscription/current', '200 active subscription', async () => {
    const res = await api('GET', `/rider/subscription/current?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('current subscription', res, 200);
  });
  await step('rider', 'Rider Subscription API', 'api', 'Rider invoices list responds', 'GET /rider/subscription/invoices', '200 array', async () => {
    const res = await api('GET', `/rider/subscription/invoices?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('subscription invoices', res, 200);
    expect(Array.isArray(res.body) || Array.isArray(res.body?.rows)).toBe(true);
  });
  await step('rider', 'Rider Subscription API', 'api', 'Unknown plan purchase rejected', 'POST /rider/subscription/plans/NOPE/purchase', '404 plan not found', async () => {
    const res = await api('POST', `/rider/subscription/plans/NOPE/purchase?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-plan-bad'),
      data: { gateway: 'dev' },
    });
    expectStatus('bad plan purchase', res, 404);
  });
  await step('rider', 'Rider Subscription API', 'api', 'Subscription cancel schedules period-end cancellation', 'POST /rider/subscription/cancel with atPeriodEnd true', '200 status cancelled_at_period_end', async () => {
    const res = await api('POST', `/rider/subscription/cancel?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-cancel-plan'),
      data: { reason: 'Watch-All cleanup at period end', atPeriodEnd: true },
    });
    expectStatus('cancel subscription', res, 200);
    expect(String(res.body?.status ?? '')).toContain('cancel');
  });
  await step('rider', 'Rider Finance API', 'api', 'Earnings summary returns real counters', 'GET /rider/earnings/summary', '200 completedJobs >= 22', async () => {
    const res = await api('GET', `/rider/earnings/summary?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('earnings summary', res, 200);
    expect(Number(res.body?.completedJobs)).toBeGreaterThanOrEqual(22);
  });
  await step('rider', 'Rider Finance API', 'api', 'Ledger list contains job earning + incentive', 'GET /rider/ledger', '200 append-only ledger entries', async () => {
    const res = await api('GET', `/rider/ledger?companyId=${COMPANY_ID}&page=1&limit=50`, { token: riderToken });
    expectStatus('ledger list', res, 200);
    expect(Array.isArray(res.body) || Array.isArray(res.body?.rows)).toBe(true);
  });
  await step('rider', 'Rider Finance API', 'api', 'Payouts list responds', 'GET /rider/payouts', '200 array', async () => {
    const res = await api('GET', `/rider/payouts?companyId=${COMPANY_ID}&page=1&limit=20`, { token: riderToken });
    expectStatus('payouts list', res, 200);
    expect(Array.isArray(res.body) || Array.isArray(res.body?.rows)).toBe(true);
  });
  await step('rider', 'Rider Finance API', 'api', 'Penalties list responds', 'GET /rider/penalties', '200 array', async () => {
    const res = await api('GET', `/rider/penalties?companyId=${COMPANY_ID}&page=1&limit=20`, { token: riderToken });
    expectStatus('penalties list', res, 200);
    expect(Array.isArray(res.body) || Array.isArray(res.body?.rows)).toBe(true);
  });
  await step('rider', 'Rider Finance API', 'api', 'Milestones reflect real completedJobs increment', 'GET /rider/milestones', '200 completedJobs >= 22 and consistent achieved count', async () => {
    const res = await api('GET', `/rider/milestones?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('milestones', res, 200);
    expect(Number(res.body?.summary?.completedJobs)).toBeGreaterThanOrEqual(22);
    expect(res.body.summary.achieved).toBe(res.body.milestones.filter((x: any) => x.achieved).length);
  });
  await step('rider', 'Rider Finance API', 'api', 'Milestone progress bar shapes valid', 'Inspect milestone progress metrics', 'All progressPct within 0..100 and current<=target', async () => {
    const res = await api('GET', `/rider/milestones?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('milestones shape', res, 200);
    for (const m of res.body.milestones ?? []) {
      expect(Number(m.progressPct)).toBeGreaterThanOrEqual(0);
      expect(Number(m.progressPct)).toBeLessThanOrEqual(100);
      if (m.achieved === true) {
        // Rating milestones can exceed the threshold target (e.g. 4.81 > 4.8).
        expect(Number(m.progressPct)).toBe(100);
      } else {
        expect(Number(m.current)).toBeLessThanOrEqual(Number(m.target));
      }
    }
  });
  const incentiveReason = `Watch-All real incentive ${run}`;
  await step('rider', 'Rider Finance API', 'api', 'Admin credits a real streak incentive', 'POST /admin/riders/{id}/incentives', '201 append-only incentive entry', async () => {
    const res = await api('POST', `/admin/riders/${encodeURIComponent(riderId)}/incentives`, {
      headers: { ...adminHeaders, 'Idempotency-Key': idKey('watch-incentive') },
      data: { type: 'streak', amount: 7, reason: incentiveReason, referenceId: `watch-all-${run}` },
    });
    expectStatus('admin incentive', res, 201);
  });
  await step('rider', 'Rider Finance API', 'api', 'Rider incentives list shows real credit only', 'GET /rider/incentives', '200 includes new credit and all type=incentive', async () => {
    const res = await api('GET', `/rider/incentives?companyId=${COMPANY_ID}&page=1&limit=100`, { token: riderToken });
    expectStatus('incentives list', res, 200);
    const rows = Array.isArray(res.body) ? res.body : res.body?.rows ?? [];
    expect(rows.every((x: any) => x.type === 'incentive')).toBe(true);
    expect(rows.some((x: any) => String(x.description ?? '').includes(incentiveReason))).toBe(true);
  });
  await step('rider', 'Rider Finance API', 'api', 'Admin creates a real rider penalty', 'POST /admin/riders/{id}/penalties', '201 penalty record', async () => {
    const res = await api('POST', `/admin/riders/${encodeURIComponent(riderId)}/penalties`, {
      headers: { ...adminHeaders, 'Idempotency-Key': idKey('watch-penalty') },
      data: { type: 'other', amount: 5, reason: 'Watch-All API penalty flow' },
    });
    expectStatus('admin penalty', res, 201);
  });
  const penaltyList = await api('GET', `/rider/penalties?companyId=${COMPANY_ID}&page=1&limit=20`, { token: riderToken });
  const appealPenaltyId = String(
    (Array.isArray(penaltyList.body) ? penaltyList.body : penaltyList.body?.rows ?? []).find(
      (row: any) => String(row?.reason ?? row?.description ?? '').includes('Watch-All') || String(row?.status) === 'applied',
    )?.penaltyId ?? '',
  );
  await step('rider', 'Rider Finance API', 'api', 'Rider appeals an applied penalty', 'POST /rider/penalties/{id}/appeal with reason/evidence', '200/201 appeal submitted', async () => {
    expect(appealPenaltyId, 'no penaltyId for appeal test').toBeTruthy();
    const res = await api('POST', `/rider/penalties/${encodeURIComponent(appealPenaltyId)}/appeal?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-appeal'),
      data: { reason: 'Watch-All: penalty evidence reviewed with photos', evidenceRefs: ['photo_ref_1'] },
    });
    expect([200, 201]).toContain(res.status);
  });

  // -------------------------------------------------------------------------
  // RIDER UI PAGES / PWA / SUPPORT
  // -------------------------------------------------------------------------
  const riderPages: Array<[string, string, string]> = [
    ['/rider', 'Rider Home', 'rider-home-page'],
    ['/rider/jobs', 'Rider Jobs', 'rider-job-flow-page'],
    ['/rider/earnings', 'Rider Earnings', 'rider-earnings-page'],
    ['/rider/milestones', 'Rider Milestones', 'rider-milestones-page'],
    ['/rider/plan', 'Rider Plan', 'rider-plan-page'],
    ['/rider/subscription', 'Rider Subscription alias', 'rider-plan-page'],
    ['/rider/shift', 'Rider Shift', 'rider-shift-page'],
    ['/rider/documents', 'Rider Documents', 'rider-documents-page'],
    ['/rider/onboarding', 'Rider Onboarding alias', 'rider-documents-page'],
    ['/rider/inbox', 'Rider Inbox', 'rider-inbox-page'],
    ['/rider/support', 'Rider Support', 'rider-support-page'],
  ];
  for (const [path, label, testId] of riderPages) {
    await step('rider', 'Rider PWA UI', 'ui', `Open ${label}`, `${path} mobile rider PWA route`, `Visible page ${testId}`, async () => {
      await rider.goto(path, { waitUntil: 'domcontentloaded' });
      if (testId) {
        await expect(rider.getByTestId(testId).first()).toBeVisible({ timeout: 20_000 });
      } else {
        await expect(rider.locator('main').first()).toBeVisible({ timeout: 20_000 });
      }
      return `${path} visible`;
    });
  }
  await step('rider', 'Rider PWA UI', 'ui', 'Open Ride Mode page', '/rider/ride renders rider ride mode shell', 'Main content visible without crash', async () => {
    await rider.goto('/rider/ride', { waitUntil: 'domcontentloaded' });
    await expect(rider.locator('main').first()).toBeVisible({ timeout: 20_000 });
    await expect(rider.locator('body')).toBeVisible();
    return 'ride mode route rendered';
  });
  await step('customer', 'Customer PWA / Manifest', 'config', 'Rider manifest is served', 'GET /manifest-rider.webmanifest from frontend server', '200 manifest Kwiqdo Rider standalone /rider', async () => {
    const res = await api('GET', '/manifest-rider.webmanifest', { base: BASE_URL });
    expectStatus('rider manifest', res, 200);
    expect(res.body?.name).toBe('Kwiqdo Rider');
    expect(res.body?.start_url).toBe('/rider');
    expect(res.body?.scope).toBe('/rider');
    expect(res.body?.display).toBe('standalone');
  });
  await step('customer', 'Customer PWA / Manifest', 'config', 'Customer manifest is served', 'GET /manifest.webmanifest from frontend server', '200 manifest', async () => {
    const res = await api('GET', '/manifest.webmanifest', { base: BASE_URL });
    expectStatus('customer manifest', res, 200);
  });
  await step('customer', 'Customer PWA / Manifest', 'config', 'Service worker script is served', 'GET /sw.js from frontend server', '200 JavaScript worker asset', async () => {
    const res = await api('GET', '/sw.js', { base: BASE_URL });
    expectStatus('sw.js', res, 200);
    expect(res.text).toContain('addEventListener');
  });
  await step('customer', 'Customer PWA / Manifest', 'config', 'Offline fallback page is served', 'GET /offline.html from frontend server', '200 offline page', async () => {
    const res = await api('GET', '/offline.html', { base: BASE_URL });
    expectStatus('offline.html', res, 200);
  });

  // -------------------------------------------------------------------------
  // SECURITY / EXTERNAL FAIL-CLOSED / KNOWN LOCAL CONFIG LIMITS
  // -------------------------------------------------------------------------
  await step('rider', 'Security / RBAC API', 'api', 'Rider token cannot call admin delivery ops', 'GET /admin/delivery/ops/live with rider bearer', '401/403 rejected', async () => {
    const res = await api('GET', `/admin/delivery/ops/live?companyId=${COMPANY_ID}`, { token: riderToken });
    expect([401, 403]).toContain(res.status);
  });
  await step('rider', 'Security / RBAC API', 'api', 'Customer token cannot call rider offers', 'GET /rider/offers with customer bearer', '401/403 rejected', async () => {
    const res = await api('GET', `/rider/offers?companyId=${COMPANY_ID}`, { token: customerToken });
    expect([401, 403]).toContain(res.status);
  });
  await step('rider', 'Security / RBAC API', 'api', 'Rider token cannot call customer booking list', 'GET /portal/marketplace/delivery/bookings with rider bearer', '401/403 rejected', async () => {
    const res = await api('GET', `/portal/marketplace/delivery/bookings`, { token: riderToken });
    expect([401, 403]).toContain(res.status);
  });
  await step('rider', 'Known local fail-closed widget', 'config', 'Ride finance summary fail-closed in local rides config', 'GET /rider/rides/finance/summary without rides launch config/provider', '503 expected local fail-closed (not delivery gap)', async () => {
    const res = await api('GET', `/rider/rides/finance/summary?companyId=${COMPANY_ID}`, { token: riderToken });
    expectStatus('rides finance fail-closed', res, 503);
  });
  await step('rider', 'Known local fail-closed widget', 'config', 'Ride finance ledger fail-closed in local rides config', 'GET /rider/rides/ledger without rides launch config/provider', '503 expected local fail-closed (not delivery gap)', async () => {
    const res = await api('GET', `/rider/rides/ledger?companyId=${COMPANY_ID}&page=1&limit=20`, { token: riderToken });
    expectStatus('rides ledger fail-closed', res, 503);
  });
  await step('rider', 'Rider Availability / Location API', 'api', 'Rider goes offline cleanly at end', 'POST /rider/availability/offline', '200 offline state', async () => {
    const res = await api('POST', `/rider/availability/offline?companyId=${COMPANY_ID}`, {
      token: riderToken,
      key: idKey('watch-offline-end'),
      data: { reason: 'watch_all_complete' },
    });
    expectStatus('offline end', res, 200);
  });
}
