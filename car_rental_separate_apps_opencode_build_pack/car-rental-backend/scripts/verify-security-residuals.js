#!/usr/bin/env node
/**
 * Verifies the security/data residuals that are code-controlled:
 * - no plaintext Aadhaar/PAN/bank values in known locations
 * - a sample encrypted value carries enc:v1:
 * - no reserved platform_global tenant documents remain
 *
 * Usage: node scripts/verify-security-residuals.js
 */
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

function mongoUri() {
  let uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
  if (fs.existsSync('.env')) {
    const line = fs.readFileSync('.env', 'utf8').split('\n').map((l) => l.trim())
      .find((l) => l.startsWith('MONGODB_URI='));
    if (line) uri = line.slice('MONGODB_URI='.length).trim();
  }
  return uri;
}

(async () => {
  await mongoose.connect(mongoUri());
  const db = mongoose.connection.db;
  const plaintextChecks = [
    ['drivers', { aadhaarNumber: { $exists: true, $not: /^enc:v1:/ } }],
    ['drivers', { bankAccountNumber: { $exists: true, $not: /^enc:v1:/ } }],
    ['drivers', { ifscCode: { $exists: true, $not: /^enc:v1:/ } }],
    ['customers', { 'savedKyc.aadhaarNumber': { $exists: true, $not: /^enc:v1:/ } }],
    ['customers', { 'savedKyc.panNumber': { $exists: true, $not: /^enc:v1:/ } }],
    ['bookings', { 'kycDocuments.aadhaarNumber': { $exists: true, $not: /^enc:v1:/ } }],
    ['bookings', { 'kycDocuments.panNumber': { $exists: true, $not: /^enc:v1:/ } }],
    ['customersubscriptions', { 'kycDocuments.aadhaarNumber': { $exists: true, $not: /^enc:v1:/ } }],
  ];
  const plaintext = {};
  let plaintextTotal = 0;
  for (const [collection, query] of plaintextChecks) {
    const count = await db.collection(collection).countDocuments(query);
    plaintext[`${collection}:${Object.keys(query)[0]}`] = count;
    plaintextTotal += count;
  }
  const sample = await db.collection('drivers').findOne(
    {
      $or: [
        { aadhaarNumber: { $exists: true } },
        { bankAccountNumber: { $exists: true } },
        { ifscCode: { $exists: true } },
      ],
    },
    { projection: { _id: 1, aadhaarNumber: 1, bankAccountNumber: 1, ifscCode: 1 } },
  );
  const sampleFields = ['aadhaarNumber', 'bankAccountNumber', 'ifscCode']
    .filter((field) => typeof sample?.[field] === 'string' && sample[field].startsWith('enc:v1:'));
  const sampleEncrypted = sampleFields.length > 0;
  const platformGlobalTenants = await db.collection('tenants').countDocuments({ companyId: 'platform_global' });
  const result = {
    checkedAt: new Date().toISOString(),
    plaintext,
    plaintextTotal,
    sampleEncrypted,
    sampleEncryptedFields: sampleFields,
    platformGlobalTenants,
    ok: plaintextTotal === 0 && sampleEncrypted && platformGlobalTenants === 0,
  };
  console.log(JSON.stringify(result, null, 2));
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/security-residuals-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(`Evidence: ${out}`);
  await mongoose.disconnect();
  if (!result.ok) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
