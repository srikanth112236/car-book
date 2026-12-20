#!/usr/bin/env node
/**
 * Local Rides payment webhook dead-letter inspection + replay tool (Phase 4.3).
 *
 * Lists dead/failed/deferred rows from `ride_webhook_events` and, with
 * `--replay`, resets matching rows back to `queued` (attempts=0, replayCount+1)
 * so the durable queue processor claims them again. Never mutates ride,
 * payment, financial or ledger state directly.
 *
 * Usage:
 *   node scripts/rides-replay-webhooks.js
 *   node scripts/rides-replay-webhooks.js --company=comp_demo
 *   node scripts/rides-replay-webhooks.js --event=evt_123 --replay
 *   node scripts/rides-replay-webhooks.js --dedupeKey=razorpay:evt_123 --replay
 *   node scripts/rides-replay-webhooks.js --all-dead --replay --limit=100
 *   node scripts/rides-replay-webhooks.js --company=comp_demo --json
 *
 * Exit code: 0 on success, 1 on error or when --replay matches nothing.
 */
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
function argValue(name) {
  const prefix = `--${name}=`;
  const found = args.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : '';
}
const companyId = argValue('company');
const eventId = argValue('event');
const dedupeKey = argValue('dedupeKey');
const statusFilter = argValue('status');
const limit = Math.max(1, Math.min(1000, Number(argValue('limit')) || 100));
const replay = args.includes('--replay');
const allDead = args.includes('--all-dead');
const asJson = args.includes('--json');

function resolveUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const line = fs
      .readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith('MONGODB_URI='));
    if (line) return line.slice('MONGODB_URI='.length).trim();
  }
  return 'mongodb://localhost:27017/car-rental';
}

function buildFilter() {
  const filter = {};
  if (companyId) filter.companyId = companyId;
  if (eventId) filter.eventId = eventId;
  if (dedupeKey) filter.dedupeKey = dedupeKey;
  if (statusFilter) filter.status = { $in: statusFilter.split(',').map((s) => s.trim()).filter(Boolean) };
  else if (allDead) filter.status = { $in: ['dead', 'failed'] };
  else if (!eventId && !dedupeKey) filter.status = { $in: ['dead', 'failed', 'deferred'] };
  return filter;
}

function summarize(row) {
  return {
    dedupeKey: row.dedupeKey,
    eventId: row.eventId,
    eventType: row.eventType,
    eventKind: row.eventKind,
    status: row.status,
    companyId: row.companyId || null,
    rideId: row.rideId || null,
    providerOrderId: row.providerOrderId || null,
    attempts: Number(row.attempts || 0),
    maxAttempts: Number(row.maxAttempts || 0),
    replayCount: Number(row.replayCount || 0),
    lastError: row.lastError || null,
    deadLetteredAt: row.deadLetteredAt || null,
    nextAttemptAt: row.nextAttemptAt || null,
  };
}

(async () => {
  if (replay && !companyId && !eventId && !dedupeKey && !allDead) {
    throw new Error('--replay requires --company, --event, --dedupeKey or --all-dead (safety guard)');
  }
  const client = await MongoClient.connect(resolveUri(), { serverSelectionTimeoutMS: 8000 });
  try {
    const db = client.db();
    const collection = db.collection('ride_webhook_events');
    const filter = buildFilter();
    const rows = await collection.find(filter).sort({ createdAt: 1 }).limit(limit).toArray();
    let replayed = 0;
    if (replay && rows.length > 0) {
      const keys = rows.map((row) => row.dedupeKey);
      const now = new Date();
      const result = await collection.updateMany(
        { dedupeKey: { $in: keys } },
        {
          $set: { status: 'queued', attempts: 0, nextAttemptAt: now, updatedAt: now },
          $unset: { lockedAt: '', deadLetteredAt: '', lastError: '', processedAt: '' },
          $inc: { replayCount: 1 },
        },
      );
      replayed = Number(result.modifiedCount ?? result.matchedCount ?? 0);
    }
    const report = {
      generatedAt: new Date().toISOString(),
      mode: replay ? 'replay' : 'inspect',
      ...(companyId ? { companyId } : {}),
      matchedCount: rows.length,
      replayedCount: replayed,
      events: rows.map(summarize),
    };
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `Rides webhook ${report.mode}: matched=${report.matchedCount} replayed=${report.replayedCount}`,
      );
      for (const event of report.events.slice(0, 50)) {
        console.log(
          `- ${event.dedupeKey} kind=${event.eventKind} status=${event.status} attempts=${event.attempts}/${event.maxAttempts} replays=${event.replayCount} ride=${event.rideId || '-'} error=${event.lastError || '-'}`,
        );
      }
      if (report.events.length > 50) console.log(`... and ${report.events.length - 50} more event(s)`);
    }
    if (replay && replayed === 0) process.exitCode = 1;
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error?.message || error);
  process.exitCode = 1;
});
