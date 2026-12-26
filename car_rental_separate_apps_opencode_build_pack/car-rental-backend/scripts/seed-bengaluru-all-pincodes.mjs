import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRY_RUN = process.argv.includes('--dry-run');
const COMPANY_ID = process.env.SEED_COMPANY_ID || 'comp_demo_seed01';
const ZONE_ID = process.env.BLR_ZONE_ID || 'zone_blr_all';
const TIER = process.env.BLR_ZONE_TIER || 'tier_1';

function loadEnv() {
  const envPath = path.resolve(__dirname, '../.env');
  if (!fs.existsSync(envPath)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(envPath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#') && l.includes('='))
      .map((l) => {
        const i = l.indexOf('=');
        return [
          l.slice(0, i).trim(),
          l.slice(i + 1).trim().replace(/^['"]|['"]$/g, ''),
        ];
      }),
  );
}

const catalogPath = path.resolve(
  __dirname,
  '../src/marketplace/locations/data/pincodes.json',
);
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
const blrPincodes = Object.keys(catalog.pincodes || {})
  .filter((pin) => /^560\d{3}$/.test(pin))
  .sort();

if (blrPincodes.length === 0) {
  throw new Error('No 560xxx Bengaluru pincodes found in pincodes.json');
}

const BLR_BBOX = { minLng: 77.35, minLat: 12.7, maxLng: 77.9, maxLat: 13.25 };
const BLR_POLYGON = {
  type: 'Polygon',
  coordinates: [
    [
      [BLR_BBOX.minLng, BLR_BBOX.minLat],
      [BLR_BBOX.maxLng, BLR_BBOX.minLat],
      [BLR_BBOX.maxLng, BLR_BBOX.maxLat],
      [BLR_BBOX.minLng, BLR_BBOX.maxLat],
      [BLR_BBOX.minLng, BLR_BBOX.minLat],
    ],
  ],
};

const ENABLED_VEHICLE_CLASSES = [
  'SCOOTY',
  'BIKE_LITE',
  'BIKE',
  'E_AUTO',
  'AUTO',
  'CAB_ECONOMY',
  'CAB_MINI',
  'CAB_PRIME',
  'CAB_SUV',
];

async function main() {
  console.log(
    `Loaded ${blrPincodes.length} Bengaluru (560xxx) pincodes: ${blrPincodes[0]} .. ${blrPincodes[blrPincodes.length - 1]}`,
  );

  if (DRY_RUN) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          zoneId: ZONE_ID,
          companyIds: [COMPANY_ID, 'company_default'],
          city: 'Bengaluru',
          tier: TIER,
          pincodeCount: blrPincodes.length,
          bbox: BLR_BBOX,
          enabledVehicleClasses: ENABLED_VEHICLE_CLASSES,
        },
        null,
        2,
      ),
    );
    return;
  }

  const env = loadEnv();
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI || env.MONGODB_URI || env.MONGO_URI;
  if (!mongoUri) {
    throw new Error('Missing MONGODB_URI (set env var or car-rental-backend/.env)');
  }

  await mongoose.connect(mongoUri);
  const db = mongoose.connection.db;
  const now = new Date();
  const companyIds = [...new Set([COMPANY_ID, 'company_default'])];

  for (const companyId of companyIds) {
    // Deactivate overlapping partial Bengaluru zones so active zone overlap checks stay clean.
    const deactivated = await db.collection('ridezones').updateMany(
      {
        companyId,
        active: true,
        zoneId: { $ne: ZONE_ID },
        city: { $regex: /^(bengaluru|bangalore)$/i },
      },
      { $set: { active: false, updatedAt: now, updatedBy: 'seed-bengaluru-all-pincodes' } },
    );

    await db.collection('ridezones').updateOne(
      { zoneId: ZONE_ID, companyId },
      {
        $set: {
          zoneId: ZONE_ID,
          companyId,
          active: true,
          city: 'Bengaluru',
          name: 'Bengaluru All Pincodes (560xxx)',
          tier: TIER,
          commissionRuleRef: 'marginal_15_12_10_v1',
          enabledVehicleClasses: ENABLED_VEHICLE_CLASSES,
          paymentMethods: ['online', 'company_qr', 'cash'],
          permitFlags: { bikeTaxi: true, auto: true, cab: true },
          fallbackDistanceAllowed: true,
          maxRoadKm: 75,
          pincodes: blrPincodes,
          bbox: BLR_BBOX,
          polygonGeoJson: BLR_POLYGON,
          updatedAt: now,
          updatedBy: 'seed-bengaluru-all-pincodes',
        },
        $setOnInsert: {
          createdAt: now,
          createdBy: 'seed-bengaluru-all-pincodes',
          cancellationPolicy: {},
          minimumSupply: {},
          serviceHours: {},
          supportCoverageWindow: {},
        },
      },
      { upsert: true },
    );

    const activeRateCards = await db.collection('rideratecards').countDocuments({
      companyId,
      active: true,
      $or: [{ zoneId: ZONE_ID }, { cityTier: TIER }, { tier: TIER }],
    });

    console.log(
      `[OK] company=${companyId} zone=${ZONE_ID} pincodes=${blrPincodes.length} deactivatedPartialZones=${deactivated.modifiedCount} matchingActiveRateCards=${activeRateCards}`,
    );
    if (activeRateCards === 0) {
      console.warn(
        `[WARN] No active rideratecards found for company=${companyId} (${ZONE_ID} / ${TIER}). Seed or activate rate cards before quoting fares.`,
      );
    }
  }

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('[ERROR]', err?.message || err);
  process.exit(1);
});
