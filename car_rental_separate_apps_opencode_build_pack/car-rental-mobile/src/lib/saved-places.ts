import * as SecureStore from 'expo-secure-store';
import {
  SAVED_PLACE_DEFAULTS,
  SAVED_PLACES_KEY,
  sanitizeStoredSavedPlaces,
  type SavedPlace,
} from './saved-places-rules';

export type { SavedPlace } from './saved-places-rules';

export async function loadSavedPlaces(): Promise<SavedPlace[]> {
  try {
    const raw = await SecureStore.getItemAsync(SAVED_PLACES_KEY);
    if (!raw) return SAVED_PLACE_DEFAULTS.map((place) => ({ ...place }));
    const parsed = sanitizeStoredSavedPlaces(raw);
    return parsed ?? SAVED_PLACE_DEFAULTS.map((place) => ({ ...place }));
  } catch {
    return SAVED_PLACE_DEFAULTS.map((place) => ({ ...place }));
  }
}

export async function saveSavedPlaces(places: SavedPlace[]): Promise<void> {
  try {
    await SecureStore.setItemAsync(SAVED_PLACES_KEY, JSON.stringify(places));
  } catch {
    /* local persistence is best-effort */
  }
}

export function newSavedPlaceId(): string {
  return `place_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}
