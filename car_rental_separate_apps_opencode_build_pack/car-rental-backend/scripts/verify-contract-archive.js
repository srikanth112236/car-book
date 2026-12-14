#!/usr/bin/env node
/**
 * C3 contract e-sign and immutable PDF archive drill.
 *
 * Creates a real booking, signs it through the staff contract endpoint,
 * downloads the archived PDF through its signed URL, verifies its SHA-256,
 * checks the archive verifier, and confirms a repeated signature is idempotent.
 *
 * Usage:
 *   node scripts/verify-contract-archive.js
 *
 * Requires the API on API_BASE (default http://localhost:4100).
 * Evidence: backups/contract-archive-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');

const API_BASE = String(process.env.API_BASE || 'http://localhost:4100').replace(/\/$/, '');
const ORIGIN = new URL(API_BASE).origin;
const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');
const startedAt = new Date().toISOString();
const token = `c3${Date.now().toString(36)}`;
const registrationNumber = `TS09C3${token.slice(-6).toUpperCase()}`;
const signatureDataUrl =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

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
    gate: 'C3',
    mode: 'real booking contract sign + archive download',
    startedAt,
    apiBase: API_BASE,
    registrationNumber,
    checks: {},
    ok: false,
  };
  let authToken = null;
  let customerToken = null;
  let vehicleId = null;
  let bookingId = null;
  let db = null;

  try {
    const login = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: process.env.C3_EMAIL || 'demo@gmail.com',
        password: process.env.C3_PASSWORD || 'VedaOwner#2026!',
      }),
    });
    if (login.status !== 200 || !login.body?.accessToken) throw new Error(`login failed (${login.status})`);
    authToken = login.body.accessToken;
    evidence.checks.login = true;

    const branches = await api('/branches', { token: authToken });
    const branch = (branches.body?.data ?? branches.body ?? [])[0];
    if (!branch?._id) throw new Error('no branch available');
    evidence.branchId = String(branch._id);

    const customers = await api('/customers?search=srikanth&limit=5', { token: authToken });
    const customerRows = customers.body?.data ?? customers.body ?? [];
    const customer =
      customerRows.find((row) => String(row.email || '').toLowerCase() === 'srikanth@gmail.com') ||
      customerRows[0];
    if (!customer?._id) throw new Error('no customer available');
    evidence.customerId = String(customer._id);

    const customerLogin = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: process.env.C3_CUSTOMER_EMAIL || 'srikanth@gmail.com',
        password: process.env.C3_CUSTOMER_PASSWORD || 'VedaCustomer#2026!',
      }),
    });
    if (customerLogin.status !== 200 || !customerLogin.body?.accessToken) {
      throw new Error(`customer login failed (${customerLogin.status})`);
    }
    customerToken = customerLogin.body.accessToken;
    evidence.checks.customerLogin = true;

    const vehicle = await api('/vehicles', {
      method: 'POST',
      token: authToken,
      body: JSON.stringify({
        registrationNumber,
        assetClass: 'car',
        make: 'C3',
        model: 'Contract Archive',
        categoryId: 'Sedan',
        branchId: String(branch._id),
        currentKm: 12000,
      }),
    });
    if (![200, 201].includes(vehicle.status)) {
      throw new Error(`vehicle create failed (${vehicle.status}): ${JSON.stringify(vehicle.body).slice(0, 300)}`);
    }
    vehicleId = String(vehicle.body?._id || vehicle.body?.data?._id);
    evidence.checks.vehicleCreated = Boolean(vehicleId);

    const booking = await api('/bookings', {
      method: 'POST',
      token: authToken,
      body: JSON.stringify({
        bookingType: 'one-way',
        branchId: String(branch._id),
        customerId: String(customer._id),
        vehicleId,
        withDriver: false,
        scheduledAt: '2026-12-01T06:30:00.000Z',
        estimatedHours: 4,
        trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
      }),
    });
    if (![200, 201].includes(booking.status)) {
      throw new Error(`booking create failed (${booking.status}): ${JSON.stringify(booking.body).slice(0, 300)}`);
    }
    bookingId = String(booking.body?._id || booking.body?.data?._id);
    evidence.checks.bookingCreated = Boolean(bookingId);

    const signed = await api(`/bookings/${bookingId}/contract/sign`, {
      method: 'POST',
      token: authToken,
      body: JSON.stringify({ signatureDataUrl }),
    });
    evidence.signStatus = signed.status;
    const archive = signed.body?.archive?.latest || signed.body?.archive || null;
    evidence.archive = archive
      ? {
          version: archive.version,
          fileRef: archive.fileRef,
          sha256: archive.sha256,
          size: archive.size,
          provider: archive.provider,
          envelopeId: archive.envelopeId,
        }
      : null;
    evidence.checks.contractSigned = [200, 201].includes(signed.status) && Boolean(archive?.sha256);

    if (archive?.downloadUrl) {
      const pdfResponse = await fetch(`${ORIGIN}${archive.downloadUrl}`);
      const bytes = Buffer.from(await pdfResponse.arrayBuffer());
      evidence.downloadStatus = pdfResponse.status;
      evidence.downloadContentType = pdfResponse.headers.get('content-type');
      evidence.actualSha256 = sha256(bytes);
      evidence.checks.pdfDownloaded = pdfResponse.ok && bytes.length > 1000;
      evidence.checks.pdfMagic = bytes.slice(0, 5).toString('ascii') === '%PDF-';
      evidence.checks.pdfHashMatches = evidence.actualSha256 === archive.sha256;
    } else {
      evidence.checks.pdfDownloaded = false;
      evidence.checks.pdfHashMatches = false;
    }

    const verified = await api(`/bookings/${bookingId}/contract/archive/verify`, {
      token: authToken,
    });
    evidence.verifyStatus = verified.status;
    evidence.verifyBody = verified.body;
    evidence.checks.archiveVerifier = verified.status === 200 && verified.body?.ok === true;

    const secondSign = await api(`/bookings/${bookingId}/contract/sign`, {
      method: 'POST',
      token: authToken,
      body: JSON.stringify({ signatureDataUrl }),
    });
    const secondArchive = secondSign.body?.archive?.latest || secondSign.body?.archive || null;
    evidence.secondSignStatus = secondSign.status;
    evidence.checks.idempotentSignature =
      [200, 201].includes(secondSign.status) &&
      secondArchive?.sha256 === archive?.sha256 &&
      Number(secondArchive?.version) === Number(archive?.version);

    // Customer portal path creates an append-only counter-signed version 2.
    const customerSigned = await api(`/portal/bookings/${bookingId}/contract/sign`, {
      method: 'POST',
      token: customerToken,
      body: JSON.stringify({ signatureDataUrl }),
    });
    evidence.customerSignStatus = customerSigned.status;
    const customerArchive = customerSigned.body?.archive?.latest || null;
    evidence.customerArchive = customerArchive
      ? {
          version: customerArchive.version,
          fileRef: customerArchive.fileRef,
          sha256: customerArchive.sha256,
          size: customerArchive.size,
        }
      : null;
    evidence.checks.customerContractSigned =
      [200, 201].includes(customerSigned.status) &&
      Number(customerArchive?.version) === 2 &&
      customerArchive?.sha256 !== archive?.sha256 &&
      Boolean(customerSigned.body?.signatures?.customer);
    evidence.checks.appendOnlyVersions =
      Array.isArray(customerSigned.body?.archiveVersions) &&
      customerSigned.body.archiveVersions.length >= 2;

    if (customerArchive?.downloadUrl) {
      const v2Response = await fetch(`${ORIGIN}${customerArchive.downloadUrl}`);
      const v2Bytes = Buffer.from(await v2Response.arrayBuffer());
      evidence.customerDownloadStatus = v2Response.status;
      evidence.customerActualSha256 = sha256(v2Bytes);
      evidence.checks.customerPdfHashMatches =
        v2Response.ok && evidence.customerActualSha256 === customerArchive.sha256;
    } else {
      evidence.checks.customerPdfHashMatches = false;
    }

    const customerVerified = await api(`/portal/bookings/${bookingId}/contract/archive/verify`, {
      token: customerToken,
    });
    evidence.customerVerifyStatus = customerVerified.status;
    evidence.customerVerifyBody = customerVerified.body;
    evidence.checks.customerArchiveVerifier =
      customerVerified.status === 200 && customerVerified.body?.ok === true;

    evidence.ok =
      evidence.checks.login &&
      evidence.checks.customerLogin &&
      evidence.checks.vehicleCreated &&
      evidence.checks.bookingCreated &&
      evidence.checks.contractSigned &&
      evidence.checks.pdfDownloaded &&
      evidence.checks.pdfMagic &&
      evidence.checks.pdfHashMatches &&
      evidence.checks.archiveVerifier &&
      evidence.checks.idempotentSignature &&
      evidence.checks.customerContractSigned &&
      evidence.checks.appendOnlyVersions &&
      evidence.checks.customerPdfHashMatches &&
      evidence.checks.customerArchiveVerifier;
  } catch (error) {
    evidence.error = error.message;
    evidence.ok = false;
  } finally {
    if (vehicleId) {
      await api(`/vehicles/${vehicleId}`, { method: 'DELETE' }).catch(() => undefined);
    }
    if (bookingId && authToken) {
      await api(`/bookings/${bookingId}/transition`, {
        method: 'POST',
        token: authToken,
        body: JSON.stringify({ to: 'Cancelled', reason: 'C3 archive drill cleanup' }),
      }).catch(() => undefined);
    }
    try {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
      db = mongoose.connection.db;
      if (vehicleId) await db.collection('vehicles').deleteOne({ _id: new mongoose.Types.ObjectId(vehicleId) });
    } catch {
      /* cleanup is best-effort */
    } finally {
      if (mongoose.connection.readyState) await mongoose.disconnect().catch(() => undefined);
    }
    evidence.finishedAt = new Date().toISOString();
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    const out = path.join(EVIDENCE_DIR, `contract-archive-${startedAt.replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(
      `${evidence.ok ? '[PASS]' : '[FAIL]'} C3 staff=${evidence.checks.contractSigned} pdf=${evidence.checks.pdfHashMatches} verifier=${evidence.checks.archiveVerifier} idempotent=${evidence.checks.idempotentSignature} customerV2=${evidence.checks.customerContractSigned} appendOnly=${evidence.checks.appendOnlyVersions} customerVerify=${evidence.checks.customerArchiveVerifier}`,
    );
    console.log(`Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
    process.exit(evidence.ok ? 0 : 1);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
