#!/usr/bin/env node
/**
 * Run the daily pilot reconciliation against a live API.
 *
 * Usage:
 *   PILOT_BASE_URL=https://api.example.com/api/v1 \
 *   PILOT_EMAIL=admin@example.com PILOT_PASSWORD=... \
 *   node scripts/pilot-reconcile.js
 *
 * Exits non-zero when the pilot gate fails. Evidence is written to
 * backups/pilot-reconciliation-<date>.json.
 */
require('dotenv').config();
const fs = require('fs');

const BASE = (process.env.PILOT_BASE_URL || process.env.LOAD_BASE_URL || 'http://localhost:4000/api/v1').replace(/\/$/, '');
const EMAIL = process.env.PILOT_EMAIL || process.env.LOAD_EMAIL || '';
const PASSWORD = process.env.PILOT_PASSWORD || process.env.LOAD_PASSWORD || '';

async function request(method, path, token, body) {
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
  return { status: res.status, body: parsed };
}

async function login() {
  if (!EMAIL || !PASSWORD) throw new Error('PILOT_EMAIL/PILOT_PASSWORD are required');
  let res = await request('POST', '/auth/login', null, { email: EMAIL, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed ${res.status}`);
  let body = res.body;
  if (body?.requiresWorkspaceSelection) {
    res = await request('POST', '/auth/login', null, {
      email: EMAIL,
      password: PASSWORD,
      companyId: body.workspaces?.[0]?.companyId,
    });
    body = res.body;
  }
  if (!body?.accessToken) throw new Error('login returned no accessToken');
  return body.accessToken;
}

(async () => {
  const token = await login();
  const run = await request('POST', '/pilot/reconcile', token, {});
  if (run.status !== 200 && run.status !== 201) {
    throw new Error(`reconcile failed ${run.status}: ${JSON.stringify(run.body)}`);
  }
  const report = run.body;
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/pilot-reconciliation-${new Date().toISOString().slice(0, 10)}.json`;
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    date: report?.date,
    passed: report?.passed,
    metrics: report?.metrics,
    healing: report?.healing,
  }, null, 2));
  console.log(`Evidence: ${out}`);
  process.exit(report?.passed ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
