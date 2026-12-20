#!/usr/bin/env node
/**
 * Backfills marketplace listing geo fields (lat/lng/geo/h3r8/h3r9) from
 * explicit location coordinates, PIN centroid, or city centroid (Chunk 1.1).
 * Dry-run by default; pass --apply to write. Idempotent.
 *
 * Usage: node scripts/backfill-listing-geo.js [--uri=<mongo-uri>] [--apply]
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('node:path');
const fs = require('node:fs');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const listingGeo = require(path.join(ROOT, 'src', 'delivery', 'geo', 'listing-geo.util.ts'));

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

function differs(doc, fields) {
  if (!fields) return false;
  return (
    doc.lat !== fields.lat ||
    doc.lng !== fields.lng ||
    doc.h3r9 !== fields.h3r9 ||
    doc.h3r8 !== fields.h3r8 ||
    doc.geoSource !== fields.geoSource ||
    doc.geoPrecision !== fields.geoPrecision ||
    doc.geoAccuracyKm !== fields.geoAccuracyKm
  );
}

async function main() {
  const apply = process.argv.includes('--apply');
  const conn = await mongoose.createConnection(resolveUri(), { serverSelectionTimeoutMS: 8000 }).asPromise();
  try {
    const listings = conn.db.collection('marketplace_listings');
    const total = await listings.countDocuments();
    let resolved = 0;
    let updated = 0;
    let unresolved = 0;
    let alreadyCurrent = 0;
    const bySource = {};
    const cursor = listings.find({}, { projection: { _id: 1, listingId: 1, location: 1, lat: 1, lng: 1, h3r9: 1, h3r8: 1, geoSource: 1, geoPrecision: 1, geoAccuracyKm: 1 } });
    for await (const doc of cursor) {
      const fields = listingGeo.computeListingGeoFields(doc.location);
      if (!fields) {
        unresolved += 1;
        continue;
      }
      resolved += 1;
      bySource[fields.geoSource] = (bySource[fields.geoSource] || 0) + 1;
      if (!differs(doc, fields)) {
        alreadyCurrent += 1;
        continue;
      }
      updated += 1;
      if (apply) {
        await listings.updateOne(
          { _id: doc._id },
          {
            $set: {
              lat: fields.lat,
              lng: fields.lng,
              geo: fields.geo,
              h3r8: fields.h3r8,
              h3r9: fields.h3r9,
              geoSource: fields.geoSource,
              geoPrecision: fields.geoPrecision,
              geoAccuracyKm: fields.geoAccuracyKm,
            },
          },
        );
      }
    }
    console.log(
      JSON.stringify(
        {
          mode: apply ? 'apply' : 'dry-run',
          totalListings: total,
          resolved,
          unresolved,
          updated,
          alreadyCurrent,
          bySource,
        },
        null,
        1,
      ),
    );
  } finally {
    await conn.close();
  }
}

main().catch((error) => {
  console.error(`Backfill failed: ${error?.message || error}`);
  process.exit(1);
});
