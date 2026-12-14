#!/usr/bin/env node
/**
 * Normalises legacy driver status values.
 *   Leave   -> On Leave
 *   OnDuty  -> On Duty
 *
 * Usage: MONGODB_URI="..." node scripts/normalize-driver-status.js
 */
const { MongoClient } = require('mongodb');

(async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required');
    process.exit(1);
  }
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db();
  const col = db.collection('drivers');
  const leave = await col.updateMany({ status: 'Leave' }, { $set: { status: 'On Leave' } });
  const onDuty = await col.updateMany({ status: 'OnDuty' }, { $set: { status: 'On Duty' } });
  console.log(`Normalised drivers: Leave=${leave.modifiedCount}, OnDuty=${onDuty.modifiedCount}`);
  await client.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
