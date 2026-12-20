# Trust / Readiness Chips + Trust Facets (Chunk 1.7)

Date: 19 Dec 2026
Status: **Track 1 / Chunk 1.7 complete - honest source-mapped readiness filters verified**

Sources of truth:
- Backend derivation + filter contract: `car-rental-backend/src/marketplace/catalog/marketplace-trust-readiness.ts`
- Backend integration: `marketplace-catalog.service.ts` (`buildPublicFilter`, `publicProjection`, `facets`), DTO `marketplace-catalog.dto.ts`, saved searches `marketplace-saved-searches.service.ts`
- Frontend labels/options: `car-rental-frontend/src/features/public/lib/trust-readiness.ts`
- Frontend UI: `TrustReadinessPanel.tsx`, active chips/cards in `MarketplacePage.tsx`, detail labels in `MarketplaceListingPage.tsx`
- Search state: `car-rental-frontend/src/features/public/lib/search-state.ts`

---

## 1. No fabricated badges: explicit data sources

Every readiness flag is derived only from real listing/seller data. Nothing is inferred or hard-coded to true.

| Flag key | UI label | Trust flag code | Data source |
|---|---|---|---|
| `rcVerified` | RC/Insurance Verified | `rc_insurance_verified` | Listing `documents` contains **both** an `rc` and an `insurance` document whose `expiry` is absent or in the future |
| `zeroDeposit` | Zero Deposit | `zero_deposit` | `depositAmount` is `0` (or unset/null) |
| `freeCancellation` | Free Cancellation | `free_cancellation` | Seller's normalized cancellation policy has `freeHours > 0` (platform default policy is 48h). If seller row is unavailable, only explicit `trustFlags: free_cancellation` or `freeCancellation: true` qualifies |
| `liveGps` | Live GPS Tracked | `live_gps_tracked` | Explicit `trustFlags` (`live_gps_tracked`, `live_gps`, `gps_tracked`, `live_gps_tracking`) **or** `vehicleSnapshot.telematics` (`enabled`/`liveGps`/`gps` true or `status` active/live) / `gpsTracked` / `liveGpsTracked` |
| `instantBook` | Instant Book | `instant_book` | `instantBook === true` (existing field) |

- Invalid/expired insurance expiry is treated as **not verified**.
- Public listing projections expose:
  - `readiness`: `{ rcVerified, zeroDeposit, freeCancellation, liveGps, instantBook }`
  - `trustFlags`: mapped readiness codes (readiness first) plus existing raw flags, de-duplicated.
- Seller bank/KYC/cancellation policy internals are never leaked in public projections.
- Backend spec asserts both the positive and negative cases (missing rc, missing insurance, expired/invalid expiry, deposit > 0, no free window, no GPS source, no instant book).

## 2. Query + facet contract

Public endpoints `/api/v1/public/marketplace/listings` and `/facets` accept:

```
rcVerified=0|1|true|false
zeroDeposit=0|1|true|false
freeCancellation=0|1|true|false
liveGps=0|1|true|false
```

- Values are validated by the DTO (`@IsIn`) and strictly parsed in the service (`400` for invalid values).
- Filters are ANDed together. Each maps to an explicit MongoDB clause:
  - `rcVerified`: `documents.$all` with case-insensitive `rc` + `insurance` `$elemMatch` and non-expired expiry.
  - `zeroDeposit`: `depositAmount` 0/unset/null.
  - `liveGps`: GPS `trustFlags` or telematics snapshot clauses.
  - `freeCancellation`: eligible seller ids whose normalized policy has `freeHours > 0`; no eligible sellers fails closed (`_id: { $in: [] }`).
  - `instantBook`: existing `instantBook: true` clause (unchanged).
- `/facets` returns a new `trust` object:
  ```json
  { "rcVerified": 1, "zeroDeposit": 1, "freeCancellation": 2, "liveGps": 1, "instantBook": 1 }
  ```
  Counts respect other active filters but **ignore the trust filters themselves**, so each chip keeps its own count while selected (same pattern as flags/durations).
- Saved-search filter keys include the four trust params so saved searches can persist them.
- Filters are available through the existing `MarketplaceSearchFlags` model as URL params `rcVerified`, `zeroDeposit`, `freeCancellation`, `liveGps` (`=1`).

## 3. UI behaviour

- `TrustReadinessPanel` in the desktop filter drawer and mobile filter sheet:
  - Five chips with plan labels: `RC/Insurance Verified`, `Zero Deposit`, `Free Cancellation`, `Live GPS Tracked`, `Instant Book`.
  - Live counts shown from `facets.trust`; tooltip/hint explains each source; honesty note: "Only verified source data — no fabricated badges."
  - Toggling writes the canonical URL flag; panel buttons expose `aria-pressed`.
  - Active chips appear in the shared Active filters row with individual remove buttons (`Remove <label>`), and `countActiveFilters` includes them.
- Listing cards display up to five trust chips with friendly labels and icons (mapped codes no longer show raw snake_case).
- Listing detail page uses the same friendly label map.
- Direct shareable URLs with trust params reopen the filter drawer with chips pre-selected.
- Hidden in delivery mode (vehicle trust flags do not apply to the delivery shell).
- Existing quick filters `All` resets all flags including trust flags.

## 4. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand marketplace-trust-readiness` | **7 tests passed** (document verification positive/negative/expired/invalid, each source flag, mapping codes, strict filter parsing, Mongo clauses, seller eligibility fail-closed, facets counts ignoring trust filters, public projection readiness + flags, no internal leakage) |
| Backend `npx jest --runInBand marketplace` | **31 suites / 244 tests passed** |
| Backend `npm run build` | exit 0 |
| Frontend `npx vitest run trust-readiness.test.ts search-state.test.ts` | **20 tests passed** |
| Frontend `npm test` | **36 files / 163 tests passed** |
| Frontend `npx tsc --noEmit` | exit 0 |
| Playwright `e2e/ui-marketplace-trust-readiness.spec.ts` (desktop-chrome, route-mocked API) | **2 passed** — counts/labels/card chips, stacked filters in URL + listing/facet API + result narrowing + individual chip removal; shareable trust URL opens drawer pre-selected and persists |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** (`MarketplacePage.tsx` 2,307 lines ≤ 2,357 guard) |

## 5. Notes / next

- Chunk 1.8 (suggestions intelligence: typos/synonyms/aliases) is next; 1.9 covers geo/road-ETA ranking + caching.
- No schema migration needed; readiness is derived at read time. `documents`, `depositAmount`, `trustFlags` already existed on listings.
