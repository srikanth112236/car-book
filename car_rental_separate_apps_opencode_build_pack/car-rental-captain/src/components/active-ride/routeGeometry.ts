export type Coord = { latitude: number; longitude: number };

/**
 * Generates a smooth curved navigation corridor between two coordinates
 * (quadratic Bezier with gentle road-like offset) so routes look like
 * turn-by-turn paths instead of harsh straight lines when live polyline
 * geometry is unavailable.
 */
export function buildCurvedRoute(from: Coord, to: Coord, bend = 0.14, steps = 20): Coord[] {
  const dLat = to.latitude - from.latitude;
  const dLng = to.longitude - from.longitude;
  const len = Math.hypot(dLat, dLng);
  if (len < 0.0002) return [from, to];

  // Perpendicular control point for a natural road-arc feel
  const midLat = (from.latitude + to.latitude) / 2;
  const midLng = (from.longitude + to.longitude) / 2;
  const ctrlLat = midLat - dLng * bend;
  const ctrlLng = midLng + dLat * bend;

  const pts: Coord[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    pts.push({
      latitude: inv * inv * from.latitude + 2 * inv * t * ctrlLat + t * t * to.latitude,
      longitude: inv * inv * from.longitude + 2 * inv * t * ctrlLng + t * t * to.longitude,
    });
  }
  return pts;
}
