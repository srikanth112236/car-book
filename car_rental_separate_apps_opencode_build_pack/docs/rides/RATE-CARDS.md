# Local Rides Versioned Rate Cards (Phase 1.2)

Date: 20 Dec 2026
Status: **Phase 1.2 complete** - versioned rate-card schema, pure validation/resolution rules, tenant-scoped admin CRUD (with immutability + overlap checks), Tier 1/2/3 presets and idempotent seed script landed. `RideRateCardsModule` registered in `app.module.ts`.

## 1. What landed

| Area | Files |
|---|---|
| Rate card schema (`ride_ratecards`, manifest-synced indexes) | `src/rides/ratecards/schemas/ride-rate-card.schema.ts` |
| Pure validation, versioning windows, resolution/pick rules | `src/rides/ratecards/ride-ratecard.rules.ts` |
| Tier 1/2/3 presets for all 5 launch classes | `src/rides/ratecards/ride-ratecard-presets.ts` |
| Admin CRUD service (audited, tenant-scoped, versioned) | `src/rides/ratecards/ride-ratecards.service.ts` |
| Admin controller (`/api/v1/admin/rides/rate-cards`) | `src/rides/ratecards/ride-ratecards.admin.controller.ts` |
| Module + app.module registration | `src/rides/ratecards/ride-ratecards.module.ts` |
| Idempotent preset seed CLI | `scripts/seed-ride-ratecards.js` (`npm run seed:ride-ratecards`) |
| Tests | `ride-ratecard.rules.spec.ts`, `ride-ratecards.service.spec.ts`, `ride-ratecards.wiring.spec.ts`, extended `rides-schema-index-sync.spec.ts` |

DTO additions (additive v1, OpenAPI regenerated): `RideRateCardUpsertDto.rateCardId?` (POST next version), `RideRateCardQueryDto.cityTier?` and `.rateCardId?` filters.

## 2. Schema + indexes

`RideRateCard` (`ride_ratecards`) fields: `rateCardId`, `version`, `companyId`, `currency` (`INR`), `zoneId?`, `cityTier?`, `vehicleClass`, `effectiveFrom?`, `effectiveTo?`, `baseFarePaise`, `includedKm`, `perKmPaise`, `perMinPaise`, `minFarePaise`, `nightWindow`, `nightMultiplierBps`, `waitingFreeMinutes`, `waitingPerMinPaise`, `freePickupKm`, `pickupPerKmPaise`, `platformFeePaise`, `taxPct`, `active`, `createdBy/updatedBy`, timestamps.

Indexes MUST match `rides-index-manifest.ts` (asserted by `rides-schema-index-sync.spec.ts`):
- `ux_ride_ratecards_company_ratecard_version` unique `(companyId, rateCardId, version)`
- `ix_ride_ratecards_zone_class_active` `(companyId, zoneId, vehicleClass, active, effectiveFrom)`
- `ix_ride_ratecards_tier_class_active` `(companyId, cityTier, vehicleClass, active)`

## 3. Versioning + immutability rules

- **Scope:** exactly one of `zoneId` OR `cityTier` (`tier_1|tier_2|tier_3`) - both/neither rejected. Zone-specific cards are preferred over city-tier presets during resolution.
- **Vehicle classes:** `BIKE`, `AUTO`, `CAB_MINI`, `CAB_PRIME`, `CAB_SUV` (exact uppercase enum from code).
- **Create v1:** `POST` without `rateCardId` creates new `rateCardId` (`rc_...`) at `version: 1`, requiring scope, `vehicleClass`, `baseFarePaise`, `perKmPaise`, `minFarePaise` (other fields take defaults).
- **Create next version:** `POST` with existing `rateCardId` creates `version = latest.version + 1` for the same card; omitted pricing fields inherit from the latest version, provided fields override. `zoneId`/`cityTier`/`vehicleClass` cannot change across versions.
- **Immutability:** `PATCH` only updates lifecycle fields (`effectiveFrom`, `effectiveTo`, `active`). Any pricing/scope/class/currency/rateCardId change on an existing version is rejected with guidance to POST a new version with `rateCardId`.
- **Effective window:** half-open `[effectiveFrom, effectiveTo)`; missing bounds are open-ended; if both present `effectiveTo > effectiveFrom` required.
- **Overlap guard:** active cards for the same `(companyId, scope, vehicleClass)` may not have overlapping effective windows (e.g. creating v2 while v1 is still active/open-ended fails with `Rate card active window overlaps <id> v<version>`; set v1 `effectiveTo` or deactivate v1 first, or schedule v2 at/after v1's end).
- **Lifecycle audit:** `rides.ratecard.create` / `rides.ratecard.update` with entity `rides.rateCard` and `rateCardId:vN`.

## 4. Validation bounds + defaults (integer paise)

| Field | Bounds | Default when omitted |
|---|---|---|
| `baseFarePaise` | int 0 - 1,000,000 | required v1 |
| `includedKm` | 0 - 200 | 0 |
| `perKmPaise` | int 0 - 100,000 | required v1 |
| `perMinPaise` | int 0 - 10,000 | 0 |
| `minFarePaise` | int 0 - 1,000,000 | required v1 |
| `nightWindow` | `{ start, end }` HH:mm, start != end; unknown keys rejected | `{ start: '22:00', end: '05:00' }` |
| `nightMultiplierBps` | int 10,000 - 50,000 (1.0x - 5.0x) | 10,000 |
| `waitingFreeMinutes` | 0 - 240 | 5 |
| `waitingPerMinPaise` | int 0 - 10,000 | 0 |
| `freePickupKm` | 0 - 50 | 2 |
| `pickupPerKmPaise` | int 0 - 10,000 | 0 |
| `platformFeePaise` | int 0 - 10,000 | 300 (Rs 3 locked fee) |
| `taxPct` | 0 - 100 | 0 (pending CA/GST sign-off) |
| `currency` | fixed `INR` | `INR` |
| `active` | boolean | true |

All floats/negatives/unknown nightWindow keys are rejected; pricing math stays in integer paise.

## 5. Admin API (implemented)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/v1/admin/rides/rate-cards` | Filters: `zoneId`, `cityTier`, `vehicleClass`, `active`, `rateCardId`; max 1000 rows; tenant-scoped |
| POST | `/api/v1/admin/rides/rate-cards` | Create v1 or next version (`rateCardId`); `Idempotency-Key` required; 201 |
| GET | `/api/v1/admin/rides/rate-cards/:id` | `:id` = rateCardId (latest version by default) or record `_id`; optional `?version=N` |
| PATCH | `/api/v1/admin/rides/rate-cards/:id` | Lifecycle only (`effectiveFrom/effectiveTo/active`); optional `?version=N` (default latest); `Idempotency-Key` required |

Guards: staff JWT (global) + `rides.ratecards.manage` permission + `RIDES_ENABLED` (`RidesFeatureGuard`) + `RideContractHeadersInterceptor`; POST/PATCH use `RideIdempotencyInterceptor`. Cross-tenant access returns 404; missing company scope 403.

### Resolution helper (for Phase 1.3/1.4 quote engine)

- `isRateCardEffectiveAt(card, at)` - active + half-open window check.
- `pickActiveRateCard(cards, { zoneId?, cityTier?, vehicleClass, at })` - zone-specific card wins over city-tier fallback; highest version wins; expired/inactive/wrong-class ignored; null when nothing matches.

## 6. Tier 1/2/3 presets + seed script

`RIDE_RATE_CARD_TIER_PRESETS` contains 15 presets (3 tiers x 5 classes) within the strategy benchmark ranges; all are integer paise, platform fee 300, `taxPct: 0`, night multiplier 1.25x for 22:00-05:00, free pickup 2 km, pickup compensation Rs 3-5/km beyond free km, waiting grace 5 min. Summary in rupees (source of truth is paise in `ride-ratecard-presets.ts`):

| Tier | Class | Base | Per km | Per min | Min fare | Pickup/km |
|---|---|---:|---:|---:|---:|---:|
| tier_1 | BIKE | 20 | 9 | 1 | 25 | 3 |
| tier_1 | AUTO | 30 | 13 | 1.5 | 35 | 3 |
| tier_1 | CAB_MINI | 70 | 16 | 1.5 | 80 | 4 |
| tier_1 | CAB_PRIME | 80 | 21 | 2 | 90 | 4 |
| tier_1 | CAB_SUV | 100 | 32 | 2.5 | 120 | 5 |
| tier_2 | BIKE | 18 | 8.5 | 1 | 23 | 3 |
| tier_2 | AUTO | 28 | 12 | 1.5 | 32 | 3 |
| tier_2 | CAB_MINI | 65 | 15 | 1.5 | 75 | 3.5 |
| tier_2 | CAB_PRIME | 75 | 20 | 2 | 85 | 3.5 |
| tier_2 | CAB_SUV | 95 | 30 | 2.5 | 115 | 4.5 |
| tier_3 | BIKE | 17 | 8 | 1 | 22 | 3 |
| tier_3 | AUTO | 25 | 11 | 1.5 | 30 | 3 |
| tier_3 | CAB_MINI | 60 | 14 | 1.5 | 70 | 3 |
| tier_3 | CAB_PRIME | 70 | 19 | 2 | 80 | 3 |
| tier_3 | CAB_SUV | 90 | 28 | 2.5 | 110 | 4 |

Seed CLI:

```powershell
node scripts/seed-ride-ratecards.js comp_demo_seed01 --dry-run        # prints 15 records, no DB
node scripts/seed-ride-ratecards.js comp_demo_seed01 --tier=tier_1    # upsert 5 tier-1 records
npm run seed:ride-ratecards -- comp_demo_seed01 --tier=all
```

Idempotent: deterministic `rateCardId = rc_<tier>_<class>` v1, `updateOne(..., $setOnInsert, { upsert: true })` - never overwrites existing/admin-edited v1 or newer versions; never deletes.

## 7. Verification (Phase 1.2)

- `node scripts/generate-rides-openapi.js` -> 52 routes / 46 paths / 57 schemas.
- `npx jest --runInBand "src/rides"` -> **16 suites / 99 tests passed** (added rate-card rules/presets + service + wiring, schema-index sync extended).
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0; `npm run build` -> exit 0.
- `node scripts/seed-ride-ratecards.js comp_demo_seed01 --dry-run` -> prints 15 preset records.
- Live Mongo seed/migration not run in this environment (no Mongo instance); script is idempotent by design.

## 8. Next (Phase 1.3)

Pure fare engine (road km/time/night/waiting/pickup/min fare/platform fee/tax, paise) + property tests, consuming `pickActiveRateCard`; then P1.4 quote token service, P1.5 routing-backed serviceability.
