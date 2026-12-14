import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = (__ENV.BASE_URL || 'http://localhost:4100/api/v1').replace(/\/$/, '');
const EMAIL = __ENV.LOAD_EMAIL || 'demo@gmail.com';
const PASSWORD = __ENV.LOAD_PASSWORD || 'VedaOwner#2026!';
const PATHS = ['/health/ready', '/vehicles?limit=10', '/bookings?limit=10', '/fleet-ops/summary'];

export const options = {
  scenarios: {
    soak_24h: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 20),
      duration: __ENV.DURATION || '24h',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: [`p(95)<${__ENV.P95_MS || 1500}`],
  },
};

export function setup() {
  const res = http.post(`${BASE}/auth/login`, JSON.stringify({ email: EMAIL, password: PASSWORD }), {
    headers: { 'content-type': 'application/json' },
  });
  const body = res.json();
  return { token: body.accessToken };
}

export default function (data) {
  const path = PATHS[Math.floor(Math.random() * PATHS.length)];
  const res = http.get(`${BASE}${path}`, {
    headers: data.token ? { Authorization: `Bearer ${data.token}` } : {},
    tags: { path },
  });
  check(res, { 'status < 500': (r) => r.status < 500 });
  sleep(2);
}
