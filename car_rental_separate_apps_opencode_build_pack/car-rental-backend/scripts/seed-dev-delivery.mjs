/**
 * Dev Delivery Seed — Service Zones + Pricing Rules (2W & 3W)
 *
 * Unblocks POST /public/marketplace/delivery/quote and booking in dev mode
 * with allowApproximateDistance=true and cutoffTime=23:59.
 *
 * Usage:
 *   node scripts/seed-dev-delivery.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env');
const env = Object.fromEntries(
  fs
    .readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')];
    }),
);

const COMPANIES = ['comp_demo_seed01', 'company_default'];

const ZONES = [
  {
    zoneId: 'dlv_zone_515122',
    name: 'Penukonda 515122 & Nearby',
    city: 'Penukonda',
    pincodes: [
      '515122', '515110', '515124', '515134', '515144', '515154', '515164',
      '515201', '515211', '515231', '515241', '515281', '515671', '515672',
      '515123', '515133', '515145', '515261', '515301', '515311',
    ],
    bbox: { minLng: 77.05, minLat: 13.45, maxLng: 78.15, maxLat: 14.55 },
  },
  {
    zoneId: 'dlv_zone_hyd',
    name: 'Hyderabad Core (Dev)',
    city: 'Hyderabad',
    pincodes: [
      '500001', '500003', '500004', '500008', '500009', '500016', '500018',
      '500019', '500020', '500028', '500029', '500032', '500033', '500034',
      '500038', '500045', '500049', '500050', '500060', '500068', '500070',
      '500072', '500075', '500081', '500082', '500084', '500089', '500090',
    ],
    bbox: { minLng: 78.20, minLat: 17.20, maxLng: 78.65, maxLat: 17.65 },
  },
  {
    zoneId: 'dlv_zone_blr',
    name: 'Bengaluru Core (Dev)',
    city: 'Bengaluru',
    pincodes: [
      '560001', '560002', '560004', '560008', '560011', '560025', '560034',
      '560038', '560066', '560068', '560076', '560095', '560100', '560102', '560103',
    ],
    bbox: { minLng: 77.45, minLat: 12.82, maxLng: 77.78, maxLat: 13.15 },
  },
];

const PRICING_TEMPLATES = [
  {
    vehicleClass: '2W',
    baseFare: 30,
    perKm: 8,
    minKm: 1,
    weightSlabs: [
      { upToKg: 2, fee: 0 },
      { upToKg: 5, fee: 15 },
      { upToKg: 10, fee: 30 },
      { upToKg: 20, fee: 55 },
      { upToKg: 100, fee: 110 },
    ],
    volumeSlabs: [
      { upToKg: 0.05, fee: 0 },
      { upToKg: 0.2, fee: 15 },
      { upToKg: 0.5, fee: 35 },
      { upToKg: 2.0, fee: 80 },
    ],
    loadingFee: 25,
    helperFee: 0,
    waitingFeePerMin: 2,
    fragileFee: 20,
    coldChainFee: 35,
    nightFee: 25,
    platformFee: 5,
    taxPct: 18,
    commissionPct: 15,
  },
  {
    vehicleClass: '3W',
    baseFare: 75,
    perKm: 14,
    minKm: 2,
    weightSlabs: [
      { upToKg: 20, fee: 0 },
      { upToKg: 50, fee: 35 },
      { upToKg: 100, fee: 75 },
      { upToKg: 250, fee: 140 },
      { upToKg: 1000, fee: 260 },
    ],
    volumeSlabs: [
      { upToKg: 0.5, fee: 0 },
      { upToKg: 1.5, fee: 45 },
      { upToKg: 3.0, fee: 95 },
      { upToKg: 10.0, fee: 180 },
    ],
    loadingFee: 60,
    helperFee: 80,
    waitingFeePerMin: 3,
    fragileFee: 35,
    coldChainFee: 60,
    nightFee: 40,
    platformFee: 10,
    taxPct: 18,
    commissionPct: 15,
  },
];

const CANCELLATION_POLICY = [
  { stage: 'before_assign', feeType: 'none' },
  { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
  { stage: 'after_pickup', feeType: 'not_allowed' },
];

(async () => {
  const uri = env.MONGODB_URI || env.MONGO_URI;
  if (!uri) throw new Error('MONGODB_URI missing in .env');
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const now = new Date();
  const activeFrom = new Date('2024-01-01T00:00:00.000Z');
  const activeTo = new Date('2030-12-31T23:59:59.000Z');

  let zoneCount = 0;
  let ruleCount = 0;

  for (const companyId of COMPANIES) {
    for (const z of ZONES) {
      await db.collection('servicezones').updateOne(
        { companyId, zoneId: z.zoneId },
        {
          $set: {
            companyId,
            zoneId: z.zoneId,
            name: z.name,
            city: z.city,
            pincodes: z.pincodes,
            bbox: z.bbox,
            polygonGeoJson: {
              type: 'Polygon',
              coordinates: [[
                [z.bbox.minLng, z.bbox.minLat],
                [z.bbox.maxLng, z.bbox.minLat],
                [z.bbox.maxLng, z.bbox.maxLat],
                [z.bbox.minLng, z.bbox.maxLat],
                [z.bbox.minLng, z.bbox.minLat],
              ]],
            },
            maxRoadKm: 40,
            vehicleClasses: ['2W', '3W'],
            cutoffTime: '23:59',
            timezone: 'Asia/Kolkata',
            active: true,
            allowApproximateDistance: true,
            updatedAt: now,
            updatedBy: 'seed-dev-delivery',
          },
          $setOnInsert: { createdAt: now, createdBy: 'seed-dev-delivery' },
        },
        { upsert: true },
      );
      zoneCount++;

      for (const tpl of PRICING_TEMPLATES) {
        const ruleId = `dlv_rule_${z.zoneId}_${tpl.vehicleClass.toLowerCase()}`;
        await db.collection('deliverypricingrules').updateOne(
          { companyId, zoneId: z.zoneId, vehicleClass: tpl.vehicleClass },
          {
            $set: {
              ruleId,
              companyId,
              zoneId: z.zoneId,
              ...tpl,
              cancellationPolicy: CANCELLATION_POLICY,
              activeFrom,
              activeTo,
              active: true,
              updatedAt: now,
              updatedBy: 'seed-dev-delivery',
            },
            $setOnInsert: { createdAt: now, createdBy: 'seed-dev-delivery' },
          },
          { upsert: true },
        );
        ruleCount++;
      }
    }
  }

  console.log(`SEEDED_DELIVERY_ZONES=${zoneCount} PRICING_RULES=${ruleCount} COMPANIES=${COMPANIES.join(',')}`);
  await mongoose.disconnect();
})().catch((err) => {
  console.error('[SEED_DLV_ERR]', err);
  process.exit(1);
});
