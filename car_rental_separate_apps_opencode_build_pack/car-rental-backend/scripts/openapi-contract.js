#!/usr/bin/env node
/**
 * Contract gate: critical frontend/server routes must exist in the generated
 * OpenAPI document. Fails closed if the document or route is missing.
 */
const fs = require('fs');
const path = require('path');

const file = path.resolve(__dirname, '..', 'openapi.json');
if (!fs.existsSync(file)) {
  console.error('openapi.json missing. Run npm run openapi:generate first.');
  process.exit(1);
}
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const required = [
  ['post', '/api/v1/auth/login'],
  ['post', '/api/v1/auth/refresh'],
  ['post', '/api/v1/auth/logout'],
  ['get', '/api/v1/bookings'],
  ['post', '/api/v1/bookings'],
  ['get', '/api/v1/availability/check'],
  ['get', '/api/v1/allocations'],
  ['get', '/api/v1/outbox'],
  ['get', '/api/v1/payments/reconciliation'],
  ['get', '/api/v1/superadmin/subscription-matrix'],
  ['patch', '/api/v1/superadmin/saas-plans/{id}'],
  ['get', '/api/v1/saas/my-subscription'],
  ['get', '/api/v1/waitlist'],
  ['get', '/api/v1/recurring-bookings'],
  ['get', '/api/v1/compliance/audit-pack'],
  ['get', '/api/v1/catalogue'],
  ['post', '/api/v1/catalogue/rebuild'],
];
const missing = required.filter(([method, p]) => !doc.paths?.[p]?.[method]).map(([method, p]) => `${method.toUpperCase()} ${p}`);
if (missing.length) {
  console.error(`OpenAPI contract missing ${missing.length} route(s):\n${missing.join('\n')}`);
  process.exit(1);
}
console.log(`OpenAPI contract OK: ${required.length} critical routes verified across ${Object.keys(doc.paths).length} paths.`);
