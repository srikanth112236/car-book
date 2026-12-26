/**
 * Returns a Geoapify raster tile URL template when EXPO_PUBLIC_MAPS_PROVIDER is
 * "geoapify" (dev/testing) and EXPO_PUBLIC_GEOAPIFY_KEY is set.
 * Returns null in "google" mode so MapView renders native Google Maps tiles.
 */
export function getMapTileUrlTemplate(
  style: 'osm-carto' | 'klokantech-basic' | 'dark-matter' = 'osm-carto',
): string | null {
  const provider = String(process.env.EXPO_PUBLIC_MAPS_PROVIDER ?? 'geoapify')
    .trim()
    .toLowerCase();
  if (provider !== 'geoapify') return null;
  const apiKey = String(process.env.EXPO_PUBLIC_GEOAPIFY_KEY ?? '').trim();
  if (!apiKey) return null;
  return `https://maps.geoapify.com/v1/tile/${style}/{z}/{x}/{y}.png?apiKey=${apiKey}`;
}
