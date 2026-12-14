#!/usr/bin/env node
/**
 * Dependency-free load smoke for the reporting/fleet read paths.
 *
 * Usage:
 *   LOAD_EMAIL=demo@gmail.com LOAD_PASSWORD='VedaOwner#2026!' node scripts/load-smoke.js
 *
 * Optional:
 *   LOAD_BASE_URL=http://localhost:4100/api/v1
 *   LOAD_DURATION_SEC=10 LOAD_CONCURRENCY=8
 *   LOAD_P95_MS=1500 LOAD_MAX_ERROR_RATE=0.01
 */
require('dotenv').config();
const fs = require('fs');

const BASE = (process.env.LOAD_BASE_URL || 'http://localhost:4100/api/v1').replace(/\/$/, '');
const EMAIL = process.env.LOAD_EMAIL || 'demo@gmail.com';
const PASSWORD = process.env.LOAD_PASSWORD || 'VedaOwner#2026!';
const DURATION_SEC = Math.max(3, Number(process.env.LOAD_DURATION_SEC || 10));
const CONCURRENCY = Math.max(1, Math.min(200, Number(process.env.LOAD_CONCURRENCY || 8)));
const P95_LIMIT = Number(process.env.LOAD_P95_MS || 1500);
const MAX_ERROR_RATE = Number(process.env.LOAD_MAX_ERROR_RATE || 0.01);
const PATHS = [
  '/vehicles?limit=20',
  '/bookings?limit=20',
  '/reports/branch-pnl',
  '/reports/consolidated',
  '/fleet-ops/summary',
  '/availability/dashboard',
];

async function login() {
  let res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  let body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`login failed ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  if (body.requiresWorkspaceSelection) {
    const companyId = body.workspaces?.[0]?.companyId;
    res = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD, companyId }),
    });
    body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`workspace login failed ${res.status}`);
  }
  if (!body.accessToken) throw new Error('login response did not include accessToken');
  return body.accessToken;
}

function pct(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[i] * 100) / 100;
}

(async () => {
  const token = await login();
  const deadline = Date.now() + DURATION_SEC * 1000;
  const latencies = [];
  const statuses = {};
  const errors = [];
  let requests = 0;

  const worker = async () => {
    while (Date.now() < deadline) {
      const path = PATHS[Math.floor(Math.random() * PATHS.length)];
      const started = performance.now();
      try {
        const res = await fetch(`${BASE}${path}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const status = res.status;
        statuses[status] = (statuses[status] ?? 0) + 1;
        if (status >= 400) {
          const text = await res.text().catch(() => '');
          if (errors.length < 50) errors.push({ path, status, body: text.slice(0, 200) });
        }
        await res.arrayBuffer().catch(() => null);
      } catch (e) {
        statuses.error = (statuses.error ?? 0) + 1;
        if (errors.length < 50) errors.push({ path, error: String(e.message || e) });
      } finally {
        latencies.push(performance.now() - started);
        requests += 1;
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const errorCount = Object.entries(statuses)
    .filter(([status]) => status === 'error' || Number(status) >= 400)
    .reduce((sum, [, count]) => sum + count, 0);
  const errorRate = requests ? errorCount / requests : 1;
  const evidence = {
    checkedAt: new Date().toISOString(),
    base: BASE,
    durationSec: DURATION_SEC,
    concurrency: CONCURRENCY,
    requests,
    rps: Math.round((requests / DURATION_SEC) * 100) / 100,
    statuses,
    latencyMs: {
      p50: pct(latencies, 50),
      p95: pct(latencies, 95),
      p99: pct(latencies, 99),
      max: latencies.length ? Math.round(Math.max(...latencies) * 100) / 100 : 0,
    },
    errorRate: Math.round(errorRate * 10000) / 10000,
    thresholds: { p95Ms: P95_LIMIT, maxErrorRate: MAX_ERROR_RATE },
    errors,
  };
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/load-smoke-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  console.log(`\nEvidence: ${out}`);
  const failed = errorRate > MAX_ERROR_RATE || evidence.latencyMs.p95 > P95_LIMIT;
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
