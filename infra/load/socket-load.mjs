#!/usr/bin/env node
/**
 * 1,000-socket realtime load test.
 *
 * Run from car-rental-frontend so Node resolves socket.io-client:
 *   cd car-rental-frontend
 *   SOCKET_URL=http://localhost:4000 ACCESS_TOKEN=... SOCKET_COUNT=1000 \
 *     node ../../infra/load/socket-load.mjs
 *
 * Or let it log in:
 *   API_BASE=http://localhost:4000/api/v1 LOAD_EMAIL=... LOAD_PASSWORD=... \
 *     SOCKET_COUNT=1000 node ../../infra/load/socket-load.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';

const API_BASE = (process.env.API_BASE || 'http://localhost:4000/api/v1').replace(/\/$/, '');
const SOCKET_URL = (process.env.SOCKET_URL || API_BASE.replace(/\/api\/v1$/, '')).replace(/\/$/, '');
const COUNT = Math.max(1, Number(process.env.SOCKET_COUNT || 1000));
const CONCURRENCY = Math.max(1, Number(process.env.SOCKET_CONCURRENCY || 100));
const TIMEOUT_MS = Math.max(3000, Number(process.env.SOCKET_TIMEOUT_MS || 20000));

async function login() {
  if (process.env.ACCESS_TOKEN) return process.env.ACCESS_TOKEN;
  const email = process.env.LOAD_EMAIL || 'demo@gmail.com';
  const password = process.env.LOAD_PASSWORD || 'VedaOwner#2026!';
  let res = await fetch(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  let body = await res.json();
  if (body?.requiresWorkspaceSelection) {
    res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, companyId: body.workspaces?.[0]?.companyId }),
    });
    body = await res.json();
  }
  if (!body?.accessToken) throw new Error(`login failed (${res.status})`);
  return body.accessToken;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 100) / 100;
}

const { io } = await import('socket.io-client');
const token = await login();
const clients = [];
const latencies = [];
const errors = [];
let connected = 0;
let failed = 0;

function connectOne() {
  return new Promise((resolve) => {
    const started = performance.now();
    let settled = false;
    const socket = io(`${SOCKET_URL}/realtime`, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      timeout: TIMEOUT_MS,
    });
    clients.push(socket);
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      const elapsed = performance.now() - started;
      latencies.push(elapsed);
      if (ok) connected += 1;
      else {
        failed += 1;
        if (errors.length < 25) errors.push({ ms: Math.round(elapsed), reason: 'connect timeout/error' });
      }
      resolve();
    };
    socket.on('connect', () => finish(true));
    socket.on('connect_error', (err) => {
      if (errors.length < 25) errors.push({ reason: err?.message || 'connect_error' });
      finish(false);
    });
    setTimeout(() => finish(false), TIMEOUT_MS);
  });
}

async function run() {
  const started = Date.now();
  for (let i = 0; i < COUNT; i += CONCURRENCY) {
    const batch = Array.from({ length: Math.min(CONCURRENCY, COUNT - i) }, () => connectOne());
    await Promise.all(batch);
  }
  const durationMs = Date.now() - started;
  // Keep sockets open briefly so the server sees a real concurrent population.
  await new Promise((resolve) => setTimeout(resolve, Number(process.env.SOCKET_HOLD_MS || 3000)));
  const openSockets = clients.filter((s) => s.connected).length;
  for (const socket of clients) socket.disconnect();

  const evidence = {
    checkedAt: new Date().toISOString(),
    socketUrl: SOCKET_URL,
    requested: COUNT,
    connected,
    failed,
    openDuringHold: openSockets,
    connectRate: Math.round((connected / COUNT) * 10000) / 10000,
    durationMs,
    latencyMs: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: Math.round(Math.max(...latencies, 0)),
    },
    thresholds: { connectRate: 0.99, p95Ms: Number(process.env.SOCKET_P95_MS || 5000) },
    errors,
  };
  evidence.passed =
    evidence.connectRate >= evidence.thresholds.connectRate &&
    evidence.latencyMs.p95 <= evidence.thresholds.p95Ms &&
    openSockets >= Math.floor(COUNT * 0.99);

  const dir = process.env.EVIDENCE_DIR || 'backups';
  mkdirSync(dir, { recursive: true });
  const out = `${dir}/socket-load-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  console.log(`Evidence: ${out}`);
  process.exit(evidence.passed ? 0 : 1);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
