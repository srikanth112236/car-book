# Geo Data Foundation (Chunk 1.1)

Date: 19 Dec 2026
Status: **Track 1 / Chunk 1.1 complete - 19,586 PIN centroids + 2dsphere/H3 indexes + listing geo wiring verified**
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 5.4 / Section 16 Chunk 1.1

---

## 1. Dataset

| File | Purpose |
|---|---|
| `car-rental-backend/src/delivery/geo/data/pincode-centroids.json` | 19,586 PIN centroids (3.49 MB) with lat/lng, accuracy, precision, source, H3 r8/r9 |
| `car-rental-backend/src/delivery/geo/data` (asset copied by `nest-cli.json`) | Packaged into `dist/delivery/geo/data` for runtime lookup |
| `car-rental-backend/scripts/build-pincode-centroids.js` | Reproducible generator (raw sources are NOT committed) |

### Sources and attribution

| Source | License | Usage |
|---|---|---|
| [IndiaPIN](https://github.com/harshvardhaniimi/IndiaPIN) `data-raw/pincode.csv` (India Post All India PIN directory with latitude/longitude) | MIT | Primary: 19,192 PINs |
| [GeoNames IN postal codes](https://download.geonames.org/export/zip/) `IN.zip` / `IN.txt` | CC BY 4.0 | Fallback: 32 PINs not in IndiaPIN |

Attribution requirement: if centroid-derived distances/coordinates are displayed publicly, credit "PIN coordinates: India Post directory via IndiaPIN (MIT) and GeoNames (CC BY 4.0)"; `GET /public/marketplace/geo/pincodes/meta` exposes the license list for UI attribution.

To rebuild (only needed if raw sources refresh):
```powershell
# Raw files placed in %TEMP%\opencode\geo\ (not committed)
#   indiapin_pincode.csv  - IndiaPIN data-raw/pincode.csv
#   IN.txt                - extracted from GeoNames IN.zip
cd car-rental-backend
npm run geo:build-pincode-centroids
# or: node scripts/build-pincode-centroids.js --indiapin <csv> --geonames <IN.txt>
```

### Centroid policy (honest labelling)

| Order | Rule | `precision` | `source` | `accuracyKm` |
|---|---|---|---|---|
| 1 | IndiaPIN rows where OfficeType = HO (GPO/HO rows) -> mean of HO rows | `post-office` | `indiapin-indi-post` | 1 |
| 2 | Else all valid IndiaPIN rows -> median (outlier resistant) | `post-office` | `indiapin-indi-post` | 1 |
| 3 | Else GeoNames rows -> median | `geonames` | `geonames` | 2 (accuracy 4) or 5 |
| 4 | Else district centroid derived from exact-known PINs in same state+district -> median | `district` | `derived-district-centroid` | p75 radius, clamped 5-150 km |
| 5 | Else city centroid (same state+city) | `city` | `derived-city-centroid` | p75 radius, clamped 5-100 km |
| 6 | Else PIN prefix (first 3 digits, same state) | `prefix` | `derived-prefix-centroid` | p75 radius, clamped 5-100 km |
| 7 | Else state centroid | `state` | `derived-state-centroid` | p75 radius, clamped 25-400 km |

H3 cells (`h3r8`, `h3r9`) are computed from the **rounded** lat/lng stored in the record, so `latLngToCell(lat,lng,res) === h3rN` always holds.

### Coverage result (19,586 catalog PINs)

| Bucket | Count | Share |
|---|---|---|
| `post-office` (IndiaPIN / India Post) | 19,192 | 97.99% |
| `geonames` | 32 | 0.16% |
| `district` fallback | 351 | 1.79% |
| `city` fallback | 7 | 0.04% |
| `prefix` fallback | 4 | 0.02% |
| `state` fallback | 0 | 0% |
| **Exact/GeoNames (post-office + geonames)** | **19,224** | **98.15%** |

Fallback rows (362) are never presented as precise: callers get `precision` and `accuracyKm` on every response and should UI-label approximate PINs (e.g., "approx. district centroid").

Known-city sanity checks (all pass within 3 km): 110001 Delhi, 560001 Bengaluru, 400001 Mumbai, 600001 Chennai, 700001 Kolkata, 500001 Hyderabad, 560034 Koramangala, 400050 Bandra West.

## 2. Runtime module

`car-rental-backend/src/delivery/geo/`

| File | Responsibility |
|---|---|
| `pincode-centroids.ts` | Loads the JSON catalog; `getPincodeCentroid(pin)`, `getPincodeCentroidMeta()`, `listPincodeCentroids()`, `centroidGeoJson()`, `getCityCentroid()`, `listCityCentroids()` |
| `geo.util.ts` | H3 wrappers: `h3Cell`, `h3CellPair`, `h3CellsForRadius`, `isValidH3Cell`, bounds validation, straight-line Haversine re-export |
| `listing-geo.util.ts` | `computeListingGeoFields(location)` priority: explicit coords -> PIN centroid -> city centroid -> `null` (never invents) |
| `pincode-centroid.schema.ts` | Mongoose model `PincodeCentroid`, explicit collection `pincodecentroids` |
| `delivery-geo.service.ts` | `findNearbyPincodes` (`geo` strategy = `$geoNear` 2dsphere; `h3` strategy = h3r9 bucket `$in` + exact Haversine filter), `lookupPincode`, `meta` |
| `delivery-geo.controller.ts` | Public read-only routes |
| `delivery-geo.module.ts` | Registered in `app.module.ts` |

### Public endpoints (read-only, no booking state)

| Route | Description |
|---|---|
| `GET /api/v1/public/marketplace/geo/pincodes/near?lat=&lng=&radiusKm=&limit=&strategy=geo\|h3` | Nearby PINs with straight-line distances. Response explicitly carries `distanceBasis: "straight-line-centroid"`, `approximate: true` and a note that this is not road distance. `radiusKm` 1-100 (default 10), `limit` 1-50 (default 10). |
| `GET /api/v1/public/marketplace/geo/pincodes/:pincode` | Local catalog lookup (no DB), returns centroid + GeoJSON Point + precision/accuracy/source |
| `GET /api/v1/public/marketplace/geo/pincodes/meta` | Dataset metadata, coverage, bounds, licenses, city centroid count |

Road distance/ETA remains the routing-provider responsibility (chunks 2.2/2.3, fail-closed per D2); these endpoints never claim road accuracy.

## 3. Listing geo fields

`MarketplaceListing` schema (`marketplace_listings` collection) adds:
`lat`, `lng`, `geo` (GeoJSON Point), `h3r8`, `h3r9`, `geoSource`, `geoPrecision`, `geoAccuracyKm`.
`ListingLocationDto` adds optional validated `pincode` (6-digit India PIN) and bounds on lat/lng.

- `MarketplaceListingsService.create` / `update` derive these fields from `location` (explicit coords > PIN centroid > city centroid) and leave the seller's raw `location` untouched so provenance stays stable.
- Indexes added and declared in `delivery-index-manifest.ts` (also on the Mongoose schema with identical names):
  - `ix_marketplacelistings_geo_2dsphere` on `{ geo: '2dsphere' }`
  - `ix_marketplacelistings_h3r9` on `{ h3r9: 1 }`
  - `ix_marketplacelistings_h3r8` on `{ h3r8: 1 }`
- Existing listings are backfilled via `npm run backfill:listing-geo` (dry-run by default; add `--apply`). It is idempotent and reports `resolved` / `unresolved` / `updated` / `alreadyCurrent` / `bySource`.

## 4. Indexes and migration

`delivery-index-manifest.ts` extended in Chunk 1.1:
- `pincodecentroids`: `ix_pincodecentroids_geo_2dsphere` (`geo: '2dsphere'`), `ix_pincodecentroids_h3r9`, `ix_pincodecentroids_h3r8` (on top of existing unique `pincode` + state/city index)
- `marketplace_listings`: `ix_marketplacelistings_geo_2dsphere`, `ix_marketplacelistings_h3r9`, `ix_marketplacelistings_h3r8`

Manifest totals are now **26 collections / 66 indexes / 92 ops** (was 25 / 60 / 85 at Track 0). Migration runner handles `'2dsphere'` index directions in dry-run/verify comparisons; rollback keeps pre-existing `marketplace_listings`.

## 5. Setup / runbook (staging then production)

```powershell
cd car-rental-backend
npm run delivery:migrate:dry-run -- --uri=<uri>   # confirm no conflicts
npm run delivery:migrate:up -- --uri=<uri>        # adds collections + 2dsphere/H3 indexes
npm run seed:pincode-centroids -- --uri=<uri>     # upserts 19,586 docs (idempotent)
npm run verify:delivery-geo -- --uri=<uri>        # query + explain + seed assertions (exit 0/1)
npm run backfill:listing-geo -- --uri=<uri>       # dry-run: inspect counts
npm run backfill:listing-geo -- --uri=<uri> --apply
```

Rollback: `node scripts/delivery-migrations.js down --confirm --uri=<uri>` (drops the 66 manifest indexes; drops only collections the migration created). Seeded `pincodecentroids` data is removed only if the migration created that collection (it does on a fresh DB). Backfill fields are additive and can be left in place or `$unset` on listings.

## 6. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| `npx jest --runInBand delivery` | 5 suites, **51 tests passed** (dataset integrity 19,586, H3 cells, listing derivation, service queries, contracts, providers, manifest) |
| `npx jest --runInBand marketplace` | 26 suites, **207 tests passed** (no regression) |
| `npm run build` | exit 0 (JSON asset copied via `nest-cli.json`) |
| ESLint new geo/marketplace files | 0 errors |
| `delivery-migrations.js plan` | Collections 26, indexes 66, ops 92 |
| Migration `up` on temp DB (MongoDB 8.3.4) | 26 collections created, 66 indexes ensured |
| `seed:pincode-centroids` | 19,586 upserted, collectionCount 19,586 |
| `verify:delivery-geo` | `GEO VERIFY OK`: 19,586 docs; Bengaluru city centre -> 560001 first (distance 4 m); Delhi 110001 centroid -> 110001 first; `$geoNear` explain uses `ix_pincodecentroids_geo_2dsphere`; H3 query explain plan `[ix_pincodecentroids_h3r9]`; listing geo query returns 560034 listing at 669 m; listing explain uses `ix_marketplacelistings_geo_2dsphere` / `ix_marketplacelistings_h3r9` |
| Backfill probe (`wh_geo_backfill_probe`, dropped after) | dry-run resolved 1 / updated 1; `--apply` updated 1; second `--apply` updated 0 / alreadyCurrent 1; listing without PIN stayed unresolved; stored fields `geoSource: pincode-centroid`, `geoPrecision: post-office`, `geoAccuracyKm: 1`, `h3r9: 8960145b483ffff` |
| Temp verification DBs | dropped after verification |

## 7. Limits / notes

- City centroid coordinates are derived from the mean/median of that city's exact PIN centroids (no external city dataset); used only as listing fallback, always labelled `city` with computed `accuracyKm`.
- 362 PINs without IndiaPIN/GeoNames coordinates use derived fallbacks (351 district, 7 city, 4 prefix); `precision`/`accuracyKm` make this visible to search ranking/UI.
- The JSON dataset is committed; rebuild only when raw sources are refreshed, then rerun data-integrity tests + seed.
- Next chunks: 1.2 unified search contract + 5th delivery tab (consume `pincodes/near` + H3 cells), 1.3 radius chips/geolocation, 1.4 dynamic filters.
