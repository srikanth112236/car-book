#!/usr/bin/env node
/**
 * Chunk 3.1 DB-level verification for rider/dispatch models + indexes.
 *
 * Connects to a throwaway MongoDB database (default localhost, random db name),
 * creates the real Mongoose schemas/indexes, asserts index shapes and exercises
 * unique partial active-assignment conflicts, unique phone/riders/offers,
 * 2dsphere rider proximity queries + H3 cells, then drops the database.
 *
 * Usage: node scripts/verify-rider-models.js [--uri mongodb://...]
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');
const assert = require('assert');
const mongoose = require('mongoose');
const { RiderSchema } = require('../src/delivery/riders/schemas/rider.schema.ts');
const { RiderAvailabilitySchema } = require('../src/delivery/riders/schemas/rider-availability.schema.ts');
const { DeliveryAssignmentSchema } = require('../src/delivery/dispatch/schemas/delivery-assignment.schema.ts');
const { DeliveryOfferSchema } = require('../src/delivery/dispatch/schemas/delivery-offer.schema.ts');
const { h3CellPair } = require('../src/delivery/geo/geo.util.ts');

const uriArg = process.argv.find((arg) => arg.startsWith('--uri='))?.slice('--uri='.length);
const uri = uriArg || process.env.RIDER_MODEL_VERIFY_URI || `mongodb://127.0.0.1:27017/wheelhouse_rider_models_verify_${Date.now()}`;

async function expectDuplicate(fn, indexName) {
  let error = null;
  try {
    await fn();
  } catch (err) {
    error = err;
  }
  assert(error, `expected duplicate key error for ${indexName}`);
  assert.strictEqual(error.code, 11000, `expected code 11000 for ${indexName}, got ${error.code}: ${error.message}`);
  assert(String(error.message).includes(indexName), `expected error to mention ${indexName}: ${error.message}`);
}

async function main() {
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 5000 }).asPromise();
  try {
    const Rider = conn.model('VerifyRider', RiderSchema);
    const Availability = conn.model('VerifyRiderAvailability', RiderAvailabilitySchema);
    const Assignment = conn.model('VerifyDeliveryAssignment', DeliveryAssignmentSchema);
    const Offer = conn.model('VerifyDeliveryOffer', DeliveryOfferSchema);
    await Promise.all([Rider.init(), Availability.init(), Assignment.init(), Offer.init()]);

    const indexNames = async (collection) => (await conn.collection(collection).indexes()).map((index) => index.name).sort();
    const indexesOf = async (collection) => await conn.collection(collection).indexes();
    const summary = {
      database: conn.name,
      collections: {},
    };

    for (const collection of ['riders', 'rideravailability', 'deliveryassignments', 'deliveryoffers']) {
      summary.collections[collection] = await indexNames(collection);
    }

    const riderIdx = await indexesOf('riders');
    assert(riderIdx.find((i) => i.name === 'ux_riders_company_phone' && i.unique));
    assert(riderIdx.find((i) => i.name === 'ix_riders_company_status'));
    assert(riderIdx.find((i) => i.name === 'ix_riders_company_kyc'));

    const availIdx = await indexesOf('rideravailability');
    assert.deepStrictEqual(availIdx.find((i) => i.name === 'ix_rideravailability_geo_2dsphere').key, { geo: '2dsphere' });
    assert.deepStrictEqual(availIdx.find((i) => i.name === 'ix_rideravailability_h3r9').key, { h3r9: 1 });
    assert.deepStrictEqual(availIdx.find((i) => i.name === 'ix_rideravailability_h3r8').key, { h3r8: 1 });
    assert(availIdx.find((i) => i.name === 'ux_rideravailability_rider' && i.unique));

    const asgIdx = await indexesOf('deliveryassignments');
    const activeJob = asgIdx.find((i) => i.name === 'ux_deliveryassignments_active_job');
    const activeRider = asgIdx.find((i) => i.name === 'ux_deliveryassignments_active_rider');
    assert(activeJob && activeJob.unique && activeJob.partialFilterExpression?.isActive === true);
    assert(activeRider && activeRider.unique && activeRider.partialFilterExpression?.isActive === true);
    assert.deepStrictEqual(activeJob.key, { jobId: 1 });
    assert.deepStrictEqual(activeRider.key, { riderId: 1 });

    const offerIdx = await indexesOf('deliveryoffers');
    assert(offerIdx.find((i) => i.name === 'ux_deliveryoffers_offer_id' && i.unique));
    assert(offerIdx.find((i) => i.name === 'ix_deliveryoffers_job_status'));
    assert(offerIdx.find((i) => i.name === 'ix_deliveryoffers_rider_status_expiry'));

    // Rider unique phone per company.
    await Rider.create({ riderId: 'rider_1', companyId: 'comp_a', phone: '9876543210', status: 'active', kycStatus: 'approved' });
    await Rider.create({ riderId: 'rider_2', companyId: 'comp_b', phone: '9876543210' });
    await expectDuplicate(
      () => Rider.create({ riderId: 'rider_3', companyId: 'comp_a', phone: '9876543210' }),
      'ux_riders_company_phone',
    );

    // Rider availability unique per rider + geo derivation + 2dsphere + H3.
    const mg = { lat: 12.9716, lng: 77.5946 };
    const kora = { lat: 12.9352, lng: 77.6245 };
    const delhi = { lat: 28.6139, lng: 77.209 };
    await Availability.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'ONLINE', acceptingJobs: true, ...mg });
    await expectDuplicate(
      () => Availability.create({ riderId: 'rider_1', companyId: 'comp_a', status: 'OFFLINE' }),
      'ux_rideravailability_rider',
    );
    await Availability.create({ riderId: 'rider_2', companyId: 'comp_a', status: 'ONLINE', acceptingJobs: true, ...kora });
    await Availability.create({ riderId: 'rider_3', companyId: 'comp_a', status: 'ONLINE', acceptingJobs: true, ...delhi });
    const mgDoc = await Availability.findOne({ riderId: 'rider_1' }).lean();
    const cells = h3CellPair(mg.lat, mg.lng);
    assert.deepStrictEqual(mgDoc.geo, { type: 'Point', coordinates: [mg.lng, mg.lat] });
    assert.strictEqual(mgDoc.h3r9, cells.h3r9);
    assert.strictEqual(mgDoc.h3r8, cells.h3r8);
    const near2km = await Availability.find({
      companyId: 'comp_a',
      status: 'ONLINE',
      geo: { $near: { $geometry: { type: 'Point', coordinates: [mg.lng, mg.lat] }, $maxDistance: 2000 } },
    }).lean();
    assert.deepStrictEqual(near2km.map((row) => row.riderId), ['rider_1']);
    const near8km = await Availability.find({
      companyId: 'comp_a',
      status: 'ONLINE',
      geo: { $near: { $geometry: { type: 'Point', coordinates: [mg.lng, mg.lat] }, $maxDistance: 8000 } },
    }).lean();
    assert.deepStrictEqual(near8km.map((row) => row.riderId), ['rider_1', 'rider_2']);
    const h3Rows = await Availability.find({ companyId: 'comp_a', h3r9: cells.h3r9 }).lean();
    assert.deepStrictEqual(h3Rows.map((row) => row.riderId), ['rider_1']);

    // Delivery assignments: unique partial active job/rider indexes.
    const base = { companyId: 'comp_a', status: 'assigned', leaseToken: 'lease-x', leaseExpiresAt: new Date(Date.now() + 5000) };
    const first = await Assignment.create({ ...base, assignmentId: 'asg_1', jobId: 'job_1', riderId: 'rider_1' });
    assert.strictEqual(first.isActive, true);
    await expectDuplicate(
      () => Assignment.create({ ...base, assignmentId: 'asg_2', jobId: 'job_1', riderId: 'rider_2' }),
      'ux_deliveryassignments_active_job',
    );
    await expectDuplicate(
      () => Assignment.create({ ...base, assignmentId: 'asg_3', jobId: 'job_2', riderId: 'rider_1' }),
      'ux_deliveryassignments_active_rider',
    );
    await Assignment.create({ ...base, assignmentId: 'asg_4', jobId: 'job_2', riderId: 'rider_2' });

    first.status = 'cancelled';
    first.endedAt = new Date();
    await first.save();
    assert.strictEqual(first.isActive, false);
    const reassigned = await Assignment.create({ ...base, assignmentId: 'asg_5', jobId: 'job_1', riderId: 'rider_1' });
    assert.strictEqual(reassigned.isActive, true);
    await Assignment.create({ ...base, assignmentId: 'asg_h0', jobId: 'job_hist', riderId: 'rider_hist', status: 'expired' });
    await Assignment.create({ ...base, assignmentId: 'asg_h1', jobId: 'job_hist', riderId: 'rider_hist', status: 'reassigned' });
    assert.strictEqual(await Assignment.countDocuments({ jobId: 'job_hist', isActive: false }), 2);

    // Concurrent first-commit-wins for same job/rider.
    const settled = await Promise.allSettled([
      Assignment.create({ ...base, assignmentId: 'race_a', jobId: 'job_race', riderId: 'rider_race' }),
      Assignment.create({ ...base, assignmentId: 'race_b', jobId: 'job_race', riderId: 'rider_race' }),
    ]);
    const winners = settled.filter((row) => row.status === 'fulfilled');
    const losers = settled.filter((row) => row.status === 'rejected');
    assert.strictEqual(winners.length, 1);
    assert.strictEqual(losers.length, 1);
    assert.strictEqual(losers[0].reason.code, 11000);
    assert.strictEqual(await Assignment.countDocuments({ jobId: 'job_race', isActive: true }), 1);
    assert.strictEqual(await Assignment.countDocuments({ riderId: 'rider_race', isActive: true }), 1);

    // Delivery offers unique id + history.
    const expiresAt = new Date(Date.now() + 15000);
    await Offer.create({ offerId: 'offer_1', companyId: 'comp_a', jobId: 'job_1', riderId: 'rider_1', expiresAt });
    await expectDuplicate(
      () => Offer.create({ offerId: 'offer_1', companyId: 'comp_a', jobId: 'job_2', riderId: 'rider_2', expiresAt }),
      'ux_deliveryoffers_offer_id',
    );
    await Offer.create({
      offerId: 'offer_2',
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      expiresAt,
      status: 'declined',
      declineReason: 'too_far',
    });
    assert.strictEqual(await Offer.countDocuments({ jobId: 'job_1', riderId: 'rider_1' }), 2);

    summary.activeAssignmentConflicts = {
      duplicateActiveJobRejected: true,
      duplicateActiveRiderRejected: true,
      reassignmentAfterTerminalAllowed: true,
      concurrentSameJobRiderWinners: winners.length,
      concurrentSameJobRiderLosers: losers.length,
    };
    summary.geoQuery = { near2km: near2km.map((row) => row.riderId), near8km: near8km.map((row) => row.riderId), h3r9: mgDoc.h3r9 };
    summary.result = 'OK';
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    try {
      await conn.dropDatabase();
    } catch {
      /* ignore cleanup errors */
    }
    await conn.close();
  }
}

main().catch((err) => {
  console.error('Rider model verification failed:', err);
  process.exit(1);
});
