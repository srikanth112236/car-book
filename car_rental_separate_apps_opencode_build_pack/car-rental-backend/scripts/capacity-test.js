#!/usr/bin/env node
/**
 * Read + write capacity harness.
 *
 * This is intentionally safe for a demo/staging tenant: write traffic creates
 * a small expense and deletes it immediately. It does NOT create bookings or
 * invoices. Use a staging tenant for production-like capacity evidence.
 *
 * Usage:
 *   CAP_DURATION_SEC=15 CAP_CONCURRENCY=6 CAP_WRITE_PCT=10 node scripts/capacity-test.js
 *
 * Evidence: backups/capacity-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const crypto = require('crypto');

const BASE = (process.env.CAP_BASE_URL || process.env.LOAD_BASE_URL || 'http://localhost:4100/api/v1').replace(/\/$/, '');
const EMAIL = process.env.CAP_EMAIL || process.env.LOAD_EMAIL || 'demo@gmail.com';
const PASSWORD = process.env.CAP_PASSWORD || process.env.LOAD_PASSWORD || 'VedaOwner#2026!';
const DURATION_SEC = Math.max(3, Number(process.env.CAP_DURATION_SEC || 15));
const CONCURRENCY = Math.max(1, Math.min(30, Number(process.env.CAP_CONCURRENCY || 6)));
const WRITE_PCT = Math.max(0, Math.min(50, Number(process.env.CAP_WRITE_PCT || 10)));
const P95_LIMIT = Number(process.env.CAP_P95_MS || 2500);
const WRITE_P95_LIMIT = Number(process.env.CAP_WRITE_P95_MS || 3000);
const MAX_ERROR_RATE = Number(process.env.CAP_MAX_ERROR_RATE || 0.01);
const READS = [
  '/vehicles?limit=20',
  '/bookings?limit=20',
  '/reports/branch-pnl',
  '/reports/consolidated',
  '/fleet-ops/summary',
  '/availability/dashboard',
];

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
    return { status: res.status, body: text ? safeJson(text) : null, ms: performance.now() - started };
  } catch (error) {
    return { status: 0, error: String(error?.message || error), ms: performance.now() - started };
  }
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function pct(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[i] * 100) / 100;
}

async function login() {
  let res = await request('POST', '/auth/login', null, { email: EMAIL, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed ${res.status}: ${JSON.stringify(res.body).slice(0, 300)}`);
  if (res.body?.requiresWorkspaceSelection) {
    const companyId = res.body.workspaces?.[0]?.companyId;
    res = await request('POST', '/auth/login', null, { email: EMAIL, password: PASSWORD, companyId });
  }
  if (!res.body?.accessToken) throw new Error('login response did not include accessToken');
  return res.body.accessToken;
}

(async () => {
  const token = await login();
  const branchRes = await request('GET', '/branches', token);
  const branches = Array.isArray(branchRes.body) ? branchRes.body : branchRes.body?.data ?? [];
  const branchId = branches[0]?._id;

  const deadline = Date.now() + DURATION_SEC * 1000;
  const readLatencies = [];
  const writeLatencies = [];
  const statuses = {};
  const errors = [];
  const writtenIds = [];
  let reads = 0;
  let writes = 0;

  const record = (result, kind) => {
    statuses[result.status] = (statuses[result.status] ?? 0) + 1;
    if (result.status >= 400 || result.status === 0) {
      if (errors.length < 50) errors.push({ kind, status: result.status, body: result.body, error: result.error });
    }
    if (kind === 'read') {
      reads += 1;
      readLatencies.push(result.ms);
    } else {
      writes += 1;
      writeLatencies.push(result.ms);
    }
  };

  const worker = async () => {
    while (Date.now() < deadline) {
      if (branchId && Math.random() * 100 < WRITE_PCT) {
        const created = await request('POST', '/expenses', token, {
          title: `Capacity probe ${crypto.randomUUID()}`,
          category: 'marketing',
          amount: 1,
          paymentMode: 'upi',
          branchId,
        });
        record(created, 'write');
        const id = created.body?.data?._id || created.body?._id;
        if (id) {
          writtenIds.push(String(id));
          const removed = await request('DELETE', `/expenses/${id}`, token);
          record(removed, 'write');
        }
      } else {
        const path = READS[Math.floor(Math.random() * READS.length)];
        const result = await request('GET', path, token);
        record(result, 'read');
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // Cleanup only if a write delete failed mid-run.
  let cleanupFailures = 0;
  for (const id of writtenIds) {
    const result = await request('DELETE', `/expenses/${id}`, token);
    if (result.status >= 400 && result.status !== 404) cleanupFailures += 1;
  }

  const total = reads + writes;
  const errorCount = Object.entries(statuses)
    .filter(([status]) => status === '0' || Number(status) >= 400)
    .reduce((sum, [, count]) => sum + count, 0);
  const errorRate = total ? errorCount / total : 1;
  const evidence = {
    checkedAt: new Date().toISOString(),
    base: BASE,
    branchId,
    durationSec: DURATION_SEC,
    concurrency: CONCURRENCY,
    writePct: WRITE_PCT,
    requests: total,
    reads,
    writes,
    rps: Math.round((total / DURATION_SEC) * 100) / 100,
    statuses,
    latencyMs: {
      readP50: pct(readLatencies, 50),
      readP95: pct(readLatencies, 95),
      readP99: pct(readLatencies, 99),
      writeP50: pct(writeLatencies, 50),
      writeP95: pct(writeLatencies, 95),
      writeP99: pct(writeLatencies, 99),
    },
    thresholds: { readP95Ms: P95_LIMIT, writeP95Ms: WRITE_P95_LIMIT, maxErrorRate: MAX_ERROR_RATE },
    cleanupFailures,
    errors,
  };
  evidence.errorRate = Math.round(errorRate * 10000) / 10000;
  evidence.passed =
    errorRate <= MAX_ERROR_RATE &&
    evidence.latencyMs.readP95 <= P95_LIMIT &&
    evidence.latencyMs.writeP95 <= WRITE_P95_LIMIT &&
    cleanupFailures === 0;

  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/capacity-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  console.log(`Evidence: ${out}`);
  process.exit(evidence.passed ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
