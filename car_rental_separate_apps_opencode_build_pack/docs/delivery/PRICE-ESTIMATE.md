# All-In Price Histogram, Unit Switching & GST/Bata Toggle (Chunk 1.5)

Date: 19 Dec 2026
Status: **Track 1 / Chunk 1.5 complete - transparent all-in estimate API + unit-aware histogram + toggle verified**

Sources of truth:
- Backend engine: `car-rental-backend/src/marketplace/catalog/marketplace-price-estimate.ts`
- Backend integration: `marketplace-catalog.service.ts` (`list`, `facets`, `publicProjection`, `countMatches`, `doesListingMatch`) + `MarketplaceCatalogQueryDto` (`priceUnit`, `allIn`)
- Frontend helpers/state: `car-rental-frontend/src/features/public/lib/price-estimate.ts`, `lib/search-state.ts` (`priceUnit`, `flags.allIn`)
- UI: `car-rental-frontend/src/features/public/components/marketplace/PriceFilterPanel.tsx` + `RangeSlider` unit suffix in `ui-kit.tsx`

---

## 1. Contract

URL / API query params on `/public/marketplace/listings` and `/public/marketplace/facets`:

| Param | Values | Meaning |
|---|---|---|
| `priceUnit` | `hour \| day \| week \| month \| trip` (default `day`) | Display/filter/histogram unit. `day` is omitted from canonical URLs. |
| `allIn` | `1`/`true` or `0`/`false` (default off) | Toggle **Include GST + Fuel/Driver Bata**: filters/sorts/histogram use the all-in estimate total instead of base rental. |
| `minPrice`, `maxPrice` | numbers in the selected basis | Applied to the selected unit + all-in basis. Default day/base keeps the legacy `effectiveDailyRate` behavior. |

Backward compatibility: when `priceUnit` is absent/`day` and `allIn` is off, existing list/facets behavior and DB queries are unchanged (legacy tests still pass).

Validation: invalid `priceUnit`/`allIn` returns 400; non-finite/negative prices or `minPrice > maxPrice` fail closed with 400.

## 2. Transparent estimate formula (no hidden charges)

Backend `estimatePrice(ratePlan, effectiveDaily, options)` returns this itemized object on every public listing projection (`priceEstimate`):

```json
{
  "unit": "day",
  "currency": "INR",
  "baseRate": 2500,
  "baseSource": "rate",
  "withDriver": true,
  "fuelEstimate": 250,
  "driverBata": 500,
  "gstPct": 18,
  "gstAmount": 585,
  "subtotal": 3250,
  "total": 3835,
  "allIn": true,
  "appliedTotal": 3835,
  "estimated": true,
  "assumptions": ["Estimate only - final payable amount is confirmed by the signed booking quote.", "..."]
}
```

- **Unit base:** offered rate for the unit when present (`hourlyRate`, `dailyRate`, `weeklyRate`, `monthlyRate`, `tripRate`); otherwise derived from effective daily rate: hour = /24, day = effective, week = ×7, month = ×30, trip = effective. `baseSource` is `rate` or `derived`.
- **Estimated fuel:** `fuelPct`% of base (default 10%).
- **Driver bata:** `bataPerDay` (default INR 500) × unit days only for `ratePlan.withDriver === true` listings (hour = 1/8 day, day/trip = 1, week = 7, month = 30). Self-drive = 0.
- **Subtotal** = base + estimated fuel + driver bata; **GST** = `gstPct`% (default 18%) of subtotal; **total** = subtotal + GST.
- `appliedTotal` = base when `allIn=false`, total when `allIn=true` (used for display/filter/sort).
- Configurable via env: `MARKETPLACE_GST_PCT` (18), `MARKETPLACE_FUEL_ESTIMATE_PCT` (10), `MARKETPLACE_DRIVER_BATA_PER_DAY` (500). Invalid/negative env values fall back to defaults.
- Every estimate is labelled `estimated: true` with assumptions; the signed booking quote remains the final payable amount. Quote GST (18%) is unchanged.

## 3. Facets / histogram

`facets` accepts `priceUnit`/`allIn` and returns:

- `price` — bounds aligned to the unit slider step (`hour` 10, `day` 100, `week` 500, `month` 1000, `trip` 100)
- `priceBands` — 6 histogram bands over the same estimates
- `priceBasis` — `{ unit, allIn, step, currency, estimated, policy: { gstPct, fuelPct, bataPerDay }, assumptions[] }`

When custom basis (`unit !== 'day' || allIn`) is active, bounds/bands are computed from the same `estimatePrice` output used by list filtering/sorting, so slider values always match returned results (`list` uses app-space estimate filtering/sorting in the pilot; default path still uses indexed DB queries). `countMatches`/`doesListingMatch` honor the custom basis for saved-search matching.

## 4. Frontend UI behaviour

`PriceFilterPanel` renders in both the desktop filter drawer and the mobile filter sheet:

- **Unit switcher** (`role=group aria-label="Price unit"`): buttons `/hr`, `/day`, `/wk`, `/mo`, `/trip` (`aria-pressed`, `data-testid="price-unit-*"`). Changing unit updates URL `priceUnit`, clears applied price range and refetches facets with the new unit.
- **All-in toggle** (`data-testid="price-allin-toggle"`): `Include GST + Fuel/Driver Bata`; updates URL `allIn=1`, clears price range, refetches facets in all-in basis, and shows the transparent assumption note (`GST 18% + fuel ≈10% + driver bata ₹500/day ...`) when active.
- **Histogram + dual range slider** (`Minimum price` / `Maximum price` aria labels) shows unit suffix (`/hr` etc.) and facets bands; bounds/step update with unit, toggle, and active filters. `Apply price` commits `minPrice`/`maxPrice`; clean state shows disabled `Price applied`.
- Active chips show the applied range with unit/all-in suffix (legacy default stays `₹2500–₹6500`), plus chips for `Price per /hr` and `Incl. GST + Fuel/Driver Bata` when set.
- Saved searches: `priceUnit` and `allIn` are persisted in saved-search filters/query; portal saved-search chips show them.

## 5. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand marketplace-price-estimate` | **9 tests passed** (policy/env, option validation, unit resolution/derivation, itemised formula incl. bata scaling, bounds/bands, list filtering/sorting by all-in total, facets custom/default branches, count/doesListingMatch) |
| Backend `npx jest --runInBand marketplace` | **29 suites / 229 tests passed** |
| Backend `npm run build` | exit 0 |
| Frontend `npm test` | **34 files / 155 tests passed** (price-estimate 3 tests + search-state 16 tests incl. priceUnit/allIn round-trip & filters mapping) |
| Frontend `npx tsc --noEmit` | exit 0 |
| Playwright `e2e/ui-marketplace-price-allin.spec.ts` (desktop-chrome, route-mocked API) | **2 passed** — unit switching `/hr` → `/wk` → `/day` updates URL/facets request/slider bounds (120–600 → 320–730 etc.), all-in toggle adds `allIn=1` + GST/fuel/bata assumptions + bounds; applying slider range 2500–4500 sends `allIn=1&minPrice=2500&maxPrice=4500` and creates removable `₹2500–₹4500 /day all-in` chip |
| `node scripts/quality-gate.mjs static` | 3/3 gates green |

## 6. Notes / next

- Chunk 1.6 (timestamp-aware picker + booking buffer gap) is next; chunk 1.9 adds road-ETA ranking/caching.
- The custom price-basis list path scans matching listings in app space (capped at 5,000) for pilot scale; chunk 1.9/index optimization should move estimate fields into an aggregation or persisted normalized fields if inventory grows.
