#!/usr/bin/env node
/**
 * E7 Redis + BullMQ production-behaviour drill.
 *
 * - PING / SET / GET / DEL against the real Redis endpoint.
 * - Starts two BullMQ workers on one queue and proves 20 jobs are processed
 *   exactly once when both workers are active.
 * - Registers and reads a repeatable job scheduler.
 * - Writes gate evidence and exits non-zero on any failed check.
 *
 * Usage:
 *   node scripts/verify-redis-bullmq.js
 *
 * Evidence: backups/redis-bullmq-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const Redis = require('ioredis');
const { Queue, Worker } = require('bullmq');

const url = String(process.env.REDIS_URL || 'redis://127.0.0.1:6379').trim();
const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');
const startedAt = new Date().toISOString();
const started = Date.now();
const runId = randomUUID().slice(0, 8);
const queueName = `e7-verification-${runId}`;
const JOB_COUNT = 20;

function redacted(value) {
  return value.replace(/\/\/([^/@]+)@/, '//***@');
}

function connectionOptions() {
  const parsed = new URL(url);
  const options = {
    host: parsed.hostname || '127.0.0.1',
    port: Number(parsed.port || 6379),
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };
  if (parsed.username) options.username = decodeURIComponent(parsed.username);
  if (parsed.password) options.password = decodeURIComponent(parsed.password);
  if (parsed.protocol === 'rediss:') options.tls = {};
  const db = Number((parsed.pathname || '/0').replace('/', '')) || 0;
  if (db > 0) options.db = db;
  return options;
}

function waitFor(condition, timeoutMs, label) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const tick = () => {
      if (condition()) return resolve();
      if (Date.now() > deadline) return reject(new Error(`Timed out waiting for ${label}`));
      setTimeout(tick, 50);
    };
    tick();
  });
}

(async () => {
  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
  });
  client.on('error', () => undefined);

  let queue;
  let workers = [];
  const evidence = {
    gate: 'E7',
    startedAt,
    redisUrl: redacted(url),
    queueName,
    jobCount: JOB_COUNT,
    checks: {},
    ok: false,
  };

  try {
    await client.connect();
    evidence.checks.ping = (await client.ping()) === 'PONG';
    const key = `e7:${runId}`;
    await client.set(key, 'ok', 'EX', 60);
    evidence.checks.setGetDel = (await client.get(key)) === 'ok';
    await client.del(key);

    const info = await client.info('server');
    evidence.redisVersion =
      (info.match(/redis_version:([^\r\n]+)/) || [])[1] || 'unknown';

    const connection = connectionOptions();
    queue = new Queue(queueName, { connection });

    const seenJobIds = new Set();
    const processed = [];
    let duplicates = 0;
    workers = [1, 2].map(
      (workerId) =>
        new Worker(
          queueName,
          async (job) => {
            if (seenJobIds.has(String(job.id))) duplicates += 1;
            seenJobIds.add(String(job.id));
            await new Promise((resolve) => setTimeout(resolve, 20));
            processed.push({ jobId: String(job.id), workerId, index: job.data?.index });
            return { workerId };
          },
          { connection, concurrency: 1 },
        ),
    );
    await Promise.all(workers.map((worker) => worker.waitUntilReady()));

    await queue.addBulk(
      Array.from({ length: JOB_COUNT }, (_, index) => ({
        name: 'e7-job',
        data: { index },
        opts: { removeOnComplete: { count: 100 }, removeOnFail: { count: 100 } },
      })),
    );

    await waitFor(() => processed.length >= JOB_COUNT, 30_000, '20 jobs to finish');
    evidence.checks.twoWorkers = workers.length === 2;
    evidence.checks.jobUniqueness =
      processed.length === JOB_COUNT &&
      seenJobIds.size === JOB_COUNT &&
      duplicates === 0;
    evidence.processed = processed.length;
    evidence.uniqueJobIds = seenJobIds.size;
    evidence.duplicates = duplicates;
    evidence.workerDistribution = workers.reduce((acc, _worker, index) => {
      const workerId = index + 1;
      acc[`worker${workerId}`] = processed.filter((row) => row.workerId === workerId).length;
      return acc;
    }, {});

    await queue.upsertJobScheduler(
      `e7-repeat-${runId}`,
      { every: 60_000 },
      { name: 'e7-repeat', data: {} },
    );
    const schedulers = await queue.getJobSchedulers();
    evidence.checks.repeatableScheduler = schedulers.some(
      (scheduler) => scheduler.key === `e7-repeat-${runId}`,
    );
    evidence.schedulers = schedulers.map((scheduler) => ({
      key: scheduler.key,
      name: scheduler.name,
      every: scheduler.every,
      next: scheduler.next,
    }));
    await queue.removeJobScheduler(`e7-repeat-${runId}`);

    evidence.counts = await queue.getJobCounts();
    evidence.ok = Object.values(evidence.checks).every(Boolean);
  } catch (error) {
    evidence.error = error.message;
    evidence.ok = false;
  } finally {
    await Promise.all(workers.map((worker) => worker.close().catch(() => undefined)));
    if (queue) {
      await queue.obliterate({ force: true }).catch(() => undefined);
      await queue.close().catch(() => undefined);
    }
    await client.quit().catch(() => undefined);
  }

  evidence.finishedAt = new Date().toISOString();
  evidence.durationMs = Date.now() - started;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const out = path.join(
    EVIDENCE_DIR,
    `redis-bullmq-${startedAt.replace(/[:.]/g, '-')}.json`,
  );
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));

  const checkText = Object.entries(evidence.checks)
    .map(([name, ok]) => `${ok ? 'PASS' : 'FAIL'} ${name}`)
    .join(', ');
  console.log(`${evidence.ok ? '[PASS]' : '[FAIL]'} E7 ${checkText}`);
  if (evidence.error) console.error(evidence.error);
  console.log(`Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
  process.exit(evidence.ok ? 0 : 1);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
