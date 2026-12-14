#!/usr/bin/env node
/**
 * C2 end-to-end booking drill.
 *
 * Creates one vehicle, races two real booking requests for the same exact
 * start time, then checks the durable availability row and release path.
 *
 * Usage:
 *   node scripts/verify-slot-booking.js
 *
 * Requires the API on API_BASE (default http://localhost:4100).
 * Evidence: backups/slot-booking-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const API_BASE = String(process.env.API_BASE || 'http://localhost:4100').replace(/\/$/, '');
const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');
const startedAt = new Date().toISOString();
const token = `slotb${Date.now().toString(36)}`;
const registrationNumber = `TS09C2${token.slice(-6).toUpperCase()}`;
const scheduledAt = new Date('2026-11-24T06:30:00.000Z');

async function api(pathname, options = {}) {
  const response = await fetch(`${API_BASE}/api/v1${pathname}`, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

(async () => {
  const evidence = {
    gate: 'C2',
    mode: 'real booking create race',
    startedAt,
    apiBase: API_BASE,
    registrationNumber,
    scheduledAt: scheduledAt.toISOString(),
    checks: {},
    ok: false,
  };
  let vehicleId = null;
  let bookingId = null;
  let assignmentBookingId = null;
  let db = null;

  try {
    const login = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: process.env.C2_EMAIL || 'demo@gmail.com',
        password: process.env.C2_PASSWORD || 'VedaOwner#2026!',
      }),
    });
    if (login.status !== 200 || !login.body?.accessToken) {
      throw new Error(`login failed (${login.status})`);
    }
    const authToken = login.body.accessToken;
    evidence.checks.login = true;

    const branches = await api('/branches', { token: authToken });
    const branch = (branches.body?.data ?? branches.body ?? [])[0];
    if (!branch?._id) throw new Error('no branch available');
    evidence.branchId = String(branch._id);

    const customers = await api('/customers?limit=1', { token: authToken });
    const customer = (customers.body?.data ?? customers.body ?? [])[0];
    if (!customer?._id) throw new Error('no customer available');
    evidence.customerId = String(customer._id);

    const vehicle = await api('/vehicles', {
      method: 'POST',
      token: authToken,
      body: JSON.stringify({
        registrationNumber,
        assetClass: 'car',
        make: 'C2',
        model: 'Slot Race',
        categoryId: 'Sedan',
        branchId: String(branch._id),
        compliance: {
          rc: { number: registrationNumber, validTo: new Date(Date.now() + 365 * 86400000).toISOString() },
          insurance: { policyNumber: `C2-INS-${token}`, validTo: new Date(Date.now() + 365 * 86400000).toISOString() },
          puc: { number: `C2-PUC-${token}`, validTo: new Date(Date.now() + 180 * 86400000).toISOString() },
        },
      }),
    });
    if (![200, 201].includes(vehicle.status)) {
      throw new Error(`vehicle create failed (${vehicle.status}): ${JSON.stringify(vehicle.body).slice(0, 300)}`);
    }
    vehicleId = String(vehicle.body?._id || vehicle.body?.data?._id);
    evidence.checks.vehicleCreated = Boolean(vehicleId);

    const payload = {
      bookingType: 'one-way',
      branchId: String(branch._id),
      customerId: String(customer._id),
      vehicleId,
      withDriver: false,
      scheduledAt: scheduledAt.toISOString(),
      estimatedHours: 4,
      trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
    };
    const [first, second] = await Promise.all([
      api('/bookings', { method: 'POST', token: authToken, body: JSON.stringify(payload) }),
      api('/bookings', { method: 'POST', token: authToken, body: JSON.stringify(payload) }),
    ]);
    const responses = [first, second];
    evidence.responses = responses.map((r) => ({
      status: r.status,
      message: r.body?.message ?? null,
      bookingId: r.body?._id ?? r.body?.data?._id ?? null,
    }));
    const successes = responses.filter((r) => [200, 201].includes(r.status));
    const conflicts = responses.filter((r) => [400, 409].includes(r.status));
    evidence.checks.oneBookingCreated = successes.length === 1;
    evidence.checks.oneConflictRejected = conflicts.length === 1;
    bookingId = successes[0]?.body?._id ?? successes[0]?.body?.data?._id ?? null;

    if (bookingId) {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
      db = mongoose.connection.db;
      const slots = db.collection('availability_slots');
      evidence.slotRowsBeforeCancel = await slots.countDocuments({ bookingId: String(bookingId) });
      evidence.checks.bookingHasSlotRow =
        evidence.slotRowsBeforeCancel === 1 &&
        (await slots.countDocuments({ bookingId: String(bookingId), status: 'booked' })) === 1;

      const cancel = await api(`/bookings/${bookingId}/transition`, {
        method: 'POST',
        token: authToken,
        body: JSON.stringify({ to: 'Cancelled', reason: 'C2 end-to-end slot release drill' }),
      });
      evidence.cancelStatus = cancel.status;
      evidence.checks.cancelAccepted = [200, 201].includes(cancel.status);
      evidence.slotRowsAfterCancel = await slots.countDocuments({ bookingId: String(bookingId) });
      evidence.checks.slotRowReleased = evidence.slotRowsAfterCancel === 0;

      // Assignment path: create without an asset, attach the vehicle, confirm
      // the slot row is created, then cancel and confirm it is released.
      const assignmentStart = new Date('2026-11-25T06:30:00.000Z');
      const unassigned = await api('/bookings', {
        method: 'POST',
        token: authToken,
        body: JSON.stringify({
          bookingType: 'one-way',
          branchId: String(branch._id),
          customerId: String(customer._id),
          withDriver: false,
          scheduledAt: assignmentStart.toISOString(),
          estimatedHours: 4,
          trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
        }),
      });
      assignmentBookingId = unassigned.body?._id ?? unassigned.body?.data?._id ?? null;
      evidence.checks.assignmentBookingCreated = [200, 201].includes(unassigned.status) && Boolean(assignmentBookingId);
      if (assignmentBookingId) {
        const assigned = await api(`/bookings/${assignmentBookingId}/assign`, {
          method: 'PATCH',
          token: authToken,
          body: JSON.stringify({ vehicleId }),
        });
        evidence.assignmentStatus = assigned.status;
        evidence.slotRowsAfterAssign = await slots.countDocuments({
          bookingId: String(assignmentBookingId),
        });
        evidence.checks.assignmentSlotCreated =
          [200, 201].includes(assigned.status) && evidence.slotRowsAfterAssign === 1;
        const cancelAssigned = await api(`/bookings/${assignmentBookingId}/transition`, {
          method: 'POST',
          token: authToken,
          body: JSON.stringify({ to: 'Cancelled', reason: 'C2 assignment release drill' }),
        });
        evidence.assignmentCancelStatus = cancelAssigned.status;
        evidence.slotRowsAfterAssignCancel = await slots.countDocuments({
          bookingId: String(assignmentBookingId),
        });
        evidence.checks.assignmentSlotReleased = evidence.slotRowsAfterAssignCancel === 0;
      }
    }

    evidence.ok =
      evidence.checks.login &&
      evidence.checks.vehicleCreated &&
      evidence.checks.oneBookingCreated &&
      evidence.checks.oneConflictRejected &&
      evidence.checks.bookingHasSlotRow &&
      evidence.checks.cancelAccepted &&
      evidence.checks.slotRowReleased &&
      evidence.checks.assignmentBookingCreated &&
      evidence.checks.assignmentSlotCreated &&
      evidence.checks.assignmentSlotReleased;
  } catch (error) {
    evidence.error = error.message;
    evidence.ok = false;
  } finally {
    if (vehicleId) {
      await api(`/vehicles/${vehicleId}`, { method: 'DELETE' }).catch(() => undefined);
    }
    if (db && vehicleId) {
      await db
        .collection('vehicles')
        .deleteOne({ _id: new mongoose.Types.ObjectId(vehicleId) })
        .catch(() => undefined);
    }
    if (db && bookingId) {
      await db
        .collection('availability_slots')
        .deleteMany({ bookingId: String(bookingId) })
        .catch(() => undefined);
    }
    if (db && assignmentBookingId) {
      await db
        .collection('availability_slots')
        .deleteMany({ bookingId: String(assignmentBookingId) })
        .catch(() => undefined);
    }
    if (mongoose.connection.readyState) {
      await mongoose.disconnect().catch(() => undefined);
    }
    evidence.finishedAt = new Date().toISOString();
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    const out = path.join(
      EVIDENCE_DIR,
      `slot-booking-${startedAt.replace(/[:.]/g, '-')}.json`,
    );
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(
      `${evidence.ok ? '[PASS]' : '[FAIL]'} C2 booking race created=${evidence.checks.oneBookingCreated} conflict=${evidence.checks.oneConflictRejected} slot=${evidence.checks.bookingHasSlotRow} released=${evidence.checks.slotRowReleased} assignCreated=${evidence.checks.assignmentSlotCreated} assignReleased=${evidence.checks.assignmentSlotReleased}`,
    );
    console.log(`Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
    process.exit(evidence.ok ? 0 : 1);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
