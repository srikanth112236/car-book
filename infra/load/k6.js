import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.BASE_URL || 'http://localhost:4000/api/v1';
const COMPANY = __ENV.COMPANY_ID || '';
const TOKEN = __ENV.ACCESS_TOKEN || '';

export const options = {
  scenarios: {
    read_path: {
      executor: 'ramping-vus',
      startVUs: 5,
      stages: [
        { duration: '2m', target: 50 },
        { duration: '5m', target: 100 },
        { duration: '2m', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.001'],
    http_req_duration: ['p(95)<300', 'p(99)<800'],
  },
};

const headers = () => {
  const h = { 'content-type': 'application/json' };
  if (TOKEN) h.authorization = `Bearer ${TOKEN}`;
  return h;
};

export default function () {
  if (COMPANY) {
    const availability = http.get(
      `${BASE}/public/booking/availability?companyId=${encodeURIComponent(COMPANY)}&assetClass=car`,
      { headers: headers() },
    );
    check(availability, {
      'availability 200': (r) => r.status === 200,
      'availability body': (r) => Boolean(r.body && r.body.length > 2),
    });
  }

  if (TOKEN) {
    const bookings = http.get(`${BASE}/bookings?limit=20`, { headers: headers() });
    check(bookings, { 'bookings 200': (r) => r.status === 200 });

    const dashboard = http.get(`${BASE}/availability/dashboard`, { headers: headers() });
    check(dashboard, { 'dashboard 200': (r) => r.status === 200 });
  }

  sleep(1);
}
