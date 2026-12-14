#!/usr/bin/env node
/**
 * Week 5 chaos drill.
 *
 * Runs against staging. It verifies:
 *  1. API liveness while Redis/worker state is degraded (assertions opt-in)
 *  2. duplicate payment retries are idempotent
 *
 * Manual infrastructure steps are in docs/WEEK5-PRODUCTION-READINESS.md.
 *
 * Usage:
 *   CHAOS_BASE_URL=https://api.example.com/api/v1 \
 *   CHAOS_EMAIL=... CHAOS_PASSWORD=... \
 *   node scripts/chaos-drill.js
 *
 * During a Redis-down drill:
 *   CHAOS_EXPECT_QUEUE_DISABLED=true node scripts/chaos-drill.js
 *
 * During a worker-down drill:
 *   CHAOS_EXPECT_WORKER_DOWN=true node scripts/chaos-drill.js
 */
require('dotenv').config();
const fs = require('fs');
const crypto = require('crypto');

const BASE = (process.env.CHAOS_BASE_URL || process.env.LOAD_BASE_URL || 'http://localhost:4000/api/v1').replace(/\/$/, '');
const EMAIL = process.env.CHAOS_EMAIL || process.env.LOAD_EMAIL || 'demo@gmail.com';
const PASSWORD = process.env.CHAOS_PASSWORD || process.env.LOAD_PASSWORD || 'VedaOwner#2026!';
const TOKEN = String(process.env.METRICS_TOKEN || '').trim();

async function request(method, path, token, body) {
  const started = performance.now();
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(TOKEN ? { 'x-metrics-token': TOKEN } : {}),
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

async function login() {
  let res = await request('POST', '/auth/login', null, { email: EMAIL, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed ${res.status}: ${JSON.stringify(res.body)}`);
  let body = res.body;
  if (body?.requiresWorkspaceSelection) {
    const companyId = body.workspaces?.[0]?.companyId;
    res = await request('POST', '/auth/login', null, { email: EMAIL, password: PASSWORD, companyId });
    body = res.body;
  }
  if (!body?.accessToken) throw new Error('login response missing accessToken');
  return body.accessToken;
}

function pickBookingForPayment(bookings) {
  const list = Array.isArray(bookings) ? bookings : bookings?.data ?? [];
  return list.find((b) => Number(b?.paymentSummary?.balance || 0) > 0 && b?._id);
}

(async () => {
  const token = await login();
  const health = await request('GET', '/health', null);
  const ready = await request('GET', '/health/ready', null);
  const queue = await request('GET', '/health/queue', token);

  const queueInfo = queue.body || {};
  const checks = {
    apiLive: health.status === 200,
    healthReadyEndpointResponded: ready.status === 200 || ready.status === 503,
    queueEndpointResponded: queue.status === 200,
  };
  if (process.env.CHAOS_EXPECT_QUEUE_DISABLED === 'true') {
    checks.queueDisabled = queueInfo.enabled === false;
  }
  if (process.env.CHAOS_EXPECT_WORKER_DOWN === 'true') {
    checks.workerDown = queueInfo.workerRunning === false;
  }

  const bookings = await request('GET', '/bookings?limit=50', token);
  const booking = pickBookingForPayment(bookings.body);
  let idempotency = null;
  if (booking) {
    const key = `chaos-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const body = {
      bookingId: String(booking._id),
      amount: 1,
      method: 'Cash',
      idempotencyKey: key,
      notes: 'week5 chaos duplicate retry probe',
    };
    const first = await request('POST', '/payments', token, body);
    const second = await request('POST', '/payments', token, body);
    const firstId = first.body?._id || first.body?.data?._id || first.body?.payment?._id;
    const secondId = second.body?._id || second.body?.data?._id || second.body?.payment?._id;
    idempotency = {
      key,
      firstStatus: first.status,
      secondStatus: second.status,
      firstId: firstId ? String(firstId) : null,
      secondId: secondId ? String(secondId) : null,
      passed:
        (first.status === 200 || first.status === 201) &&
        (second.status === 200 || second.status === 201) &&
        Boolean(firstId) &&
        String(firstId) === String(secondId),
    };
    if (!idempotency.passed) checks.duplicatePaymentIdempotent = false;
    else checks.duplicatePaymentIdempotent = true;
  } else {
    idempotency = { skipped: true, reason: 'no booking with outstanding balance' };
  }

  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
  const evidence = {
    checkedAt: new Date().toISOString(),
    base: BASE,
    health: { status: health.status, body: health.body },
    readiness: { status: ready.status, body: ready.body },
    queue: queueInfo,
    checks,
    duplicatePayment: idempotency,
    passed: failed.length === 0,
    failed: failed,
  };
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/chaos-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  console.log(`Evidence: ${out}`);
  process.exit(evidence.passed ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
