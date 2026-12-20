#!/usr/bin/env node
/**
 * End-to-end geo verification (Chunk 1.1) against a seeded MongoDB database.
 * Requires `delivery-migrations.js up` + `seed-pincode-centroids.js` first.
 *
 * Usage: node scripts/verify-delivery-geo.js --uri=<mongo-uri>
 * Checks:
 *  - pincodecentroids has 19,586 docs + 2dsphere/H3/unique indexes from the manifest
 *  - $geoNear returns precise nearby PINs (560001 near Bengaluru, 110001 near Delhi)
 *  - explain shows the 2dsphere index is used (no collection scan)
 *  - H3 bucket query returns the same PIN and explain uses the h3r9 index
 *  - marketplace_listings geo lookup + explain use the listing geo/H3 indexes
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('node:path');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const manifest = require(path.join(ROOT, 'src', 'delivery', 'schemas', 'delivery-index-manifest.ts'));
const geoUtil = require(path.join(ROOT, 'src', 'delivery', 'geo', 'geo.util.ts'));
const listingGeo = require(path.join(ROOT, 'src', 'delivery', 'geo', 'listing-geo.util.ts'));
const centroidsData = require(path.join(ROOT, 'src', 'delivery', 'geo', 'data', 'pincode-centroids.json'));

function uriFromArgs() {
  const arg = process.argv.find((a) => a.startsWith('--uri='));
  if (arg) return arg.slice('--uri='.length);
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  return 'mongodb://localhost:27017/car-rental';
}

function flattenPlan(value, out = []) {
  if (!value || typeof value !== 'object') return out;
  if (value.stage === 'IXSCAN' || value.stage === 'COLLSCAN' || value.stage === 'GEO_NEAR_2DSPHERE') out.push(value);
  for (const child of Object.values(value)) {
    if (Array.isArray(child)) child.forEach((item) => flattenPlan(item, out));
    else if (child && typeof child === 'object') flattenPlan(child, out);
  }
  return out;
}

function explainJson(explain) {
  return JSON.stringify(explain);
}

async function main() {
  const problems = [];
  const check = (ok, message) => {
    if (!ok) problems.push(message);
    return ok;
  };
  const conn = await mongoose.createConnection(uriFromArgs(), { serverSelectionTimeoutMS: 8000 }).asPromise();
  const writeListingIds = ['geo_verify_listing_1', 'geo_verify_listing_2'];
  try {
    const db = conn.db;
    const pincodes = db.collection('pincodecentroids');
    const listings = db.collection('marketplace_listings');

    // 1) indexes
    const specs = manifest.buildDeliveryCollectionSpecs({});
    for (const name of ['pincodecentroids', 'marketplace_listings']) {
      const spec = specs.find((s) => s.name === name);
      const actual = await db.collection(name).indexes();
      for (const index of spec.indexes) {
        const found = actual.find((idx) => idx.name === index.name);
        check(Boolean(found), `missing index ${name}.${index.name}`);
        if (found && index.partialFilterExpression) {
          check(
            JSON.stringify(found.partialFilterExpression) === JSON.stringify(index.partialFilterExpression),
            `partial filter mismatch ${name}.${index.name}`,
          );
        }
      }
    }

    // 2) seed completeness
    const count = await pincodes.countDocuments();
    check(count === centroidsData.count, `pincodecentroids count ${count} != dataset ${centroidsData.count}`);
    const sample = await pincodes.findOne({ pincode: '560001' }, { projection: { _id: 0 } });
    check(Boolean(sample), '560001 missing from pincodecentroids');
    if (sample) {
      check(sample.geo?.type === 'Point' && Array.isArray(sample.geo.coordinates), '560001 geo is not GeoJSON Point');
      check(sample.h3r9 === geoUtil.h3Cell(sample.lat, sample.lng, 9), '560001 h3r9 does not match coordinates');
    }

    // 3) $geoNear precise queries
    const geoNear = (lat, lng, radiusKm, limit) =>
      pincodes
        .aggregate([
          {
            $geoNear: {
              near: { type: 'Point', coordinates: [lng, lat] },
              distanceField: 'distanceM',
              maxDistance: radiusKm * 1000,
              spherical: true,
              key: 'geo',
            },
          },
          { $limit: limit },
          { $project: { _id: 0, pincode: 1, lat: 1, lng: 1, distanceM: 1, h3r9: 1, accuracyKm: 1, precision: 1 } },
        ])
        .toArray();

    const bengaluru = await geoNear(12.9716, 77.5946, 5, 10);
    const delhiPin = centroidsData.records['110001'];
    const delhi = await geoNear(delhiPin.lat, delhiPin.lng, 3, 10);
    check(bengaluru.length > 0 && bengaluru[0].pincode === '560001', `expected 560001 first near Bengaluru, got ${bengaluru[0]?.pincode}`);
    check(delhi.length > 0 && delhi[0].pincode === '110001' && delhi[0].distanceM < 10, `expected 110001 first at its own centroid, got ${delhi[0]?.pincode}`);
    check(bengaluru.every((row, i) => i === 0 || row.distanceM >= bengaluru[i - 1].distanceM), 'geoNear results not sorted by distance');
    check(bengaluru.every((row) => row.distanceM <= 5000), 'geoNear returned row outside radius');

    // 4) explain geoNear plan uses 2dsphere index
    const geoExplain = await pincodes
      .aggregate([
        {
          $geoNear: {
            near: { type: 'Point', coordinates: [77.5946, 12.9716] },
            distanceField: 'distanceM',
            maxDistance: 5000,
            spherical: true,
            key: 'geo',
          },
        },
        { $limit: 5 },
      ])
      .explain('executionStats');
    const geoText = explainJson(geoExplain);
    check(geoText.includes('ix_pincodecentroids_geo_2dsphere'), 'geoNear explain does not reference ix_pincodecentroids_geo_2dsphere');

    // 5) H3 strategy returns the same nearest PIN and uses h3r9 index
    const cells = geoUtil.h3CellsForRadius(12.9716, 77.5946, 5, 9);
    const h3Rows = await pincodes
      .find({ h3r9: { $in: cells } })
      .project({ _id: 0, pincode: 1, lat: 1, lng: 1, h3r9: 1 })
      .toArray();
    const h3Distances = h3Rows
      .map((row) => ({ ...row, distanceKm: geoUtil.haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: row.lat, lng: row.lng }) }))
      .filter((row) => row.distanceKm <= 5)
      .sort((a, b) => a.distanceKm - b.distanceKm);
    check(h3Distances.length > 0 && h3Distances[0].pincode === '560001', `H3 lookup expected 560001 first, got ${h3Distances[0]?.pincode}`);
    const h3Explain = await pincodes.find({ h3r9: { $in: cells } }).explain('executionStats');
    const h3Text = explainJson(h3Explain);
    check(h3Text.includes('ix_pincodecentroids_h3r9'), 'H3 find explain does not reference ix_pincodecentroids_h3r9');
    const h3Plan = flattenPlan(h3Explain.queryPlanner?.winningPlan).map((s) => s.indexName || s.stage);

    // 6) marketplace listings geo lookup + explain (temporary docs)
    await listings.deleteMany({ listingId: { $in: writeListingIds } });
    const kora = listingGeo.computeListingGeoFields({ pincode: '560034', city: 'Bengaluru' });
    const indira = listingGeo.computeListingGeoFields({ lat: 12.9784, lng: 77.6408, city: 'Bengaluru' });
    check(Boolean(kora && kora.geoSource === 'pincode-centroid'), 'listing geo from 560034 failed');
    check(Boolean(indira && indira.geoSource === 'listing-location'), 'listing geo from explicit coordinates failed');
    await listings.insertMany([
      {
        listingId: writeListingIds[0],
        title: 'Geo verify Koramangala',
        status: 'live',
        assetClass: 'car',
        location: { city: 'Bengaluru', pincode: '560034' },
        ...kora,
      },
      {
        listingId: writeListingIds[1],
        title: 'Geo verify Indiranagar',
        status: 'live',
        assetClass: 'car',
        location: { city: 'Bengaluru' },
        ...indira,
      },
    ]);
    const nearbyListings = await listings
      .aggregate([
        {
          $geoNear: {
            near: { type: 'Point', coordinates: [77.6266, 12.9271] },
            distanceField: 'distanceM',
            maxDistance: 3000,
            spherical: true,
            key: 'geo',
            query: { listingId: { $in: writeListingIds } },
          },
        },
        { $project: { _id: 0, listingId: 1, distanceM: 1 } },
      ])
      .toArray();
    check(nearbyListings.length === 1 && nearbyListings[0].listingId === writeListingIds[0], `listing geoNear expected only geo_verify_listing_1 within 3km, got ${JSON.stringify(nearbyListings.map((r) => r.listingId))}`);
    const listingGeoExplain = await listings
      .aggregate([
        {
          $geoNear: {
            near: { type: 'Point', coordinates: [77.6266, 12.9271] },
            distanceField: 'distanceM',
            maxDistance: 3000,
            spherical: true,
            key: 'geo',
          },
        },
      ])
      .explain('executionStats');
    check(explainJson(listingGeoExplain).includes('ix_marketplacelistings_geo_2dsphere'), 'listing geoNear explain does not reference ix_marketplacelistings_geo_2dsphere');

    const listingH3Cells = geoUtil.h3CellsForRadius(12.9271, 77.6266, 2, 9);
    const listingH3 = await listings
      .find({ listingId: { $in: writeListingIds }, h3r9: { $in: listingH3Cells } })
      .project({ _id: 0, listingId: 1 })
      .toArray();
    check(listingH3.length === 1 && listingH3[0].listingId === writeListingIds[0], 'listing H3 lookup expected only geo_verify_listing_1');
    const listingH3Explain = await listings
      .find({ listingId: { $in: writeListingIds }, h3r9: { $in: listingH3Cells } })
      .explain('executionStats');
    check(explainJson(listingH3Explain).includes('ix_marketplacelistings_h3r9'), 'listing H3 explain does not reference ix_marketplacelistings_h3r9');

    await listings.deleteMany({ listingId: { $in: writeListingIds } });

    const summary = {
      count,
      bengaluruTop: bengaluru.slice(0, 3),
      delhiTop: delhi.slice(0, 3),
      geoNearIndexUsed: geoText.includes('ix_pincodecentroids_geo_2dsphere'),
      h3IndexUsed: h3Text.includes('ix_pincodecentroids_h3r9'),
      h3Plan,
      listingGeoNearResult: nearbyListings,
      listingH3Result: listingH3,
      listingGeoIndexUsed: explainJson(listingGeoExplain).includes('ix_marketplacelistings_geo_2dsphere'),
      listingH3IndexUsed: explainJson(listingH3Explain).includes('ix_marketplacelistings_h3r9'),
    };
    console.log(JSON.stringify(summary, null, 2));
    if (problems.length) {
      console.error(`GEO VERIFY FAILED (${problems.length}):`);
      for (const problem of problems) console.error(` - ${problem}`);
      process.exitCode = 1;
    } else {
      console.log('GEO VERIFY OK: precise PIN queries, 2dsphere + H3 indexes used for pincodes and listings.');
    }
  } finally {
    await conn.close();
  }
}

main().catch((error) => {
  console.error(`Geo verify crashed: ${error?.message || error}`);
  process.exit(1);
});
