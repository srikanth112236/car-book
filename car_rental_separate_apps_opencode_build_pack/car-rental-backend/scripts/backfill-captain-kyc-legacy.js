#!/usr/bin/env node
/**
 * Backfill grandfathered captain KYC compatibility rows (C9.1).
 *
 * Legacy captains with `Rider.kycStatus === 'approved'` (or
 * `documentsVerified === true`) have no `captain_kyc_records` row. This
 * dry-run-first script materializes an idempotent `identity_verified` record
 * (identity consent grandfathered, bank verification still required on first
 * payout) and sets the safe `Rider.identityVerified` boolean for the mobile
 * Verified Captain badge. No raw DL/RC/bank/phone data is read or written.
 *
 * Usage:
 *   node scripts/backfill-captain-kyc-legacy.js [--companyId=comp_123]           # dry-run
 *   node scripts/backfill-captain-kyc-legacy.js [--companyId=comp_123] --apply
 */
require('dotenv').config();
const mongoose = require('mongoose');
const { randomBytes } = require('node:crypto');

const APPLY = process.argv.includes('--apply');
const COMPANY_ARG = process.argv.find((arg) => arg.startsWith('--companyId='));
const COMPANY_ID = COMPANY_ARG ? COMPANY_ARG.slice('--companyId='.length).trim() : '';
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const CONSENT_VERSION = String(process.env.KYC_CONSENT_VERSION || 'kyc-consent-v1').trim() || 'kyc-consent-v1';
const BATCH_SIZE = 500;

function legacyVerifiedAt(rider, fallback) {
  const raw = rider?.kycVerifiedAt;
  if (raw) {
    const date = raw instanceof Date ? raw : new Date(String(raw));
    if (Number.isFinite(date.getTime())) return date;
  }
  return fallback;
}

async function main() {
  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;
  const riders = db.collection('riders');
  const kycRecords = db.collection('captain_kyc_records');

  const filter = {
    $or: [{ kycStatus: 'approved' }, { documentsVerified: true }],
    ...(COMPANY_ID ? { companyId: COMPANY_ID } : {}),
  };
  const total = await riders.countDocuments(filter);
  console.log(
    `Pilot KYC legacy backfill (${APPLY ? 'APPLY' : 'dry-run'}): ${total} approved rider(s)` +
      (COMPANY_ID ? ` for company ${COMPANY_ID}` : ''),
  );

  let scanned = 0;
  let alreadyPresent = 0;
  let inserted = 0;
  let identityFlagUpdated = 0;

  const cursor = riders
    .find(filter)
    .project({
      _id: 1,
      companyId: 1,
      riderId: 1,
      kycStatus: 1,
      documentsVerified: 1,
      kycVerifiedAt: 1,
      identityVerified: 1,
    })
    .batchSize(BATCH_SIZE);

  while (await cursor.hasNext()) {
    const rider = await cursor.next();
    if (!rider) continue;
    scanned += 1;
    const companyId = String(rider.companyId || '').trim();
    const captainId = String(rider.riderId || '').trim();
    if (!companyId || !captainId) continue;

    const existing = await kycRecords.findOne(
      { companyId, captainId },
      { projection: { _id: 1 } },
    );
    if (existing) {
      alreadyPresent += 1;
      continue;
    }
    if (!APPLY) {
      inserted += 1;
      continue;
    }

    const now = new Date();
    const verifiedAt = legacyVerifiedAt(rider, now);
    const doc = {
      recordId: `ckr_legacy_${randomBytes(8).toString('hex')}`,
      companyId,
      captainId,
      status: 'identity_verified',
      identityVerified: true,
      identityVerifiedAt: verifiedAt,
      bankVerified: false,
      bankVerifiedAt: null,
      consentGivenAt: verifiedAt,
      consentVersion: CONSENT_VERSION,
      consentPurposes: ['identity_vehicle_check'],
      consentWithdrawnAt: null,
      lastVerifiedAt: verifiedAt,
      expiresAt: null,
      provider: 'legacy_grandfathered',
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await kycRecords.insertOne(doc);
      inserted += 1;
    } catch (error) {
      if (error && error.code === 11000) {
        alreadyPresent += 1;
        continue;
      }
      throw error;
    }
    const flagResult = await riders.updateOne(
      { _id: rider._id, identityVerified: { $ne: true } },
      { $set: { identityVerified: true, updatedAt: now } },
    );
    identityFlagUpdated += Number(flagResult.modifiedCount || 0);
  }

  console.log(
    `Scanned=${scanned} existing=${alreadyPresent} inserted=${inserted} riderIdentityFlagsUpdated=${identityFlagUpdated}`,
  );
  if (!APPLY) {
    console.log('Dry-run only; re-run with --apply to persist legacy compatibility records.');
  }
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(String(error && error.message ? error.message : error));
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
