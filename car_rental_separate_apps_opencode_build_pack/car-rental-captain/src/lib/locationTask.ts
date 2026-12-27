import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { API_BASE } from '../api/client';

export const CAPTAIN_LOCATION_TASK = 'wheelhouse-captain-background-location';
const ACCESS_KEY = 'wh_captain_access_token';
const REFRESH_KEY = 'wh_captain_refresh_token';
const DEVICE_KEY = 'wh_captain_device_id';
const FETCH_TIMEOUT_MS = 10_000;

let localSeq = 0;

export function nextLocationSeq(): number {
  localSeq = Math.max(Date.now(), localSeq + 1);
  return localSeq;
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function refreshCaptainToken(): Promise<string | null> {
  const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY).catch(() => null);
  if (!refreshToken) return null;
  const deviceId = await SecureStore.getItemAsync(DEVICE_KEY).catch(() => null);
  const res = await fetchWithTimeout(`${API_BASE}/rider/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken, ...(deviceId ? { deviceId } : {}) }),
  });
  if (!res.ok) return null;
  const payload = (await res.json().catch(() => null)) as {
    accessToken?: string;
    token?: string;
    refreshToken?: string;
  } | null;
  const nextAccess = payload?.accessToken || payload?.token || null;
  if (!nextAccess) return null;
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_KEY, nextAccess).catch(() => undefined),
    SecureStore.setItemAsync(REFRESH_KEY, payload?.refreshToken || refreshToken).catch(() => undefined),
  ]);
  return nextAccess;
}

async function uploadLocationFix(location: Location.LocationObject): Promise<void> {
  const coords = location.coords;
  const lat = Number(coords.latitude);
  const lng = Number(coords.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const token = await SecureStore.getItemAsync(ACCESS_KEY).catch(() => null);
  if (!token) return;
  const deviceId = await SecureStore.getItemAsync(DEVICE_KEY).catch(() => null);
  const accuracyRaw = Number(coords.accuracy ?? 0);
  const accuracyM = Number.isFinite(accuracyRaw)
    ? Math.min(5000, Math.max(0, Math.round(accuracyRaw)))
    : 0;
  const heading = Number(coords.heading);
  const speed = Number(coords.speed);
  const body = {
    lat,
    lng,
    accuracyM,
    seq: nextLocationSeq(),
    ts: new Date(location.timestamp || Date.now()).toISOString(),
    mockLocationFlagged: location.mocked === true,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    ...(Number.isFinite(heading) ? { heading: Math.max(0, Math.min(360, heading)) } : {}),
    ...(Number.isFinite(speed) && speed >= 0
      ? { speedKph: Math.min(300, Math.round(speed * 3.6 * 10) / 10) }
      : {}),
    ...(deviceId ? { deviceId } : {}),
  };
  try {
    const postFix = (authToken: string) =>
      fetchWithTimeout(`${API_BASE}/rider/location`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
          'Idempotency-Key': Crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
    let res = await postFix(token);
    if (res.status === 401) {
      const freshToken = await refreshCaptainToken();
      if (freshToken) {
        res = await postFix(freshToken);
      }
    }
    if (!res.ok && __DEV__) {
      console.warn(`[locationTask] /rider/location failed with HTTP ${res.status}`);
    }
  } catch {
    /* next GPS tick retries */
  }
}

// TaskManager.defineTask must run at module scope (imported by app/_layout).
if (!TaskManager.isTaskDefined(CAPTAIN_LOCATION_TASK)) {
  TaskManager.defineTask(CAPTAIN_LOCATION_TASK, async ({ data, error }) => {
    if (error) return;
    const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
    if (!Array.isArray(locations)) return;
    for (const location of locations) {
      await uploadLocationFix(location);
    }
  });
}

/**
 * Start throttled background location sharing while the captain is online.
 * Requests foreground + background ("always") permission and runs an Android
 * foreground service so dispatch and customers keep receiving live location
 * when the app is backgrounded or the screen is locked.
 */
export async function startCaptainBackgroundLocation(): Promise<boolean> {
  try {
    let foreground = await Location.getForegroundPermissionsAsync();
    if (foreground.status !== 'granted') {
      foreground = await Location.requestForegroundPermissionsAsync();
    }
    if (foreground.status !== 'granted') return false;
    let background = await Location.getBackgroundPermissionsAsync();
    if (background.status !== 'granted') {
      background = await Location.requestBackgroundPermissionsAsync();
    }
    if (background.status !== 'granted') return false;
    const alreadyStarted = await Location.hasStartedLocationUpdatesAsync(
      CAPTAIN_LOCATION_TASK,
    ).catch(() => false);
    if (!alreadyStarted) {
      await Location.startLocationUpdatesAsync(CAPTAIN_LOCATION_TASK, {
        accuracy: Location.Accuracy.High,
        timeInterval: 5_000,
        distanceInterval: 10,
        pausesUpdatesAutomatically: false,
        showsBackgroundLocationIndicator: true,
        activityType: Location.ActivityType.AutomotiveNavigation,
        foregroundService: {
          notificationTitle: 'Kwiqdo Pilot online',
          notificationBody: 'Sharing your location while you are online for trips and parcels',
          notificationColor: '#005D42',
          killServiceOnDestroy: false,
        },
      });
    }
    return true;
  } catch {
    return false;
  }
}

export async function stopCaptainBackgroundLocation(): Promise<void> {
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(CAPTAIN_LOCATION_TASK);
    if (started) await Location.stopLocationUpdatesAsync(CAPTAIN_LOCATION_TASK);
  } catch {
    /* task may not be registered in this runtime */
  }
}
