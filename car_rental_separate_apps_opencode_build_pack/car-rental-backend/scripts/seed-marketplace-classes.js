/**
 * Phase 1 demo data: makes every canonical asset class present and populated
 * with its per-class `specs` on an existing demo marketplace catalog.
 *
 * - Backfills `specs` (and matching vehicleSnapshot fields) on existing demo
 *   listings that have none yet, using the class defaults below.
 * - Inserts one live sample listing for each asset class that has no live
 *   supply yet (threeWheeler, tempo, trailer, jcb, crane, equipment), attached
 *   to the existing approved tenant seller. Idempotent.
 *
 * Usage: node scripts/seed-marketplace-classes.js [companyId]
 * Requires MONGODB_URI in .env. Refuses to run against production.
 */
require('dotenv').config();
const mongoose = require('mongoose');

const companyId = process.argv[2] || process.env.SEED_COMPANY_ID || 'comp_demo_seed01';

if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') {
  console.error('Refusing to seed marketplace demo data in production.');
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI is required.');
  process.exit(1);
}

const SPEC_DEFAULTS = {
  car: { seats: 5, fuelType: 'Petrol', transmission: 'Manual' },
  bike: { engineCc: 150, fuelType: 'Petrol', transmission: 'Manual', helmetIncluded: true },
  threeWheeler: { seats: 3, fuelType: 'CNG', bodyType: 'Passenger' },
  tempo: { seats: 12, fuelType: 'Diesel', transmission: 'Manual', ac: true },
  bus: { seats: 40, fuelType: 'Diesel', bodyType: 'Staff', ac: true },
  truck: { tonnage: 7.5, bodyType: 'Open', fuelType: 'Diesel', transmission: 'Manual' },
  trailer: { capacityTons: 20, trailerType: 'Flatbed', axles: 3 },
  jcb: { bucketCapacity: 0.9, maxLiftHeight: 4.2, operatorIncluded: true, attachment: 'Backhoe loader' },
  crane: { boomLength: 24, maxLiftTons: 20, craneType: 'Mobile', operatorIncluded: true },
  equipment: { attachment: 'Diesel generator 5 kVA', powerRating: '5 kVA', operatorIncluded: false },
};

const NEW_CLASS_PRESETS = {
  threeWheeler: {
    title: 'Demo auto - Demo Fleet Co',
    description: 'CNG auto rickshaw for city hops, hourly or full-day with driver.',
    make: 'Bajaj', model: 'RE', specs: SPEC_DEFAULTS.threeWheeler,
    ratePlan: { hourlyRate: 300, dailyRate: 2500, weeklyRate: 12000, monthlyRate: 45000, withDriver: true, selfDrive: false },
  },
  tempo: {
    title: 'Demo tempo traveller - Demo Fleet Co',
    description: '12-seat air-conditioned tempo traveller for team outings and airport runs.',
    make: 'Force', model: 'Traveller', specs: SPEC_DEFAULTS.tempo,
    ratePlan: { hourlyRate: 500, dailyRate: 4500, weeklyRate: 24000, monthlyRate: 90000, withDriver: true, selfDrive: false },
  },
  trailer: {
    title: 'Demo trailer - Demo Fleet Co',
    description: '20-tonne flatbed trailer unit for heavy cargo movement.',
    make: 'Tata', model: 'Flatbed', specs: SPEC_DEFAULTS.trailer,
    ratePlan: { dailyRate: 5500, weeklyRate: 30000, monthlyRate: 100000, withDriver: true, selfDrive: false },
  },
  jcb: {
    title: 'Demo JCB 3DX - Demo Fleet Co',
    description: 'Backhoe loader with operator for excavation, trenching and site clearing.',
    make: 'JCB', model: '3DX', specs: SPEC_DEFAULTS.jcb,
    ratePlan: { hourlyRate: 950, dailyRate: 8000, weeklyRate: 42000, withDriver: true, selfDrive: false },
  },
  crane: {
    title: 'Demo crane 20T - Demo Fleet Co',
    description: '20-tonne mobile crane with 24 m boom and certified operator.',
    make: 'ACE', model: 'NX 200', specs: SPEC_DEFAULTS.crane,
    ratePlan: { hourlyRate: 1800, dailyRate: 12000, weeklyRate: 65000, withDriver: true, selfDrive: false },
  },
  equipment: {
    title: 'Demo generator 5 kVA - Demo Fleet Co',
    description: 'Silent diesel generator for events, sites and backup power.',
    make: 'Kirloskar', model: 'KG5', specs: SPEC_DEFAULTS.equipment,
    ratePlan: { hourlyRate: 300, dailyRate: 2500, weeklyRate: 12000, monthlyRate: 40000, withDriver: false, selfDrive: false },
  },
};

/** Missing rate modes filled onto existing demo listings (never overwrites). */
const RATE_DEFAULTS = {
  car: { hourlyRate: 350, weeklyRate: 14000, monthlyRate: 45000 },
  bike: { hourlyRate: 300, weeklyRate: 12000, monthlyRate: 40000 },
  threeWheeler: { hourlyRate: 300, weeklyRate: 12000, monthlyRate: 45000 },
  tempo: { hourlyRate: 500, weeklyRate: 24000, monthlyRate: 90000 },
  bus: { hourlyRate: 1800, weeklyRate: 65000, monthlyRate: 240000 },
  truck: { hourlyRate: 800, weeklyRate: 36000, monthlyRate: 130000 },
  trailer: { weeklyRate: 30000, monthlyRate: 100000 },
  jcb: { hourlyRate: 950, weeklyRate: 42000 },
  crane: { hourlyRate: 1800, weeklyRate: 65000 },
  equipment: { hourlyRate: 300, weeklyRate: 12000, monthlyRate: 40000 },
};

function effectiveDailyRate(rp) {
  const p = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
  const values = [p(rp.dailyRate), p(rp.weeklyRate) / 7, p(rp.monthlyRate) / 30, p(rp.hourlyRate) * 24].filter((n) => n > 0);
  if (values.length) return Math.round(Math.min(...values) * 100) / 100;
  return p(rp.tripRate) > 0 ? p(rp.tripRate) : undefined;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const now = new Date();

  const sellers = await db
    .collection('marketplace_sellers')
    .find({ ownerCompanyId: companyId, status: 'approved', marketplaceEnabled: true })
    .sort({ createdAt: 1 })
    .toArray();
  const seller =
    sellers.find((s) => s.type === 'tenant' && Array.isArray(s.vendorUserIds) && s.vendorUserIds.length > 0) ||
    sellers.find((s) => s.type === 'tenant') ||
    sellers[0];
  if (!seller) {
    console.error(`No approved marketplace seller found for ${companyId}. Run scripts/seed-marketplace.js first.`);
    await mongoose.disconnect();
    process.exit(1);
  }

  // Every seeded asset class must be bookable on the marketplace: widen the
  // tenant's self-drive and chauffeur services to cover all ten classes.
  const allClasses = ['car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment'];
  await db.collection('serviceofferings').updateMany(
    { companyId, rentalModel: { $in: ['selfDrive', 'chauffeur'] } },
    { $addToSet: { assetClasses: { $each: allClasses } } },
  );

  let backfilled = 0;
  for (const [assetClass, specs] of Object.entries(SPEC_DEFAULTS)) {
    const docs = await db
      .collection('marketplace_listings')
      .find({
        ownerCompanyId: companyId,
        assetClass,
        $or: [{ specs: { $exists: false } }, { specs: null }, { specs: {} }],
      })
      .toArray();
    for (const doc of docs) {
      const snap = { ...(doc.vehicleSnapshot || {}) };
      if (specs.seats !== undefined && snap.seats === undefined) snap.seats = specs.seats;
      if (specs.fuelType && snap.fuelType === undefined) snap.fuelType = specs.fuelType;
      if (specs.transmission && snap.transmission === undefined) snap.transmission = specs.transmission;
      await db.collection('marketplace_listings').updateOne(
        { _id: doc._id },
        { $set: { specs, vehicleSnapshot: snap, updatedAt: now } },
      );
      backfilled += 1;
    }
  }

  // Enrich rate plans (fill missing hourly/weekly/monthly modes) and compute
  // the effective daily price used by the price filter, sort and facets.
  let repriced = 0;
  const allListings = await db.collection('marketplace_listings').find({ ownerCompanyId: companyId }).toArray();
  for (const doc of allListings) {
    const defaults = RATE_DEFAULTS[doc.assetClass] || {};
    const ratePlan = { ...(doc.ratePlan || {}) };
    let changed = false;
    for (const [key, value] of Object.entries(defaults)) {
      if (!(Number(ratePlan[key]) > 0)) {
        ratePlan[key] = value;
        changed = true;
      }
    }
    const effective = effectiveDailyRate(ratePlan);
    if (changed || doc.effectiveDailyRate !== effective || doc.minHours === undefined) {
      await db.collection('marketplace_listings').updateOne(
        { _id: doc._id },
        { $set: { ratePlan, effectiveDailyRate: effective, minHours: doc.minHours ?? 1, updatedAt: now } },
      );
      repriced += 1;
    }
  }

  let inserted = 0;
  for (const [assetClass, preset] of Object.entries(NEW_CLASS_PRESETS)) {
    const existing = await db
      .collection('marketplace_listings')
      .findOne({ ownerCompanyId: companyId, assetClass, status: 'live' });
    if (existing) continue;
    const specs = preset.specs;
    await db.collection('marketplace_listings').insertOne({
      listingId: `lst_seed_${assetClass}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      sellerId: seller.sellerId,
      ownerCompanyId: seller.ownerCompanyId,
      title: preset.title,
      description: preset.description,
      assetClass,
      location: { city: 'Hyderabad', area: 'Hitech City' },
      vehicleSnapshot: {
        make: preset.make,
        model: preset.model,
        year: 2024,
        registrationNumber: `TS09${assetClass.toUpperCase().slice(0, 2)}${Math.floor(1000 + Math.random() * 8999)}`,
        seats: specs.seats,
        fuelType: specs.fuelType,
        transmission: specs.transmission,
      },
      specs,
      ratePlan: preset.ratePlan,
      effectiveDailyRate: effectiveDailyRate(preset.ratePlan),
      depositAmount: 5000,
      minDuration: 1,
      minHours: 1,
      documents: [
        { type: 'rc', number: 'DEMO-RC', fileId: 'demo' },
        { type: 'insurance', number: 'DEMO-INS', expiry: new Date(now.getTime() + 365 * 86400000).toISOString().slice(0, 10), fileId: 'demo' },
      ],
      blockedDates: [],
      instantBook: false,
      oneWay: { enabled: false, flatFee: 0 },
      status: 'live',
      trustFlags: ['verified_seller', 'insured'],
      images: [],
      createdBy: 'seed',
      createdAt: now,
      updatedAt: now,
    });
    inserted += 1;
  }

  const counts = await db
    .collection('marketplace_listings')
    .aggregate([
      { $match: { ownerCompanyId: companyId, status: 'live' } },
      { $group: { _id: '$assetClass', count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  console.log(`Backfilled specs on ${backfilled} listings; repriced ${repriced} listings; inserted ${inserted} new class samples.`);
  console.log('Live listing counts by asset class: ' + counts.map((c) => `${c._id}=${c.count}`).join(', '));
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
