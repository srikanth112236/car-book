import * as fs from 'fs';
import * as path from 'path';

describe('OpenAPI route contract', () => {
  const file = path.resolve(process.cwd(), 'openapi.json');
  const required: [string, string][] = [
    ['post', '/api/v1/auth/login'],
    ['post', '/api/v1/auth/refresh'],
    ['post', '/api/v1/auth/logout'],
    ['get', '/api/v1/bookings'],
    ['post', '/api/v1/bookings'],
    ['get', '/api/v1/allocations'],
    ['get', '/api/v1/outbox'],
    ['get', '/api/v1/payments/reconciliation'],
    ['get', '/api/v1/superadmin/subscription-matrix'],
    ['get', '/api/v1/waitlist'],
    ['get', '/api/v1/recurring-bookings'],
    ['get', '/api/v1/catalogue'],
    ['post', '/api/v1/catalogue/rebuild'],
  ];

  it('contains every critical client route', () => {
    expect(fs.existsSync(file)).toBe(true);
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const [method, route] of required) {
      expect(doc.paths?.[route]?.[method]).toBeDefined();
    }
  });
});
