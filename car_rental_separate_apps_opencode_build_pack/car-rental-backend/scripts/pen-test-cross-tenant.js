#!/usr/bin/env node
/**
 * Cross-tenant penetration test.
 *
 * Logs into two separate tenants and attempts to read tenant A's resources
 * with tenant B's token. Any 200 is a failure; 403/404 is a pass.
 *
 * Usage:
 *   PEN_BASE_URL=https://api.example.com/api/v1 \
 *   PEN_A_EMAIL=admin-a@example.com PEN_A_PASSWORD=... \
 *   PEN_B_EMAIL=admin-b@example.com PEN_B_PASSWORD=... \
 *   node scripts/pen-test-cross-tenant.js
 */
require('dotenv').config();
const fs = require('fs');

const BASE = (process.env.PEN_BASE_URL || process.env.LOAD_BASE_URL || 'http://localhost:4000/api/v1').replace(/\/$/, '');
const A_EMAIL = process.env.PEN_A_EMAIL || '';
const A_PASSWORD = process.env.PEN_A_PASSWORD || '';
const B_EMAIL = process.env.PEN_B_EMAIL || '';
const B_PASSWORD = process.env.PEN_B_PASSWORD || '';

async function request(method, path, token, body) {
  const started = performance.now();
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text().catch(() => '');
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed, ms: Math.round(performance.now() - started) };
  } catch (error) {
    return { status: 0, error: String(error?.message || error), ms: Math.round(performance.now() - started) };
  }
}

function unwrap(body) {
  if (!body) return [];
  if (Array.isArray(body)) return body;
  if (Array.isArray(body.data)) return body.data;
  if (Array.isArray(body.items)) return body.items;
  return [];
}

async function login(email, password, label) {
  if (!email || !password) throw new Error(`Missing ${label} credentials`);
  let res = await request('POST', '/auth/login', null, { email, password });
  if (res.status !== 200) throw new Error(`${label} login failed ${res.status}: ${JSON.stringify(res.body)}`);
  let body = res.body;
  if (body?.requiresWorkspaceSelection) {
    const companyId = body.workspaces?.[0]?.companyId;
    res = await request('POST', '/auth/login', null, { email, password, companyId });
    body = res.body;
  }
  if (!body?.accessToken) throw new Error(`${label} login returned no accessToken`);
  return { token: body.accessToken, companyId: body.activeCompanyId || body.user?.companyId };
}

const RESOURCES = [
  { label: 'bookings', list: '/bookings?limit=5' },
  { label: 'customers', list: '/customers?limit=5' },
  { label: 'vehicles', list: '/vehicles?limit=5' },
  { label: 'drivers', list: '/drivers?limit=5' },
  { label: 'leads', list: '/leads?limit=5' },
  { label: 'invoices', list: '/invoices?limit=5' },
];

(async () => {
  const [tenantA, tenantB] = await Promise.all([
    login(A_EMAIL, A_PASSWORD, 'tenant A'),
    login(B_EMAIL, B_PASSWORD, 'tenant B'),
  ]);
  if (tenantA.companyId && tenantB.companyId && tenantA.companyId === tenantB.companyId) {
    throw new Error('PEN_A and PEN_B resolved to the same company; use two tenants');
  }

  const results = [];
  let leaks = 0;
  for (const resource of RESOURCES) {
    const list = await request('GET', resource.list, tenantA.token);
    const items = unwrap(list.body);
    if (list.status !== 200 || !items.length) {
      results.push({
        resource: resource.label,
        skipped: true,
        reason: list.status !== 200 ? `tenant A list ${list.status}` : 'tenant A has no rows',
      });
      continue;
    }
    const id = items[0]._id || items[0].id;
    if (!id) continue;
    const probe = await request('GET', `${resource.list.split('?')[0]}/${id}`, tenantB.token);
    const leaked = probe.status === 200;
    if (leaked) leaks += 1;
    results.push({
      resource: resource.label,
      id: String(id),
      status: probe.status,
      leaked,
    });
  }

  const mutationResults = [];
  const aVehicles = unwrap((await request('GET', '/vehicles?limit=1', tenantA.token)).body);
  if (aVehicles[0]?._id) {
    const probe = await request('PATCH', `/vehicles/${aVehicles[0]._id}`, tenantB.token, {
      notes: `cross-tenant-pen-${Date.now()}`,
    });
    const leaked = probe.status === 200 || probe.status === 201;
    if (leaked) leaks += 1;
    mutationResults.push({ action: 'PATCH vehicle', status: probe.status, leaked });
  }

  const evidence = {
    checkedAt: new Date().toISOString(),
    base: BASE,
    tenantA: tenantA.companyId,
    tenantB: tenantB.companyId,
    reads: results,
    mutations: mutationResults,
    leaks,
    passed: leaks === 0,
  };
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/pen-cross-tenant-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  console.log(`Evidence: ${out}`);
  process.exit(evidence.passed ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
