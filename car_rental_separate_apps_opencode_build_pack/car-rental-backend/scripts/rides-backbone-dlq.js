#!/usr/bin/env node
/**
 * Local Rides queue/stream backbone DLQ + stats tooling (Phase 8.2).
 *
 * Commands:
 *   node scripts/rides-backbone-dlq.js stats
 *   node scripts/rides-backbone-dlq.js list [partition] [limit]
 *   node scripts/rides-backbone-dlq.js replay <partition> [limit]
 *   node scripts/rides-backbone-dlq.js discard <partition> [limit]
 *
 * Uses REDIS_URL (default redis://localhost:6379). Keys match
 * src/rides/backbone/rides-backbone.rules.ts. Replay re-enqueues the original
 * stream event with a fresh attempts budget and removes it from the DLQ.
 */
const Redis = require('ioredis');

const url = process.env.REDIS_URL || 'redis://localhost:6379';
const prefix = 'rides:backbone';
const partitionsKey = `${prefix}:partitions`;
const delayedPartitionsKey = `${prefix}:delayed:partitions`;
const streamKey = (partition) => `${prefix}:stream:${partition}`;
const dlqKey = (partition) => `${prefix}:dlq:${partition}`;
const delayedKey = (partition) => `${prefix}:delayed:${partition}`;
const clampLimit = (raw, fallback = 100) => {
  const num = Math.trunc(Number(raw));
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(500, num);
};

function decode(fields) {
  const out = {};
  if (Array.isArray(fields)) {
    for (let i = 0; i + 1 < fields.length; i += 2) out[String(fields[i])] = String(fields[i + 1] ?? '');
  }
  return out;
}

function encode(object) {
  const fields = [];
  for (const [key, value] of Object.entries(object)) {
    if (value === undefined || value === null) continue;
    fields.push(key, String(value));
  }
  return fields;
}

async function allPartitions(redis) {
  const [streams, delayed] = await Promise.all([
    redis.smembers(partitionsKey),
    redis.smembers(delayedPartitionsKey),
  ]);
  return [...new Set([...(streams || []), ...(delayed || [])].map(String).filter(Boolean))].sort();
}

async function stats(redis) {
  const partitions = await allPartitions(redis);
  const rows = [];
  const totals = { partitions: partitions.length, stream: 0, delayed: 0, dlq: 0 };
  for (const partition of partitions) {
    const [streamLength, delayed, dlqLength] = await Promise.all([
      redis.xlen(streamKey(partition)),
      redis.zcard(delayedKey(partition)),
      redis.xlen(dlqKey(partition)),
    ]);
    const row = {
      partition,
      streamLength: Number(streamLength) || 0,
      delayed: Number(delayed) || 0,
      dlqLength: Number(dlqLength) || 0,
    };
    totals.stream += row.streamLength;
    totals.delayed += row.delayed;
    totals.dlq += row.dlqLength;
    rows.push(row);
  }
  return { partitions: rows, totals };
}

async function listDlq(redis, partitionArg, limitRaw) {
  const limit = clampLimit(limitRaw);
  const partitions = partitionArg ? [String(partitionArg)] : await allPartitions(redis);
  const entries = [];
  for (const partition of partitions) {
    const rows = await redis.xrange(dlqKey(partition), '-', '+', 'COUNT', limit);
    for (const [id, fields] of rows || []) {
      entries.push({ partition, id, fields: decode(fields) });
    }
  }
  return entries;
}

async function replayDlq(redis, partition, limitRaw) {
  if (!partition) throw new Error('partition is required for replay');
  const limit = clampLimit(limitRaw);
  const rows = await redis.xrange(dlqKey(partition), '-', '+', 'COUNT', limit);
  let replayed = 0;
  let skipped = 0;
  for (const [id, fields] of rows || []) {
    const f = decode(fields);
    if (!f.kind || !f.type || !f.companyId || !f.rideId || !f.eventId) {
      skipped += 1;
      continue;
    }
    const cleaned = {
      eventId: f.eventId,
      kind: f.kind,
      type: f.type,
      companyId: f.companyId,
      rideId: f.rideId,
      zoneId: f.zoneId || 'unknown-zone',
      city: f.city || 'unknown-city',
      partition,
      attempts: '0',
      createdAt: f.createdAt || new Date().toISOString(),
      payload: f.payload || '{}',
    };
    const maxLen = Math.min(
      1000000,
      Math.max(100, Math.trunc(Number(process.env.RIDES_BACKBONE_STREAM_MAXLEN) || 10000)),
    );
    await redis.xadd(streamKey(partition), 'MAXLEN', '~', String(maxLen), '*', ...encode(cleaned));
    await redis.sadd(partitionsKey, partition);
    await redis.xdel(dlqKey(partition), id);
    replayed += 1;
  }
  return { partition, replayed, skipped };
}

async function discardDlq(redis, partition, limitRaw) {
  if (!partition) throw new Error('partition is required for discard');
  const limit = clampLimit(limitRaw);
  const rows = await redis.xrange(dlqKey(partition), '-', '+', 'COUNT', limit);
  let discarded = 0;
  for (const [id] of rows || []) {
    await redis.xdel(dlqKey(partition), id);
    discarded += 1;
  }
  return { partition, discarded };
}

async function main() {
  const [command = 'stats', partition, limit] = process.argv.slice(2);
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 2 });
  const redact = url.replace(/\/\/([^/@]+)@/, '//***@');
  try {
    await redis.connect();
    let result;
    if (command === 'stats') result = await stats(redis);
    else if (command === 'list') result = await listDlq(redis, partition, limit);
    else if (command === 'replay') result = await replayDlq(redis, partition, limit);
    else if (command === 'discard') result = await discardDlq(redis, partition, limit);
    else {
      throw new Error('Usage: rides-backbone-dlq.js [stats|list|replay|discard] [partition] [limit]');
    }
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ redis: redact, command, ...result }, null, 2));
  } finally {
    redis.disconnect();
  }
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(`[rides-backbone-dlq] ${error.message || error}`);
  process.exit(1);
});
