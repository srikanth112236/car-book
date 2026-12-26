import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * Seed the isolated scratch DB before the Phase 5 integrated four-gaps API
 * journey so it always starts from the documented seeded riders/customer.
 * The backend must point at the same MONGODB_URI and run with
 * DELIVERY_MASKED_CALL_PROVIDER=stub.
 */
export default function globalSetup(): void {
  const backendDir = path.resolve(process.cwd(), '..', 'car-rental-backend');
  const mongoUri =
    process.env.MONGODB_URI ?? 'mongodb://localhost:27017/car_rental_e2e_rt_20261220';
  if (!/_e2e_/i.test(mongoUri)) {
    throw new Error('Phase 5 integrated E2E requires an isolated _e2e_ scratch MongoDB URI');
  }
  console.log(`[four-gaps] seeding ${mongoUri} from ${backendDir}`);
  execFileSync(process.execPath, ['scripts/seed-delivery-realtime-e2e.js'], {
    cwd: backendDir,
    env: { ...process.env, MONGODB_URI: mongoUri, NODE_ENV: 'development' },
    stdio: 'inherit',
    timeout: 120_000,
  });
}
