import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAccessTokens, setCustomerAccessToken } from '@/lib/session-memory';
import {
  RidesApiError,
  readCustomerCompanyId,
  ridesCustomerApi,
} from './rides-customer.api';

function json(body: any, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubFetch(handler: (url: string, init: any) => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (input: any, init: any) => handler(String(input), init));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function headersOf(init: any): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

const QUOTE = {
  quoteId: 'rq_1',
  quoteToken: 'signed.quote.token.value',
  expiresAt: '2026-12-21T10:05:00.000Z',
  zoneId: 'zone_a',
  vehicleClass: 'BIKE',
  distanceKm: 6.5,
  durationMin: 18,
  approximate: true,
  fare: { totalChargePaise: 9750, currency: 'INR' },
  rateCardId: 'rc_1',
  rateCardVersion: 1,
  passApplied: false,
  allowedPaymentModes: ['online', 'cash'],
};

const RIDE = {
  rideId: 'rd_1',
  companyId: 'comp_a',
  status: 'searching_driver',
  vehicleClass: 'BIKE',
  fare: { totalChargePaise: 9750, currency: 'INR' },
  pickupOtp: '1234',
};

beforeEach(() => {
  clearAccessTokens();
});

afterEach(() => {
  clearAccessTokens();
  vi.unstubAllGlobals();
});

describe('customer rides API client (Phase 7.1)', () => {
  it('searches real pincode suggestions, resolves centroids and finds nearby PINs without auth', async () => {
    const fetchMock = stubFetch((url, init) => {
      expect(headersOf(init).Authorization).toBeUndefined();
      expect(init.credentials).toBe('omit');
      if (url.includes('/public/marketplace/pincodes?')) {
        expect(url).toContain('q=500081');
        expect(url).toContain('limit=8');
        return json({ rows: [{ pincode: '500081', city: 'Hyderabad', state: 'Telangana' }], total: 1 });
      }
      if (url.includes('/public/marketplace/geo/pincodes/500081')) {
        return json({ pincode: '500081', lat: 17.4483, lng: 78.3915, accuracyKm: 1, precision: 'post-office' });
      }
      if (url.includes('/public/marketplace/geo/pincodes/near?')) {
        expect(url).toContain('lat=17.44');
        expect(url).toContain('lng=78.44');
        expect(url).toContain('radiusKm=5');
        expect(url).toContain('strategy=geo');
        return json({ items: [{ pincode: '500081', lat: 17.4483, lng: 78.3915, distanceKm: 0.4 }] });
      }
      throw new Error(`unexpected url ${url}`);
    });

    const rows = await ridesCustomerApi.searchPincodes('500081');
    expect(rows).toEqual([{ pincode: '500081', city: 'Hyderabad', state: 'Telangana' }]);
    await expect(ridesCustomerApi.searchPincodes('   ')).resolves.toEqual([]);

    const resolved = await ridesCustomerApi.resolvePincode('500081');
    expect(resolved).toMatchObject({ pincode: '500081', lat: 17.4483, lng: 78.3915 });

    const nearby = await ridesCustomerApi.nearbyPincodes(17.44, 78.44, 5, 1);
    expect(nearby[0]).toMatchObject({ pincode: '500081', distanceKm: 0.4 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('checks serviceability with companyId and sends the customer bearer on quotes for pass waivers', async () => {
    setCustomerAccessToken('customer-jwt');
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) =>
        key === 'wh-customer-identity'
          ? JSON.stringify({ companyId: 'comp_a', user: { companyId: 'comp_a' } })
          : null,
      setItem,
      removeItem: vi.fn(),
    });
    expect(readCustomerCompanyId()).toBe('comp_a');

    const calls: Array<{ url: string; init: any; body: any }> = [];
    stubFetch((url, init) => {
      calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
      if (url.includes('/public/rides/serviceability')) {
        return json({
          serviceable: true,
          zoneId: 'zone_a',
          distanceKm: 6.5,
          durationMin: 18,
          distanceSource: 'haversine_approx',
          approximate: true,
          enabledVehicleClasses: ['BIKE', 'AUTO'],
        });
      }
      if (url.includes('/public/rides/quote')) {
        return json(QUOTE);
      }
      throw new Error(`unexpected url ${url}`);
    });

    const svc = await ridesCustomerApi.checkServiceability(
      { pickup: { lat: 17.44, lng: 78.44, pincode: '500081' }, drop: { lat: 17.45, lng: 78.46 } },
      'comp_a',
    );
    expect(svc.serviceable).toBe(true);
    expect(calls[0].url).toContain('/public/rides/serviceability?companyId=comp_a');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].body).toEqual({
      pickup: { lat: 17.44, lng: 78.44, pincode: '500081' },
      drop: { lat: 17.45, lng: 78.46 },
    });
    // Serviceability is public and does not attach a customer token.
    expect(headersOf(calls[0].init).Authorization).toBeUndefined();

    const quote = await ridesCustomerApi.getQuote(
      { pickup: { lat: 17.44, lng: 78.44 }, drop: { lat: 17.45, lng: 78.46 }, vehicleClass: 'BIKE' },
      'comp_a',
    );
    expect(quote.quoteToken).toBe('signed.quote.token.value');
    expect(calls[1].url).toContain('/public/rides/quote?companyId=comp_a');
    expect(headersOf(calls[1].init).Authorization).toBe('Bearer customer-jwt');
    expect(calls[1].init.credentials).toBe('include');
    expect(calls[1].body).toEqual({
      pickup: { lat: 17.44, lng: 78.44 },
      drop: { lat: 17.45, lng: 78.46 },
      vehicleClass: 'BIKE',
    });
  });

  it('sends every customer mutation with its Idempotency-Key and the expected path/body', async () => {
    setCustomerAccessToken('customer-jwt');
    const calls: Array<{ url: string; init: any; body: any }> = [];
    stubFetch((url, init) => {
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, init, body });
      if (url.includes('/portal/rides/rd_1/cancel')) return json({ ride: RIDE, cancelledBy: 'customer', feePaise: 0, refundDuePaise: 0 });
      if (url.includes('/portal/rides/rd_1/payment/order')) return json({ paymentId: 'pay_1', rideId: 'rd_1', provider: 'rides-dev-gateway', providerOrderId: 'dev_order_1', amountPaise: 9750, currency: 'INR', status: 'pending', devMode: true });
      if (url.includes('/portal/rides/rd_1/payment')) return json({ rideId: 'rd_1', status: 'pending', amountDuePaise: 9750, amountPaidPaise: 0 });
      if (url.includes('/portal/rides/rd_1/receipt')) return json({ receiptId: 'rcpt_1', kind: 'ride', rideId: 'rd_1' });
      if (url.includes('/portal/rides/rd_1/share-link')) return json({ url: 'https://app.test/rides/track/tok', token: 'tok', expiresAt: '2026-12-21T14:00:00.000Z' });
      if (url.includes('/portal/rides/rd_1/rate')) return json({ ok: true, rideId: 'rd_1', status: 'rated', message: 'Rating submitted' });
      if (url.includes('/portal/rides/rd%2F1')) return json({ ...RIDE, rideId: 'rd/1' });
      if (url.includes('/portal/rides/rd_1')) return json(RIDE);
      if (url.includes('/portal/rides?limit=10')) return json([RIDE]);
      if (url.endsWith('/portal/rides')) return json(RIDE, 201);
      throw new Error(`unexpected url ${url}`);
    });

    const created = await ridesCustomerApi.createRide(
      { quoteToken: 'signed.quote.token.value', paymentMode: 'online', pickupNote: 'Gate 2' },
      'idem-create-1',
    );
    expect(created.pickupOtp).toBe('1234');

    expect(await ridesCustomerApi.listMyRides(10)).toHaveLength(1);
    expect((await ridesCustomerApi.getRide('rd/1')).rideId).toBe('rd/1');

    const cancelled = await ridesCustomerApi.cancelRide(
      'rd_1',
      { reasonCode: 'changed_plan', note: 'Plans changed' },
      'idem-cancel-1',
    );
    expect(cancelled.feePaise).toBe(0);

    await ridesCustomerApi.getPaymentStatus('rd_1');
    const order = await ridesCustomerApi.createPaymentOrder('rd_1', { mode: 'online' }, 'idem-pay-1');
    expect(order.devMode).toBe(true);
    await ridesCustomerApi.getReceipt('rd_1');
    const share = await ridesCustomerApi.createShareLink('rd_1', 'idem-share-1');
    expect(share.token).toBe('tok');
    const rated = await ridesCustomerApi.rateRide(
      'rd_1',
      { rating: 5, comment: 'Great', tags: ['safe_driving'] },
      'idem-rate-1',
    );
    expect(rated.ok).toBe(true);

    const postCalls = calls.filter((call) => call.init.method === 'POST');
    expect(postCalls.map((call) => call.url.replace(/^.*\/api\/v1/, '').split('?')[0])).toEqual([
      '/portal/rides',
      '/portal/rides/rd_1/cancel',
      '/portal/rides/rd_1/payment/order',
      '/portal/rides/rd_1/share-link',
      '/portal/rides/rd_1/rate',
    ]);
    expect(postCalls.map((call) => headersOf(call.init)['Idempotency-Key'])).toEqual([
      'idem-create-1',
      'idem-cancel-1',
      'idem-pay-1',
      'idem-share-1',
      'idem-rate-1',
    ]);
    for (const call of postCalls) {
      expect(headersOf(call.init).Authorization).toBe('Bearer customer-jwt');
    }
    expect(postCalls[0].body).toEqual({
      quoteToken: 'signed.quote.token.value',
      paymentMode: 'online',
      pickupNote: 'Gate 2',
    });
    expect(postCalls[1].body).toEqual({ reasonCode: 'changed_plan', note: 'Plans changed' });
    expect(postCalls[2].body).toEqual({ mode: 'online' });
    expect(postCalls[3].body).toEqual({});
    expect(postCalls[4].body).toEqual({ rating: 5, comment: 'Great', tags: ['safe_driving'] });

    const getCalls = calls.filter((call) => call.init.method === 'GET');
    expect(getCalls.map((call) => call.url.replace(/^.*\/api\/v1/, ''))).toEqual([
      '/portal/rides?limit=10',
      '/portal/rides/rd%2F1',
      '/portal/rides/rd_1/payment',
      '/portal/rides/rd_1/receipt',
    ]);
    for (const call of getCalls) {
      expect(headersOf(call.init)['Idempotency-Key']).toBeUndefined();
    }
  });

  it('refreshes the customer token once on 401 and retries the request', async () => {
    setCustomerAccessToken('old-token');
    const calls: Array<{ url: string; init: any }> = [];
    stubFetch((url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/auth/refresh')) return json({ accessToken: 'fresh-token' });
      if (url.includes('/portal/rides/rd_1')) {
        if (headersOf(init).Authorization === 'Bearer fresh-token') return json(RIDE);
        return json({ message: 'Invalid or expired customer token' }, 401);
      }
      throw new Error(`unexpected url ${url}`);
    });

    const ride = await ridesCustomerApi.getRide('rd_1');
    expect(ride.rideId).toBe('rd_1');
    expect(calls.map((call) => call.url.replace(/^.*\/api\/v1/, ''))).toEqual([
      '/portal/rides/rd_1',
      '/auth/refresh',
      '/portal/rides/rd_1',
    ]);
    expect(headersOf(calls[0].init).Authorization).toBe('Bearer old-token');
    expect(headersOf(calls[2].init).Authorization).toBe('Bearer fresh-token');
    expect(calls[1].init.credentials).toBe('include');
  });

  it('fails closed on protected routes when no customer session can be restored', async () => {
    const fetchMock = stubFetch((url) => {
      if (url.endsWith('/auth/refresh')) return json({ message: 'No active customer session' }, 401);
      throw new Error('protected endpoint must not be called without a token');
    });
    await expect(ridesCustomerApi.getRide('rd_1')).rejects.toMatchObject({
      name: 'RidesApiError',
      status: 401,
      code: 'RIDE_AUTH_REQUIRED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces backend code/reasonCode/status and joins validation messages', async () => {
    setCustomerAccessToken('customer-jwt');
    stubFetch(() =>
      json(
        {
          code: 'RIDE_QUOTE_EXPIRED',
          reasonCode: 'QUOTE_TTL_ELAPSED',
          message: ['Quote expired', 'Request a fresh quote'],
        },
        409,
      ),
    );
    let caught: unknown;
    try {
      await ridesCustomerApi.createRide({ quoteToken: 'tok' }, 'idem-error-1');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(RidesApiError);
    const apiError = caught as RidesApiError;
    expect(apiError.status).toBe(409);
    expect(apiError.code).toBe('RIDE_QUOTE_EXPIRED');
    expect(apiError.reasonCode).toBe('QUOTE_TTL_ELAPSED');
    expect(apiError.message).toBe('Quote expired, Request a fresh quote');
    expect(apiError.payload.code).toBe('RIDE_QUOTE_EXPIRED');
  });

  it('maps network failures to a retryable status-0 RidesApiError', async () => {
    setCustomerAccessToken('customer-jwt');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network down'); }));
    await expect(ridesCustomerApi.listMyRides()).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
    });
  });

  it('builds public tracking calls and the SSE fallback URL without customer auth', async () => {
    setCustomerAccessToken('customer-jwt');
    const calls: Array<{ url: string; init: any }> = [];
    stubFetch((url, init) => {
      calls.push({ url, init });
      if (url.includes('/events?lastSeq=4')) return json({ events: [{ seq: 5, rideId: 'rd_1', type: 'ride.state_changed' }], nextSeq: 5, hasMore: false });
      if (url.includes('/public/rides/track/tok.en')) return json({ rideId: 'rd_1', status: 'in_progress', etaMin: 4, approximate: true });
      throw new Error(`unexpected url ${url}`);
    });

    const tracking = await ridesCustomerApi.getPublicTracking('tok.en');
    expect(tracking).toMatchObject({ rideId: 'rd_1', status: 'in_progress', etaMin: 4 });
    const poll = await ridesCustomerApi.pollPublicTrackingEvents('tok.en', 4);
    expect(poll.events).toHaveLength(1);
    expect(ridesCustomerApi.publicTrackingStreamUrl('tok/en', 7)).toContain(
      '/public/rides/track/tok%2Fen/stream?lastSeq=7',
    );
    for (const call of calls) {
      expect(headersOf(call.init).Authorization).toBeUndefined();
      expect(call.init.credentials).toBe('omit');
    }
  });
});
