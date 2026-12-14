#!/usr/bin/env node
/**
 * Phase 8 load evidence aggregator.
 *
 * Reads the newest load-smoke, capacity, counter-scale and slot evidence files
 * and writes a single summary with the numbers + pass/fail flags. Run after the
 * harnesses; it never executes traffic itself.
 *
 * Usage: node scripts/phase8-load-report.js
 * Evidence: backups/phase8-load-report-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');

function latest(pattern) {
  if (!fs.existsSync(DIR)) return null;
  const files = fs
    .readdirSync(DIR)
    .filter((file) => pattern.test(file))
    .map((file) => ({ file, at: fs.statSync(path.join(DIR, file)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  if (!files.length) return null;
  const full = path.join(DIR, files[0].file);
  try {
    return { file: files[0].file, data: JSON.parse(fs.readFileSync(full, 'utf8')) };
  } catch {
    return { file: files[0].file, data: null };
  }
}

const load = latest(/^load-smoke-.*\.json$/);
const capacity = latest(/^capacity-.*\.json$/);
const counter = latest(/^counter-scale-.*\.json$/);
const slot = latest(/^slot-booking-.*\.json$/);
const lock = latest(/^slot-lock-.*\.json$/);

const summary = {
  generatedAt: new Date().toISOString(),
  environment: {
    baseUrl: process.env.LOAD_BASE_URL || 'http://localhost:4100/api/v1',
    node: process.version,
    note: 'Local single-pod evidence. Staging k6 10x/soak/same-slot still needs a deployed cluster.',
  },
  load10x: load
    ? {
        evidence: load.file,
        requests: load.data.requests,
        rps: load.data.rps,
        p50Ms: load.data.latencyMs?.p50,
        p95Ms: load.data.latencyMs?.p95,
        p99Ms: load.data.latencyMs?.p99,
        errorRate: load.data.errorRate,
        thresholdP95Ms: load.data.thresholds?.p95Ms,
        passed: load.data.errorRate <= (load.data.thresholds?.maxErrorRate ?? 0.01) &&
          load.data.latencyMs?.p95 <= (load.data.thresholds?.p95Ms ?? 1500),
        finding:
          load.data.latencyMs?.p95 > (load.data.thresholds?.p95Ms ?? 1500)
            ? 'Single local pod saturates at 80 concurrent readers; staging multi-replica run is required.'
            : 'Within the local threshold.',
      }
    : null,
  capacity: capacity
    ? {
        evidence: capacity.file,
        requests: capacity.data.requests,
        rps: capacity.data.rps,
        readP95Ms: capacity.data.latencyMs?.readP95,
        writeP95Ms: capacity.data.latencyMs?.writeP95,
        errorRate: capacity.data.errorRate,
        passed: capacity.data.passed,
      }
    : null,
  counterScale: counter
    ? {
        evidence: counter.file,
        start: counter.data.start,
        operations: counter.data.operations,
        concurrency: counter.data.concurrency,
        finalSeq: counter.data.finalSeq,
        uniqueIds: counter.data.uniqueIds,
        errors: counter.data.errors,
        p95Ms: counter.data.latencyMs?.p95,
        firstId: counter.data.firstId,
        lastId: counter.data.lastId,
        passed: counter.data.ok,
        checks: counter.data.checks,
      }
    : null,
  slotRace: slot
    ? {
        evidence: slot.file,
        passed: slot.data.ok,
        checks: slot.data.checks,
        responses: slot.data.responses?.map((row) => row.status),
      }
    : null,
  slotLock: lock
    ? { evidence: lock.file, passed: Boolean(lock.data.ok ?? lock.data.passed) }
    : null,
  stagingPending: [
    'k6 10x against a multi-replica staging cluster',
    'k6 24h soak',
    'k6 100 same-slot writers with seeded booking payload',
    '24h metrics capture + p95/p99/error budget',
  ],
};

fs.mkdirSync(DIR, { recursive: true });
const out = path.join(DIR, `phase8-load-report-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(out, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
console.log(`\nEvidence: ${out}`);
