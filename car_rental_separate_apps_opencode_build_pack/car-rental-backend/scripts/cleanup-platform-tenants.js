#!/usr/bin/env node
/**
 * Removes reserved platform-global tenant documents that must never exist as
 * customer tenants. Safe to re-run. Prints only IDs/counts.
 *
 * Usage: node scripts/cleanup-platform-tenants.js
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
  const rows = await db.collection('tenants')
    .find({ companyId: { $in: ['platform_global'] } }, { projection: { _id: 1, companyId: 1, adminEmail: 1 } })
    .toArray();
  if (rows.length) {
    await db.collection('tenants').deleteMany({ companyId: { $in: ['platform_global'] } });
  }
  console.log(JSON.stringify({ removed: rows.length, companyIds: rows.map((r) => r.companyId) }, null, 2));
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
