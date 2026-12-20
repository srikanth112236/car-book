#!/usr/bin/env node
/**
 * Seeds the `pincodecentroids` collection from the committed centroid dataset
 * (src/delivery/geo/data/pincode-centroids.json) for all 19,586 India PINs.
 * Idempotent bulk upserts; indexes come from delivery-migrations.js (Chunk 1.1).
 *
 * Usage: node scripts/seed-pincode-centroids.js [--uri=<mongo-uri>]
 */
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const DATA = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'delivery', 'geo', 'data', 'pincode-centroids.json'), 'utf8'),
);
const CATALOG = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'marketplace', 'locations', 'data', 'pincodes.json'), 'utf8'),
);

function resolveUri() {
  const arg = process.argv.find((a) => a.startsWith('--uri='));
  if (arg) return arg.slice('--uri='.length);
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const line = fs
      .readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.startsWith('MONGODB_URI='));
    if (line) return line.slice('MONGODB_URI='.length).trim();
  }
  return 'mongodb://localhost:27017/car-rental';
}

function documentFor(record) {
  const cat = CATALOG.pincodes[record.pincode] || {};
  return {
    pincode: record.pincode,
    lat: record.lat,
    lng: record.lng,
    accuracyKm: record.accuracyKm,
    precision: record.precision,
    source: record.source,
    h3r8: record.h3r8,
    h3r9: record.h3r9,
    geo: { type: 'Point', coordinates: [record.lng, record.lat] },
    state: cat.state,
    stateCode: cat.stateCode,
    district: cat.district,
    city: cat.city,
    cityId: cat.cityId || undefined,
    areaType: cat.areaType,
    datasetSource: DATA.source,
    datasetGeneratedAt: DATA.generatedAt,
  };
}

async function main() {
  const uri = resolveUri();
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
  try {
    const collection = conn.db.collection('pincodecentroids');
    const pins = Object.keys(DATA.records);
    let upserted = 0;
    let modified = 0;
    const BATCH = 1000;
    for (let i = 0; i < pins.length; i += BATCH) {
      const slice = pins.slice(i, i + BATCH);
      const ops = slice.map((pin) => ({
        updateOne: {
          filter: { pincode: pin },
          update: {
            $set: { ...documentFor(DATA.records[pin]), seededAt: new Date() },
            $setOnInsert: { createdAt: new Date() },
          },
          upsert: true,
        },
      }));
      const result = await collection.bulkWrite(ops, { ordered: false });
      upserted += result.upsertedCount || 0;
      modified += result.modifiedCount || 0;
    }
    const count = await collection.countDocuments();
    const sample = await collection.findOne({ pincode: '560001' }, { projection: { _id: 0, pincode: 1, lat: 1, lng: 1, h3r9: 1, geo: 1 } });
    console.log(
      JSON.stringify(
        {
          collection: 'pincodecentroids',
          datasetCount: DATA.count,
          upserted,
          modified,
          collectionCount: count,
          coverage: DATA.coverage,
          sample,
        },
        null,
        1,
      ),
    );
    if (count !== DATA.count) {
      console.error(`Seed count mismatch: collection=${count} dataset=${DATA.count}`);
      process.exitCode = 1;
    }
  } finally {
    await conn.close();
  }
}

main().catch((error) => {
  console.error(`Seed failed: ${error?.message || error}`);
  process.exit(1);
});
