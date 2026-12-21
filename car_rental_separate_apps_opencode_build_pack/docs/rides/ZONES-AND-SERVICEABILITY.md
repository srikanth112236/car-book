# Local Rides Zones + Pincode Serviceability (Phase 1.1)

Date: 20 Dec 2026
Status: **Phase 1.1 complete** - `RideZone` schema, tenant-scoped admin CRUD, pincode/polygon serviceability, rides idempotency interceptor + tests landed. Controllers wired into `RideZonesModule` (registered in `app.module.ts`).

## 1. What landed

| Area | Files |
|---|---|
| Zone schema (collection `ridezones`, manifest-matching indexes) | `src/rides/zones/schemas/ride-zone.schema.ts` |
| Pure validation / coverage / overlap / haversine rules | `src/rides/zones/ride-zone.rules.ts` |
| Tenant-scoped CRUD + serviceability service (audited) | `src/rides/zones/ride-zones.service.ts` |
| Admin zone controller (`/api/v1/admin/rides/zones`) | `src/rides/zones/ride-zones.admin.controller.ts` |
| Public serviceability controller (`/api/v1/public/rides/serviceability`) | `src/rides/zones/ride-serviceability.controller.ts` |
| Rides module wiring + app.module registration | `src/rides/zones/ride-zones.module.ts`, `src/app.module.ts` |
| Rides idempotency (collection `ride_idempotency_keys`) | `src/rides/idempotency/**` |
| Version header interceptor | `src/rides/contracts/ride-contract-headers.interceptor.ts` |
| Tests | `ride-zone.rules.spec.ts`, `ride-zones.service.spec.ts`, `ride-zones.wiring.spec.ts`, `rides-schema-index-sync.spec.ts`, `ride-idempotency.rules.spec.ts`, `ride-idempotency.service.spec.ts` |

DTO additions (additive v1, OpenAPI regenerated): `RideZoneDto` gained `polygonGeoJson?`, `bbox?`, `createdAt?`, `updatedAt?`; `RideZoneUpsertDto` gained `polygonGeoJson?` (null/absent handling on update clears polygon + bbox); `RideServiceabilityResponseDto` gained `reasonCode?`. Phase 5.6 adds optional `launchConfig` on `RideZoneDto`/`RideZoneUpsertDto` (compliance-gated launch mode: launchMode, cashAndPersonalQrEnabled, settlementFeatures, approval refs, notes; validated by `normalizeRideZoneLaunchConfig`, snapshotted into new rides; see `COMPLIANCE-GATED-LAUNCH-MODE.md`).

## 2. Zone schema + validation defaults

`RideZone` (`ridezones`) is tenant-scoped by `companyId`; indexes match `rides-index-manifest.ts` (`ux_ridezones_company_zone`, `ix_ridezones_company_active`, `ix_ridezones_company_pincodes`, `ix_ridezones_company_city_tier`) and are checked by `rides-schema-index-sync.spec.ts`.

| Field | Rule / default |
|---|---|
| `zoneId` | generated `zone_<ts>_<rand>`; unique per company |
| `name`, `city` | required create; 2-120 / 2-80 chars |
| `tier` | required create; `tier_1` \| `tier_2` \| `tier_3` |
| `pincodes` | required create; >=1 valid 6-digit Indian PIN, deduped/sorted, max 500 |
| `polygonGeoJson`, `bbox` | optional GeoJSON Polygon/MultiPolygon (reuses delivery `normalizeZonePolygon` validation + bbox derivation) |
| `maxRoadKm` | default 60, range 1-200 |
| `enabledVehicleClasses` | default `['BIKE','AUTO']`; non-empty subset of `BIKE/AUTO/CAB_MINI/CAB_PRIME/CAB_SUV` |
| `paymentMethods` | default `['online']`; non-empty subset of `online/company_qr/cash` (runtime still gated by feature flag + settlement compliance) |
| `serviceHours`, `supportCoverageWindow` | schedule object `{ allDay, start, end, timezone }`; default all-day `00:00-23:59 Asia/Kolkata`; non-allDay requires valid `HH:mm` start/end (start != end, overnight windows allowed) |
| `fallbackDistanceAllowed` | default `false` (approximate distance only when zone explicitly allows it; P1.5 routing) |
| `permitFlags` | object of booleans, keys `^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$`, max 30 entries (e.g. `{ bikeTaxi: true, auto: true }`) |
| `launchConfig` | optional compliance-gated launch config (Phase 5.6): `launchMode` (`disabled` default), `cashAndPersonalQrEnabled` (default false), `settlementFeatures{splitSettlement,instantPayout,manualBatchPayout}` (default false), `approvals` evidence refs (strings max 160), `notes?` max 500; unknown keys rejected 400 `RIDE_LAUNCH_CONFIG_INVALID`; absence fails closed in production (`ZONE_LAUNCH_CONFIG_MISSING`) |
| `cancellationPolicy` | default `{ freeWindowMinutes: 3, freeIfDriverNotMovedMinutes: 3, customerFeePaise: 0, driverPenaltyPaise: 0, noShowFeePaise: 0, wrongWayWaiverEnabled: true, wrongWayHeadingThresholdDegrees: 120, wrongWayMinSpeedKmh: 5, customerFeeMatrix: { afterAssignBeforeArrivalPaise: 0, arrivedPickupNoShowPaise: 0, perVehicleClass: {} }, driverPenaltyPolicy: { postAcceptCancelPenaltyPaise: 0, postAcceptCancelCooldownMinutes: 0, noShowPenaltyPaise: 0, noShowCooldownMinutes: 0, appealWindowHours: 48, exemptReasonCodes: [] } }` (Phase 6.3); integer/number bounds, matrix vehicle classes locked to `BIKE|AUTO|CAB_MINI|CAB_PRIME|CAB_SUV`, unknown keys rejected; snapshotted onto new rides. See `docs/rides/CANCELLATION-POLICY-AND-PENALTIES.md` |
| `commissionRuleRef` | default `marginal_15_12_10_v1`, max 120 chars |
| `minimumSupply` | supply readiness thresholds `{ minOnlineRiders, minVerifiedVehicles, minRidersPerPincode, minVerifiedVehiclesPerPincode }`, non-negative integers, defaults 0 (used by Phase 8.8 pilot activation readiness checks; legacy zones without `minVerifiedVehiclesPerPincode` fall back to `minRidersPerPincode` in pilot readiness) |
| `active` | default `true`; unique partial overlap prevention applies across active zones per company |
| audit | `rides.zone.create` / `rides.zone.update` with before/after summary; `createdBy`/`updatedBy` |

Active zones for the same company cannot share a pincode or overlap polygons (`zonesOverlap` validation) - 400 `Zone overlap: ...`. Inactive zones are allowed for staging/history.

## 3. Admin API (implemented)

| Method | Path | Guard / contract |
|---|---|---|
| GET | `/api/v1/admin/rides/zones` | `rides.zones.manage` permission + `RIDES_ENABLED` flag; optional query `active`, `tier`, `city`, `pincode`; tenant-scoped |
| POST | `/api/v1/admin/rides/zones` | same guards + `Idempotency-Key` required via `RideIdempotencyInterceptor`; 201 |
| GET | `/api/v1/admin/rides/zones/:id` | same guards; accepts `zoneId` or Mongo `_id` |
| PATCH | `/api/v1/admin/rides/zones/:id` | same guards + `Idempotency-Key` required; partial update re-checks overlap when active; 200 |

All responses pass through `RideContractHeadersInterceptor` (`X-API-Version: 1`; `X-Correlation-Id` from global `CorrelationInterceptor`). Cross-tenant `get/update` returns 404; missing `companyId` gives 403. Platform-admin chat not changed.

## 4. Public pincode/routing serviceability

**Updated in Phase 1.5** (see `docs/rides/ROUTING-AND-SERVICEABILITY.md`): `POST /api/v1/public/rides/serviceability` now uses `RideServiceabilityService` with routing-provider road distance/ETA (`DeliveryDistanceService`), explicit reason codes (`PICKUP_OUTSIDE_ZONE`, `DROP_OUTSIDE_ZONE`, `DIFFERENT_ZONES`, `VEHICLE_CLASS_NOT_ENABLED`, `ROUTING_UNAVAILABLE`, `MAX_ROAD_KM_EXCEEDED`), `maxRoadKm` enforcement, and road vs approximate labelling (`distanceSource: road | haversine_approx | routing-unavailable | not-evaluated`). The Phase 1.1 Haversine-only behaviour described below is superseded.

Phase 1.1 initial scope (superseded for distance): active zones + pincode/polygon coverage; pickup and drop must be covered by the same active zone; no fabricated ETA or live availability.

## 5. Rides idempotency (shared infrastructure landed with P1.1)

- Collection `ride_idempotency_keys` (`RideIdempotencyRecordSchema`, manifest-matching indexes: unique `(scope,keyHash)`, TTL `expiresAt`, createdAt index).
- `RideIdempotencyService`: first request claims key with lease -> completes with status/body; duplicate same payload/scope replays stored response (`Idempotency-Replayed: true`); same key + different payload/scope -> 409 `IDEMPOTENCY_KEY_REUSED`; concurrent duplicate waits up to `RIDE_IDEMPOTENCY_WAIT_MS` then 409 `IDEMPOTENCY_IN_PROGRESS`; stale lease/expired record can be taken over; 5xx releases reservation so retry is safe; <500 HttpExceptions stored as error replays.
- TTL uses `RIDE_IDEMPOTENCY_TTL_HOURS` (default 24h, clamp 1-168h from manifest). Optional env: `RIDE_IDEMPOTENCY_LEASE_SECONDS` (default 60, clamp 5-600), `RIDE_IDEMPOTENCY_WAIT_MS` (default 3000, clamp 0-10000).
- `RideIdempotencyInterceptor` applied to admin zone POST/PATCH (contract requires Idempotency-Key on mutations); reusable for all future rides mutations.

## 6. Verification (Phase 1.1)

- `node scripts/generate-rides-openapi.js` -> 52 routes / 46 paths / 57 schemas (still green after additive DTO fields).
- `npx jest --runInBand "src/rides"` -> **13 suites / 86 tests passed** (added 6 zone/idempotency suites / 36 tests: rules validation/coverage/haversine, service CRUD/scoping/overlap/serviceability, controller metadata wiring, schema-index sync with manifest, idempotency rules + replay/conflict/lease service tests).
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0.
- No MongoDB instance required for tests (service + idempotency use in-memory model doubles); live migration `rides:migrate:up` still pending an actual MongoDB environment.

## 7. Next (Phase 1.2)

Rate cards per `(zone/tier, vehicleClass)` versioned + admin CRUD + Tier 1/2/3 seed templates, then P1.3 pure fare engine, P1.4 quote token service, P1.5 routing-backed serviceability.
