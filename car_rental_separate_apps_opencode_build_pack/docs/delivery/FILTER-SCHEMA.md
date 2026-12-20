# Schema-Driven Marketplace Filters (Chunk 1.4)

Date: 19 Dec 2026
Status: **Track 1 / Chunk 1.4 complete - dynamic per-asset-class filters + validation + Playwright coverage across all 10 classes**

Sources of truth:
- Backend: `car-rental-backend/src/marketplace/catalog/asset-class-filters.ts` + `asset-class-specs.ts`
- Frontend mirror: `car-rental-frontend/src/features/public/lib/asset-filters.ts` + `asset-specs.ts`
- Canonical state: `car-rental-frontend/src/features/public/lib/search-state.ts` (`specs`)
- UI: `car-rental-frontend/src/features/public/components/marketplace/SpecFilterPanel.tsx`

---

## 1. Contract

One canonical query/URL param carries every class-specific filter:

```
specs=key:value,key:value          (values URI-encoded inside the pair)
```

- Keys are validated against the selected `assetClass` definition; unknown keys, wrong-class keys, duplicates, malformed pairs and out-of-range values are **rejected with 400** on the API and dropped on URL parse.
- `specs` requires a known `assetClass` (missing/unknown class -> 400; frontend drops `specs` without a class).
- Legacy convenience params (`seats`, `fuel`, `transmission`) remain supported for existing clients/tests; the filter UI now uses `specs`.
- Switching `assetClass` in the UI/URL strips filters that are not valid for the new class; shared valid filters (e.g. `fuelType`, `transmission` for car -> truck) stay.
- New optional spec fields added to make filters data-backed: `car.ac`, `bus.permit`, `truck.bodyLengthFt`, `jcb.shiftHours`. Existing listings without these optional specs simply do not match a filter on them (no fake matches).

## 2. Filter definitions per asset class

| Class | Filter keys (`specs=key:value`) |
|---|---|
| car | seats (min), fuelType (enum), transmission (enum), ac (bool) |
| bike | engineCc (min), fuelType (enum), transmission (enum), helmetIncluded (bool) |
| threeWheeler | seats (min), fuelType (enum), bodyType (enum Passenger/Cargo) |
| tempo | seats (min), fuelType (enum), transmission (enum), ac (bool) |
| bus | seats (min), fuelType (enum), bodyType (enum), ac (bool), permit (bool) |
| truck | tonnage (min), bodyType (enum), bodyLengthFt (min), fuelType (enum), transmission (enum) |
| trailer | capacityTons (min), axles (min), trailerType (enum) |
| jcb | bucketCapacity (min), maxLiftHeight (min), shiftHours (min), operatorIncluded (bool), attachment (text) |
| crane | boomLength (min), maxLiftTons (min), craneType (enum), operatorIncluded (bool) |
| equipment | attachment (text), powerRating (text), operatorIncluded (bool) |

Definitions include label, type (`minNumber`/`maxNumber`/`enum`/`boolean`/`text`), specKey, options, min/max/maxLength and unit; `/public/marketplace/asset-specs` returns each class's `fields` plus its `filters` array for API clients.

## 3. Backend query mapping

`MarketplaceCatalogQueryDto.specs` (optional string, max 600 chars) -> `buildSpecFilterClauses(assetClass, specs)`:

- `minNumber`/`maxNumber` -> `{ specs.<specKey>: { $gte | $lte: number } }`; `seats` also matches `vehicleSnapshot.seats` for legacy fleet listings.
- `enum` -> case-insensitive exact regex on `specs.<specKey>`; `fuelType`/`transmission` also match `vehicleSnapshot.<field>`.
- `boolean` -> exact boolean on `specs.<specKey>`.
- `text` -> case-insensitive contains regex on `specs.<specKey>`.

Clauses merge into `buildPublicFilter`, so listing search, facet counts, saved-search match counts and `doesListingMatch` all honor class filters consistently.

Validation examples that return 400: `assetClass=car&specs=tonnage:7.5` (wrong class), `specs` without `assetClass`, `seats:500` (>100), `seats:0`, `bodyType:Rocket`, `ac:maybe`, duplicate key, missing `:`.

## 4. Frontend behaviour

- `MarketplaceSearchState.specs?: Record<string, string>` round-trips through canonical URL `specs=...` (schema order on serialization) and maps to API filter `specs` (string); included in `countActiveFilters`, active chips and facets requests.
- `SpecFilterPanel` renders inside both the desktop filter drawer and the mobile sheet:
  - no `assetClass` -> hint (`spec-filter-hint`): choose a vehicle type to see type-specific filters;
  - `assetClass` selected -> panel (`spec-filter-panel`, `data-asset-class`) with schema-driven controls:
    - min/max number text inputs with inline `role="alert"` validation (invalid input never reaches URL/API);
    - enum/boolean as chip toggles (`aria-pressed`, no native `<select>`);
    - text inputs commit on Enter/blur with schema maxLength.
- Active chips show e.g. `Minimum seats: ≥ 5 seats`, `Fuel type: Petrol`, `Air conditioned: Yes`; removing the asset class or pressing Reset filters clears specs.
- `MarketplacePage.tsx` stays within the quality-gate grandfathered limit (2,356 raw lines <= 2,357).

## 5. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand asset-class-filters asset-class-specs marketplace-geo-filter` | all passed (asset-class-filters 7 tests incl. all classes, validation errors, clauses, service integration/catalog) |
| Backend `npx jest --runInBand marketplace` | **28 suites / 220 tests passed** |
| Frontend `npm test` | **33 files / 151 tests passed** (asset-filters 5 tests + search-state 15 tests incl. specs round-trip/class swap/validation) |
| `npx tsc --noEmit` (frontend) | exit 0 |
| `npm run build` (backend + frontend) | exit 0 |
| Playwright `e2e/ui-marketplace-spec-filters.spec.ts` (desktop-chrome, route-mocked API) | **3 passed**: all 10 classes swap exact fields/counts; car & truck filters update URL + listing/facets API + active chips and class switch strips seats/ac; JCB/bus/trailer/equipment filters validate input (invalid `shiftHours=99` blocked with alert) and serialize expected `specs` |
| `node scripts/quality-gate.mjs static` | 3/3 gates green (file-size guard passes) |

## 6. Notes / next

- Definition mirrors (backend/frontend) are tested independently for the same keys; keep them in sync when adding classes/fields.
- Chunk 1.5 (all-in price histogram + unit switching + GST/bata toggle) is next; chunk 1.9 adds road-ETA ranking/caching.
