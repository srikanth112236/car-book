# Geo / Road-ETA Ranking + Search Caching (Chunk 1.9)

Date: 19 Dec 2026
Status: **Track 1 / Chunk 1.9 complete - Track 1 (Search upgrades) fully delivered**

Sources of truth:
- Ranking primitives: `car-rental-backend/src/marketplace/catalog/marketplace-ranking.ts`
- Cache: `car-rental-backend/src/marketplace/catalog/marketplace-search-cache.ts`
- Catalog integration: `marketplace-catalog.service.ts` (`list`, `facets`, `suggest`, `publicProjection`)
- Cache invalidation hooks: `listings/marketplace-listings.service.ts`, `trust/marketplace-trust.service.ts`, `marketplace.service.ts`
- Frontend: `MarketplacePage.tsx` (Approx. distance/ETA badge, Nearest sort chip), `types/marketplace.ts`
- Benchmark script: `scripts/bench-marketplace-search-p95.mjs`
- Tests: `marketplace-ranking.spec.ts`, `e2e/ui-marketplace-ranking-eta.spec.ts`

---

## 1. Honest geo / road-ETA metrics

- Every geo listing gets:
  ```json
  {
    "distanceKm": 2.1,
    "straightLineKm": 1.68,
    "etaMinutes": 6,
    "etaApproximate": true,
    "etaSource": "haversine-road-estimate",
    "distanceBasis": "road-estimate",
    "geo": {
      "roadKm": 2.1, "straightLineKm": 1.68, "etaMinutes": 6,
      "approximate": true, "source": "haversine-road-estimate", "basis": "road-estimate"
    }
  }
  ```
- **Fallback formula** (explicitly approximate, never labelled live road ETA):
  - `straightLineKm = haversine(origin, listing)` (great-circle)
  - `roadKm = round2(straightLineKm × MARKETPLACE_ROAD_ETA_FACTOR)` (default **1.25**)
  - `etaMinutes = roadKm === 0 ? 0 : max(3, round(roadKm / MARKETPLACE_ROAD_ETA_SPEED_KPH × 60))` (default **22 km/h**)
  - `approximate: true`, `source: 'haversine-road-estimate'`, `basis: 'road-estimate'`
- **Live routing provider refinement**: when the injected delivery routing provider is `live`, only the nearest **24** candidates (by fallback road distance) are sent to `provider.route()`. Provider errors keep the labelled fallback per candidate; dev/non-live providers are never called. Provider success sets `etaApproximate = result.approximate`, `etaSource = result.provider`, `distanceBasis = 'provider-road'`.
- Invalid/zero env factor or speed falls back to the defaults above.

## 2. Weighted ranking score

Default weights (normalised to sum 1; env overrides are normalised too, all-zero falls back to defaults):

| Factor | Env key | Default | Score source |
|---|---|---|---|
| ETA / distance | `MARKETPLACE_RANK_WEIGHT_ETA` | 0.30 | `clamp(1 - roadKm / radiusKm)`; 0 when no geo origin (no fake distance) |
| Price fit | `MARKETPLACE_RANK_WEIGHT_PRICE_FIT` | 0.20 | candidate relative price (cheapest = 1) |
| Availability | `MARKETPLACE_RANK_WEIGHT_AVAILABILITY` | 0.15 | dates requested -> passed availability filter = 1; otherwise 0 if blocked today else 1 |
| Seller rating | `MARKETPLACE_RANK_WEIGHT_RATING` | 0.15 | `rating / 5` |
| Trust/readiness | `MARKETPLACE_RANK_WEIGHT_TRUST` | 0.10 | `readiness flags true / 5` (Chunk 1.7 sources) |
| Instant Book | `MARKETPLACE_RANK_WEIGHT_INSTANT_BOOK` | 0.05 | `instantBook ? 1 : 0` |
| Response SLA | `MARKETPLACE_RANK_WEIGHT_RESPONSE_SLA` | 0.05 | seller `stats.responseSlaScore` or `1 - responseMinutes/60`, else 0 (no invented SLA) |

- List rows expose `ranking: { score, factors }`; list response exposes `rankingMeta: { strategy, origin, weights, etaBasis, approximate, etaSources }`.
- Sort strategies:
  - **Default when `lat/lng` present** or `sort=recommended`: score desc -> road distance asc -> price asc -> listingId asc (deterministic).
  - `sort=nearby`: road distance asc -> score desc -> price asc -> listingId asc (works without geo gracefully via score).
  - Explicit `sort=price_asc|price_desc|newest` keeps the original sort path; if geo origin is present, page rows still receive labelled distance/ETA fields.
- Ranked path applies availability and pagination **after** ranking so `total`, `page`, `limit` stay consistent; bounded at 5,000 candidates (pilot scale).
- Geo validation is shared with `buildPublicFilter` (`lat`/`lng` together, valid ranges, radius 1..40 km; invalid -> `400`).

## 3. Distance-band facets

- The live routing refinement above was later backed by Chunk 8.3 adapters (OSRM/Google Routes v2/Mapbox Directions, `docs/delivery/MAPS-ROUTING-GEOCODING-PROVIDERS.md`): production requires live credentials and fails closed; dev Haversine remains approximate outside production.
- When `lat/lng` is supplied, `/public/marketplace/facets` additionally returns:
  ```json
  {
    "distanceBands": [
      { "id": "0-2", "label": "0–2 km", "minKm": 0, "maxKm": 2, "count": 1, "approximate": true },
      ...
    ],
    "distanceBasis": "haversine-road-estimate",
    "distanceApproximate": true
  }
  ```
- Bands: 0–2, 2–5, 5–10, 10–20, 20–40 km; counts respect other active filters; omitted when no geo origin (backward compatible).

## 4. Suggestions + facets cache

- In-memory per-service cache on `MarketplaceCatalogService` (`MarketplaceSearchCache`):
  - Cached endpoints: `/public/marketplace/suggest` (key: lowercased trimmed q + companyId) and `/public/marketplace/facets` (stable canonical JSON of query, sorted keys, undefined dropped).
  - TTL: `MARKETPLACE_SEARCH_CACHE_TTL_MS` (default **30000 ms**; clamp 1s–5m; `0` disables).
  - Bounded entries (default 500, FIFO eviction).
- **Invalidation**:
  - Exported `invalidateMarketplaceSearchCache(reason)` increments a global epoch. Each cache notices the epoch mismatch on the next read and flushes lazily — works even with long-lived catalog singletons.
  - Called from listing mutations: `create`, `update`, `remove`, `submit`, `pause`, `resume`, `moderate`, `updateBlockedDates`.
  - Called from seller/trust mutations: seller status/profile/settings/sub-vendor/KYC saves and `recomputeSellerRating`.
  - Short TTL remains a safety net for multi-instance deployments until Redis pub/sub invalidation lands.
- Cache stats (`hits`, `misses`, `flushes`, `ttlMs`, `epoch`) available via `MarketplaceSearchCache.stats()` for tests/ops.

## 5. Benchmark script

`scripts/bench-marketplace-search-p95.mjs` (zero dependencies, Node 18+):

```bash
node scripts/bench-marketplace-search-p95.mjs \
  --base-url https://staging.example.com/api/v1 \
  --company-id comp_demo_seed01 \
  --samples 50 \
  --warmup 5
```

- Env fallbacks: `MARKETPLACE_BENCH_BASE_URL`, `MARKETPLACE_BENCH_COMPANY_ID`.
- Measures HTTP latency across 8 suggestion queries (aliases/typos/post-office/PIN) and 5 search queries (recommended/nearby/filters/all-in).
- Fails (exit 1) when suggest p95 >= **200 ms** or search p95 >= **500 ms**; request errors exit 2.
- Smoke-tested against a local stub server (`p95 suggest 4.3 ms`, `p95 search 1.8 ms`, n=5); **staging sample must be run when a staging URL is available**.

## 6. Frontend

- Listing cards show a compact `Approx. {distance} km · {eta} min` badge (`data-testid="listing-eta"`) with title `Approximate road estimate from straight-line distance, not live navigation` when `etaApproximate` is true; non-approximate labels omit "Approx.".
- Sort group adds `Nearest` (`sort=nearby`) only when the search has a geo origin (`lat` + `lng`); explicit price/newest sorts still display distance/ETA labels.
- Active chip label `Nearest first` with remove support; `recommended`/`nearby` added to sort labels.

## 7. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand marketplace-ranking` | **12 passed** — fallback/env, weights, scoring, top-24 provider refinement/fallback, distance bands, recommended/nearby/price integration, facets bands, TTL/canonical key, cache hit + invalidation + listing mutation invalidation, **ranked search p95 = 17.86 ms** (n=25, max 18.15 ms) vs <500 ms target |
| Backend `npx jest --runInBand marketplace` | **33 suites / 266 tests passed** (latest ranked search p95 = 18.69 ms, max 18.85 ms) |
| Backend `npm run build` | exit 0 |
| Benchmark script `node --check` + local-stub smoke run | exit 0 (exit-code/target enforcement verified; staging run pending staging URL) |
| Frontend `npm test` | **36 files / 164 tests passed** |
| Frontend `npx tsc --noEmit` | exit 0 |
| Playwright `e2e/ui-marketplace-ranking-eta.spec.ts` (desktop-chrome, mocked API) | **1 passed** — geo params/default ranked call, labelled approximate badges, Nearest chip (`sort=nearby`, active chip), explicit price sort still shows ETA labels |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** (`MarketplacePage.tsx` 2,317 lines ≤ 2,357 guard) |

## 8. Track 1 completion + next

Track 1 (chunks 1.1–1.9) is complete: geo foundation, unified search contract + delivery tab, radius chip/Near me, schema filters, all-in price, timestamp/buffer, trust readiness, suggestions intelligence, and geo/road-ETA ranking + caching.

Next: **Track 2 / Chunk 2.1** — service zones + pricing rule models/admin CRUD.
