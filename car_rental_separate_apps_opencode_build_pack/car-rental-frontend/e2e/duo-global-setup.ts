import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * Seed the isolated scratch DB before the two-browser lifecycle run so the
 * spec always starts from the documented rider/zone/plan fixtures (rider 8 in
 * onboarding, rider 1 fully equipped, demo tenant zones). The backend must be
 * pointed at the same MONGODB_URI.
 */
export default function globalSetup(): void {
  const backendDir = path.resolve(process.cwd(), '..', 'car-rental-backend');
  const mongoUri =
    process.env.MONGODB_URI ?? 'mongodb://localhost:27017/car_rental_e2e_rt_20261220';
  console.log(`[duo] seeding ${mongoUri} from ${backendDir}`);
  execFileSync(process.execPath, ['scripts/seed-delivery-realtime-e2e.js'], {
    cwd: backendDir,
    env: { ...process.env, MONGODB_URI: mongoUri, NODE_ENV: 'development' },
    stdio: 'inherit',
    timeout: 120_000,
  });
}
