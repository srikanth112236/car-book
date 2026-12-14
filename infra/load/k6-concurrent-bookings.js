import http from 'k6/http';
import { check, sleep } from 'k6';

/**
 * 100 concurrent booking writes with lifecycle cleanup.
 *
 * Each VU books the same vehicle on a different future day, then cancels its
 * own booking through the state machine. This proves the slot/allocation locks
 * and the release matrix under concurrency without leaving test bookings.
 *
 * Usage (staging/demo tenant only):
 *   k6 run infra/load/k6-concurrent-bookings.js \
 *     -e BASE_URL=https://api.example.com/api/v1 \
 *     -e LOAD_EMAIL=... -e LOAD_PASSWORD=... -e VUS=100
 *
 * Optional exact payload:
 *   -e BOOKING_BODY='{"bookingType":"self-drive","trip":{"pickup":"A","drop":"B"},...}'
 */
const BASE = (__ENV.BASE_URL || 'http://localhost:4000/api/v1').replace(/\/$/, '');
const EMAIL = __ENV.LOAD_EMAIL || 'demo@gmail.com';
const PASSWORD = __ENV.LOAD_PASSWORD || 'VedaOwner#2026!';
const VUS = Number(__ENV.VUS || 100);

export const options = {
  scenarios: {
    concurrent_bookings: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: '5m',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.98'],
    http_req_duration: ['p(95)<2500'],
  },
};

function login() {
  let res = http.post(
    `${BASE}/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    { headers: { 'content-type': 'application/json' } },
  );
  let body = res.json();
  if (body?.requiresWorkspaceSelection) {
    res = http.post(
      `${BASE}/auth/login`,
      JSON.stringify({ email: EMAIL, password: PASSWORD, companyId: body.workspaces?.[0]?.companyId }),
      { headers: { 'content-type': 'application/json' } },
    );
    body = res.json();
  }
  if (!body?.accessToken) throw new Error(`login failed: ${res.status}`);
  return body.accessToken;
}

export function setup() {
  const token = login();
  const headers = { Authorization: `Bearer ${token}` };
  const branches = http.get(`${BASE}/branches`, { headers }).json();
  const branchId = (Array.isArray(branches) ? branches[0] : branches?.data?.[0])?._id;
  const packages = http.get(`${BASE}/packages/all${branchId ? `?branchId=${branchId}` : ''}`, { headers }).json();
  const pkg = (Array.isArray(packages) ? packages : packages?.data ?? []).find((p) => p?.active !== false);
  const vehicles = http.get(`${BASE}/vehicles?limit=100${branchId ? `&branchId=${branchId}` : ''}`, { headers }).json();
  const list = Array.isArray(vehicles) ? vehicles : vehicles?.data ?? [];
  const vehicle = list.find((v) => String(v?.status || '') === 'Available') || list[0];
  if (!vehicle?._id) throw new Error('No vehicle available for load test');
  return {
    token,
    branchId,
    packageId: pkg?._id,
    vehicleId: vehicle._id,
    exactBody: __ENV.BOOKING_BODY || '',
  };
}

export default function (data) {
  const headers = {
    'content-type': 'application/json',
    Authorization: `Bearer ${data.token}`,
    ...(data.branchId ? { 'x-branch-id': data.branchId } : {}),
  };
  const start = new Date();
  start.setUTCDate(start.getUTCDate() + 3 + __VU);
  start.setUTCHours(10, 0, 0, 0);

  const body = data.exactBody
    ? { ...JSON.parse(data.exactBody), scheduledAt: start.toISOString() }
    : {
        bookingType: 'self-drive',
        branchId: data.branchId,
        vehicleId: data.vehicleId,
        packageId: data.packageId,
        withDriver: false,
        estimatedHours: 4,
        trip: { pickup: `Load test pickup ${__VU}`, drop: `Load test drop ${__VU}` },
        scheduledAt: start.toISOString(),
        notes: `LOADTEST concurrent booking vu=${__VU}`,
      };

  const created = http.post(`${BASE}/bookings`, JSON.stringify(body), {
    headers,
    tags: { phase: 'create' },
  });
  const createOk = check(created, {
    'booking created': (r) => r.status === 201 || r.status === 200,
    'no server error': (r) => r.status < 500,
  });
  if (!createOk) {
    sleep(0.2);
    return;
  }
  const payload = created.json();
  const bookingId = payload?._id || payload?.data?._id || payload?.booking?._id;
  if (!bookingId) return;

  const cancelled = http.post(
    `${BASE}/bookings/${bookingId}/transition`,
    JSON.stringify({ to: 'Cancelled', reason: 'load-test cleanup' }),
    { headers, tags: { phase: 'cancel' } },
  );
  check(cancelled, {
    'booking released': (r) => r.status === 200 || r.status === 201,
    'cancel no server error': (r) => r.status < 500,
  });
  sleep(0.2);
}
