# Delivery Admin Config: Service Zones, Pricing Rules & Slots (Chunk 2.1)

Date: 19 Dec 2026
Status: **Track 2 / Chunk 2.1 complete - zones, pricing rules and slot capacity CRUD with validation + audit**

Sources of truth:
- Models: `car-rental-backend/src/delivery/admin/schemas/{service-zone,delivery-pricing-rule,delivery-slot}.schema.ts`
- Validation/geometry: `car-rental-backend/src/delivery/admin/zone-geometry.ts`
- Service: `car-rental-backend/src/delivery/admin/delivery-admin.service.ts`
- Controller: `car-rental-backend/src/delivery/admin/delivery-admin.controller.ts`
- Module: `car-rental-backend/src/delivery/admin/delivery-admin.module.ts`
- Pilot seed: `car-rental-backend/scripts/seed-delivery-pilot.js`
- Tests: `car-rental-backend/src/delivery/admin/delivery-admin.spec.ts`

---

## 1. API routes (contract-aligned)

All routes live under `/api/v1/admin/delivery`, require bearer auth + `settings.manage` permission (tenant Admin has wildcard), are scoped to `AuthUser.companyId`, return `X-API-Version: 1`, and write domain audit entries.

| Method | Path | Purpose |
|---|---|---|
| GET | `/zones` | List tenant service zones (`AdminListQueryDto`: status/q/from/to/page/limit) |
| POST | `/zones` | Create a service zone (requires `Idempotency-Key` header) |
| GET | `/zones/:id` | Get a zone by `zoneId` (or ObjectId) |
| PATCH | `/zones/:id` | Update zone name/city/pincodes/polygon/classes/cutoff/timezone/active/approximation flag |
| GET | `/pricing-rules` | List pricing rules (filter `zoneId`, `status`, `q`, date range) |
| POST | `/pricing-rules` | Create a pricing rule (`Idempotency-Key` required) |
| PATCH | `/pricing-rules/:id` | Update a pricing rule (full upsert DTO, preserves `ruleId`) |
| GET | `/slots` | List slot capacity rows (filter `zoneId`, `from`/`to` date, `q`) |
| POST | `/slots` | Create a slot capacity row (`Idempotency-Key` required) |
| PATCH | `/slots/:id` | Update slot window/capacity/vehicle classes (preserves `booked`) |

Idempotency header format from `DELIVERY_IDEMPOTENCY_KEY_PATTERN` (`^[A-Za-z0-9._:-]{8,128}$`) is enforced on all POST creates now; replay storage lands with the idempotency middleware in Chunk 2.6.

## 2. Collections, fields and indexes

Collection names and indexes match `docs/delivery` migration manifest (`src/delivery/schemas/delivery-index-manifest.ts`) exactly; schema index tests assert key/name/unique parity.

### `servicezones`
- `zoneId`, `companyId`, `name`, `city`, `pincodes[]` (unique sorted), `polygonGeoJson` (Polygon/MultiPolygon), `bbox` (derived), `maxRoadKm` (default 40, 1..40), `vehicleClasses[]` (default `['2W','3W']` per D6), `cutoffTime` (HH:mm default 21:00), `timezone` (default `Asia/Kolkata`), `active` (default true), `allowApproximateDistance` (default false), `createdBy`, `updatedBy`.
- Indexes: `ux_servicezones_company_zone` unique `{companyId, zoneId}`, `ix_servicezones_company_active` `{companyId, active}`.

### `deliverypricingrules`
- `ruleId`, `companyId`, `zoneId`, `vehicleClass` (2W/3W/TEMPO/MINI_TRUCK/TRUCK), `baseFare`, `perKm`, `minKm` (default 1), `weightSlabs[] {upToKg,fee}`, `volumeSlabs[] {upToKg,fee}`, `loadingFee`, `helperFee`, `waitingFeePerMin`, `fragileFee`, `coldChainFee`, `nightFee`, `taxPct`, `cancellationPolicy[] {stage,feeType,feeValue?}`, `commissionPct`, `activeFrom`/`activeTo`, `active`, `createdBy`, `updatedBy`.
- Indexes: `ix_deliverypricingrules_lookup` `{companyId, zoneId, vehicleClass, active}`, `ix_deliverypricingrules_active_window` `{activeFrom, activeTo}`.
- Rules are never deleted; updates mutate in place and audit before/after. Quote snapshots in later chunks keep pricing immutable.

### `deliveryslots`
- `slotId`, `companyId`, `zoneId`, `date` (`YYYY-MM-DD`), `startTime`/`endTime` (`HH:mm`), `capacity` (1..10000), `booked` (starts 0, not writable via admin DTO), `cutoffAt` (derived from zone daily cutoff in zone timezone), `vehicleClasses[]` (defaults to zone classes), `vehicleClassRules[]` (same values; plan field alias), `createdBy`, `updatedBy`.
- Indexes: `ux_deliveryslots_zone_window` unique `{zoneId, date, startTime, endTime}`, `ix_deliveryslots_zone_date` `{zoneId, date, startTime}`.

## 3. Validation rules

- **PINs**: at least one valid 6-digit Indian PIN (`^[1-9][0-9]{5}$`), max 500, trimmed/deduped/sorted.
- **Polygon GeoJSON**: accepts `Polygon`, `MultiPolygon`, or `Feature` wrapping one. Every ring must have ≥4 positions, be closed (first=last), have ≥3 distinct vertices, enclose non-zero area; coordinates must be numeric and range-valid (`lng -180..180`, `lat -90..90`). Passing `null` on update clears the polygon/bbox.
- **Zone overlap**: active zones in the same company may not share a PIN **or** have intersecting polygons (ray-casting + segment intersection, bbox precheck). Inactive zones may overlap; re-activating/updating is re-checked. Different companies are isolated. Error message identifies the conflicting PIN or active zone.
- **Vehicle classes**: only delivery classes (`2W`, `3W`, `TEMPO`, `MINI_TRUCK`, `TRUCK`); explicit empty array is rejected; omission uses defaults.
- **Pricing rules**: zone must exist in same company; non-negative fares/fees; slabs sorted ascending and duplicate `upToKg` boundaries rejected; cancellation stages/fee types validated and duplicate stages rejected; `activeTo > activeFrom`; active rules for the same company+zone+vehicleClass may not have overlapping active windows (missing bound = open-ended; adjacent windows allowed; inactive draft rules allowed). Update excludes the rule itself.
- **Slots**: zone must exist in same company; real calendar date validated (`2026-02-30` rejected); `endTime > startTime`; integer capacity `1..10000`; overlapping time windows for same company+zone+date rejected (adjacent windows allowed); update cannot lower capacity below `booked`; `cutoffAt` derived from zone `cutoffTime` + timezone (IST `+05:30` for Asia/Kolkata, UTC otherwise).
- Strict tenant scoping on get/list/update (`companyId` always included); cross-tenant ids return `NotFoundException`.

## 4. Audit

Every create/update writes an explicit `AuditLogService.write` entry (`delivery.zone.create|update`, `delivery.pricingRule.create|update`, `delivery.slot.create|update`) with `companyId`, `actorId`, entity, entityId (business id) and before/after summaries. The global `AuditInterceptor` remains additive for HTTP mutations.

## 5. Pilot seed (D6 / D10)

`car-rental-backend/scripts/seed-delivery-pilot.js` idempotently seeds (with `$setOnInsert`, never overwriting admin edits):

- `zone_blr_pilot` — name `Bengaluru Urban (pilot)`, **132 Bengaluru pins** from the pincode catalog, provisional boundary polygon, `maxRoadKm 40`, `vehicleClasses ['2W','3W']`, cutoff `21:00`, `Asia/Kolkata`, active.
- `rule_blr_pilot_2w` / `rule_blr_pilot_3w` — provisional pricing rules (base 30/50, perKm 12/15, slabs, helper/waiting/fragile/cold-chain/night fees, 18% GST reference, proposed cancellation policy from D9, 12% commission).
- Final city/zone requires Ops confirmation (D10 remains provisional; D6/D8/D9 owner items remain as in DECISIONS.md).

Usage:

```bash
node scripts/seed-delivery-pilot.js --dry-run
node scripts/seed-delivery-pilot.js --uri "$MONGODB_URI" --company-id comp_demo_seed01
```

## 6. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand delivery-admin` | **18 tests passed** — geometry/PIN/polygon validation, overlap detection (pincode/polygon/nested/multi), zone CRUD/defaults/tenant isolation/audit, pricing CRUD/slabs/windows/overlap, slot CRUD/cutoff/booked/capacity/overlap, schema index parity with manifest, controller idempotency + route parity |
| Backend `npx jest --runInBand delivery` | **6 suites / 69 tests passed** |
| Backend `npm run build` | exit 0 |
| Seed dry-run (`scripts/seed-delivery-pilot.js --dry-run`) | OK: 132 Bengaluru PINs, zone + 2 pricing rules |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** |

## 7. Next

**Chunk 2.2** — address/geo validation + pincode distance primitives (Haversine + provider adapter, confidence fields, known PIN distance sanity tests).
