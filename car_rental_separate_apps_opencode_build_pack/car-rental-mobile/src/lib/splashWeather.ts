import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import { mapWmoCodeToClimate, type CachedWeather } from '../../../wheelhouse-shared';

const CACHE_KEY = 'wh_splash_weather_v1';
const CACHE_TTL_MS = 30 * 60 * 1000;

let memoryCache: CachedWeather | null = null;
let hydratedFromDisk = false;

/** Synchronous frame-0 weather read (zero NitroModules / MMKV dependency). */
export function readCachedSplashWeather(): CachedWeather | null {
  return memoryCache;
}

async function hydrateCachedSplashWeather(): Promise<CachedWeather | null> {
  if (hydratedFromDisk) return memoryCache;
  hydratedFromDisk = true;
  try {
    const raw = await SecureStore.getItemAsync(CACHE_KEY);
    if (!raw) return memoryCache;
    const parsed = JSON.parse(raw) as Partial<CachedWeather>;
    if (
      typeof parsed.tempC === 'number' &&
      typeof parsed.climate === 'string' &&
      typeof parsed.updatedAt === 'number'
    ) {
      memoryCache = parsed as CachedWeather;
    }
  } catch {
    // Ignore corrupt or unavailable cache.
  }
  return memoryCache;
}

async function writeCachedSplashWeather(weather: CachedWeather): Promise<void> {
  memoryCache = weather;
  try {
    await SecureStore.setItemAsync(CACHE_KEY, JSON.stringify(weather));
  } catch {
    // Best-effort cache write.
  }
}

/**
 * Silent background weather refresh via keyless Open-Meteo.
 * Never prompts for location permission on splash.
 * Uses expo-secure-store (no NitroModules required).
 */
export async function refreshSplashWeatherSilently(): Promise<CachedWeather | null> {
  const existing = await hydrateCachedSplashWeather();
  if (existing && Date.now() - existing.updatedAt < CACHE_TTL_MS) {
    return existing;
  }

  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted') return existing;

    const pos = await Location.getLastKnownPositionAsync().catch(() => null);
    if (!pos) return existing;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4_500);
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${pos.coords.latitude.toFixed(3)}` +
        `&longitude=${pos.coords.longitude.toFixed(3)}&current=temperature_2m,weather_code`;
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return existing;
      const json = (await res.json()) as {
        current?: { temperature_2m?: number; weather_code?: number };
      };
      const tempC = json?.current?.temperature_2m;
      const wmoCode = json?.current?.weather_code;
      if (typeof tempC !== 'number' || typeof wmoCode !== 'number') return existing;

      const next: CachedWeather = {
        tempC: Math.round(tempC),
        climate: mapWmoCodeToClimate(wmoCode, tempC),
        wmoCode,
        updatedAt: Date.now(),
      };
      await writeCachedSplashWeather(next);
      return next;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return existing;
  }
}
