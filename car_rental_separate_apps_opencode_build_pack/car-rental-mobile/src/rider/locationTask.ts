import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

export const RIDER_LOCATION_TASK = 'wheelhouse-rider-background-location';

export type NativeRiderFix = {
  lat: number;
  lng: number;
  accuracyM: number;
  heading?: number;
  speedKph?: number;
  ts: string;
  mockLocationFlagged: boolean;
};

type FixListener = (fix: NativeRiderFix) => void;
const listeners = new Set<FixListener>();
let latestFix: NativeRiderFix | null = null;

function toNativeFix(location: Location.LocationObject): NativeRiderFix {
  const coords = location.coords;
  const speed = coords.speed;
  const heading = coords.heading;
  return {
    lat: coords.latitude,
    lng: coords.longitude,
    accuracyM: Math.max(0, Math.round(Number(coords.accuracy ?? 0) || 0)),
    ...(Number.isFinite(Number(heading)) ? { heading: Number(heading) } : {}),
    ...(Number.isFinite(Number(speed)) && Number(speed) >= 0
      ? { speedKph: Math.round(Number(speed) * 3.6 * 10) / 10 }
      : {}),
    ts: new Date(location.timestamp || Date.now()).toISOString(),
    mockLocationFlagged: location.mocked === true,
  };
}

// TaskManager.defineTask must run at module scope (imported by app/_layout).
if (!TaskManager.isTaskDefined(RIDER_LOCATION_TASK)) {
  TaskManager.defineTask(RIDER_LOCATION_TASK, async ({ data, error }) => {
    if (error) return;
    const locations = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
    if (!Array.isArray(locations)) return;
    for (const location of locations) {
      const fix = toNativeFix(location);
      latestFix = fix;
      for (const listener of listeners) {
        try {
          listener(fix);
        } catch {
          /* listener errors must not stop the background task */
        }
      }
    }
  });
}

export function subscribeNativeLocationFixes(listener: FixListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLatestNativeLocationFix(): NativeRiderFix | null {
  return latestFix;
}

export function normalizeNativePermission(status: string | undefined): 'granted' | 'denied' | 'restricted' | 'prompt' | 'unsupported' {
  const value = String(status ?? '').toLowerCase();
  if (value === 'granted') return 'granted';
  if (value === 'denied') return 'denied';
  if (value === 'restricted') return 'restricted';
  if (value === 'undetermined' || value === 'prompt') return 'prompt';
  return 'unsupported';
}

export async function getNativeRiderPermissions(): Promise<{
  foreground: 'granted' | 'denied' | 'restricted' | 'prompt' | 'unsupported';
  background: 'granted' | 'denied' | 'restricted' | 'prompt' | 'unsupported';
}> {
  try {
    const foreground = await Location.getForegroundPermissionsAsync();
    const background = await Location.getBackgroundPermissionsAsync();
    return {
      foreground: normalizeNativePermission(foreground.status),
      background: normalizeNativePermission(background.status),
    };
  } catch {
    return { foreground: 'unsupported', background: 'unsupported' };
  }
}

export async function requestNativeRiderPermissions(): Promise<{
  foreground: 'granted' | 'denied' | 'restricted' | 'prompt' | 'unsupported';
  background: 'granted' | 'denied' | 'restricted' | 'prompt' | 'unsupported';
}> {
  try {
    let foreground = await Location.getForegroundPermissionsAsync();
    if (foreground.status !== 'granted') {
      foreground = await Location.requestForegroundPermissionsAsync();
    }
    let background = await Location.getBackgroundPermissionsAsync();
    if (foreground.status === 'granted' && background.status !== 'granted') {
      background = await Location.requestBackgroundPermissionsAsync();
    }
    return {
      foreground: normalizeNativePermission(foreground.status),
      background: normalizeNativePermission(background.status),
    };
  } catch {
    return { foreground: 'unsupported', background: 'unsupported' };
  }
}

export async function startNativeRiderBackgroundLocation(options: {
  intervalMs?: number;
  distanceFilterM?: number;
}): Promise<{ started: boolean; reason?: string }> {
  const permissions = await getNativeRiderPermissions();
  if (permissions.foreground !== 'granted' || permissions.background !== 'granted') {
    return { started: false, reason: 'BACKGROUND_LOCATION_PERMISSION_DENIED' };
  }
  try {
    await Location.startLocationUpdatesAsync(RIDER_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: Math.max(1000, Math.round(Number(options?.intervalMs ?? 3000) || 3000)),
      distanceInterval: Math.max(0, Math.round(Number(options?.distanceFilterM ?? 10) || 0)),
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      activityType: Location.ActivityType.AutomotiveNavigation,
      foregroundService: {
        notificationTitle: 'Kwiqdo rider location',
        notificationBody: 'Sharing live location during your active delivery shift',
        notificationColor: '#0f5e4f',
        killServiceOnDestroy: false,
      },
    });
    return { started: true };
  } catch (error) {
    return {
      started: false,
      reason: error instanceof Error && error.message ? error.message : 'BACKGROUND_LOCATION_START_FAILED',
    };
  }
}

export async function stopNativeRiderBackgroundLocation(): Promise<void> {
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(RIDER_LOCATION_TASK);
    if (started) await Location.stopLocationUpdatesAsync(RIDER_LOCATION_TASK);
  } catch {
    /* task may not be registered in this runtime */
  }
}

export async function getNativeBatteryLevel(): Promise<number | undefined> {
  // expo-battery is intentionally optional; omit rather than fabricate a value.
  return undefined;
}
