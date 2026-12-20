# Unified Marketplace Search Contract (Chunk 1.2)

Date: 19 Dec 2026
Status: **Track 1 / Chunk 1.2 complete - canonical URL contract extended to 5 modes + 5th "Local delivery <=40 km" shell verified**
Source of truth: `car-rental-frontend/src/features/public/lib/search-state.ts`
Tests: `car-rental-frontend/src/features/public/lib/search-state.test.ts` (14 tests), `car-rental-backend/src/marketplace/saved-searches/marketplace-saved-searches.spec.ts` (6 tests)

---

## 1. Modes

`mode` is the first canonical URL param and persists through parse/normalize/merge/serialize:

`vehicle | place | oneway | roundtrip | delivery`

`delivery` is the 5th mode (Local delivery <=40 km). The 4 existing modes keep their exact existing URL/filter behaviour (no regressions).

## 2. Canonical state + URL keys

Existing keys remain unchanged. New delivery keys appended to `SEARCH_URL_KEYS`:

| URL key | Type / rule | Meaning |
|---|---|---|
| `mode=delivery` | enum | Enters local delivery search shell |
| `lat`, `lng` | numbers; both required together; lat -90..90, lng -180..180 | Search geo origin |
| `radiusKm` | number 1..40 (D2 cap) | Hyperlocal search radius |
| `weightKg` | number 0.01..2000 | Parcel weight |
| `volumeCbm` | number 0.001..100 | Parcel volume |
| `pickupPincode` | 6-digit India PIN starting 1-9 | Pickup PIN |
| `dropPincode` | 6-digit India PIN starting 1-9 | Drop PIN |
| `itemType` | `documents | small_parcel | medium_parcel | large_parcel | food_safe | fragile | cold_chain | other` | Parcel category |
| `sameDay` | `1` when true (internal `flags.sameDay`) | Same-day slot preference |
| `loadingHelp` | `1` when true (internal `flags.loadingHelp`) | Loading/helper needed |
| `declaredValue` | number 0..1000000 (INR) | Declared parcel value (D8 disclosure in quote flow) |

Validation is fail-closed: malformed/out-of-range values are dropped on parse (never coerced into a wider search). `lat` without `lng` (or vice-versa) drops both. Unknown mode falls back to `vehicle`.

## 3. Filter mapping (`searchStateToFilters`)

- Non-delivery modes: unchanged objects (same keys/values as before; no delivery fields leak).
- `mode=delivery` maps to a dedicated contract, never vehicle-trip keys:

```json
{
  "mode": "delivery",
  "pickupPincode": "560001",
  "dropPincode": "560034",
  "radiusKm": 10,
  "lat": 12.9716,
  "lng": 77.5946,
  "weightKg": 2,
  "volumeCbm": 0.05,
  "itemType": "small_parcel",
  "sameDay": "1",
  "loadingHelp": "1",
  "declaredValue": 2500
}
```

`origin`, `destination`, `passengers`, `oneWay`, `city`, `area` stay `undefined` in delivery mode.

## 4. UI shell (5th tab)

`MarketplacePage.tsx`:
- `SegmentedControl` gains `{ value: 'delivery', label: 'Local delivery ≤40 km', icon: Truck }`.
- In delivery mode: vehicle listing/facets/rides fetches are skipped (never show vehicle listings as delivery results), quick filters + vehicle filter drawer buttons are hidden, and the menu panel renders `DeliverySearchPanel`.
- `DeliverySearchPanel.tsx` (new component, under `components/marketplace/`): pickup/drop PIN fields, radius chips (5/10/20/40 km), parcel weight chips (0.5/1/2/5/10 kg), parcel type chips (8 categories), Same-day/Loading help toggles, active-criteria summary.
- **Honest shell:** amber notice clearly states booking/serviceability/rider matching/live tracking arrive in Track 2 and that no delivery results/live riders are shown yet.
- `MarketplacePage.tsx` stays at the quality-gate grandfathered limit (2,357 raw lines) - new UI lives in `DeliverySearchPanel.tsx`; future page additions must extract existing blocks rather than grow it.

## 5. Saved searches / alerts round-trip

- Backend `marketplace-saved-searches.service.ts` `FILTER_KEYS` now includes `mode, lat, lng, radiusKm, weightKg, volumeCbm, pickupPincode, dropPincode, itemType, sameDay, loadingHelp, declaredValue` (appended after existing keys so existing saved-search queries are unchanged).
- Sanitizer keeps these values; generated `query` preserves delivery params; name derivation returns e.g. `Local delivery 560001 → 560034 ≤10 km 2 kg small parcel`.
- `notifyForLiveListing` skips `filters.mode === 'delivery'` so **no vehicle-listing alerts fire for delivery searches** until Track 2 delivery supply + alerts exist.
- Portal saved-search page (`PortalSavedSearchesPage.tsx`) shows delivery filter chips and falls back to delivery params when no stored query exists; "View results" navigates to `/marketplace?mode=delivery&...`, which rehydrates the shell.

## 6. Verification commands / evidence

```powershell
cd car-rental-frontend
npx vitest run src/features/public/lib/search-state.test.ts   # 14 tests passed
npm test                                                       # 31 files, 142 tests passed
npx tsc --noEmit                                               # exit 0
npm run build                                                  # vite build OK
cd ../car-rental-backend
npx jest --runInBand saved-searches                            # 6 tests passed
cd ..
node scripts/quality-gate.mjs static --no-report               # 3/3 gates green
```

New tests:
- Full 5-mode URL round-trip incl. `mode=delivery` + all delivery fields, mode persistence through normalize/serialize/re-parse, filter mapping, no vehicle-key leaks.
- Rejection of malformed values (`radiusKm=41`, `012345` PIN, `spaceship` item type, `lat=95`, negative values, `sameDay=0`) and boundary acceptance (`radiusKm=40`, `lat=-90`, `lng=180`).
- Saved-search persistence/query/derived name for delivery filters + no delivery alerts on vehicle listings.

## 7. Chunk 1.3 - Geo radius chip + "Near me"

Files:
- `car-rental-frontend/src/features/public/lib/geo-radius.ts` + `.test.ts` (3 tests): pure radius/chip label/PIN/error-message helpers
- `car-rental-frontend/src/features/public/components/marketplace/GeoRadiusBar.tsx`: `Near me` button, manual PIN input, removable `PIN · +N km` chip (`data-testid="geo-radius-chip"`), radius preset chips (5/10/20/40 km), accessible status/alert feedback
- `car-rental-frontend/src/features/public/api/publicApi.ts`: `marketplaceNearbyPincodes({ lat, lng, radiusKm, limit, strategy })` -> `GET /public/marketplace/geo/pincodes/near`
- `car-rental-frontend/src/features/public/pages/MarketplacePage.tsx`: renders `GeoRadiusBar` for `vehicle`, `place` and `delivery` modes (kept at 2,351 raw lines, under the 2,357 guard)
- Backend `MarketplaceCatalogQueryDto` accepts `lat`, `lng`, `radiusKm` (1..40); `MarketplaceCatalogService.buildPublicFilter` adds `{ geo: { $geoWithin: { $centerSphere: [[lng, lat], radiusKm / 6378.1] } } }` using the Chunk 1.1 2dsphere index; non-delivery filters now forward `lat/lng/radiusKm` too (`searchStateToFilters`)

Behaviour:
- **Near me (granted):** `navigator.geolocation.getCurrentPosition` (8s timeout, cached 60s, low accuracy) -> `marketplaceNearbyPincodes` (`strategy=geo`, limit 1) -> sets URL `lat/lng/radiusKm=10` + resolved nearest `pincode` (vehicle/place) or `pickupPincode` (delivery). Chip shows `560001 · +10 km`.
- **Radius change (vehicle/place):** radius preset chips update URL `radiusKm` and re-query lifecycle API; delivery radius stays in `DeliverySearchPanel`.
- **Remove chip:** clears `pincode`/`pickupPincode`, `lat`, `lng`, `radiusKm` from URL + API.
- **Denied / unavailable / timeout / unsupported:** role="alert" with explicit message, manual PIN input receives focus; entering a valid 6-digit PIN updates URL/API without geo coordinates. Invalid PINs announce an error and do not corrupt URL state. No fake location is ever used.
- **Delivery mode:** Near me populates `pickupPincode` + geo/radius; vehicle listing API is never called in `mode=delivery` (no fake delivery results).
- **Backend geo filter:** listings without a `geo` point are excluded (never faked into the circle); half coordinates / invalid coordinates / radius >40 km fail closed (400); existing non-geo searches unchanged.

Verification evidence (19 Dec 2026):
- `npx vitest run search-state.test.ts geo-radius.test.ts`: 17 tests passed; full frontend `npm test`: 32 files / 145 tests passed.
- `npx jest --runInBand marketplace-geo-filter`: 4 tests passed.
- `npx jest --runInBand marketplace`: 27 suites / 213 tests passed.
- `npm run build` (backend + frontend): exit 0.
- MongoDB probe (temp DB dropped): `$geoWithin/$centerSphere` matched only the in-radius listing, excluded out-of-radius and no-geo listings, explain referenced `ix_marketplace_listings_geo_2dsphere`.
- Playwright `e2e/ui-marketplace-geo-radius.spec.ts` (desktop-chrome, route-mocked API + mocked geolocation): **3 passed** — Near me success/chip/radius/remove URL+API, permission denial -> manual fallback + invalid PIN rejection, delivery tab Near me -> pickupPincode + no listing API calls.
- `node scripts/quality-gate.mjs static`: 3/3 gates green.

## 8. Follow-ups (later chunks)

- Chunk 1.4: schema-driven dynamic filters, additional server search fields when delivery serviceability lands in Track 2.
- Chunk 1.9: road-ETA ranking + caching + p95 benchmark (straight-line `$centerSphere` radius is the interim filter; nearest sorting/road ETA comes there).
- Chunk 5.x: delivery saved-search alerts against rider/delivery supply (replace the skip in `notifyForLiveListing`).
