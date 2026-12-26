import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const API_BASE = process.env.E2E_API_URL ?? 'http://localhost:4200/api/v1';
export const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:5185';
export const COMPANY_ID = 'comp_demo_seed01';
export const ADMIN_CREDENTIALS = {
  email: process.env.E2E_ADMIN_EMAIL ?? 'srikanth1@gmail.com',
  password: process.env.E2E_ADMIN_PASSWORD ?? 'Admin@123',
};
export const RIDER_OTP = process.env.E2E_RIDER_OTP ?? '123456';
export const RIDER_JOB_OTP = process.env.E2E_RIDER_JOB_OTP ?? '123456';
export const REALTIME_JOB_OTP = process.env.E2E_REALTIME_JOB_OTP ?? '123456';

export const RIDERS = {
  bengaluru: { riderId: 'rider_e2e_realtime_1', phone: '9000000099', name: 'E2E Realtime Rider One' },
  mumbai: { riderId: 'rider_e2e_realtime_2', phone: '9000000098', name: 'E2E Realtime Rider Two' },
  pwa: { riderId: 'rider_e2e_realtime_3', phone: '9000000097', name: 'E2E Realtime Rider Three' },
  tracking: { riderId: 'rider_e2e_realtime_4', phone: '9000000096', name: 'E2E Realtime Rider Four' },
  actions: { riderId: 'rider_e2e_realtime_5', phone: '9000000095', name: 'E2E Realtime Rider Five' },
  negative: { riderId: 'rider_e2e_realtime_6', phone: '9000000094', name: 'E2E Realtime Rider Six' },
  security: { riderId: 'rider_e2e_realtime_7', phone: '9000000093', name: 'E2E Realtime Rider Seven' },
  onboard: { riderId: 'rider_e2e_realtime_8', phone: '9000000092', name: 'E2E Realtime Onboarding Rider' },
  push: { riderId: 'rider_e2e_realtime_9', phone: '9000000091', name: 'E2E Realtime Push Rider' },
} as const;

export const RIDER_PHONE = RIDERS.bengaluru.phone;
export const E2E_CUSTOMER_PASSWORD = 'E2eCustomer#2026';
export const CUSTOMERS = [
  { email: 'e2e.customer1@example.test', phone: '9000000011', name: 'E2E Customer 1' },
  { email: 'e2e.customer2@example.test', phone: '9000000012', name: 'E2E Customer 2' },
  { email: 'e2e.customer3@example.test', phone: '9000000013', name: 'E2E Customer 3' },
  { email: 'e2e.customer4@example.test', phone: '9000000014', name: 'E2E Customer 4' },
  { email: 'e2e.customer5@example.test', phone: '9000000015', name: 'E2E Customer 5' },
] as const;

const customerTokens = new WeakMap<object, Map<string, string>>();

/** Login a seeded verified CUSTOMER account via API (real backend) and return its access token. */
export async function apiCustomerSession(
  request: APIRequestContext,
  email: string = CUSTOMERS[0].email,
): Promise<{ accessToken: string; email: string }> {
  void request;
  let byEmail = customerTokens.get(apiCustomerSession as any);
  if (!byEmail) {
    byEmail = new Map();
    customerTokens.set(apiCustomerSession as any, byEmail);
  }
  const cached = byEmail.get(email);
  if (cached) return { accessToken: cached, email };
  // Use Node fetch (not the Playwright request jar) so customer login cookies
  // never pollute tests that assert unauthenticated/cookie-less behaviour.
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email,
      password: E2E_CUSTOMER_PASSWORD,
      role: 'CUSTOMER',
      companyId: COMPANY_ID,
    }),
  });
  const text = await res.text();
  expect(res.status, `customer login failed for ${email}: ${text.slice(0, 300)}`).toBe(200);
  const body = text ? JSON.parse(text) : {};
  const token = String(body.accessToken ?? '');
  expect(token.length, 'customer login did not return an access token').toBeGreaterThan(20);
  byEmail.set(email, token);
  return { accessToken: token, email };
}

/** Put a seeded customer refresh cookie into the browser context (use before loading /delivery). */
export async function loginSeededCustomerInBrowser(
  page: Page,
  email: string = CUSTOMERS[0].email,
): Promise<void> {
  const res = await page.request.post(`${API_BASE}/auth/login`, {
    data: { email, password: E2E_CUSTOMER_PASSWORD, role: 'CUSTOMER', companyId: COMPANY_ID },
  });
  expect(res.status(), `browser customer login failed for ${email}: ${(await res.text()).slice(0, 300)}`).toBe(200);
}

/** Dev/test-only outbox reader for customer signup email verification tokens. */
export async function apiCustomerDevVerification(
  request: APIRequestContext,
  email: string,
): Promise<{ token: string; verificationUrl: string; expiresAt: string }> {
  const res = await request.get(
    `${API_BASE}/portal/auth/dev/verification?email=${encodeURIComponent(email)}`,
  );
  const text = await res.text();
  expect(res.status(), `dev verification outbox failed: ${text.slice(0, 300)}`).toBe(200);
  const body = text ? JSON.parse(text) : {};
  expect(String(body.token ?? '').length, 'dev verification token missing').toBeGreaterThan(20);
  return body;
}

export interface CityCase {
  city: string;
  state: string;
  zoneId: string;
  pinA: string;
  pinB: string;
  areaA: string;
  areaB: string;
  pickup: { lat: number; lng: number };
  drop: { lat: number; lng: number };
}

export const CITIES: CityCase[] = [
  {
    city: 'Bengaluru', state: 'Karnataka', zoneId: 'zone_blr_pilot', pinA: '560001', pinB: '560034',
    areaA: 'MG Road', areaB: 'Koramangala',
    pickup: { lat: 12.971599, lng: 77.594563 }, drop: { lat: 12.92527, lng: 77.632477 },
  },
  {
    city: 'Mumbai', state: 'Maharashtra', zoneId: 'zone_e2e_mumbai', pinA: '400001', pinB: '400051',
    areaA: 'Fort', areaB: 'Bandra',
    pickup: { lat: 18.939167, lng: 72.837556 }, drop: { lat: 19.05915, lng: 72.844285 },
  },
  {
    city: 'New Delhi', state: 'Delhi', zoneId: 'zone_e2e_delhi', pinA: '110001', pinB: '110017',
    areaA: 'Connaught Place', areaB: 'Saket',
    pickup: { lat: 28.627642, lng: 77.218011 }, drop: { lat: 28.531974, lng: 77.214617 },
  },
  {
    city: 'Hyderabad', state: 'Telangana', zoneId: 'zone_e2e_hyderabad', pinA: '500001', pinB: '500081',
    areaA: 'Afzalgunj', areaB: 'Gachibowli',
    pickup: { lat: 17.393139, lng: 78.476278 }, drop: { lat: 17.447389, lng: 78.39625 },
  },
  {
    city: 'Pune', state: 'Maharashtra', zoneId: 'zone_e2e_pune', pinA: '411001', pinB: '411045',
    areaA: 'Camp', areaB: 'Baner',
    pickup: { lat: 18.523222, lng: 73.875861 }, drop: { lat: 18.56995, lng: 73.76615 },
  },
  {
    city: 'Chennai', state: 'Tamil Nadu', zoneId: 'zone_e2e_chennai', pinA: '600001', pinB: '600040',
    areaA: 'Parrys', areaB: 'Anna Nagar',
    pickup: { lat: 13.092972, lng: 80.2915 }, drop: { lat: 13.045361, lng: 80.237611 },
  },
];

export const BLR = CITIES[0];
export const MUMBAI = CITIES[1];

/**
 * Same-pincode local hops used for the realtime geofence-verified rider flow.
 * The real location policy rejects teleports (>120 km/h + GPS accuracy) between
 * pings; travelling 8-16 km across a city takes real minutes, so the realtime
 * browser flow books a valid local delivery inside one pincode (pickup and drop
 * share the pincode centroid). Multi-city cross-area routes are covered in the
 * delivery desk spec.
 */
export const LOCAL_HOPS = [
  {
    city: 'Bengaluru',
    pinA: BLR.pinA,
    pinB: BLR.pinA,
    areaA: 'MG Road',
    areaB: 'Tasker Town',
    geo: BLR.pickup,
    rider: RIDERS.bengaluru,
  },
  {
    city: 'Mumbai',
    pinA: MUMBAI.pinA,
    pinB: MUMBAI.pinA,
    areaA: 'Fort',
    areaB: 'Churchgate',
    geo: MUMBAI.pickup,
    rider: RIDERS.mumbai,
  },
] as const;

let cachedAdminToken = '';

export async function adminToken(request: APIRequestContext): Promise<string> {
  if (cachedAdminToken) return cachedAdminToken;
  const res = await request.post(`${API_BASE}/auth/login`, { data: ADMIN_CREDENTIALS });
  expect(res.status(), `admin login failed: ${await res.text()}`).toBe(200);
  const body = await res.json();
  cachedAdminToken = String(body.accessToken ?? body.token ?? '');
  expect(cachedAdminToken.length).toBeGreaterThan(20);
  return cachedAdminToken;
}

export async function adminAuthHeaders(request: APIRequestContext): Promise<Record<string, string>> {
  return { Authorization: `Bearer ${await adminToken(request)}` };
}

export async function adminListJobs(
  request: APIRequestContext,
  query: Record<string, string | number> = {},
): Promise<any[]> {
  // Company scope comes from the admin bearer token; the global ValidationPipe
  // rejects unknown query params such as companyId on AdminListQueryDto.
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) params.set(key, String(value));
  const qs = params.toString();
  const res = await request.get(`${API_BASE}/admin/delivery/jobs${qs ? `?${qs}` : ''}`, {
    headers: await adminAuthHeaders(request),
  });
  expect(res.status(), `admin list jobs failed: ${await res.text()}`).toBe(200);
  const body = await res.json();
  return Array.isArray(body) ? body : Array.isArray(body?.rows) ? body.rows : [];
}

export async function findJobByNumber(
  request: APIRequestContext,
  jobNumber: string,
): Promise<any> {
  const rows = await adminListJobs(request, { q: jobNumber, limit: 20 });
  const match = rows.find((row) => String(row.jobNumber) === jobNumber || String(row.jobId) === jobNumber);
  expect(match, `admin job lookup failed for ${jobNumber}`).toBeTruthy();
  return match;
}

export async function adminRedispatch(
  request: APIRequestContext,
  jobId: string,
  reason = 'Realtime E2E dispatch',
): Promise<any> {
  const res = await request.post(`${API_BASE}/admin/delivery/jobs/${encodeURIComponent(jobId)}/redispatch`, {
    headers: {
      ...(await adminAuthHeaders(request)),
      'Idempotency-Key': `e2e-redispatch-${jobId}-${Date.now()}`,
    },
    data: { reason },
  });
  const text = await res.text();
  expect(res.status(), `redispatch failed: ${text}`).toBe(200);
  return text ? JSON.parse(text) : {};
}

export function jobIdFromTrackingToken(token: string): string {
  const part = String(token).split('.')[0];
  const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  return String(payload.jobId ?? '');
}

export function uniquePhone(prefix = '98765'): string {
  const tail = String(Date.now()).slice(-5) + String(Math.floor(Math.random() * 100)).padStart(2, '0');
  return `${prefix}${tail}`.slice(0, 10);
}

export interface RouteBookingInput {
  pinA: string;
  areaA: string;
  pinB: string;
  areaB: string;
  description?: string;
  phone?: string;
  name?: string;
  vehicleClass?: '2W' | '3W';
  notes?: string;
  paymentMode?: 'prepaid' | 'cod';
  termsAccepted?: boolean;
  /** Seeded verified customer account used to authenticate the booking. */
  customerEmail?: string;
}

export function routePayload(input: RouteBookingInput): Record<string, any> {
  return {
    pickup: { pincode: input.pinA, locality: input.areaA },
    drop: { pincode: input.pinB, locality: input.areaB },
    parcel: {
      category: 'small_parcel',
      description: input.description ?? 'Realtime E2E parcel',
      weightKg: 2,
      dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
      declaredValue: 2500,
      fragile: false,
      coldChain: false,
      loadingHelp: false,
      prohibitedAttestation: true,
    },
  };
}

export async function apiServiceability(
  request: APIRequestContext,
  input: RouteBookingInput,
): Promise<{ status: number; body: any }> {
  const res = await request.post(
    `${API_BASE}/public/marketplace/delivery/serviceability?companyId=${COMPANY_ID}`,
    { data: routePayload(input) },
  );
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function apiQuote(
  request: APIRequestContext,
  input: RouteBookingInput,
): Promise<{ status: number; body: any }> {
  const res = await request.post(
    `${API_BASE}/public/marketplace/delivery/quote?companyId=${COMPANY_ID}`,
    { data: { ...routePayload(input), vehicleClass: input.vehicleClass ?? '2W' } },
  );
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function apiBookFromQuote(
  request: APIRequestContext,
  quoteToken: string,
  input: RouteBookingInput,
): Promise<{ status: number; body: any; key: string }> {
  const key = `e2e-book-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const session = await apiCustomerSession(
    request,
    input.customerEmail ?? CUSTOMERS[0].email,
  );
  const res = await request.post(`${API_BASE}/portal/marketplace/delivery/book`, {
    headers: {
      'Idempotency-Key': key,
      Authorization: `Bearer ${session.accessToken}`,
    },
    data: {
      quoteToken,
      contact: {
        name: input.name ?? 'Asha Rao',
        phone: input.phone ?? uniquePhone(),
        email: input.customerEmail ?? 'asha@example.com',
      },
      termsAccepted: input.termsAccepted ?? true,
      paymentMode: input.paymentMode ?? 'prepaid',
      ...(input.notes ? { notes: input.notes } : {}),
    },
  });
  return { status: res.status(), body: await res.json().catch(() => null), key };
}

export interface ApiBookingResult {
  jobId: string;
  jobNumber: string;
  trackingToken: string;
  trackingUrl: string;
  total: number;
  phone: string;
  status: string;
  body: any;
}

export async function createDeliveryBookingApi(
  request: APIRequestContext,
  input: RouteBookingInput,
): Promise<ApiBookingResult> {
  const phone = input.phone ?? uniquePhone();
  const withPhone = { ...input, phone };
  const svc = await apiServiceability(request, withPhone);
  expect(svc.status, `serviceability failed: ${JSON.stringify(svc.body)}`).toBe(200);
  expect(svc.body?.serviceable, `not serviceable: ${JSON.stringify(svc.body)}`).toBe(true);
  const quote = await apiQuote(request, withPhone);
  expect(quote.status, `quote failed: ${JSON.stringify(quote.body)}`).toBe(200);
  expect(quote.body?.quoteToken).toBeTruthy();
  const book = await apiBookFromQuote(request, quote.body.quoteToken, withPhone);
  expect(book.status, `booking failed: ${JSON.stringify(book.body)}`).toBe(201);
  return {
    jobId: String(book.body.jobId),
    jobNumber: String(book.body.jobNumber),
    trackingToken: String(book.body.trackingToken),
    trackingUrl: String(book.body.trackingUrl),
    total: Number(book.body.total),
    phone,
    status: String(book.body.status ?? 'booked'),
    body: book.body,
  };
}

export async function apiRiderSession(
  request: APIRequestContext,
  phone: string,
  deviceId = 'e2e-playwright-rider',
): Promise<{ accessToken: string; riderId: string }> {
  // Per-rider OTP cooldown (60s) can still be active when specs run back to
  // back; wait it out (bounded) instead of failing setup.
  let reqBody: any = null;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const reqRes = await request.post(`${API_BASE}/rider/auth/otp/request?companyId=${COMPANY_ID}`, {
      data: { phone, deviceId },
    });
    const reqText = await reqRes.text();
    if (reqRes.status() === 429 && attempt < 15) {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      continue;
    }
    expect(reqRes.status(), `rider OTP request failed: ${reqText}`).toBe(200);
    reqBody = reqText ? JSON.parse(reqText) : {};
    break;
  }
  expect(reqBody?.requestId, 'rider OTP request did not return a requestId').toBeTruthy();
  const verifyRes = await request.post(`${API_BASE}/rider/auth/otp/verify?companyId=${COMPANY_ID}`, {
    headers: { 'Idempotency-Key': `e2e-rider-verify-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` },
    data: { phone, otp: RIDER_OTP, deviceId, otpRequestId: reqBody.requestId },
  });
  const verifyText = await verifyRes.text();
  expect(verifyRes.status(), `rider OTP verify failed: ${verifyText}`).toBe(200);
  const verifyBody = JSON.parse(verifyText);
  expect(String(verifyBody.accessToken ?? '').length).toBeGreaterThan(20);
  return { accessToken: String(verifyBody.accessToken), riderId: String(verifyBody.riderId ?? '') };
}

export async function apiRiderOnline(
  request: APIRequestContext,
  riderToken: string,
  geo: { lat: number; lng: number },
): Promise<any> {
  const res = await request.post(`${API_BASE}/rider/availability/online?companyId=${COMPANY_ID}`, {
    headers: {
      Authorization: `Bearer ${riderToken}`,
      'Idempotency-Key': `e2e-online-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    },
    data: { geo, accuracyM: 8 },
  });
  const text = await res.text();
  expect(res.status(), `rider online failed: ${text}`).toBe(200);
  return text ? JSON.parse(text) : {};
}

export async function apiRiderOffline(
  request: APIRequestContext,
  riderToken: string,
): Promise<void> {
  const res = await request.post(`${API_BASE}/rider/availability/offline?companyId=${COMPANY_ID}`, {
    headers: {
      Authorization: `Bearer ${riderToken}`,
      'Idempotency-Key': `e2e-offline-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    },
    data: { reason: 'e2e_cleanup' },
  });
  expect([200, 409], `rider offline failed: ${await res.text()}`).toContain(res.status());
}

export async function apiRiderLocationPing(
  request: APIRequestContext,
  riderToken: string,
  input: { lat: number; lng: number; accuracyM?: number; seq: number; jobId?: string; deviceId?: string },
): Promise<{ status: number; body: any }> {
  const res = await request.post(`${API_BASE}/rider/location?companyId=${COMPANY_ID}`, {
    headers: { Authorization: `Bearer ${riderToken}` },
    data: {
      lat: input.lat,
      lng: input.lng,
      accuracyM: input.accuracyM ?? 8,
      seq: input.seq,
      ts: new Date().toISOString(),
      ...(input.jobId ? { jobId: input.jobId } : {}),
      ...(input.deviceId ? { deviceId: input.deviceId } : {}),
      platform: 'pwa',
      appVersion: '1.0.0-e2e',
    },
  });
  const text = await res.text();
  return { status: res.status(), body: text ? JSON.parse(text) : null };
}

export async function apiTracking(
  request: APIRequestContext,
  trackingToken: string,
): Promise<{ status: number; body: any }> {
  const res = await request.get(
    `${API_BASE}/public/marketplace/delivery/track/${encodeURIComponent(trackingToken)}?companyId=${COMPANY_ID}`,
  );
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function apiPublicProofVerify(
  request: APIRequestContext,
  jobId: string,
  trackingToken: string,
  body: { stage: 'pickup' | 'drop'; otp: string; photoIds?: string[]; signatureId?: string },
): Promise<{ status: number; body: any; key: string }> {
  const key = `e2e-proof-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const res = await request.post(
    `${API_BASE}/public/marketplace/delivery/bookings/${encodeURIComponent(jobId)}/proof/verify?token=${encodeURIComponent(trackingToken)}`,
    { headers: { 'Idempotency-Key': key }, data: body },
  );
  return { status: res.status(), body: await res.json().catch(() => null), key };
}

export async function apiPublicRate(
  request: APIRequestContext,
  jobId: string,
  trackingToken: string,
  body: { rating: number; comment?: string; tags?: string[] },
): Promise<{ status: number; body: any; key: string }> {
  const key = `e2e-rate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  const res = await request.post(
    `${API_BASE}/public/marketplace/delivery/bookings/${encodeURIComponent(jobId)}/rate?token=${encodeURIComponent(trackingToken)}`,
    { headers: { 'Idempotency-Key': key }, data: body },
  );
  return { status: res.status(), body: await res.json().catch(() => null), key };
}

export async function publicCancelBooking(
  request: APIRequestContext,
  jobId: string,
  token: string,
  reason = 'changed_plan',
  key?: string,
): Promise<{ status: number; body: any; key: string }> {
  const idemKey = key ?? `e2e-cancel-${jobId}-${Date.now().toString(36)}`;
  const res = await request.post(
    `${API_BASE}/public/marketplace/delivery/bookings/${encodeURIComponent(jobId)}/cancel?token=${encodeURIComponent(token)}`,
    {
      headers: { 'Idempotency-Key': idemKey },
      data: { reason },
    },
  );
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status(), body, key: idemKey };
}

export async function apiRiderOffers(
  request: APIRequestContext,
  riderToken: string,
): Promise<any[]> {
  const res = await request.get(`${API_BASE}/rider/offers?companyId=${COMPANY_ID}`, {
    headers: { Authorization: `Bearer ${riderToken}` },
  });
  const text = await res.text();
  expect(res.status(), `rider offers failed: ${text}`).toBe(200);
  const body = text ? JSON.parse(text) : [];
  return Array.isArray(body) ? body : [];
}

export async function apiRiderAcceptOffer(
  request: APIRequestContext,
  riderToken: string,
  offerId: string,
): Promise<any> {
  const res = await request.post(
    `${API_BASE}/rider/offers/${encodeURIComponent(offerId)}/accept?companyId=${COMPANY_ID}`,
    {
      headers: {
        Authorization: `Bearer ${riderToken}`,
        'Idempotency-Key': `e2e-accept-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      },
      data: {},
    },
  );
  const text = await res.text();
  expect(res.status(), `rider accept failed: ${text}`).toBe(200);
  return text ? JSON.parse(text) : {};
}

export async function apiRiderActiveJob(
  request: APIRequestContext,
  riderToken: string,
): Promise<any | null> {
  const res = await request.get(`${API_BASE}/rider/jobs/active?companyId=${COMPANY_ID}`, {
    headers: { Authorization: `Bearer ${riderToken}` },
  });
  const text = await res.text();
  if (res.status() === 404) return null;
  expect(res.status(), `rider active job failed: ${text}`).toBe(200);
  return text ? JSON.parse(text) : null;
}

export async function apiRiderArrive(
  request: APIRequestContext,
  riderToken: string,
  jobId: string,
  stage: 'pickup' | 'drop',
  geo: { lat: number; lng: number },
  accuracyM = 8,
): Promise<{ status: number; body: any }> {
  const res = await request.post(
    `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/arrived-${stage}?companyId=${COMPANY_ID}`,
    {
      headers: {
        Authorization: `Bearer ${riderToken}`,
        'Idempotency-Key': `e2e-arrive-${stage}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      },
      data: { geo, accuracyM },
    },
  );
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function apiRiderPickupVerify(
  request: APIRequestContext,
  riderToken: string,
  jobId: string,
  body: { otp: string; photoIds: string[]; sealIntact?: boolean },
): Promise<{ status: number; body: any }> {
  const res = await request.post(
    `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/pickup-verify?companyId=${COMPANY_ID}`,
    {
      headers: {
        Authorization: `Bearer ${riderToken}`,
        'Idempotency-Key': `e2e-pickup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      },
      data: body,
    },
  );
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function apiRiderDeliverVerify(
  request: APIRequestContext,
  riderToken: string,
  jobId: string,
  body: { otp: string; photoIds: string[]; signatureId?: string; receiverName?: string },
): Promise<{ status: number; body: any }> {
  const res = await request.post(
    `${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/deliver-verify?companyId=${COMPANY_ID}`,
    {
      headers: {
        Authorization: `Bearer ${riderToken}`,
        'Idempotency-Key': `e2e-deliver-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      },
      data: body,
    },
  );
  return { status: res.status(), body: await res.json().catch(() => null) };
}

export async function dismissCookies(page: Page): Promise<void> {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 2500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

export function attachErrorMonitor(page: Page, label: string): { pageErrors: string[]; consoleErrors: string[] } {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(`${label}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // Browser network logs for intentionally exercised 4xx responses are asserted separately.
    if (/Failed to load resource: the server responded with a status of 4\d\d/.test(text)) return;
    consoleErrors.push(`${label}: ${text}`);
  });
  return { pageErrors, consoleErrors };
}

export function assertNoPageErrors(monitor: { pageErrors: string[]; consoleErrors: string[] }): void {
  expect(monitor.pageErrors, `uncaught page errors:\n${monitor.pageErrors.join('\n')}`).toEqual([]);
  expect(monitor.consoleErrors, `unexpected console errors:\n${monitor.consoleErrors.join('\n')}`).toEqual([]);
}

export async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  // Poll briefly so in-flight route/View Transitions (which temporarily keep the
  // outgoing snapshot in the document) settle; a persistent overflow still fails.
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      { timeout: 4_000, message: `${label}: horizontal overflow did not settle` },
    )
    .toBeLessThanOrEqual(2);
}

export async function fillDeliveryParcel(page: Page, overrides: { weightKg?: string; description?: string } = {}): Promise<void> {
  await page.getByRole('group', { name: 'Parcel type' }).getByRole('button', { name: 'Small parcel' }).click();
  await page.getByLabel('Weight (kg)').fill(overrides.weightKg ?? '2');
  await page.getByLabel('Length (cm)').fill('20');
  await page.getByLabel('Width (cm)').fill('15');
  await page.getByLabel('Height (cm)').fill('10');
  await page.getByLabel('Declared value').fill('2500');
  await page.getByLabel('Parcel description').fill(overrides.description ?? 'E2E books');
  await page.getByLabel(/I confirm this parcel is not prohibited/).check();
}

export async function fillDeliveryRoute(page: Page, pinA: string, areaA: string, pinB: string, areaB: string): Promise<void> {
  await page.getByLabel('Pickup pincode').fill(pinA);
  await page.getByLabel('Pickup locality / area').fill(areaA);
  await page.getByLabel('Drop pincode').fill(pinB);
  await page.getByLabel('Drop locality / area').fill(areaB);
}

export async function fillDeliveryContact(
  page: Page,
  contact: { name: string; phone: string; email?: string; notes?: string } = {
    name: 'Asha Rao',
    phone: '9876543210',
    email: 'asha@example.com',
    notes: 'E2E realtime booking',
  },
): Promise<void> {
  await page.getByLabel('Contact name').fill(contact.name);
  await page.getByLabel('Contact phone').fill(contact.phone);
  await page.getByLabel('Email (optional)').fill(contact.email ?? '');
  await page.getByLabel('Notes for the rider').fill(contact.notes ?? '');
  await page.getByLabel(/I accept the terms and the cancellation policy/).check();
}

export async function waitForDeliveryQuote(page: Page, timeout = 20_000): Promise<void> {
  await expect(page.getByTestId('delivery-quote')).toBeVisible({ timeout });
  await expect(page.getByTestId('delivery-quote-total')).toBeVisible();
}

export async function loginStaffViaUi(page: Page, email = ADMIN_CREDENTIALS.email, password = ADMIN_CREDENTIALS.password): Promise<void> {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: /Sign In/i }).click();
  const picker = page.getByRole('heading', { name: 'Choose a business' });
  if (await picker.waitFor({ timeout: 5000 }).then(() => true).catch(() => false)) {
    await page.getByRole('button', { name: new RegExp(COMPANY_ID) }).first().click();
    await page.getByRole('button', { name: 'Continue to workspace' }).click();
  }
  await page.waitForURL(/\/(admin|superadmin|support|vendor)\//, { timeout: 30_000 });
}

export async function riderLoginViaUi(
  page: Page,
  phone: string = RIDER_PHONE,
  geo: { lat: number; lng: number } = BLR.pickup,
): Promise<string> {
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: geo.lat, longitude: geo.lng, accuracy: 8 });
  await page.goto('/rider', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('rider-auth-screen')).toBeVisible();
  await page.getByTestId('rider-phone-input').fill(phone);
  // Per-IP OTP throttling can be active when specs run back to back; wait it
  // out (bounded) instead of failing setup.
  const notice = page.getByTestId('rider-auth-notice');
  const authError = page.getByTestId('rider-auth-error');
  const throttleWaitMs = (errorText: string): number => {
    const match = errorText.match(/wait\s+(\d+)s/i);
    if (match) return (Number(match[1]) + 2) * 1000;
    // Per-IP OTP throttle is a 60s window; retrying every few seconds would
    // keep the bucket saturated, so wait for the window to drain.
    return 65_000;
  };
  let sent = false;
  for (let attempt = 0; attempt < 6 && !sent; attempt += 1) {
    await page.getByTestId('rider-request-otp').click();
    const outcome = await Promise.race([
      notice.filter({ hasText: 'OTP sent' }).waitFor({ timeout: 12_000 }).then(() => 'sent' as const),
      authError.waitFor({ timeout: 12_000 }).then(() => 'error' as const),
    ]).catch(() => 'timeout' as const);
    if (outcome === 'sent') {
      sent = true;
      break;
    }
    const errorText = outcome === 'error' ? await authError.innerText().catch(() => '') : '';
    if (!/too many|throttl|wait \d+s|rate/i.test(errorText)) {
      throw new Error(`rider OTP request failed in UI: ${errorText || outcome}`);
    }
    await page.waitForTimeout(throttleWaitMs(errorText));
  }
  expect(sent, 'rider OTP was never sent from the UI (throttle persisted)').toBe(true);
  await page.getByTestId('rider-otp-input').fill(RIDER_OTP);
  await page.getByTestId('rider-verify-otp').click();
  await expect(page.getByTestId('rider-home-page')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('rider-app-shell')).toBeVisible();
  const token = await page.evaluate(() => localStorage.getItem('wh-rider-access-token'));
  expect(token && token.length > 20).toBe(true);
  return token as string;
}

export async function riderTokenFromPage(page: Page): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem('wh-rider-access-token'));
  expect(token && token.length > 20, 'rider access token missing in localStorage').toBe(true);
  return token as string;
}
