import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * Seed the isolated scratch DB before the Watch-All customer+rider run so
 * every fresh run starts from documented rider/customer/zone fixtures.
 * Requires an isolated _e2e_ database URI; never touches production data.
 */
export default function globalSetup(): void {
  const backendDir = path.resolve(process.cwd(), '..', 'car-rental-backend');
  const mongoUri =
    process.env.MONGODB_URI ?? 'mongodb://localhost:27017/car_rental_e2e_rt_20261220';
  if (!/_e2e_/i.test(mongoUri)) {
    throw new Error('Watch-All E2E requires an isolated _e2e_ scratch MongoDB URI');
  }
  const nodeEnv = { ...process.env, MONGODB_URI: mongoUri, NODE_ENV: 'development' };
  const transientCollections = [
    'deliveryjobs',
    'deliveryparcels',
    'deliverystops',
    'deliveryassignments',
    'deliveryoffers',
    'deliveryquotes',
    'deliverypaymentintents',
    'deliveryledgerentries',
    'deliveryevents',
    'deliverydisputes',
    'deliveryfraudevents',
    'deliveryfraudblacklist',
    'deliverybookinglocks',
    'deliveryidempotencykeys',
    'proofofdelivery',
    'proofmedia',
    'riderledgerentries',
    'riderpenalties',
    'riderpayouts',
    'ridernotifications',
    'riderdevices',
    'riderlocations',
    'safetyevents',
    'rtocases',
    'job_locks',
    'devemailoutbox',
  ];
  const cleanupScript = `
    const mongoose = require('mongoose');
    (async () => {
      await mongoose.connect(process.env.MONGODB_URI);
      const db = mongoose.connection.db;
      const names = ${JSON.stringify(transientCollections)};
      for (const name of names) {
        try { await db.collection(name).deleteMany({}); } catch {}
      }
      await mongoose.disconnect();
    })().catch((error) => { console.error(error); process.exit(1); });
  `;
  console.log(`[watch-all] clearing transient scratch collections before seed`);
  execFileSync(process.execPath, ['-e', cleanupScript], {
    cwd: backendDir,
    env: nodeEnv,
    stdio: 'inherit',
    timeout: 120_000,
  });
  console.log(`[watch-all] seeding ${mongoUri} from ${backendDir}`);
  execFileSync(process.execPath, ['scripts/seed-delivery-realtime-e2e.js'], {
    cwd: backendDir,
    env: nodeEnv,
    stdio: 'inherit',
    timeout: 120_000,
  });
}
