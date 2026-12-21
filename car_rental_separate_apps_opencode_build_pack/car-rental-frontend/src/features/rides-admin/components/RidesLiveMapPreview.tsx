import { useEffect, useMemo } from 'react';
import type { RideLiveRideView } from '../api/rides-ops.api';
import { buildRideOpsMapProjection } from '../lib/rides-admin-view';

export interface RidesLiveMapPreviewProps {
  rides: RideLiveRideView[];
}

/**
 * Honest schematic map preview for active rides (Phase 7.3): plots only
 * server-provided pickup/drop coordinates. There is no live driver GPS feed
 * exposed to the admin console, so no driver marker is invented; stale GPS
 * rider ids are flagged separately on the live board.
 */
export function RidesLiveMapPreview({ rides }: RidesLiveMapPreviewProps) {
  const projection = useMemo(() => buildRideOpsMapProjection(rides), [rides]);

  return (
    <section
      data-testid="rides-ops-map"
      className="rounded-xl border border-line/70 bg-surface p-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-ink">Live rides map preview</h2>
          <p className="mt-0.5 text-xs text-ink-soft">
            Server pickup/drop coordinates only ({projection.pickupCount} pickup, {projection.dropCount}{' '}
            drop points). No live driver GPS feed is connected, so no driver marker is drawn; stale GPS
            riders are flagged on the board.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-semibold text-ink-soft">
          <span className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" />
            Pickup
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full bg-blue-600" />
            Drop
          </span>
        </div>
      </div>

      {projection.points.length === 0 ? (
        <p data-testid="rides-ops-map-empty" className="mt-3 text-xs text-ink-soft">
          No server pickup/drop coordinates are available for active rides; no map points are invented.
        </p>
      ) : (
        <div className="mt-3 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <svg
            viewBox="0 0 100 100"
            role="img"
            aria-label="Schematic preview of server pickup and drop coordinates for active rides"
            className="h-56 w-full rounded-lg border border-line bg-[#f8fafc]"
          >
            <defs>
              <pattern id="rides-ops-map-grid" width="10" height="10" patternUnits="userSpaceOnUse">
                <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#e2e8f0" strokeWidth="0.4" />
              </pattern>
            </defs>
            <rect x="0" y="0" width="100" height="100" fill="url(#rides-ops-map-grid)" />
            {projection.points.map((point) => (
              <g
                key={`${point.rideId}-${point.kind}`}
                data-testid={`rides-ops-map-point-${point.rideId}-${point.kind}`}
                data-lat={point.lat}
                data-lng={point.lng}
                transform={`translate(${point.x} ${100 - point.y})`}
              >
                <circle
                  r="2.4"
                  fill={point.kind === 'pickup' ? '#059669' : '#2563eb'}
                  stroke="#ffffff"
                  strokeWidth="0.6"
                />
                <text
                  textAnchor="middle"
                  dy="0.9"
                  fontSize="2.2"
                  fontWeight="800"
                  fill="#ffffff"
                >
                  {point.kind === 'pickup' ? 'P' : 'D'}
                </text>
              </g>
            ))}
          </svg>
          <ul className="max-h-56 space-y-1 overflow-y-auto text-[11px]">
            {projection.points.map((point) => (
              <li
                key={`${point.rideId}-${point.kind}-row`}
                className="rounded-lg border border-line/60 bg-white/70 px-2 py-1.5"
              >
                <span className="font-bold uppercase text-ink-soft">{point.kind}</span>{' '}
                <span className="font-mono">{point.rideId}</span>
                <div className="font-mono text-ink-soft">
                  {point.lat.toFixed(5)}, {point.lng.toFixed(5)}
                </div>
                {point.label ? <div className="truncate text-ink-soft">{point.label}</div> : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {projection.bounds ? (
        <p className="mt-2 text-[10px] text-ink-mute">
          Bounds: lat {projection.bounds.minLat.toFixed(4)}..{projection.bounds.maxLat.toFixed(4)},
          lng {projection.bounds.minLng.toFixed(4)}..{projection.bounds.maxLng.toFixed(4)}. Schematic
          projection only; not a road map or live tracking feed.
        </p>
      ) : null}
    </section>
  );
}
