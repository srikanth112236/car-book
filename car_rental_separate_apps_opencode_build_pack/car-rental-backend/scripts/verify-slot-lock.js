#!/usr/bin/env node
/**
 * C2 asset-lock concurrency drill.
 *
 * Uses two independent Mongo connections to prove the per-asset lease:
 * - a second writer cannot enter while the first holds the lock;
 * - a bounded wait rejects with ConflictException instead of overlapping.
 *
 * Usage:
 *   node scripts/verify-slot-lock.js
 *
 * Evidence: backups/slot-lock-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { withAssetLock } = require('../dist/common/utils/asset-lock.util');
const {
  reserveAvailabilitySlots,
  markAvailabilitySlotsBooked,
  releaseAvailabilityReservation,
  releaseBookingAvailabilitySlots,
  ensureAvailabilitySlotIndexes,
} = require('../dist/common/utils/availability-slot.util');

const uri = String(process.env.MONGODB_URI || '').trim();
if (!uri) {
  console.error('MONGODB_URI is required');
  process.exit(1);
}

const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');
const startedAt = new Date().toISOString();
const lockId = `slot-drill-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const companyId = 'e2e-slot-lock';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const a = mongoose.createConnection(uri);
  const b = mongoose.createConnection(uri);
  await Promise.all([a.asPromise(), b.asPromise()]);

  const evidence = {
    gate: 'C2',
    startedAt,
    lockId,
    checks: {},
    ok: false,
  };

  try {
    const events = [];
    const first = withAssetLock(a, companyId, lockId, async () => {
      events.push({ phase: 'first-start', at: Date.now() });
      await sleep(350);
      events.push({ phase: 'first-end', at: Date.now() });
      return 'first';
    });
    await sleep(60);
    const second = withAssetLock(b, companyId, lockId, async () => {
      events.push({ phase: 'second-start', at: Date.now() });
      return 'second';
    });

    const [firstResult, secondResult] = await Promise.all([first, second]);
    const firstEnd = events.find((event) => event.phase === 'first-end')?.at ?? 0;
    const secondStart = events.find((event) => event.phase === 'second-start')?.at ?? 0;
    evidence.checks.serialized = firstResult === 'first' && secondResult === 'second' && secondStart >= firstEnd;
    evidence.events = events;
    evidence.serializedWaitMs = Math.max(0, secondStart - firstEnd);

    let conflictRejected = false;
    const held = withAssetLock(a, companyId, lockId, async () => {
      await sleep(500);
      return 'held';
    });
    await sleep(50);
    try {
      await withAssetLock(b, companyId, lockId, async () => 'should-not-run', { waitMs: 120 });
    } catch (error) {
      conflictRejected = error?.status === 409 || /busy with another booking/i.test(String(error?.message));
    }
    await held;
    evidence.checks.conflictRejected = conflictRejected;

    // Durable unique availability row. Two connections race for the same
    // company + vehicle + exact start; only one reservation may exist.
    await ensureAvailabilitySlotIndexes(a);
    await ensureAvailabilitySlotIndexes(b);
    const slotCompanyId = `${companyId}-row`;
    const slotAsset = { assetType: 'vehicle', assetId: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
    const startAt = new Date(Math.ceil(Date.now() / 60000) * 60000 + 3_600_000);
    const firstReservation = await reserveAvailabilitySlots(a, {
      companyId: slotCompanyId,
      branchId: 'branch-row',
      startAt,
      endAt: new Date(startAt.getTime() + 4 * 3_600_000),
      assets: [slotAsset],
    });
    let duplicateRejected = false;
    try {
      await reserveAvailabilitySlots(b, {
        companyId: slotCompanyId,
        branchId: 'branch-row',
        startAt,
        endAt: new Date(startAt.getTime() + 4 * 3_600_000),
        assets: [slotAsset],
      });
    } catch (error) {
      duplicateRejected = error?.getStatus?.() === 409 || /already has a booking|availability slot/i.test(String(error?.message));
    }
    evidence.checks.uniqueRowRejectedDuplicate = duplicateRejected;

    await releaseAvailabilityReservation(a, firstReservation.reservationId);
    const reusable = await reserveAvailabilitySlots(b, {
      companyId: slotCompanyId,
      branchId: 'branch-row',
      startAt,
      endAt: new Date(startAt.getTime() + 4 * 3_600_000),
      assets: [slotAsset],
    });
    evidence.checks.releasedRowReusable = Boolean(reusable.reservationId);

    const bookingId = `booking-row-${Date.now()}`;
    await markAvailabilitySlotsBooked(b, reusable.reservationId, bookingId);
    let bookedRowRejected = false;
    try {
      await reserveAvailabilitySlots(a, {
        companyId: slotCompanyId,
        branchId: 'branch-row',
        startAt,
        endAt: new Date(startAt.getTime() + 4 * 3_600_000),
        assets: [slotAsset],
      });
    } catch (error) {
      bookedRowRejected = error?.getStatus?.() === 409 || /already has a booking|availability slot/i.test(String(error?.message));
    }
    evidence.checks.bookedRowEnforced = bookedRowRejected;
    await releaseBookingAvailabilitySlots(b, bookingId);
    evidence.slotRow = { companyId: slotCompanyId, ...slotAsset, startAt, bookingId };

    evidence.ok =
      evidence.checks.serialized &&
      evidence.checks.conflictRejected &&
      evidence.checks.uniqueRowRejectedDuplicate &&
      evidence.checks.releasedRowReusable &&
      evidence.checks.bookedRowEnforced;
  } catch (error) {
    evidence.error = error.message;
    evidence.ok = false;
  } finally {
    await a.db
      .collection('asset_locks')
      .deleteOne({ _id: `${companyId}:${lockId}` })
      .catch(() => undefined);
    if (evidence.slotRow) {
      await a.db
        .collection('availability_slots')
        .deleteMany({ companyId: evidence.slotRow.companyId })
        .catch(() => undefined);
    }
    await a.close().catch(() => undefined);
    await b.close().catch(() => undefined);
    evidence.finishedAt = new Date().toISOString();
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    const out = path.join(
      EVIDENCE_DIR,
      `slot-lock-${startedAt.replace(/[:.]/g, '-')}.json`,
    );
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(
      `${evidence.ok ? '[PASS]' : '[FAIL]'} C2 serialized=${evidence.checks.serialized} conflictRejected=${evidence.checks.conflictRejected} uniqueRow=${evidence.checks.uniqueRowRejectedDuplicate} releasedReusable=${evidence.checks.releasedRowReusable} bookedEnforced=${evidence.checks.bookedRowEnforced}`,
    );
    console.log(`Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
    process.exit(evidence.ok ? 0 : 1);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
