#!/usr/bin/env node
/**
 * C4 refund approval and gateway execution drill.
 *
 * Creates a booking/payment, requests a refund, proves self-approval is
 * rejected, approves as a second authorised user, executes a simulated
 * Razorpay refund, verifies ledger idempotency, then runs a second partial
 * refund to fully refund the payment.
 *
 * Start the API with RAZORPAY_REFUND_SIMULATE=1 for this local drill.
 * Evidence: backups/refund-approval-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');

const API_BASE = String(process.env.API_BASE || 'http://localhost:4100').replace(/\/$/, '');
const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');
const startedAt = new Date().toISOString();
const token = `c4${Date.now().toString(36)}`;
const registrationNumber = `TS09C4${token.slice(-6).toUpperCase()}`;
const providerReference = `pay_c4_${token}`;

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

async function login(email, password) {
  const res = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200 || !res.body?.accessToken) throw new Error(`login failed for ${email} (${res.status})`);
  return res.body.accessToken;
}

(async () => {
  const evidence = {
    gate: 'C4',
    mode: 'refund request -> distinct approval -> simulated gateway execution',
    startedAt,
    apiBase: API_BASE,
    registrationNumber,
    providerReference,
    checks: {},
    ok: false,
  };
  let ownerToken = null;
  let accountantToken = null;
  let vehicleId = null;
  let bookingId = null;
  let paymentId = null;
  let db = null;

  try {
    ownerToken = await login(process.env.C4_OWNER_EMAIL || 'demo@gmail.com', process.env.C4_OWNER_PASSWORD || 'VedaOwner#2026!');
    accountantToken = await login(
      process.env.C4_APPROVER_EMAIL || 'accountant@demo.local',
      process.env.C4_APPROVER_PASSWORD || 'VedaFinance#2026!',
    );
    evidence.checks.ownerLogin = Boolean(ownerToken);
    evidence.checks.approverLogin = Boolean(accountantToken);

    const branches = await api('/branches', { token: ownerToken });
    const branch = (branches.body?.data ?? branches.body ?? [])[0];
    if (!branch?._id) throw new Error('no branch available');
    evidence.branchId = String(branch._id);

    const customers = await api('/customers?search=srikanth&limit=5', { token: ownerToken });
    const customer = (customers.body?.data ?? customers.body ?? [])[0];
    if (!customer?._id) throw new Error('no customer available');
    evidence.customerId = String(customer._id);

    const vehicle = await api('/vehicles', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        registrationNumber,
        assetClass: 'car',
        make: 'C4',
        model: 'Refund Flow',
        categoryId: 'Sedan',
        branchId: String(branch._id),
        currentKm: 15000,
      }),
    });
    if (![200, 201].includes(vehicle.status)) throw new Error(`vehicle create failed (${vehicle.status})`);
    vehicleId = String(vehicle.body?._id || vehicle.body?.data?._id);
    evidence.checks.vehicleCreated = Boolean(vehicleId);

    const booking = await api('/bookings', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        bookingType: 'one-way',
        branchId: String(branch._id),
        customerId: String(customer._id),
        vehicleId,
        withDriver: false,
        scheduledAt: '2026-12-05T06:30:00.000Z',
        estimatedHours: 4,
        trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
      }),
    });
    if (![200, 201].includes(booking.status)) throw new Error(`booking create failed (${booking.status})`);
    bookingId = String(booking.body?._id || booking.body?.data?._id);
    evidence.checks.bookingCreated = Boolean(bookingId);

    const payment = await api('/payments', {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        bookingId,
        customerId: String(customer._id),
        amount: 1000,
        method: 'Online gateway',
        provider: 'razorpay',
        providerReference,
        idempotencyKey: `c4-payment-${token}`,
        notes: 'C4 refund approval drill',
      }),
    });
    if (![200, 201].includes(payment.status)) {
      throw new Error(`payment create failed (${payment.status}): ${JSON.stringify(payment.body).slice(0, 300)}`);
    }
    paymentId = String(payment.body?._id || payment.body?.data?._id);
    evidence.paymentId = paymentId;
    evidence.checks.paymentCreated = Boolean(paymentId);

    const firstRequest = await api(`/payments/${paymentId}/refunds`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        amount: 400,
        reason: 'C4 first partial refund',
        idempotencyKey: `c4-refund-1-${token}`,
      }),
    });
    const firstRefundId = firstRequest.body?._id || firstRequest.body?.data?._id;
    evidence.firstRequest = {
      status: firstRequest.status,
      refundId: firstRefundId,
      refundStatus: firstRequest.body?.status,
    };
    evidence.checks.refundRequestCreated =
      [200, 201].includes(firstRequest.status) && firstRequest.body?.status === 'PendingApproval';

    const selfApprove = await api(`/refunds/${firstRefundId}/approve`, {
      method: 'POST',
      token: ownerToken,
    });
    evidence.selfApproveStatus = selfApprove.status;
    evidence.checks.selfApprovalRejected = [400, 403].includes(selfApprove.status);

    const approved = await api(`/refunds/${firstRefundId}/approve`, {
      method: 'POST',
      token: accountantToken,
    });
    evidence.approveStatus = approved.status;
    evidence.checks.secondApproverAccepted =
      [200, 201].includes(approved.status) && approved.body?.status === 'Approved';

    const executed = await api(`/refunds/${firstRefundId}/execute`, {
      method: 'POST',
      token: accountantToken,
    });
    evidence.executeStatus = executed.status;
    evidence.executeBody = {
      requestStatus: executed.body?.request?.status,
      providerRefundId: executed.body?.request?.providerRefundId,
      providerStatus: executed.body?.request?.providerStatus,
      ledgerAmount: executed.body?.refundPayment?.amount,
    };
    evidence.checks.gatewayExecuted =
      [200, 201].includes(executed.status) &&
      executed.body?.request?.status === 'Completed' &&
      Boolean(executed.body?.request?.providerRefundId) &&
      Number(executed.body?.refundPayment?.amount) === -400;

    const executedAgain = await api(`/refunds/${firstRefundId}/execute`, {
      method: 'POST',
      token: accountantToken,
    });
    evidence.checks.executeIdempotent =
      [200, 201].includes(executedAgain.status) &&
      String(executedAgain.body?.refundPayment?._id) === String(executed.body?.refundPayment?._id);

    const partialPayment = await api(`/payments/${paymentId}`, { token: ownerToken });
    evidence.checks.paymentPartiallyRefunded =
      partialPayment.body?.status === 'Partially Refunded' && Number(partialPayment.body?.refundedAmount) === 400;

    const secondRequest = await api(`/payments/${paymentId}/refunds`, {
      method: 'POST',
      token: ownerToken,
      body: JSON.stringify({
        amount: 600,
        reason: 'C4 final refund',
        idempotencyKey: `c4-refund-2-${token}`,
      }),
    });
    const secondRefundId = secondRequest.body?._id || secondRequest.body?.data?._id;
    evidence.checks.secondRequestCreated = [200, 201].includes(secondRequest.status) && Boolean(secondRefundId);

    const secondApproved = await api(`/refunds/${secondRefundId}/approve`, {
      method: 'POST',
      token: accountantToken,
    });
    evidence.checks.secondApproved = [200, 201].includes(secondApproved.status);
    const secondExecuted = await api(`/refunds/${secondRefundId}/execute`, {
      method: 'POST',
      token: accountantToken,
    });
    evidence.secondExecuteStatus = secondExecuted.status;
    evidence.checks.secondGatewayExecuted =
      [200, 201].includes(secondExecuted.status) &&
      secondExecuted.body?.request?.status === 'Completed' &&
      Number(secondExecuted.body?.refundPayment?.amount) === -600;

    const finalPayment = await api(`/payments/${paymentId}`, { token: ownerToken });
    const finalBooking = bookingId ? await api(`/bookings/${bookingId}`, { token: ownerToken }) : null;
    evidence.checks.fullyRefunded =
      finalPayment.body?.status === 'Refunded' &&
      Number(finalPayment.body?.refundedAmount) === 1000 &&
      finalBooking?.body?.status === 'Refunded';

    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
    db = mongoose.connection.db;
    const ledgerRows = await db.collection('payments').find({
      bookingId: String(bookingId),
      refundRequestId: { $exists: true },
    }).project({ _id: 1, amount: 1, refundRequestId: 1 }).toArray();
    evidence.ledgerRefundRows = ledgerRows.length;
    evidence.ledgerRefundTotal = ledgerRows.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    evidence.checks.ledgerBalanced = ledgerRows.length === 2 && evidence.ledgerRefundTotal === -1000;

    evidence.ok =
      evidence.checks.ownerLogin &&
      evidence.checks.approverLogin &&
      evidence.checks.vehicleCreated &&
      evidence.checks.bookingCreated &&
      evidence.checks.paymentCreated &&
      evidence.checks.refundRequestCreated &&
      evidence.checks.selfApprovalRejected &&
      evidence.checks.secondApproverAccepted &&
      evidence.checks.gatewayExecuted &&
      evidence.checks.executeIdempotent &&
      evidence.checks.paymentPartiallyRefunded &&
      evidence.checks.secondRequestCreated &&
      evidence.checks.secondApproved &&
      evidence.checks.secondGatewayExecuted &&
      evidence.checks.fullyRefunded &&
      evidence.checks.ledgerBalanced;
  } catch (error) {
    evidence.error = error.message;
    evidence.ok = false;
  } finally {
    try {
      if (!db) {
        await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
        db = mongoose.connection.db;
      }
      if (bookingId) {
        await db.collection('refundrequests').deleteMany({ bookingId: String(bookingId) });
        await db.collection('payments').deleteMany({ bookingId: String(bookingId) });
        await db.collection('bookings').deleteOne({ _id: new mongoose.Types.ObjectId(bookingId) });
      }
      if (vehicleId) {
        await db.collection('vehicles').deleteOne({ _id: new mongoose.Types.ObjectId(vehicleId) });
      }
    } catch {
      /* cleanup best-effort */
    } finally {
      if (mongoose.connection.readyState) await mongoose.disconnect().catch(() => undefined);
    }
    evidence.finishedAt = new Date().toISOString();
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    const out = path.join(EVIDENCE_DIR, `refund-approval-${startedAt.replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(
      `${evidence.ok ? '[PASS]' : '[FAIL]'} C4 requested=${evidence.checks.refundRequestCreated} selfRejected=${evidence.checks.selfApprovalRejected} approved=${evidence.checks.secondApproverAccepted} executed=${evidence.checks.gatewayExecuted} idempotent=${evidence.checks.executeIdempotent} full=${evidence.checks.fullyRefunded} ledger=${evidence.checks.ledgerBalanced}`,
    );
    console.log(`Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
    process.exit(evidence.ok ? 0 : 1);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
