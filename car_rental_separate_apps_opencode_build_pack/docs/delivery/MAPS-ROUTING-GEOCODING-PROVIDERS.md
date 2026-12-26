# Maps, Routing & Geocoding Providers (Track 8 / Chunk 8.3)

Date: 20 Dec 2026
Status: **Chunk 8.3 code foundations landed (now incl. Google map provider option + keyless Google Maps embed/link frontend integration); NOT DONE - blocked on real provider accounts/keys/token scopes, provider quota/budget approval (`DELIVERY_MAPS_BUDGET_APPROVAL_REF`), real staging/production route matrix + ETA + geocoding accuracy evidence, provider cost-alert/quota monitoring sign-off and legal/attribution terms.**

Scope: live routing (OSRM, Google Routes API v2, Mapbox Directions), live map tile configs (OSM, Mapbox), live geocoding (OSM Nominatim, Google Geocoding, Mapbox Geocoding), conservative production config validation, server-side daily provider call caps/cost guard, and env-only maps readiness reporting. Existing D2 fail-closed road-distance policy (<=40 km exact road distance for dispatch) is unchanged.

---

## 1. What landed

### Live routing (`src/delivery/providers/live-routing.providers.ts`)

- Existing `DELIVERY_ROUTING_PROVIDER` values now resolve live adapters when credentials validate:
  - **`osrm`** (`OsrmRoutingProvider`): `DELIVERY_OSRM_BASE_URL` required; production requires `https:` and non-placeholder URL. Calls `GET {base}/route/v1/driving/{lng},{lat};{lng},{lat}?overview=full&geometries=geojson&steps=false&alternatives=false`, parses `code === 'Ok'`, `routes[0].distance` (m) / `duration` (s), validates GeoJSON `geometry.coordinates` into `polyline` (`{lat,lng}[]`).
  - **`google`** (`GoogleRoutesRoutingProvider`): `DELIVERY_ROUTING_API_KEY` required (non-placeholder). Calls `POST https://routes.googleapis.com/directions/v2:computeRoutes` with `X-Goog-Api-Key` + `X-Goog-FieldMask: routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline`, `travelMode: DRIVE`, `routingPreference: TRAFFIC_UNAWARE`, `METRIC` units; parses `distanceMeters` and `<number>s` duration; decodes encoded polyline (`decodeGoogleEncodedPolyline`) into validated points.
  - **`mapbox`** (`MapboxRoutingProvider`): `DELIVERY_ROUTING_API_KEY` required (non-placeholder). Calls `GET https://api.mapbox.com/directions/v5/mapbox/driving/{lng},{lat};{lng},{lat}?geometries=geojson&overview=full&steps=false&alternatives=false&access_token=...`, parses `code === 'Ok'` + GeoJSON geometry.
- All live adapters validate coordinates before any network call (`BadRequestException`), set `approximate:false`, `source/provider` to the provider name, round distance to 2 decimals, convert seconds to minutes (0 for 0s, otherwise min 1), include `polyline` when geometry is valid, and fail closed with `503 ROUTING_PROVIDER_UNAVAILABLE` on HTTP/network/timeout/malformed response or invalid/missing credentials. Raw keys/tokens are never logged.
- `DELIVERY_ROUTING_TIMEOUT_MS` (default `15000`, clamp `1000-60000`).
- Existing `DeliveryDistanceService`/serviceability/dispatch/map consumers need no contract changes: live results flow through `basis:'provider-road'`, `approximate:false`, and existing `allowApproximate:false` D2 guard still rejects live approximate results/outages with `ROUTING_PROVIDER_UNAVAILABLE`.
- Dev `dev-haversine` remains the non-production default and is always labelled approximate; production selecting `dev` fails closed (`DEV_ADAPTER_DISABLED_IN_PRODUCTION`).

### Live map tiles (`src/delivery/providers/live-map.providers.ts`)

- `DELIVERY_MAP_PROVIDER=osm` -> `OsmMapTileProvider`: requires valid `DELIVERY_MAP_TILE_URL` (HTTPS in production), returns `MapTileConfig { provider:'osm', styleUrl:null, tileUrl, attribution:'© OpenStreetMap contributors', offlinePlaceholder:false, devMode:false }`.
- `DELIVERY_MAP_PROVIDER=mapbox` -> `MapboxMapTileProvider`: requires non-placeholder `DELIVERY_MAPBOX_TOKEN`; returns `styleUrl` from optional validated HTTPS `DELIVERY_MAP_STYLE_URL` or default `https://api.mapbox.com/styles/v1/mapbox/streets-v12?access_token=<token>`, attribution `© Mapbox © OpenStreetMap`, `offlinePlaceholder:false`, `devMode:false`.
- `MapTileConfig` adds optional `tileUrl?: string` for raster tile templates (additive interface only; no API route/DTO change).
- Invalid/placeholder/insecure production config fails closed in provider resolution (`UNSUPPORTED_PROVIDER`/placeholder/invalid/HTTPS reasons -> `UnavailableMapTileProvider`); dev `dev-map` remains non-production only.

### Live geocoding (`src/delivery/providers/live-geocoding.providers.ts`, `dev-geocoding.provider.ts`)

- New `GeocodingProvider` bundle entry (`DELIVERY_GEOCODING_PROVIDER`; tokens `DELIVERY_GEOCODING_PROVIDER` value `geocoding`; `DeliveryProvidersService.geocoding`; provider status count now **7**):
  - **`osm`** (`OsmNominatimGeocodingProvider`): requires `DELIVERY_GEOCODING_BASE_URL` (HTTPS in production); `GET {base}/search?format=jsonv2&q=...&countrycodes=in&limit=N&addressdetails=0` with descriptive `User-Agent`; validates array rows, coordinates/label, `confidence` from `importance`.
  - **`google`** (`GoogleGeocodingProvider`): requires non-placeholder `DELIVERY_ROUTING_API_KEY`; `GET https://maps.googleapis.com/maps/api/geocode/json?address=...&key=...&region=in&components=country:IN`; handles `OK`, `ZERO_RESULTS -> []`, other statuses fail closed (`GOOGLE_GEOCODING_<STATUS>`); maps `geometry.location` + `formatted_address`, rooftop confidence `0.95`.
  - **`mapbox`** (`MapboxGeocodingProvider`): requires non-placeholder `DELIVERY_ROUTING_API_KEY`; `GET https://api.mapbox.com/geocoding/v5/mapbox.places/{query}.json?access_token=...&country=in&limit=N&autocomplete=false&types=address,poi,place` (+ optional validated `proximity=lng,lat`); maps `features[].center` + `place_name`, `confidence` from `relevance`.
  - Result contract: `GeocodeResult { provider, live, devMode, results: [{ lat, lng, label, confidence?, source, approximate }] }`. Query must be 2-200 chars; limit clamps 1-10; malformed provider responses/HTTP/network/timeouts fail closed `503 GEOCODING_PROVIDER_UNAVAILABLE`; keys/tokens never logged.
  - **Dev fixture** `DevGeocodingProvider` (`dev-geocoding`, non-production only): 6-digit Indian PIN resolves local pincode centroid with `approximate:true` + `source:'dev-pincode-centroid'`; free text returns empty results; production `dev` fails closed.
- Existing address validation (`DeliveryAddressService`) still uses static PIN centroids + explicit map pins; geocoding results are not silently substituted for validated address pins. Callers can use the adapter for autocomplete/lookup and preserve explicit result labels/sources.

### Daily call caps + cost guard (`src/delivery/providers/provider-budget.rules.ts`)

- `DELIVERY_ROUTING_DAILY_CALL_BUDGET` / `DELIVERY_GEOCODING_DAILY_CALL_BUDGET` (positive integer per UTC day; `0`/unset = no in-process cap; max 10,000,000). Live routing/geocoding adapters consume one call per attempted request and fail closed before sending when the cap is exhausted: `503 PROVIDER_QUOTA_EXCEEDED { provider, reason:'DAILY_CALL_BUDGET_EXCEEDED', used, limit, day }`.
- Pure `ProviderDailyBudget` (UTC day rollover, snapshot), `parseDailyCallBudget`, and `evaluateProviderBudgetAlert` (warning >=80%, critical >=100%) support dashboards/runbooks. Counters are process-local and reset on restart; provider-side quotas and multi-instance persistent/Redis budgets remain external hardening.
- Map tile budget is client-side (style/tile requests happen in the browser), so no server call cap is consumed for maps; provider account quota approval still covers it.

### Readiness script (`src/delivery/providers/maps-readiness.rules.ts`, `scripts/check-delivery-maps-readiness.js`)

- `npm run verify:delivery-maps` (`node scripts/check-delivery-maps-readiness.js [--json] [--require-live]`) checks: `delivery_enabled`; `routing_provider`, `map_provider`, `geocoding_provider` (live+ready required in production); `maps_budget_approval` (`DELIVERY_MAPS_BUDGET_APPROVAL_REF` non-placeholder); `routing_daily_budget` and `geocoding_daily_budget` (positive caps). Reports `externalEvidence { mapsBudgetApproval, routingBudgetCap, geocodingBudgetCap }`, `blockers`, `warnings`, `liveReady`.
- Non-production exits 0 with `ok:true, liveReady:false` warnings when dev/unconfigured; production exits 1 until all required checks pass; `--require-live` enforces non-production too. Never calls providers or fabricates quota/route evidence/approval.

## 2. Environment additions

Added to `.env.example` / `docs/delivery/ENV-CHECKLIST.md`:

| Env var | Meaning |
|---|---|
| `DELIVERY_GEOCODING_PROVIDER` | `dev` (default, non-production fixture) or live `osm`/`google`/`mapbox` |
| `DELIVERY_GEOCODING_BASE_URL` | OSM/Nominatim base URL for live `osm` geocoding (HTTPS required in production) |
| `DELIVERY_MAP_STYLE_URL` | Optional Mapbox style URL override (HTTPS required in production) |
| `DELIVERY_ROUTING_TIMEOUT_MS` | Shared timeout for live routing/geocoding HTTP calls (default `15000`, clamp 1000-60000) |
| `DELIVERY_ROUTING_DAILY_CALL_BUDGET` | Server-side routing calls per UTC day before fail-closed `PROVIDER_QUOTA_EXCEEDED` (0/unset = no in-process cap; production readiness requires positive) |
| `DELIVERY_GEOCODING_DAILY_CALL_BUDGET` | Server-side geocoding calls per UTC day cap (0/unset = no in-process cap; production readiness requires positive) |
| `DELIVERY_MAPS_BUDGET_APPROVAL_REF` | Owner-supplied maps/routing/geocoding quota/budget approval reference checked by `verify:delivery-maps` (never fabricated) |

Existing vars reused: `DELIVERY_ROUTING_PROVIDER`, `DELIVERY_OSRM_BASE_URL`, `DELIVERY_ROUTING_API_KEY`, `DELIVERY_MAP_PROVIDER`, `DELIVERY_MAP_TILE_URL`, `DELIVERY_MAPBOX_TOKEN`.

## 3. Verification evidence (20 Dec 2026)

- New targeted spec `src/delivery/providers/delivery-live-geo.spec.ts`: **1 suite / 11 tests passed** covering routing/map/geocoding config validation + prod fail-closed, OSRM route + `DeliveryDistanceService` exact (`provider-road`, `allowApproximate:false`), Google Routes v2 encoded polyline decode + strict errors/timeout/malformed, Mapbox route + daily cap, OSM/Google/Mapbox geocoding + proximity/zero results/errors/dev PIN fixture, budget rollover/alerts, readiness non-prod/prod.
- Targeted `delivery-live-geo.spec.ts` + `delivery-providers.spec.ts` + `delivery-address.spec.ts` + `delivery-map.spec.ts`: **4 suites / 49 tests passed**.
- Full delivery Jest: `npx jest --runInBand delivery` **57 suites / 580 tests passed** (was 56 / 569).
- Backend `npm run build` / `npx tsc --noEmit`: exit 0; ESLint `--quiet` on all changed TS files: 0 errors.
- OpenAPI `npm run openapi:delivery:check`: unchanged **123 routes / 107 paths / 150 schemas**, lint 84 required routes OK, frontend types regenerated (no DTO/route changes).
- Migration `node scripts/delivery-migrations.js plan` / `rollback-check`: unchanged **39 collections / 114 indexes / 153 ops**, rollback OK.
- `verify:delivery-maps` non-production: exit 0 with `ok:true, liveReady:false` warnings (dev providers, missing budget approval/caps); `NODE_ENV=production`: exit 1 with honest blockers. No real provider network calls were made; fetch is injected in tests only.
- Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green** (12/12 static checks); backend ESLint 0 errors / 9614 warnings, frontend ESLint 0 errors / 2482 warnings (final counts in `docs/QUALITY-GATE.md`).
- No frontend source/UI changes in this chunk; existing frontend baselines remain `tsc --noEmit` exit 0, Vitest **49 files / 226 tests**, delivery Playwright **24/24 across 11 specs**.

## 4. External blockers / go-live checklist (Track 8.3 closure)

These cannot be completed by code alone; **do not mark 8.3 DONE or claim live road-distance/ETA/geocoding accuracy until all are evidenced**:

- [ ] Provider account(s) + billing/quota plan: OSRM hosting/upgrade (self-hosted or managed) or Google Maps Platform / Mapbox project with required API scopes and billing limits; tokens/keys provisioned in deployment secret store.
- [ ] Record maps/routing/geocoding budget/quota approval in `DELIVERY_MAPS_BUDGET_APPROVAL_REF` and set positive `DELIVERY_ROUTING_DAILY_CALL_BUDGET` / `DELIVERY_GEOCODING_DAILY_CALL_BUDGET` plus provider-side quota alarms/cost alerts reviewed by Finance/Ops.
- [ ] Real staging/provider route matrix + ETA evidence: multiple Bengaluru origin/destination pairs, <=40 km and >40 km boundary behavior, timeout/outage fail-closed (`ROUTING_UNAVAILABLE`), duplicate/retry behavior, and comparison against reference provider results (IDs/evidence file under `backups/`).
- [ ] Real geocoding accuracy/coverage evidence for Bengaluru pilot addresses (PIN/city/locality/landmark queries), ambiguous results handling, provider attribution/terms compliance, and no silent substitution for explicit customer map pins.
- [ ] Multi-instance/distributed daily budget + provider cost-alert monitoring sign-off (current caps are in-process per API pod); provider status-page/on-call runbook drill.
- [ ] Ops/owner sign-off on fallback policy (D2 fail-closed dispatch; approximate only where labelled) and budget approval; legal/provider ToS/attribution review remains part of Track 8.6.

---

## 7. Google Maps local integration (20 Dec 2026) — no live Google key claimed

- Backend `MapTileProvider` option `DELIVERY_MAP_PROVIDER=google` (`GoogleMapEmbedProvider`): validates a non-placeholder
  `DELIVERY_ROUTING_API_KEY`/`GOOGLE_MAPS_API_KEY` (required in production readiness, fails closed when missing); returns
  attribution `Google Maps` with no server tile URL since rendering is client-side. `delivery-provider-config.ts` now lists
  `google` in supported live map providers; `validateLiveMapConfig('google', ...)` checks credentials.
- Frontend `src/features/public/lib/google-maps.ts` (keyless, no API key bundled): builds Google Maps Embed directions /
  place URLs (`https://maps.google.com/maps?output=embed...`), Google Maps directions/search deep links, and `mapsProvider()`
  (`VITE_MAPS_PROVIDER=google` default; `osm`/`leaflet` falls back to the prior SVG/Leaflet presentation).
- `DeliveryTrackingMap.tsx`: when `mapsProvider()==='google'` and verified pickup/drop or rider geo exists, renders a
  keyless Google Maps embed iframe (`data-testid="google-map-embed"`) plus "Open in Google Maps" link
  (`data-testid="google-maps-link"`), keeping the server route polyline/SVG as fallback and keeping approximate-route
  labels explicit. `MarketplaceMap.tsx` keeps Leaflet/OSM map interaction and adds an "Open in Google Maps" link
  (`data-testid="marketplace-google-maps-link"`) for the highlighted city or route.
- `index.html` CSP `frame-src` adds `https://maps.google.com` and `https://www.google.com` for the embed iframe.
- Tests: `car-rental-frontend/src/features/public/lib/google-maps.test.ts` **3 tests**; backend
  `src/delivery/providers/google-map-provider.spec.ts` **2 tests** (key validation, production resolution/fail-closed);
  `e2e/ui-delivery-tracking-fallback.spec.ts` asserts the rendered Google embed iframe `src` and directions link in a
  real browser (3/3 passed). The browser assertion verifies rendered URLs only — it does not verify live Google tile
  loading, network availability, quota or terms compliance. No live Google API key/network call is used in tests.

Still blocked: real Google Maps Platform billing/API key (Routes/Geocoding JS embed), quota/budget approval, staging/production
route matrix + ETA + geocoding accuracy evidence, provider cost alerts and legal attribution terms.
