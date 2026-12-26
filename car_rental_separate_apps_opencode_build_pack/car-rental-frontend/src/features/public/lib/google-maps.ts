export interface GoogleLatLng {
  lat: number;
  lng: number;
}

function validPoint(point: GoogleLatLng | null | undefined): point is GoogleLatLng {
  return Boolean(
    point &&
      Number.isFinite(point.lat) &&
      Number.isFinite(point.lng) &&
      point.lat >= -90 &&
      point.lat <= 90 &&
      point.lng >= -180 &&
      point.lng <= 180,
  );
}

export function mapsProvider(): 'google' | 'osm' {
  const raw = String(import.meta.env.VITE_MAPS_PROVIDER ?? '').trim().toLowerCase();
  return raw === 'osm' || raw === 'leaflet' ? 'osm' : 'google';
}

/**
 * Keyless Google Maps Embed directions URL. Google Maps renders the route,
 * origin/destination pins and its own map UI in an iframe without requiring a
 * JavaScript API key; driving directions are approximate and never replace
 * the verified distance/route labels used by the delivery platform.
 */
export function googleMapsEmbedDirectionsUrl(
  origin: GoogleLatLng | null | undefined,
  destination: GoogleLatLng | null | undefined,
): string | null {
  if (!validPoint(origin) || !validPoint(destination)) return null;
  const saddr = `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`;
  const daddr = `${destination.lat.toFixed(6)},${destination.lng.toFixed(6)}`;
  return `https://maps.google.com/maps?output=embed&z=14&saddr=${encodeURIComponent(saddr)}&daddr=${encodeURIComponent(daddr)}`;
}

export function googleMapsEmbedPlaceUrl(point: GoogleLatLng | null | undefined): string | null {
  if (!validPoint(point)) return null;
  return `https://maps.google.com/maps?output=embed&z=15&q=${encodeURIComponent(
    `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`,
  )}`;
}

export function googleMapsDirectionsLink(
  origin: GoogleLatLng | null | undefined,
  destination: GoogleLatLng | null | undefined,
): string | null {
  if (!validPoint(origin) || !validPoint(destination)) return null;
  const o = `${origin.lat.toFixed(6)},${origin.lng.toFixed(6)}`;
  const d = `${destination.lat.toFixed(6)},${destination.lng.toFixed(6)}`;
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(
    d,
  )}&travelmode=driving`;
}

export function googleMapsSearchLink(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(String(query ?? '').trim())}`;
}
