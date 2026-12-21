import { useMemo } from 'react';
import { MapPin, Navigation } from 'lucide-react';
import {
  googleMapsDirectionsLink,
  googleMapsEmbedDirectionsUrl,
  googleMapsEmbedPlaceUrl,
  mapsProvider,
} from '@/features/public/lib/google-maps';
import {
  buildRoutePolylinePoints,
  createMapProjection,
  type MapLatLng,
} from '@/features/public/lib/delivery-map-smoothing';
import { validCoordinatePair } from '../lib/rides-customer-view';

interface MapPoint {
  lat?: number;
  lng?: number;
  addressLabel?: string;
  pincode?: string;
}

export interface RideRouteMapProps {
  pickup?: MapPoint | null;
  drop?: MapPoint | null;
  etaLabel?: string;
  statusLabel?: string;
  approximate?: boolean;
  testId?: string;
  title?: string;
}

function asPoint(point: MapPoint | null | undefined): MapLatLng | null {
  if (!point || !validCoordinatePair(point.lat, point.lng)) return null;
  return { lat: Number(point.lat), lng: Number(point.lng) };
}

function pointLabel(point: MapPoint | null | undefined, fallback: string): string {
  const text = [point?.addressLabel, point?.pincode].filter(Boolean).join(' ');
  return text.trim() || fallback;
}

/**
 * Honest route/status map for the customer ride pages.
 *
 * The backend ride read models do not expose a live driver GPS feed, so this
 * component never renders a fabricated driver marker. It draws the server/user
 * pickup & drop coordinates as a clearly labelled straight-line preview and
 * uses the keyless Google Maps embed for a road preview when configured.
 */
export function RideRouteMap({
  pickup,
  drop,
  etaLabel,
  statusLabel,
  approximate,
  testId = 'ride-tracking-map',
  title = 'Live route preview',
}: RideRouteMapProps) {
  const pickupPoint = asPoint(pickup);
  const dropPoint = asPoint(drop);
  const pickupLat = pickupPoint?.lat;
  const pickupLng = pickupPoint?.lng;
  const dropLat = dropPoint?.lat;
  const dropLng = dropPoint?.lng;
  const routePoints = useMemo<MapLatLng[]>(() => {
    const points: MapLatLng[] = [];
    if (pickupLat !== undefined && pickupLng !== undefined) points.push({ lat: pickupLat, lng: pickupLng });
    if (dropLat !== undefined && dropLng !== undefined) points.push({ lat: dropLat, lng: dropLng });
    return points;
  }, [pickupLat, pickupLng, dropLat, dropLng]);
  const projection = useMemo(() => createMapProjection(routePoints, 100, 70, 12), [routePoints]);
  const polyline = useMemo(() => buildRoutePolylinePoints(routePoints, projection), [routePoints, projection]);
  const pickupProjected = pickupPoint ? projection.project(pickupPoint) : null;
  const dropProjected = dropPoint ? projection.project(dropPoint) : null;
  const googleEnabled = mapsProvider() === 'google';
  const embedUrl = googleEnabled
    ? googleMapsEmbedDirectionsUrl(pickupPoint, dropPoint) ?? googleMapsEmbedPlaceUrl(pickupPoint ?? dropPoint)
    : null;
  const directionsUrl = googleEnabled ? googleMapsDirectionsLink(pickupPoint, dropPoint) : null;

  if (!pickupPoint && !dropPoint) {
    return (
      <div
        data-testid={testId}
        className="rounded-2xl border border-dashed border-line bg-brand-50/40 p-4 text-xs text-ink-soft"
      >
        <div className="flex items-center gap-2 font-bold text-ink">
          <MapPin size={14} aria-hidden className="text-brand-600" /> Map unavailable
        </div>
        <p className="mt-1.5 leading-relaxed">
          Pickup and drop coordinates were not provided by the server, so no map or route is drawn. We never invent
          coordinates.
        </p>
      </div>
    );
  }

  return (
    <div data-testid={testId} className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 bg-brand-50/50 px-3.5 py-2.5">
        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-brand-700">
          <Navigation size={12} aria-hidden /> {title}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {statusLabel ? (
            <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10px] font-bold text-ink-soft">
              {statusLabel}
            </span>
          ) : null}
          <span className="rounded-full border border-brand-500/25 bg-surface px-2 py-0.5 text-[10px] font-semibold text-brand-700">
            {approximate ? 'Approximate route' : 'Straight-line preview'}
          </span>
        </div>
      </div>

      <div className="p-3">
        {embedUrl ? (
          <div className="mb-3 overflow-hidden rounded-xl border border-line bg-white">
            <iframe
              title={`Map preview from ${pointLabel(pickup, 'pickup')} to ${pointLabel(drop, 'drop')}`}
              src={embedUrl}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="h-48 w-full border-0"
            />
          </div>
        ) : null}

        <div className="relative">
          <svg
            viewBox="0 0 100 70"
            role="img"
            aria-label={`Ride route from ${pointLabel(pickup, 'pickup')} to ${pointLabel(drop, 'drop')}`}
            className={`${embedUrl ? 'h-32' : 'h-44'} w-full rounded-xl border border-line bg-brand-50/40`}
          >
            <defs>
              <pattern id="ride-map-grid" width="10" height="10" patternUnits="userSpaceOnUse">
                <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#d7e6e0" strokeWidth="0.35" />
              </pattern>
            </defs>
            <rect x="0" y="0" width="100" height="70" fill="url(#ride-map-grid)" />
            {routePoints.length === 2 ? (
              <polyline
                data-testid={`${testId}-line`}
                points={polyline}
                fill="none"
                stroke="#0f766e"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray="3 2"
                opacity="0.85"
              />
            ) : null}
            {pickupProjected ? (
              <g data-testid={`${testId}-pickup`} transform={`translate(${pickupProjected.x} ${pickupProjected.y})`}>
                <circle r="3.2" fill="#0f766e" stroke="#ffffff" strokeWidth="1" />
                <text textAnchor="middle" dy="1.1" fontSize="3" fontWeight="800" fill="#ffffff">
                  P
                </text>
              </g>
            ) : null}
            {dropProjected ? (
              <g data-testid={`${testId}-drop`} transform={`translate(${dropProjected.x} ${dropProjected.y})`}>
                <circle r="3.2" fill="#b45309" stroke="#ffffff" strokeWidth="1" />
                <text textAnchor="middle" dy="1.1" fontSize="3" fontWeight="800" fill="#ffffff">
                  D
                </text>
              </g>
            ) : null}
          </svg>
        </div>

        <div className="mt-2.5 grid gap-1.5 text-[11px] sm:grid-cols-2">
          <div className="rounded-lg border border-line/70 bg-white/70 px-2.5 py-2">
            <span className="block text-[9px] font-bold uppercase tracking-[0.1em] text-ink-mute">Pickup</span>
            <span className="block font-semibold text-ink">{pointLabel(pickup, 'Pickup coordinate unavailable')}</span>
            {pickupPoint ? (
              <span className="mt-0.5 block font-mono text-[10px] text-ink-mute">
                {pickupPoint.lat.toFixed(5)}, {pickupPoint.lng.toFixed(5)}
              </span>
            ) : null}
          </div>
          <div className="rounded-lg border border-line/70 bg-white/70 px-2.5 py-2">
            <span className="block text-[9px] font-bold uppercase tracking-[0.1em] text-ink-mute">Drop</span>
            <span className="block font-semibold text-ink">{pointLabel(drop, 'Drop coordinate unavailable')}</span>
            {dropPoint ? (
              <span className="mt-0.5 block font-mono text-[10px] text-ink-mute">
                {dropPoint.lat.toFixed(5)}, {dropPoint.lng.toFixed(5)}
              </span>
            ) : null}
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] leading-relaxed text-ink-mute">
          <span>
            Schematic straight-line preview, not the road route.
            {etaLabel ? ` ${etaLabel}.` : ''} Driver live GPS is shown only when the server provides it.
          </span>
          {directionsUrl ? (
            <a
              href={directionsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center rounded-lg border border-brand-500/25 bg-surface px-2.5 font-bold text-brand-700 underline decoration-brand-500/40 underline-offset-2"
            >
              Open in Google Maps
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}
