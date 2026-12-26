import { useEffect, useId, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { cityCoords } from './cityCoordinates';
import { MapLoadingSkeleton } from './MarketplaceSkeletons';
import { googleMapsDirectionsLink, googleMapsSearchLink, mapsProvider } from '../../lib/google-maps';

export type MapCityGroup = {
  city: string;
  items: { _id: string; title: string; location?: { city?: string; area?: string } }[];
  /** Optional exact coordinates when a listing/seller supplies geo data. */
  lat?: number;
  lng?: number;
};

export type MapRoute = { from?: string; to?: string };

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Fits the map to all pin coordinates (or centres India when there are none). */
function fitMap(map: L.Map, points: [number, number][]) {
  if (points.length === 1) {
    map.setView(points[0], 11);
  } else if (points.length > 1) {
    map.fitBounds(L.latLngBounds(points).pad(0.35), { maxZoom: 11 });
  } else {
    map.setView([22.5, 79.5], 5);
  }
}

/**
 * Real OpenStreetMap (Leaflet) area view: OSM raster tiles with accessible
 * city pins (counts + city name). City pins are approximate city centres
 * because listings carry city/area text rather than coordinates. In trip modes
 * a dashed route line and From/To pins show the approximate trip endpoints.
 */
export function MarketplaceMap({
  groups,
  onPickCity,
  route,
  highlightCity,
  heightClass = 'h-[320px] sm:h-[420px]',
}: {
  groups: MapCityGroup[];
  onPickCity: (city: string) => void;
  route?: MapRoute;
  highlightCity?: string | null;
  heightClass?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const pointsRef = useRef<[number, number][]>([]);
  const onPickRef = useRef(onPickCity);
  onPickRef.current = onPickCity;
  const summaryId = useId();
  const [tileStatus, setTileStatus] = useState<'loading' | 'ok' | 'error'>('loading');
  const routeFrom = String(route?.from || '').trim();
  const routeTo = String(route?.to || '').trim();
  const hasRoute = Boolean(routeFrom && routeTo && routeFrom.toLowerCase() !== routeTo.toLowerCase());
  const citySummary = groups.length
    ? groups.map((g) => `${g.city} (${g.items.length} listing${g.items.length === 1 ? '' : 's'})`).join(', ')
    : 'No cities';
  const googleMapsHref =
    mapsProvider() === 'google'
      ? hasRoute
        ? googleMapsDirectionsLink(cityCoords(routeFrom), cityCoords(routeTo))
        : googleMapsSearchLink(highlightCity || groups[0]?.city || 'India')
      : null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;
    const map = L.map(el, {
      center: [22.5, 79.5],
      zoom: 5,
      minZoom: 3,
      maxZoom: 18,
      scrollWheelZoom: false,
      zoomControl: true,
      attributionControl: true,
    });
    const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    });
    let loaded = 0;
    tiles.on('tileload', () => {
      loaded += 1;
      setTileStatus('ok');
    });
    tiles.on('tileerror', () => {
      if (loaded === 0) setTileStatus('error');
    });
    tiles.addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => map.invalidateSize()) : null;
    observer?.observe(el);

    return () => {
      observer?.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const points: [number, number][] = [];

    for (const group of groups) {
      const base = cityCoords(group.city === 'Other' ? 'India' : group.city);
      const lat = typeof group.lat === 'number' ? group.lat : base.lat;
      const lng = typeof group.lng === 'number' ? group.lng : base.lng;
      points.push([lat, lng]);
      const safeCity = escapeHtml(group.city);
      const count = group.items.length;
      const label = `Show ${count} listing${count === 1 ? '' : 's'} in ${group.city}`;
      const icon = L.divIcon({
        className: 'mk-map-pin-wrap',
        html: `<button type="button" class="mk-map-pin" data-city="${safeCity}" data-active="false" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"><span class="mk-map-pin-count" aria-hidden="true">${count}</span><span class="mk-map-pin-city" aria-hidden="true">${safeCity}</span></button>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker([lat, lng], { icon, keyboard: false, riseOnHover: true });
      marker.on('click', () => onPickRef.current(group.city));
      marker.addTo(layer);
    }

    // Trip-mode route: dashed line + From/To endpoint pins (approximate cities).
    if (hasRoute) {
      const fromCoord = cityCoords(routeFrom);
      const toCoord = cityCoords(routeTo);
      points.push([fromCoord.lat, fromCoord.lng], [toCoord.lat, toCoord.lng]);
      L.polyline(
        [
          [fromCoord.lat, fromCoord.lng],
          [toCoord.lat, toCoord.lng],
        ],
        { color: '#0f5e4f', weight: 3, opacity: 0.65, dashArray: '6 8' },
      ).addTo(layer);
      const endpoint = (label: string, coord: { lat: number; lng: number }, kind: 'origin' | 'destination') => {
        const html = `<span class="mk-map-route-pin mk-map-route-${kind}">${escapeHtml(label)}</span>`;
        const icon = L.divIcon({
          className: 'mk-map-route-pin-wrap',
          html,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
        });
        L.marker([coord.lat, coord.lng], { icon, interactive: false, keyboard: false }).addTo(layer);
      };
      endpoint(`From: ${routeFrom}`, fromCoord, 'origin');
      endpoint(`To: ${routeTo}`, toCoord, 'destination');
    }

    pointsRef.current = points;
    fitMap(map, points);
    // Leaflet needs a size recalc when the view toggles in.
    window.setTimeout(() => map.invalidateSize(), 60);
  }, [groups, hasRoute, routeFrom, routeTo]);

  // List → map sync: hovering a result card highlights the matching city pin.
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    root.querySelectorAll<HTMLElement>('.mk-map-pin').forEach((el) => {
      const active = Boolean(highlightCity && el.dataset.city === highlightCity);
      el.dataset.active = active ? 'true' : 'false';
      el.classList.toggle('mk-map-pin-active', active);
    });
  }, [highlightCity, groups]);

  return (
    <div className={`relative overflow-hidden rounded-2xl border border-[#e5dfd3] bg-[#f4f0e7] ${heightClass}`}>
      <div
        ref={containerRef}
        data-testid="marketplace-map"
        role="region"
        aria-label="OpenStreetMap showing marketplace listings by city"
        aria-describedby={summaryId}
        className="z-0 h-full w-full"
      />
      <p id={summaryId} className="sr-only">
        Cities on map: {citySummary}.
        {hasRoute ? ` Route shown from ${routeFrom} to ${routeTo} (approximate city centres).` : ''} Activate a city pin to
        filter listings by city.
      </p>
      <span className="pointer-events-none absolute right-3 top-3 z-[500] rounded-full border border-[#e7e1d6] bg-[#fffdf9]/92 px-2.5 py-1 text-[10px] font-medium text-[#5d6a65] shadow-sm backdrop-blur">
        OpenStreetMap · approximate city centres
      </span>
      {hasRoute && (
        <span
          data-testid="map-route-label"
          className="pointer-events-none absolute bottom-3 right-3 z-[500] inline-flex items-center gap-1.5 rounded-full border border-[#cfe0d9] bg-[#fffdf9]/95 px-3 py-1.5 text-[11px] font-bold text-[#0f5e4f] shadow-sm backdrop-blur"
        >
          {routeFrom} → {routeTo}
        </span>
      )}
      {groups.length > 0 && (
        <button
          type="button"
          onClick={() => mapRef.current && fitMap(mapRef.current, pointsRef.current)}
          aria-label="Fit map to all cities"
          className="mk-tap absolute left-14 top-3 z-[600] rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 shadow-sm hover:bg-white"
        >
          Fit all
        </button>
      )}
      {googleMapsHref && (
        <a
          data-testid="marketplace-google-maps-link"
          href={googleMapsHref}
          target="_blank"
          rel="noreferrer"
          className="mk-tap absolute right-3 top-12 z-[600] rounded-lg border border-[#cfe0d9] bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-[#0f5e4f] shadow-sm hover:bg-white"
        >
          Open in Google Maps
        </a>
      )}
      {tileStatus === 'loading' && <MapLoadingSkeleton />}
      {tileStatus === 'ok' && (
        <span className="pointer-events-none absolute bottom-3 left-3 z-[500] rounded-full bg-white/85 px-2.5 py-1 text-[10px] text-slate-500 shadow-sm backdrop-blur">
          Click a city pin to filter listings · drag to pan
        </span>
      )}
      {tileStatus === 'error' && (
        <span className="pointer-events-none absolute bottom-3 left-3 z-[500] max-w-[240px] rounded-xl bg-white/95 px-2.5 py-1.5 text-[10px] text-slate-600 shadow-sm">
          Map tiles could not load — city pins still work.
        </span>
      )}
    </div>
  );
}
