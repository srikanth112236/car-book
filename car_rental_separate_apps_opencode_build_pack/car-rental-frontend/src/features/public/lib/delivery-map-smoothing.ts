export interface MapLatLng {
  lat: number;
  lng: number;
}

export interface MapProjection {
  project: (point: MapLatLng) => { x: number; y: number };
  width: number;
  height: number;
}

export function interpolateLatLng(a: MapLatLng, b: MapLatLng, t: number): MapLatLng {
  const ratio = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  return {
    lat: a.lat + (b.lat - a.lat) * ratio,
    lng: a.lng + (b.lng - a.lng) * ratio,
  };
}

export function haversineMeters(a: MapLatLng, b: MapLatLng): number {
  const radius = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * radius * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Client-side route snap preview used by map tests/components; the server
 * performs the authoritative snap and publishes smoothed coordinates.
 */
export function snapPointToRoute(
  point: MapLatLng,
  route: MapLatLng[],
): { point: MapLatLng; distanceM: number; segmentIndex: number } {
  if (!Array.isArray(route) || route.length === 0) {
    return { point, distanceM: 0, segmentIndex: -1 };
  }
  if (route.length === 1) {
    return { point: route[0], distanceM: haversineMeters(point, route[0]), segmentIndex: 0 };
  }
  const midLatRad = (point.lat * Math.PI) / 180;
  const metersPerLat = 110_540;
  const metersPerLng = 111_320 * Math.max(0.01, Math.cos(midLatRad));
  const toLocal = (p: MapLatLng, origin: MapLatLng) => ({
    x: (p.lng - origin.lng) * metersPerLng,
    y: (p.lat - origin.lat) * metersPerLat,
  });

  let best: { point: MapLatLng; distanceM: number; segmentIndex: number } | null = null;
  for (let i = 0; i < route.length - 1; i += 1) {
    const a = route[i];
    const b = route[i + 1];
    const origin = a;
    const bp = toLocal(point, origin);
    const be = toLocal(b, origin);
    const lenSq = be.x * be.x + be.y * be.y;
    let t = 0;
    if (lenSq > 0) {
      t = Math.min(1, Math.max(0, (bp.x * be.x + bp.y * be.y) / lenSq));
    }
    const closest = interpolateLatLng(a, b, t);
    const distanceM = haversineMeters(point, closest);
    if (!best || distanceM < best.distanceM) {
      best = { point: closest, distanceM, segmentIndex: i };
    }
  }
  return best ?? { point, distanceM: 0, segmentIndex: -1 };
}

/**
 * Project geographic points into an SVG viewport while preserving aspect ratio.
 * Empty/single-point inputs still return a centred projection.
 */
export function createMapProjection(
  points: MapLatLng[],
  width = 100,
  height = 100,
  padding = 10,
): MapProjection {
  const valid = (Array.isArray(points) ? points : []).filter(
    (point) =>
      Number.isFinite(point?.lat) &&
      Number.isFinite(point?.lng) &&
      point.lat >= -90 &&
      point.lat <= 90 &&
      point.lng >= -180 &&
      point.lng <= 180,
  );
  const innerW = Math.max(1, width - padding * 2);
  const innerH = Math.max(1, height - padding * 2);
  if (valid.length === 0) {
    return {
      width,
      height,
      project: () => ({ x: width / 2, y: height / 2 }),
    };
  }
  const lats = valid.map((point) => point.lat);
  const lngs = valid.map((point) => point.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const flatLat = maxLat - minLat < 1e-9;
  const flatLng = maxLng - minLng < 1e-9;
  const latSpan = Math.max(1e-6, maxLat - minLat);
  const lngSpan = Math.max(1e-6, maxLng - minLng);
  const midLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180);
  const cosLat = Math.max(0.01, Math.cos(midLatRad));
  const lngMeters = lngSpan * cosLat;
  const latMeters = latSpan;
  const scale = Math.min(innerW / Math.max(lngMeters, 1e-6), innerH / Math.max(latMeters, 1e-6));
  const usedW = lngMeters * scale;
  const usedH = latMeters * scale;
  const offsetX = padding + (innerW - usedW) / 2;
  const offsetY = padding + (innerH - usedH) / 2;
  return {
    width,
    height,
    project: (point: MapLatLng) => {
      const x = flatLng ? width / 2 : offsetX + (point.lng - minLng) * cosLat * scale;
      const y = flatLat ? height / 2 : offsetY + (maxLat - point.lat) * scale;
      return {
        x: Math.round(x * 100) / 100,
        y: Math.round(y * 100) / 100,
      };
    },
  };
}

export function buildRoutePolylinePoints(points: MapLatLng[], projection: MapProjection): string {
  return points
    .map((point) => {
      const projected = projection.project(point);
      return `${projected.x},${projected.y}`;
    })
    .join(' ');
}

export function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  return 1 - Math.pow(1 - clamped, 3);
}
