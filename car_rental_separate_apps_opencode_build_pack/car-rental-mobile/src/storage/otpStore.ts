import * as SecureStore from 'expo-secure-store';

export type RideOtpStage = 'pickup' | 'drop';

const TRACKED_KEY = 'ride_otp_index';

function otpKey(rideId: string, stage: RideOtpStage): string {
  const safeId = String(rideId || '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return `ride_otp_${safeId}_${stage}`;
}

async function readIndex(): Promise<string[]> {
  try {
    const raw = await SecureStore.getItemAsync(TRACKED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

async function writeIndex(keys: string[]): Promise<void> {
  await SecureStore.setItemAsync(TRACKED_KEY, JSON.stringify([...new Set(keys)]));
}

/** Persist a handover OTP in SecureStore only. Never log or send to analytics. */
export async function saveRideOtp(rideId: string, stage: RideOtpStage, otp: string): Promise<void> {
  const key = otpKey(rideId, stage);
  await SecureStore.setItemAsync(key, otp);
  const index = await readIndex();
  await writeIndex([...index, key]);
}

export async function getRideOtp(rideId: string, stage: RideOtpStage): Promise<string | null> {
  return SecureStore.getItemAsync(otpKey(rideId, stage));
}

export async function clearRideOtp(rideId: string, stage: RideOtpStage): Promise<void> {
  const key = otpKey(rideId, stage);
  await SecureStore.deleteItemAsync(key);
  const index = await readIndex();
  await writeIndex(index.filter((k) => k !== key));
}

export async function clearAllOtpsForRide(rideId: string): Promise<void> {
  await clearRideOtp(rideId, 'pickup');
  await clearRideOtp(rideId, 'drop');
}

/** Wipe all stored OTPs on logout or account switch. */
export async function clearAllStoredRideOtps(): Promise<void> {
  const index = await readIndex();
  await Promise.all(index.map((k) => SecureStore.deleteItemAsync(k).catch(() => undefined)));
  await SecureStore.deleteItemAsync(TRACKED_KEY).catch(() => undefined);
}
