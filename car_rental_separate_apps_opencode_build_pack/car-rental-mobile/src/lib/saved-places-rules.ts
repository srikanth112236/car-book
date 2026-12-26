/**
 * Pure saved-place validation/storage helpers (P0.4, device-local).
 * Storage I/O lives in saved-places.ts so these rules stay testable.
 */
export const SAVED_PLACES_KEY = 'wh_saved_places_v1';
export const MAX_SAVED_PLACES = 12;
export const SAVED_PLACE_LABEL_MIN = 2;
export const SAVED_PLACE_LABEL_MAX = 24;
export const SAVED_PLACE_ADDRESS_MIN = 5;
export const SAVED_PLACE_ADDRESS_MAX = 140;

export type SavedPlaceSource = 'gps' | 'map' | 'search' | 'manual';

export type SavedPlace = {
  id: string;
  label: string;
  address: string;
  flat?: string;
  landmark?: string;
  pincode?: string;
  lat?: number;
  lng?: number;
  source?: SavedPlaceSource;
};

export type SavedPlaceMeta = Partial<
  Pick<SavedPlace, 'flat' | 'landmark' | 'pincode' | 'lat' | 'lng' | 'source'>
>;

export const SAVED_PLACE_DEFAULTS: SavedPlace[] = [
  { id: 'home', label: 'Home', address: 'Not set yet' },
  { id: 'work', label: 'Work', address: 'Not set yet' },
];

export type SavedPlaceValidation =
  | { ok: true; label: string; address: string }
  | { ok: false; field: 'label' | 'address'; message: string };

export function validateSavedPlaceInput(input: {
  label?: string;
  address?: string;
}): SavedPlaceValidation {
  const label = String(input?.label ?? '').trim().replace(/\s+/g, ' ');
  const address = String(input?.address ?? '').trim().replace(/\s+/g, ' ');
  if (label.length < SAVED_PLACE_LABEL_MIN) {
    return {
      ok: false,
      field: 'label',
      message: `Label must be at least ${SAVED_PLACE_LABEL_MIN} characters.`,
    };
  }
  if (label.length > SAVED_PLACE_LABEL_MAX) {
    return {
      ok: false,
      field: 'label',
      message: `Label must be ${SAVED_PLACE_LABEL_MAX} characters or fewer.`,
    };
  }
  if (address.length < SAVED_PLACE_ADDRESS_MIN) {
    return {
      ok: false,
      field: 'address',
      message: `Address must be at least ${SAVED_PLACE_ADDRESS_MIN} characters.`,
    };
  }
  if (address.length > SAVED_PLACE_ADDRESS_MAX) {
    return {
      ok: false,
      field: 'address',
      message: `Address must be ${SAVED_PLACE_ADDRESS_MAX} characters or fewer.`,
    };
  }
  if (address.toLowerCase() === 'not set yet') {
    return {
      ok: false,
      field: 'address',
      message: 'Enter a real address or area for this place.',
    };
  }
  return { ok: true, label, address };
}

export function isUsableSavedPlace(place: SavedPlace | null | undefined): boolean {
  if (!place) return false;
  const label = String(place.label ?? '').trim();
  const address = String(place.address ?? '').trim();
  return (
    label.length > 0 &&
    address.length > 0 &&
    address.toLowerCase() !== 'not set yet'
  );
}

export type UpsertSavedPlaceResult =
  | { ok: true; places: SavedPlace[]; updated: boolean }
  | { ok: false; field: 'label' | 'address' | 'limit'; message: string };

/**
 * Adds a place or updates an existing place with the same label
 * (case-insensitive), so Home/Work defaults can be filled in place.
 */
export function upsertSavedPlace(
  places: SavedPlace[],
  input: { label?: string; address?: string } & SavedPlaceMeta,
  newId: () => string,
): UpsertSavedPlaceResult {
  const validation = validateSavedPlaceInput(input);
  if (!validation.ok) return validation;
  const meta = cleanSavedPlaceMeta(input);
  const existingIndex = places.findIndex(
    (place) => String(place.label ?? '').trim().toLowerCase() === validation.label.toLowerCase(),
  );
  if (existingIndex >= 0) {
    const next = places.map((place, idx) =>
      idx === existingIndex
        ? { ...place, address: validation.address, ...meta }
        : place,
    );
    return { ok: true, places: next, updated: true };
  }
  if (places.length >= MAX_SAVED_PLACES) {
    return {
      ok: false,
      field: 'limit',
      message: `You can save up to ${MAX_SAVED_PLACES} places.`,
    };
  }
  return {
    ok: true,
    places: [
      ...places,
      { id: newId(), label: validation.label, address: validation.address, ...meta },
    ],
    updated: false,
  };
}

function cleanSavedPlaceMeta(input: SavedPlaceMeta): SavedPlaceMeta {
  const meta: SavedPlaceMeta = {};
  const flat = String(input.flat ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const landmark = String(input.landmark ?? '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const pincode = String(input.pincode ?? '').replace(/\D/g, '').slice(0, 6);
  if (flat) meta.flat = flat;
  if (landmark) meta.landmark = landmark;
  if (pincode) meta.pincode = pincode;
  if (
    typeof input.lat === 'number' &&
    Number.isFinite(input.lat) &&
    typeof input.lng === 'number' &&
    Number.isFinite(input.lng)
  ) {
    meta.lat = Number(input.lat.toFixed(6));
    meta.lng = Number(input.lng.toFixed(6));
  }
  if (
    input.source === 'gps' ||
    input.source === 'map' ||
    input.source === 'search' ||
    input.source === 'manual'
  ) {
    meta.source = input.source;
  }
  return meta;
}

export function removeSavedPlace(places: SavedPlace[], id: string): SavedPlace[] {
  return places.filter((place) => place.id !== id);
}

export function sanitizeStoredSavedPlaces(raw: unknown): SavedPlace[] | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const seen = new Set<string>();
  const rows: SavedPlace[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = String(row.id ?? '').trim();
    const label = String(row.label ?? '').trim();
    const address = String(row.address ?? '').trim();
    if (!id || !label || !address || seen.has(id)) continue;
    seen.add(id);
    rows.push({
      id,
      label,
      address,
      ...cleanSavedPlaceMeta({
        flat: typeof row.flat === 'string' ? row.flat : undefined,
        landmark: typeof row.landmark === 'string' ? row.landmark : undefined,
        pincode: typeof row.pincode === 'string' ? row.pincode : undefined,
        lat: typeof row.lat === 'number' ? row.lat : undefined,
        lng: typeof row.lng === 'number' ? row.lng : undefined,
        source: row.source as SavedPlaceSource | undefined,
      }),
    });
  }
  return rows.slice(0, MAX_SAVED_PLACES);
}
