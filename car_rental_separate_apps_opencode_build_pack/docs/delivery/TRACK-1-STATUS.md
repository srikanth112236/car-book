# Delivery & Rider Platform - Track 1 Status (Search upgrades)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16, Track 1

| Chunk | Deliverable | Status | Evidence |
|---|---|---|---|
| 1.1 | Geo data foundation: PIN centroids for all 19,586 PINs + 2dsphere/H3 indexes + listing lat/lng/geo | **DONE** | `docs/delivery/GEO-DATA.md` |
| 1.2 | Unified search contract + 5th "Local delivery" tab + URL round-trip | **DONE** | `docs/delivery/SEARCH-CONTRACT.md` |
| 1.3 | Pincode/radius chips + "Near me" geolocation permission flow | **DONE** | `docs/delivery/SEARCH-CONTRACT.md` §7 |
| 1.4 | Schema-driven dynamic filters per asset class | **DONE** | `docs/delivery/FILTER-SCHEMA.md` |
| 1.5 | All-in price histogram + unit switching + GST/bata toggle | **DONE** | `docs/delivery/PRICE-ESTIMATE.md` |
| 1.6 | Timestamp-aware picker + booking buffer gap | **DONE** | `docs/delivery/TIMESTAMP-BUFFER.md` |
| 1.7 | Trust/readiness chips + trust facets | **DONE** | `docs/delivery/TRUST-READINESS.md` |
| 1.8 | Suggestions intelligence (typos/synonyms/aliases) | **DONE** | `docs/delivery/SUGGESTIONS-INTELLIGENCE.md` |
| 1.9 | Geo/road-ETA ranking + caching + p95 benchmark | **DONE** | `docs/delivery/GEO-ETA-RANKING.md` |

---

## Chunk 1.1 summary

Built:
- Centroid dataset for all 19,586 catalog PINs (3.49 MB JSON): 19,192 post-office (`post-office`, 1 km), 32 GeoNames, 351 district, 7 city, 4 prefix, 0 state fallbacks; 98.15% exact/GeoNames coverage; every row has lat/lng, accuracyKm, precision, source, h3r8, h3r9.
- Data sources documented with licenses: IndiaPIN / India Post directory (MIT) + GeoNames (CC BY 4.0); raw inputs not committed; generator script committed.
- Public geo API: `GET /api/v1/public/marketplace/geo/pincodes/near?lat&lng&radiusKm&limit&strategy=geo|h3`, `GET .../pincodes/:pincode`, `GET .../pincodes/meta`.
- `pincodecentroids` schema + migration manifest indexes (2dsphere `geo`, `h3r9`, `h3r8`) + seed script.
- Listing schema geo fields (`lat`, `lng`, `geo`, `h3r8`, `h3r9`, `geoSource`, `geoPrecision`, `geoAccuracyKm`) + listing geo indexes + `ListingLocationDto.pincode` + create/update derivation + idempotent backfill script.
- `h3-js` dependency added to backend (Apache-2.0).

Verification:
- `npx jest --runInBand delivery`: 5 suites / 51 tests passed.
- `npx jest --runInBand marketplace`: 26 suites / 207 tests passed.
- `npm run build`: exit 0.
- Migration plan/up/seed/verify on local MongoDB 8.3.4 (temp DB dropped afterwards): 26 collections / 66 indexes / 92 ops; 19,586 docs; 560001 first near Bengaluru; 110001 first at its centroid; explain used `ix_pincodecentroids_geo_2dsphere`, `ix_pincodecentroids_h3r9`, `ix_marketplacelistings_geo_2dsphere`, `ix_marketplacelistings_h3r9`.
- Backfill probe: dry-run -> apply -> second apply idempotent (updated 0 / alreadyCurrent 1).

Open carry-forward items unchanged: D8 legal/insurance, D3 contractor terms, D7 COD remittance owner, D10 final pilot city, Track 8 live provider keys.

## Chunk 1.2 summary

Built:
- `search-state.ts`: `mode=delivery` + `lat`, `lng`, `radiusKm` (1..40), `weightKg`, `volumeCbm`, `pickupPincode`, `dropPincode`, `itemType`, `sameDay`, `loadingHelp`, `declaredValue` with parse/normalize/serialize/merge/apply/filter mapping/count; fail-closed validation; delivery filter shape never leaks vehicle-trip keys; old 4 modes unchanged.
- `MarketplacePage.tsx`: 5th tab "Local delivery ≤40 km" (Truck icon); delivery mode skips vehicle listing/facets/rides and hides vehicle quick filters/filter drawers; new `DeliverySearchPanel.tsx` shell (pickup/drop PIN, radius chips 5/10/20/40, weight chips, parcel type chips, same-day/loading-help toggles, active summary, honest "not live yet" notice). Page kept at quality-gate baseline 2,357 lines by moving UI into the new component.
- `PortalSavedSearchesPage.tsx`: delivery filter chips + fallback result link.
- Backend saved-search service: new delivery `FILTER_KEYS` (appended), readable delivery name, delivery searches skipped by vehicle listing alert engine until Track 2.

Verification:
- `npx vitest run src/features/public/lib/search-state.test.ts`: 14 passed.
- `npm test` (frontend): 31 files / 142 tests passed (was 140 -> +2 delivery contract tests).
- `npx tsc --noEmit`: exit 0.
- `npm run build`: vite build OK.
- `npx jest --runInBand saved-searches`: 6 tests passed (+2 new delivery tests).
- `node scripts/quality-gate.mjs static`: 3/3 gates green (file-size guard passes at 2,357 lines).

## Chunk 1.3 summary

Built:
- `GeoRadiusBar.tsx` + `lib/geo-radius.ts`: Near me (geolocation -> `GET /public/marketplace/geo/pincodes/near`), removable `PIN · +10 km` chip, radius presets 5/10/20/40 km, manual PIN fallback input, accessible alert/status messages.
- Backend list API geo radius: `lat`/`lng`/`radiusKm` DTO fields + `$geoWithin/$centerSphere` on 2dsphere-indexed listing `geo`; fail-closed validation; half/invalid coords and >40 km rejected; listings without geo excluded.
- Delivery mode: Near me populates `pickupPincode` + geo/radius; no vehicle listing API calls in delivery mode.
- `e2e/ui-marketplace-geo-radius.spec.ts`: 3 Playwright tests (mocked API + geolocation).

Verification:
- Backend `jest marketplace-geo-filter`: 4 passed; `jest marketplace`: 27 suites / 213 tests passed; backend build exit 0.
- Frontend `vitest`: 32 files / 145 tests passed; `tsc --noEmit` exit 0; build OK.
- Playwright desktop-chrome: 3 passed.
- MongoDB `$centerSphere` probe on 2dsphere index: in-radius matched, out-of-radius/no-geo excluded, explain uses `ix_marketplace_listings_geo_2dsphere`.
- Static quality gate: 3/3 green (MarketplacePage 2,351 lines <= 2,357 guard).

## Chunk 1.4 summary

Built:
- Backend `asset-class-filters.ts`: schema definitions for all 10 classes (labels/types/options/min-max/units), strict `specs=key:value,...` parser/validator (`400` on unknown/wrong-class/out-of-range/dup/malformed), Mongo clause builder wired into `buildPublicFilter` (listings, facets, saved-search matching). Legacy `seats/fuel/transmission` params kept.
- Added optional spec fields `car.ac`, `bus.permit`, `truck.bodyLengthFt`, `jcb.shiftHours` (backend + frontend mirrors) so filters map to real listing data.
- `/public/marketplace/asset-specs` now returns per-class `filters` alongside `fields`.
- Frontend `asset-filters.ts` mirror (validate/normalize/serialize/parse/chips) + `SpecFilterPanel.tsx` (desktop drawer + mobile sheet): number inputs with inline validation, enum/boolean chips, text fields; hint without asset class; class switch strips incompatible filters; active chips + Reset work; facets/list APIs include `specs`.
- `MarketplacePage.tsx` kept at 2,356 raw lines (<=2,357 guard).

Verification:
- Backend: `jest marketplace` 28 suites / 220 tests passed; build exit 0.
- Frontend: `npm test` 33 files / 151 tests passed; `tsc --noEmit` exit 0.
- Playwright `e2e/ui-marketplace-spec-filters.spec.ts` (desktop-chrome mocked API): 3 passed (all 10 classes, car/truck URL+API+chips+switch cleanup, JCB/bus/trailer/equipment validation & params).
- Static quality gate: 3/3 green.

## Chunk 1.5 summary

Built:
- Backend `marketplace-price-estimate.ts`: transparent itemised all-in estimator (base + fuel% + driver bata/day when with-driver + GST on subtotal), 5 units with offered-rate-or-derived base, env-configurable policy (`MARKETPLACE_GST_PCT`, `MARKETPLACE_FUEL_ESTIMATE_PCT`, `MARKETPLACE_DRIVER_BATA_PER_DAY`), aligned bounds + 6-band histogram, assumptions strings.
- Backend catalog integration: `priceUnit`/`allIn` query params (validated); every projected listing now carries `priceEstimate` (no hidden charges); facets returns unit/all-in bounds/bands + `priceBasis` meta; custom basis list filtering/sorting/count/doesListingMatch use the same estimate; default day/base path preserves legacy queries/tests.
- Frontend: `lib/price-estimate.ts`, `search-state` `priceUnit` + flags `allIn` (URL round-trip, filters, active count), `PriceFilterPanel` (unit chips `/hr /day /wk /mo /trip`, `Include GST + Fuel/Driver Bata` toggle, assumptions note, histogram + range slider with unit suffix, Apply price), wired into desktop drawer + mobile sheet; saved searches/portal chips include priceUnit/allIn.

Verification:
- Backend `jest marketplace-price-estimate`: 9 passed; `jest marketplace`: 29 suites / 229 tests passed; build exit 0.
- Frontend `npm test`: 34 files / 155 tests passed; `tsc --noEmit` exit 0.
- Playwright `ui-marketplace-price-allin.spec.ts`: 2 passed (unit/toggle URL+API+bounds; applied range in all-in basis + chip removal).
- Static quality gate: 3/3 green (MarketplacePage 2,307 lines <= 2,357 guard).

## Chunk 1.6 summary

Built:
- Backend `listing-availability.ts`: `MARKETPLACE_BOOKING_BUFFER_MINUTES` policy (default 60, 0-240) + buffer-expanded busy interval check in `isRangeAvailable`; applied in catalog `list`/`quote`, booking `assertAvailable`, listings `availability`; catalog returns `bookingBufferMinutes`; timestamp window validation (`to must be after from`) + malformed date rejection.
- Frontend `booking-window.ts`: combines dates+times into IST (`+05:30`) timestamps, legacy date-only preserved, invalid non-increasing windows omitted from API filters with accessible error; `TimestampRangePicker.tsx` (CalendarPopover + Pickup/Return time inputs + buffer note + error) wired into desktop drawer, mobile sheet and trip search shell; `toTime` URL state + chips.
- `.env.example`: added `MARKETPLACE_BOOKING_BUFFER_MINUTES=60`.

Verification:
- Backend `jest booking-buffer`: 8 passed; `jest marketplace`: 30 suites / 237 tests passed; build exit 0.
- Frontend `npm test`: 35 files / 160 tests passed; `tsc --noEmit` exit 0.
- Playwright `ui-marketplace-timestamp-buffer.spec.ts`: 2 passed (URL/IST API timestamps + validation + buffer note; buffered slot exclusion/recovery).
- Static quality gate: 3/3 green.

Next: **Chunk 1.7** - trust/readiness chips (`RC/Insurance Verified`, `Zero Deposit`, `Free Cancellation`, `Live GPS Tracked`, `Instant Book`) + trust facets; backend facet/source mapping; tests.

## Chunk 1.7 summary

Built:
- Backend `marketplace-trust-readiness.ts`: honest source mapping for five readiness flags (`rc_insurance_verified`, `zero_deposit`, `free_cancellation`, `live_gps_tracked`, `instant_book`) + `readiness` and mapped `trustFlags` on public projections; strict query parsing.
- Catalog integration: `rcVerified`/`zeroDeposit`/`freeCancellation`/`liveGps` filters with explicit Mongo clauses (expiry-aware documents, zero deposit, telematics/flag GPS, cancellation-policy seller eligibility); DTO validation; `/facets` returns `trust` counts ignoring trust filters themselves; saved-search keys updated.
- Frontend: `lib/trust-readiness.ts`, `TrustReadinessPanel.tsx` (5 chips + live counts + source hints + honesty note) in desktop drawer/mobile sheet; URL flags `rcVerified`/`zeroDeposit`/`freeCancellation`/`liveGps` in search-state with round-trip/filter/count/remove; friendly labels on listing cards (up to 5 chips) and detail page; active chips removable; shareable URLs reopen drawer.
- MarketplacePage kept at 2,307 lines (≤2,357 guard).

Verification:
- Backend `jest marketplace-trust-readiness`: 7 passed; `jest marketplace`: 31 suites / 244 tests passed; build exit 0.
- Frontend `npm test`: 36 files / 163 tests passed; `tsc --noEmit` exit 0.
- Playwright `ui-marketplace-trust-readiness.spec.ts`: 2 passed (counts/labels/card chips + stacked filters URL/API/results/removal; shareable trust URL pre-selection).
- Static quality gate: 3/3 green.

Next: **Chunk 1.8** - suggestions intelligence (typos/synonyms/aliases); tests.

## Chunk 1.8 summary

Built:
- Backend `suggestion-matching.ts`: normalised text matching, OSA Damerau-Levenshtein single-edit typo tolerance (transposition-aware), token-level fuzzy fallback for multi-word names, multi-field vehicle matching.
- Backend `suggestion-intelligence.ts`: `resolveAliasIntent` with city-JSON aliases + curated Hindi/regional-script aliases + common synonyms; `didYouMean`; category synonyms.
- `location-catalog.ts`: ranked alias/typo/regional city matches, fuzzy locality/outskirt matches, match metadata (`score`, `matchType`, `matchedAlias`).
- `pincode-catalog.ts`: alias-expanded text search over 19,586 PINs, lazy prefix/suffix fuzzy index for post-office/district typos, weighted direct-vs-alias scoring, `matchNote`/`score`/`matchType`, bounded in-process cache.
- `marketplace-catalog.service.ts` suggest: alias-expanded live city/area + vehicle regex, bounded vehicle typo fallback, ranked categories, unified `ranked` top-15 list, `didYouMean`; legacy short-query shape preserved.
- Frontend `location-suggestions.ts`: alias/typo/post-office hints in grouped suggestions; canonical values written to URL.
- Playwright `e2e/ui-marketplace-suggestions-intelligence.spec.ts`: 2 tests (typo/alias/Hindi city suggestions; category/local-area/post-office/PIN grouping).

Verification:
- Backend `jest suggestion-intelligence`: 10 passed (p95 **44.16 ms**, max 130.29 ms vs <200 ms target); `jest marketplace`: 32 suites / 254 tests passed; build exit 0.
- Frontend `npm test`: 36 files / 164 tests passed; `tsc --noEmit` exit 0.
- Playwright `ui-marketplace-suggestions-intelligence.spec.ts`: 2 passed.
- Static quality gate: 3/3 green (MarketplacePage 2,307 lines ≤ 2,357).

Next: **Chunk 1.9** - geo/road-ETA ranking + caching + p95 benchmark; tests.

## Chunk 1.9 summary

Built:
- Backend `marketplace-ranking.ts`: Haversine road-ETA fallback (`×1.25`, 22 km/h defaults, labelled `approximate: true`, `source: haversine-road-estimate`), live routing provider top-24 refinement with per-candidate fallback, env-configurable normalised ranking weights (ETA 0.30, price fit 0.20, availability 0.15, rating 0.15, trust 0.10, instant 0.05, response SLA 0.05), ranking factors, distance bands.
- Catalog integration: geo-origin default ranked path + `sort=recommended|nearby`; availability/pagination computed after ranking; row fields `distanceKm`, `etaMinutes`, `etaApproximate`, `etaSource`, `ranking {score,factors}`; response `rankingMeta`; explicit price sorts keep geo labels; facets return approximate `distanceBands` when geo present.
- Backend `marketplace-search-cache.ts`: TTL + max entries cache for suggestions and facets; global epoch invalidation (`invalidateMarketplaceSearchCache`) wired into listing create/update/remove/submit/pause/resume/moderate/blockedDates and seller/trust mutations.
- Frontend: listing card `Approx. {km} km · {min} min` badge (`data-testid=listing-eta`, approximate title), `Nearest` sort chip when geo active, `Nearest first` active chip; types updated.
- `scripts/bench-marketplace-search-p95.mjs`: staging-ready HTTP p95 benchmark (suggest <200 ms, search <500 ms; exit codes).
- `.env.example`: cache TTL, road ETA factor/speed, ranking weight keys.

Verification:
- Backend `jest marketplace-ranking`: 12 passed (ranked search p95 **17.86 ms**, n=25, max 18.15 ms vs <500 ms target); `jest marketplace`: 33 suites / 266 tests passed (latest p95 18.69 ms); build exit 0.
- Benchmark script syntax + local-stub smoke run passed (staging sample pending staging URL).
- Frontend `npm test`: 36 files / 164 tests passed; `tsc --noEmit` exit 0.
- Playwright `ui-marketplace-ranking-eta.spec.ts`: 1 passed (approx labels, Nearest sort URL/API/chip, price sort keeps ETA).
- Static quality gate: 3/3 green (MarketplacePage 2,317 lines ≤ 2,357).

**Track 1 complete.**

Next: **Track 2 / Chunk 2.1** - service zones + pricing rule models/admin CRUD; tests.
