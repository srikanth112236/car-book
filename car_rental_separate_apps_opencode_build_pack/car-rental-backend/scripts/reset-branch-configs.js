#!/usr/bin/env node
/**
 * Resets branch-level config overrides for a demo/company workspace.
 * Guarded by an explicit companyId argument.
 *
 * Usage: node scripts/reset-branch-configs.js comp_demo_seed01
 */
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

const companyId = process.argv[2];
if (!companyId) {
  console.error('Usage: node scripts/reset-branch-configs.js <companyId>');
  process.exit(1);
}

let uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
if (fs.existsSync('.env')) {
  const env = fs.readFileSync('.env', 'utf8');
  const found = env.split('\n').map((l) => l.trim()).find((l) => l.startsWith('MONGODB_URI='));
  if (found) uri = found.slice('MONGODB_URI='.length).trim();
}

(async () => {
  await mongoose.connect(uri);
  const res = await mongoose.connection.db.collection('branchconfigs').deleteMany({ companyId });
  console.log(`Removed ${res.deletedCount} branch config override(s) for ${companyId}.`);
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
