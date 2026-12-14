import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = (__ENV.BASE_URL || 'http://localhost:4100/api/v1').replace(/\/$/, '');
const EMAIL = __ENV.LOAD_EMAIL || 'demo@gmail.com';
const PASSWORD = __ENV.LOAD_PASSWORD || 'VedaOwner#2026!';
const PATHS = ['/vehicles?limit=20', '/bookings?limit=20', '/reports/branch-pnl', '/reports/consolidated', '/fleet-ops/summary', '/availability/dashboard'];

export const options = {
  scenarios: {
    ten_x_read_paths: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 80),
      duration: __ENV.DURATION || '10m',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: [`p(95)<${__ENV.P95_MS || 1500}`],
  },
};

export function setup() {
  let res = http.post(`${BASE}/auth/login`, JSON.stringify({ email: EMAIL, password: PASSWORD }), {
    headers: { 'content-type': 'application/json' },
  });
  let body = res.json();
  if (body.requiresWorkspaceSelection) {
    const companyId = body.workspaces?.[0]?.companyId;
    res = http.post(`${BASE}/auth/login`, JSON.stringify({ email: EMAIL, password: PASSWORD, companyId }), {
      headers: { 'content-type': 'application/json' },
    });
    body = res.json();
  }
  if (!body.accessToken) throw new Error('login failed');
  return { token: body.accessToken };
}

export default function (data) {
  const path = PATHS[Math.floor(Math.random() * PATHS.length)];
  const res = http.get(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${data.token}` },
    tags: { path },
  });
  check(res, { 'status < 500': (r) => r.status < 500 });
  sleep(1);
}
