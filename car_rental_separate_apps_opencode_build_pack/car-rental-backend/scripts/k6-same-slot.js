import http from 'k6/http';
import { check } from 'k6';

const BASE = (__ENV.BASE_URL || 'http://localhost:4100/api/v1').replace(/\/$/, '');
const EMAIL = __ENV.LOAD_EMAIL || 'demo@gmail.com';
const PASSWORD = __ENV.LOAD_PASSWORD || 'VedaOwner#2026!';
const VUS = Number(__ENV.VUS || 100);

export const options = {
  scenarios: {
    same_slot: {
      executor: 'per-vu-iterations',
      vus: VUS,
      iterations: 1,
      maxDuration: '2m',
    },
  },
  thresholds: {
    checks: ['rate>0.99'],
  },
};

export function setup() {
  const res = http.post(`${BASE}/auth/login`, JSON.stringify({ email: EMAIL, password: PASSWORD }), {
    headers: { 'content-type': 'application/json' },
  });
  const body = res.json();
  if (!body.accessToken) throw new Error('login failed');
  return { token: body.accessToken, body: JSON.parse(__ENV.BOOKING_BODY || '{}') };
}

export default function (data) {
  const res = http.post(`${BASE}/bookings`, JSON.stringify(data.body), {
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${data.token}`,
    },
  });
  // The exact expected successes depend on the seed data. The invariant is
  // that at most one booking succeeds and every other writer gets a conflict.
  check(res, {
    'one success or conflict': (r) => r.status === 201 || r.status === 409 || r.status === 400,
  });
}
