#!/usr/bin/env node
/**
 * Counter service scale drill (S10).
 *
 * Proves the atomic findOneAndUpdate counter path past 1,000,000 without
 * burning a million writes: it seeds a throwaway sequence at COUNTER_START and
 * fires COUNTER_SCALE_OPS concurrent increments, then checks uniqueness,
 * contiguity and latency. The real "bookings" sequence is never touched.
 *
 * Usage:
 *   node scripts/counter-scale-test.js
 *   COUNTER_SCALE_OPS=50000 COUNTER_SCALE_CONCURRENCY=50 node scripts/counter-scale-test.js
 *
 * Evidence: backups/counter-scale-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { CounterService } = require('../dist/common/utils/counter.service');

const URI = String(process.env.MONGODB_URI || '').trim();
if (!URI) {
  console.error('MONGODB_URI is required');
  process.exit(1);
}
const OPS = Math.max(100, Number(process.env.COUNTER_SCALE_OPS || 20000));
const CONCURRENCY = Math.max(1, Math.min(200, Number(process.env.COUNTER_SCALE_CONCURRENCY || 50)));
const START = Math.max(1_000_000, Number(process.env.COUNTER_START || 1_000_000));
const P95_LIMIT = Number(process.env.COUNTER_P95_MS || 100);
const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');

function pct(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 100) / 100;
}

(async () => {
  const startedAt = new Date().toISOString();
  const sequence = `scale_bookings_${Date.now()}`;
  const evidence = {
    gate: 'Phase 8 - S10 counter scale',
    startedAt,
    uri: URI.replace(/\/\/([^@]+)@/, '//***@'),
    sequence,
    start: START,
    operations: OPS,
    concurrency: CONCURRENCY,
    checks: {},
    ok: false,
  };
  const conn = await mongoose.createConnection(URI).asPromise();
  try {
    const svc = new CounterService(conn);
    await conn.collection('counters').updateOne(
      { _id: sequence },
      { $set: { seq: START } },
      { upsert: true },
    );

    const seen = new Set();
    const latencies = [];
    const errors = [];
    let issued = 0;
    const deadline = Date.now() + 30 * 60_000;

    const worker = async () => {
      while (issued < OPS && Date.now() < deadline) {
        issued += 1;
        const t0 = performance.now();
        try {
          const id = await svc.next(sequence, 'BK-', 6);
          latencies.push(performance.now() - t0);
          seen.add(id);
        } catch (error) {
          errors.push(String(error?.message || error));
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

    const counter = await conn.collection('counters').findOne({ _id: sequence });
    const finalSeq = Number(counter?.seq || 0);
    const expectedLast = START + OPS;
    const actualNumbers = [...seen].map((id) => Number(String(id).replace(/^BK-/, '')));
    const minNumber = actualNumbers.length ? Math.min(...actualNumbers) : 0;
    const maxNumber = actualNumbers.length ? Math.max(...actualNumbers) : 0;

    evidence.finalSeq = finalSeq;
    evidence.issued = issued;
    evidence.uniqueIds = seen.size;
    evidence.errors = errors.length;
    evidence.firstId = `BK-${String(minNumber).padStart(6, '0')}`;
    evidence.lastId = `BK-${String(maxNumber).padStart(6, '0')}`;
    evidence.latencyMs = {
      p50: pct(latencies, 50),
      p95: pct(latencies, 95),
      p99: pct(latencies, 99),
      max: latencies.length ? Math.round(Math.max(...latencies) * 100) / 100 : 0,
    };
    evidence.checks = {
      noErrors: errors.length === 0,
      uniqueIds: seen.size === OPS,
      contiguous: maxNumber - minNumber + 1 === OPS,
      finalSequence: finalSeq === expectedLast,
      aboveOneMillion: maxNumber > 1_000_000,
      p95UnderLimit: evidence.latencyMs.p95 <= P95_LIMIT,
    };
    evidence.ok = Object.values(evidence.checks).every(Boolean);
    evidence.p95LimitMs = P95_LIMIT;
  } catch (error) {
    evidence.error = String(error?.message || error);
  } finally {
    await conn.collection('counters').deleteOne({ _id: sequence }).catch(() => null);
    await conn.close().catch(() => null);
  }
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const out = path.join(
    EVIDENCE_DIR,
    `counter-scale-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  );
  evidence.finishedAt = new Date().toISOString();
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  console.log(`\nEvidence: ${out}`);
  process.exit(evidence.ok ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
