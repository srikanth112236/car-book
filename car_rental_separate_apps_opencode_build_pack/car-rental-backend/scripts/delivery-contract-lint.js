#!/usr/bin/env node
/**
 * Contract lint for docs/delivery/openapi-delivery.json (Chunk 0.2).
 * Fails closed if a required delivery/rider/admin route, header contract,
 * security scheme, schema ref or idempotency rule is missing.
 */
const fs = require('fs');
const path = require('path');

const file = path.resolve(__dirname, '..', '..', 'docs', 'delivery', 'openapi-delivery.json');
if (!fs.existsSync(file)) {
  console.error('docs/delivery/openapi-delivery.json missing. Run npm run openapi:delivery first.');
  process.exit(1);
}
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const problems = [];
const fail = (msg) => problems.push(msg);

const REQUIRED = [
  // Public/customer (Section 11.1)
  ['post', '/api/v1/public/marketplace/delivery/serviceability'],
  ['post', '/api/v1/public/marketplace/delivery/quote'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/lookup'],
  ['post', '/api/v1/portal/auth/register'],
  ['post', '/api/v1/portal/auth/resend-verification'],
  ['get', '/api/v1/portal/auth/dev/verification'],
  ['get', '/api/v1/portal/marketplace/delivery/me'],
  ['post', '/api/v1/portal/marketplace/delivery/book'],
  ['get', '/api/v1/portal/marketplace/delivery/bookings'],
  ['get', '/api/v1/portal/marketplace/delivery/bookings/{id}'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/cancel'],
  ['get', '/api/v1/public/marketplace/delivery/track/{token}'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/proof/verify'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/dispute'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/rate'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/cod/upi-confirm'],
  // Rider auth (Section 11.2)
  ['post', '/api/v1/rider/auth/otp/request'],
  ['post', '/api/v1/rider/auth/otp/verify'],
  ['post', '/api/v1/rider/auth/refresh'],
  ['post', '/api/v1/rider/auth/logout'],
  // Rider workspace
  ['get', '/api/v1/rider/me'],
  ['patch', '/api/v1/rider/me'],
  ['post', '/api/v1/rider/documents'],
  ['get', '/api/v1/rider/documents'],
  ['post', '/api/v1/rider/vehicles'],
  ['get', '/api/v1/rider/vehicles'],
  ['patch', '/api/v1/rider/vehicles/{vehicleId}'],
  ['post', '/api/v1/rider/availability/online'],
  ['post', '/api/v1/rider/availability/offline'],
  ['post', '/api/v1/rider/availability/pause'],
  ['post', '/api/v1/rider/location'],
  ['post', '/api/v1/rider/shift/selfie-verify'],
  ['get', '/api/v1/rider/offers'],
  ['post', '/api/v1/rider/offers/{id}/accept'],
  ['post', '/api/v1/rider/offers/{id}/decline'],
  ['get', '/api/v1/rider/jobs/active'],
  ['get', '/api/v1/rider/jobs/{id}'],
  ['post', '/api/v1/rider/jobs/{id}/arrived-pickup'],
  ['post', '/api/v1/rider/jobs/{id}/pickup-verify'],
  ['post', '/api/v1/rider/jobs/{id}/arrived-drop'],
  ['post', '/api/v1/rider/jobs/{id}/deliver-verify'],
  ['post', '/api/v1/rider/jobs/{id}/fail'],
  ['post', '/api/v1/rider/jobs/{id}/rto'],
  ['post', '/api/v1/rider/sos'],
  ['get', '/api/v1/rider/notifications'],
  ['post', '/api/v1/rider/devices'],
  ['get', '/api/v1/rider/subscription/plans'],
  ['post', '/api/v1/rider/subscription/plans/{code}/purchase'],
  ['get', '/api/v1/rider/subscription/current'],
  ['post', '/api/v1/rider/subscription/cancel'],
  ['get', '/api/v1/rider/subscription/invoices'],
  ['get', '/api/v1/rider/earnings/summary'],
  ['get', '/api/v1/rider/milestones'],
  ['get', '/api/v1/rider/incentives'],
  ['get', '/api/v1/rider/ledger'],
  ['get', '/api/v1/rider/payouts'],
  ['get', '/api/v1/rider/jobs/{id}/chat'],
  ['post', '/api/v1/rider/jobs/{id}/chat'],
  ['post', '/api/v1/rider/jobs/{id}/call-session'],
  // Admin/support/seller (Section 11.3)
  ['get', '/api/v1/admin/delivery/zones'],
  ['post', '/api/v1/admin/delivery/zones'],
  ['get', '/api/v1/admin/delivery/zones/{id}'],
  ['patch', '/api/v1/admin/delivery/zones/{id}'],
  ['get', '/api/v1/admin/delivery/pricing-rules'],
  ['post', '/api/v1/admin/delivery/pricing-rules'],
  ['patch', '/api/v1/admin/delivery/pricing-rules/{id}'],
  ['get', '/api/v1/admin/delivery/slots'],
  ['post', '/api/v1/admin/delivery/slots'],
  ['patch', '/api/v1/admin/delivery/slots/{id}'],
  ['get', '/api/v1/admin/delivery/jobs'],
  ['get', '/api/v1/admin/delivery/jobs/{id}'],
  ['post', '/api/v1/admin/delivery/jobs/{id}/reassign'],
  ['get', '/api/v1/admin/delivery/ops/live'],
  ['get', '/api/v1/admin/delivery/disputes'],
  ['patch', '/api/v1/admin/delivery/disputes/{id}'],
  ['get', '/api/v1/admin/delivery/rto'],
  ['get', '/api/v1/admin/delivery/cod/remittance'],
  ['post', '/api/v1/admin/delivery/cod/remittance'],
  ['get', '/api/v1/admin/riders'],
  ['get', '/api/v1/admin/riders/{id}'],
  ['post', '/api/v1/admin/riders/{id}/verify'],
  ['post', '/api/v1/admin/riders/{id}/suspend'],
  ['get', '/api/v1/admin/riders/{id}/subscriptions'],
  ['get', '/api/v1/admin/riders/{id}/penalties'],
  ['post', '/api/v1/admin/riders/{id}/penalties'],
  ['get', '/api/v1/admin/rider-plans'],
  ['post', '/api/v1/admin/rider-plans'],
  ['patch', '/api/v1/admin/rider-plans/{id}'],
  ['get', '/api/v1/admin/rider-payouts'],
  ['post', '/api/v1/admin/rider-payouts'],
  ['get', '/api/v1/seller/delivery/jobs'],
  // Webhooks
  ['post', '/webhook/delivery/payment'],
  ['post', '/webhook/delivery/kyc'],
];

const IDEMPOTENT_REQUIRED = [
  ['post', '/api/v1/portal/marketplace/delivery/book'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/cancel'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/proof/verify'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/dispute'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/rate'],
  ['post', '/api/v1/public/marketplace/delivery/bookings/{id}/cod/upi-confirm'],
  ['post', '/api/v1/rider/auth/otp/verify'],
  ['post', '/api/v1/rider/documents'],
  ['post', '/api/v1/rider/vehicles'],
  ['patch', '/api/v1/rider/vehicles/{vehicleId}'],
  ['post', '/api/v1/rider/availability/online'],
  ['post', '/api/v1/rider/availability/offline'],
  ['post', '/api/v1/rider/availability/pause'],
  ['post', '/api/v1/rider/shift/selfie-verify'],
  ['post', '/api/v1/rider/offers/{id}/accept'],
  ['post', '/api/v1/rider/offers/{id}/decline'],
  ['post', '/api/v1/rider/jobs/{id}/arrived-pickup'],
  ['post', '/api/v1/rider/jobs/{id}/pickup-verify'],
  ['post', '/api/v1/rider/jobs/{id}/arrived-drop'],
  ['post', '/api/v1/rider/jobs/{id}/deliver-verify'],
  ['post', '/api/v1/rider/jobs/{id}/fail'],
  ['post', '/api/v1/rider/jobs/{id}/rto'],
  ['post', '/api/v1/rider/sos'],
  ['post', '/api/v1/rider/devices'],
  ['post', '/api/v1/rider/subscription/plans/{code}/purchase'],
  ['post', '/api/v1/rider/subscription/cancel'],
  ['post', '/api/v1/rider/jobs/{id}/chat'],
  ['post', '/api/v1/rider/jobs/{id}/call-session'],
  ['post', '/api/v1/admin/delivery/zones'],
  ['post', '/api/v1/admin/delivery/pricing-rules'],
  ['post', '/api/v1/admin/delivery/slots'],
  ['post', '/api/v1/admin/delivery/jobs/{id}/reassign'],
  ['patch', '/api/v1/admin/delivery/disputes/{id}'],
  ['post', '/api/v1/admin/delivery/cod/remittance'],
  ['post', '/api/v1/admin/riders/{id}/verify'],
  ['post', '/api/v1/admin/riders/{id}/suspend'],
  ['post', '/api/v1/admin/riders/{id}/penalties'],
  ['post', '/api/v1/admin/rider-plans'],
  ['post', '/api/v1/admin/rider-payouts'],
];

const schemas = doc.components?.schemas || {};
const schemes = doc.components?.securitySchemes || {};
if (!schemes.bearerAuth) fail('components.securitySchemes.bearerAuth missing');
if (!schemes.riderBearer) fail('components.securitySchemes.riderBearer missing');
if (!schemes.webhookSignature) fail('components.securitySchemes.webhookSignature missing');
if (!doc.info?.version) fail('info.version missing');

const operationIds = new Set();
for (const [method, p] of REQUIRED) {
  const op = doc.paths?.[p]?.[method];
  if (!op) {
    fail(`missing required route ${method.toUpperCase()} ${p}`);
    continue;
  }
  if (!op.operationId) fail(`${method} ${p} missing operationId`);
  if (op.operationId) {
    if (operationIds.has(op.operationId)) fail(`duplicate operationId ${op.operationId}`);
    operationIds.add(op.operationId);
  }
  if (!Array.isArray(op.tags) || !op.tags.length) fail(`${method} ${p} missing tags`);
  const isPublicAuth = [
    '/api/v1/rider/auth/otp/request',
    '/api/v1/rider/auth/otp/verify',
    '/api/v1/rider/auth/refresh',
  ].includes(p);
  const isPublicSurface =
    p.startsWith('/api/v1/public/') || isPublicAuth || p.startsWith('/api/v1/portal/auth/');
  const isWebhook = p.startsWith('/webhook/delivery/');
  const expectedScheme = isPublicSurface
    ? null
    : isWebhook
      ? 'webhookSignature'
      : p.startsWith('/api/v1/rider/')
        ? 'riderBearer'
        : p.startsWith('/api/v1/portal/')
          ? 'customerBearer'
          : 'bearerAuth';
  if (expectedScheme) {
    if (!Array.isArray(op.security) || !op.security.some((s) => s[expectedScheme])) {
      fail(`${method} ${p} must require security scheme ${expectedScheme}`);
    }
  } else if (Array.isArray(op.security) && op.security.length) {
    fail(`${method} ${p} public route must not declare security`);
  }
  const response = op.responses?.[Object.keys(op.responses || {}).find((code) => code.startsWith('2'))];
  if (!response) fail(`${method} ${p} missing 2xx response`);
  const headers = response?.headers || {};
  if (!headers['X-API-Version']) fail(`${method} ${p} missing X-API-Version response header`);
  if (!headers['X-Correlation-Id']) fail(`${method} ${p} missing X-Correlation-Id response header`);
  const contentTypes = Object.keys(response?.content || {});
  const contentType = contentTypes.includes('application/json') ? 'application/json' : contentTypes[0];
  const contentSchema = contentType ? response?.content?.[contentType]?.schema : undefined;
  if (!contentSchema) fail(`${method} ${p} missing success response schema`);
  const collectRefs = (schema, out = []) => {
    if (!schema || typeof schema !== 'object') return out;
    if (typeof schema.$ref === 'string') out.push(schema.$ref.replace('#/components/schemas/', ''));
    for (const value of Object.values(schema)) collectRefs(value, out);
    return out;
  };
  for (const ref of collectRefs(contentSchema)) {
    if (!schemas[ref]) fail(`${method} ${p} references missing schema ${ref}`);
  }
  if (op.requestBody) {
    for (const ref of collectRefs(op.requestBody.content?.['application/json']?.schema)) {
      if (!schemas[ref]) fail(`${method} ${p} request references missing schema ${ref}`);
    }
  }
  if (IDEMPOTENT_REQUIRED.some(([m, rp]) => m === method && rp === p)) {
    const idem = (op.parameters || []).find((param) => param.in === 'header' && param.name === 'Idempotency-Key' && param.required === true);
    if (!idem) fail(`${method} ${p} must require Idempotency-Key header`);
  }
  if (isWebhook) {
    for (const header of ['X-Delivery-Signature', 'X-Delivery-Timestamp']) {
      const param = (op.parameters || []).find((pr) => pr.in === 'header' && pr.name === header && pr.required === true);
      if (!param) fail(`${method} ${p} webhook must require ${header}`);
    }
  }
}

// Additional paths in the contract must still be well-formed operations.
for (const [p, methods] of Object.entries(doc.paths || {})) {
  for (const [method, op] of Object.entries(methods)) {
    if (!op.operationId) fail(`${method} ${p} missing operationId`);
  }
}

if (problems.length) {
  console.error(`Delivery contract lint failed with ${problems.length} problem(s):`);
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}
console.log(`Delivery contract lint OK: ${REQUIRED.length} required routes across ${Object.keys(doc.paths).length} paths, ${Object.keys(schemas).length} schemas.`);
