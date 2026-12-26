import { useEffect, useMemo, useRef, useState } from 'react';
import { MapPin, Navigation, Radio } from 'lucide-react';
import type { DeliveryTrackingResult } from '../../types/delivery';
import {
  googleMapsDirectionsLink,
  googleMapsEmbedDirectionsUrl,
  googleMapsEmbedPlaceUrl,
  mapsProvider,
} from '../../lib/google-maps';
import {
  buildRoutePolylinePoints,
  createMapProjection,
  easeOutCubic,
  interpolateLatLng,
  type MapLatLng,
} from '../../lib/delivery-map-smoothing';

function prefersReducedMotion(): boolean {
  try {
    return Boolean(
      typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
  } catch {
    return false;
  }
}

/** Smoothly interpolate the rider marker between verified server positions. */
function useAnimatedPoint(target: MapLatLng | null, durationMs = 700): MapLatLng | null {
  const [display, setDisplay] = useState<MapLatLng | null>(target);
  const displayRef = useRef<MapLatLng | null>(target);
  displayRef.current = display;
  const targetLat = target?.lat;
  const targetLng = target?.lng;

  useEffect(() => {
    if (targetLat === undefined || targetLng === undefined) {
      setDisplay(null);
      return;
    }
    const to = { lat: targetLat, lng: targetLng };
    const from = displayRef.current;
    if (!from || (from.lat === to.lat && from.lng === to.lng) || prefersReducedMotion()) {
      setDisplay(to);
      return;
    }
    let frame = 0;
    const startedAt =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
    const tick = (now: number) => {
      const elapsed = Math.max(0, now - startedAt);
      const progress = Math.min(1, elapsed / durationMs);
      setDisplay(interpolateLatLng(from, to, easeOutCubic(progress)));
      if (progress < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        setDisplay(to);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [targetLat, targetLng, durationMs]);

  return display;
}

/**
 * Customer tracking map preview (Chunk 4.4).
 *
 * Renders the provider/approx route polyline, pickup/drop endpoints and the
 * smoothly interpolated rider marker when the backend provides verified geo
 * data. No location is fabricated: without geo/route data the page omits the
 * map entirely; approximate geometry is explicitly labelled.
 */
export function DeliveryTrackingMap({ tracking }: { tracking: DeliveryTrackingResult }) {
  const routePoints = useMemo<MapLatLng[]>(() => {
    const fromRoute = Array.isArray(tracking.routePolyline?.points)
      ? tracking.routePolyline!.points.filter(
          (point) => Number.isFinite(point?.lat) && Number.isFinite(point?.lng),
        )
      : [];
    if (fromRoute.length >= 2) return fromRoute;
    const fallback: MapLatLng[] = [];
    if (tracking.pickupGeo) fallback.push(tracking.pickupGeo);
    if (tracking.dropGeo) fallback.push(tracking.dropGeo);
    return fallback;
  }, [tracking.routePolyline, tracking.pickupGeo, tracking.dropGeo]);

  const boundsPoints = useMemo<MapLatLng[]>(() => {
    const points = [...routePoints];
    if (tracking.pickupGeo) points.push(tracking.pickupGeo);
    if (tracking.dropGeo) points.push(tracking.dropGeo);
    if (points.length === 0 && tracking.riderLocation) {
      points.push({ lat: tracking.riderLocation.lat, lng: tracking.riderLocation.lng });
    }
    return points;
  }, [routePoints, tracking.pickupGeo, tracking.dropGeo, tracking.riderLocation]);

  const projection = useMemo(() => createMapProjection(boundsPoints, 100, 100, 14), [boundsPoints]);
  const routeAttr = useMemo(
    () => buildRoutePolylinePoints(routePoints, projection),
    [routePoints, projection],
  );
  const pickup = tracking.pickupGeo ? projection.project(tracking.pickupGeo) : null;
  const drop = tracking.dropGeo ? projection.project(tracking.dropGeo) : null;
  const animatedRider = useAnimatedPoint(
    tracking.riderLocation ? { lat: tracking.riderLocation.lat, lng: tracking.riderLocation.lng } : null,
  );
  const riderPoint = animatedRider ? projection.project(animatedRider) : null;
  const approximate = tracking.routePolyline?.approximate ?? true;
  const routeSource = tracking.routePolyline?.source;
  const googleEnabled = mapsProvider() === 'google';
  const googleEmbedUrl = googleEnabled
    ? googleMapsEmbedDirectionsUrl(tracking.pickupGeo, tracking.dropGeo) ??
      googleMapsEmbedPlaceUrl(tracking.pickupGeo ?? tracking.dropGeo ?? tracking.riderLocation)
    : null;
  const googleDirectionsUrl = googleEnabled
    ? googleMapsDirectionsLink(tracking.pickupGeo, tracking.dropGeo)
    : null;

  if (routePoints.length < 2 && !pickup && !drop) return null;

  return (
    <div
      data-testid="delivery-tracking-map"
      className="overflow-hidden rounded-2xl border border-[#d5e4dd] bg-[#f2f7f4]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#d5e4dd] bg-white/70 px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#3d6b5f]">
          <Navigation size={12} aria-hidden className="text-[#0f5e4f]" /> Live route map
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-testid="delivery-tracking-route-label"
            className="rounded-full border border-[#cfe0d9] bg-[#eef5f2] px-2 py-0.5 text-[10px] font-semibold text-[#255a4d]"
          >
            {approximate ? 'Approximate route' : 'Route geometry'}
            {routeSource ? ` · ${routeSource}` : ''}
          </span>
          {tracking.riderLocation?.stale && (
            <span className="rounded-full border border-[#f0d9a6] bg-[#fbf3e1] px-2 py-0.5 text-[10px] font-semibold text-[#7a5714]">
              Location stale
            </span>
          )}
        </div>
      </div>

      <div className="p-3">
        {googleEmbedUrl && (
          <div
            data-testid="google-map-embed"
            className="mb-3 overflow-hidden rounded-xl border border-[#d5e4dd] bg-white"
          >
            <iframe
              title={`Google Maps route from ${tracking.pickupArea} to ${tracking.dropArea}`}
              src={googleEmbedUrl}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="h-52 w-full border-0"
            />
          </div>
        )}
        {googleDirectionsUrl && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold text-[#4d6b62]">
            <span>
              Google Maps route preview{approximate ? ' · server distance is approximate' : ''}
            </span>
            <a
              data-testid="google-maps-link"
              href={googleDirectionsUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded-full border border-[#cfe0d9] bg-white px-2.5 py-1 text-[#0f5e4f] underline decoration-[#9ac7b9] underline-offset-2"
            >
              Open in Google Maps
            </a>
          </div>
        )}
        <svg
          viewBox="0 0 100 100"
          role="img"
          aria-label={`Delivery route map from ${tracking.pickupArea} to ${tracking.dropArea}`}
          className={`${googleEmbedUrl ? 'h-36' : 'h-52'} w-full rounded-xl border border-[#d5e4dd] bg-[#eaf3ee]`}
        >
          <defs>
            <pattern id="delivery-map-grid" width="10" height="10" patternUnits="userSpaceOnUse">
              <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#d8e8e0" strokeWidth="0.4" />
            </pattern>
          </defs>
          <rect x="0" y="0" width="100" height="100" fill="url(#delivery-map-grid)" />
          {routePoints.length >= 2 && (
            <polyline
              data-testid="delivery-tracking-route"
              data-point-count={routePoints.length}
              data-approximate={approximate ? 'true' : 'false'}
              points={routeAttr}
              fill="none"
              stroke="#0f5e4f"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={approximate ? '3 2' : undefined}
              opacity="0.8"
            />
          )}
          {pickup && (
            <g data-testid="delivery-tracking-pickup-point" transform={`translate(${pickup.x} ${pickup.y})`}>
              <circle r="3.4" fill="#0f5e4f" stroke="#ffffff" strokeWidth="1.2" />
              <text textAnchor="middle" dy="1.2" fontSize="3.4" fontWeight="700" fill="#ffffff">
                P
              </text>
            </g>
          )}
          {drop && (
            <g data-testid="delivery-tracking-drop-point" transform={`translate(${drop.x} ${drop.y})`}>
              <circle r="3.4" fill="#b7791f" stroke="#ffffff" strokeWidth="1.2" />
              <text textAnchor="middle" dy="1.2" fontSize="3.4" fontWeight="700" fill="#ffffff">
                D
              </text>
            </g>
          )}
          {riderPoint && animatedRider && (
            <g
              data-testid="delivery-tracking-rider-marker"
              data-lat={animatedRider.lat.toFixed(6)}
              data-lng={animatedRider.lng.toFixed(6)}
              transform={`translate(${riderPoint.x} ${riderPoint.y})`}
            >
              <circle r="4.6" fill="rgba(15,94,79,0.18)" />
              <circle r="2.5" fill="#12201c" stroke="#ffffff" strokeWidth="1" />
            </g>
          )}
        </svg>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#4d6b62]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <MapPin size={11} aria-hidden className="text-[#0f5e4f]" /> Pickup
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin size={11} aria-hidden className="text-[#b7791f]" /> Drop
            </span>
            {animatedRider && (
              <span className="inline-flex items-center gap-1" data-testid="delivery-tracking-map-rider">
                <Radio size={11} aria-hidden className="text-[#12201c]" /> Verified rider location
              </span>
            )}
          </div>
          {!animatedRider && (
            <span data-testid="delivery-tracking-map-waiting">
              Waiting for a verified rider location…
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
