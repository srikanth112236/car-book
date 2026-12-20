# Local Rides Route/Zone Resolver & Routing-Backed Serviceability (Phase 1.5)

Date: 20 Dec 2026
Status: **Phase 1.5 complete - Phase 1 fully complete.** Public serviceability is now routing-backed with clear out-of-zone/different-zone reason codes, road vs approximate labelling, fail-closed routing policy, and `maxRoadKm` enforcement. Quote creation uses the same explicit zone resolution reasons.

## 1. What landed

| Area | Files |
|---|---|
| Zone resolution reason codes + resolver (`PICKUP_OUTSIDE_ZONE`, `DROP_OUTSIDE_ZONE`, `DIFFERENT_ZONES`) + serviceability reason codes | `src/rides/zones/ride-zone.rules.ts` (`resolveRideZoneForLocations`, `isRideZoneResolutionFailure`, `RIDE_SERVICEABILITY_REASONS`) |
| Zone service: `resolveZoneForTrip`, `findZoneForTrip`, `resolveZoneByPincode` (pincode -> active zone) | `src/rides/zones/ride-zones.service.ts` |
| Routing-backed serviceability service | `src/rides/zones/ride-serviceability.service.ts` |
| Controller now injects serviceability service (same route/guards) | `src/rides/zones/ride-serviceability.controller.ts` |
| Module wires `DeliveryAddressModule` (routing) + serviceability provider | `src/rides/zones/ride-zones.module.ts` |
| Quote service uses explicit resolution + includes `reasonCode` in 422 errors | `src/rides/quotes/ride-quotes.service.ts` |
| DTO `distanceSource` widened | `src/rides/contracts/ride.dto.ts` (`road`, `haversine_approx`, `routing-unavailable`, `not-evaluated`) + OpenAPI regenerated |
| Tests | `ride-serviceability.service.spec.ts`, updated `ride-zone.rules.spec.ts`, `ride-zones.service.spec.ts`, `ride-quotes.service.spec.ts` |

## 2. Zone resolution (pincode/polygon -> one active zone)

`resolveRideZoneForLocations(activeZones, pickup, drop)`:
- Active zones sorted deterministically by `zoneId` then `companyId`.
- A zone covers a location when pincode is listed (if provided) and coords fall inside the polygon (if zone has a polygon); coords-only without polygon cannot be verified.
- Result:
  - `{ ok: true, zone, pickupZone, dropZone }` when one active zone covers both ends.
  - `{ ok: false, reasonCode: 'PICKUP_OUTSIDE_ZONE' }` when pickup matches no active zone.
  - `{ ok: false, reasonCode: 'DROP_OUTSIDE_ZONE', pickupZone }` when pickup matches but drop is not in any active zone of that company.
  - `{ ok: false, reasonCode: 'DIFFERENT_ZONES', pickupZone, dropZone }` when pickup and drop each match active zones of the same company but not the same zone (local rides are zone-local).
- `RideZonesService.resolveZoneByPincode(pincode, {companyId?})` returns the first active zone listing that PIN (validated `^[1-9][0-9]{5}$`) or null.
- `findZoneForTrip` remains a convenience wrapper returning zone or null; quote creation uses `resolveZoneForTrip` to surface the exact reason.

## 3. Serviceability response matrix (`POST /api/v1/public/rides/serviceability`)

Endpoint stays `@Public`, 60/min throttle, `RIDES_ENABLED` guard, optional `?companyId=`, HTTP 200 with `RideServiceabilityResponseDto`.

| Situation | `serviceable` | `reasonCode` | Other fields |
|---|---:|---|---|
| Active zone covers pickup+drop, class allowed, road route ok, distance <= maxRoadKm | `true` | absent | `zoneId`, road `distanceKm`, road ETA `durationMin`, `distanceSource:'road'`, `approximate:false` (live provider) or `distanceSource:'haversine_approx'`, `approximate:true` (dev/fallback), `currency:'INR'`, `enabledVehicleClasses` |
| Pickup outside all active zones | `false` | `PICKUP_OUTSIDE_ZONE` | `distanceSource:'not-evaluated'`, `approximate:false`, `currency:'INR'`, `enabledVehicleClasses:[]` |
| Drop outside company's active zones | `false` | `DROP_OUTSIDE_ZONE` | + `zoneId` (pickup zone), `not-evaluated`, `enabledVehicleClasses:[]` |
| Pickup/drop each in active zones but different zones | `false` | `DIFFERENT_ZONES` | + `zoneId` (pickup zone), `not-evaluated`, `enabledVehicleClasses:[]` |
| Requested `vehicleClass` not in `zone.enabledVehicleClasses` | `false` | `VEHICLE_CLASS_NOT_ENABLED` | `zoneId`, `not-evaluated`, configured `enabledVehicleClasses` |
| Routing provider unavailable/error/invalid result (fail closed) | `false` | `ROUTING_UNAVAILABLE` | `zoneId`, `distanceSource:'routing-unavailable'`, `approximate:false`, configured `enabledVehicleClasses` |
| Road distance > `zone.maxRoadKm` | `false` | `MAX_ROAD_KM_EXCEEDED` | `zoneId`, measured `distanceKm`/`durationMin`, left/right labels (`road`/`haversine_approx`), configured `enabledVehicleClasses` |

No live driver/vehicle availability (`classes`) is returned or implied; ETA comes only from the routing result (never fabricated).

## 4. Routing policy (reused `DeliveryDistanceService`)

- `distance.route(origin, destination, { allowApproximate: zone.fallbackDistanceAllowed === true, env })`.
- Dev/non-prod deterministic provider returns `approximate:true` (labelled `distanceSource:'haversine_approx'`).
- Production: missing/failing/non-live provider -> fail closed (`serviceable:false, reasonCode:'ROUTING_UNAVAILABLE'`; quote endpoint throws 503 `RIDE_ROUTING_UNAVAILABLE`) unless the zone explicitly allows approximate fallback (`fallbackDistanceAllowed=true`, then the labelled Haversine road estimate is used with `approximate:true`).
- Invalid provider output (NaN/negative) is treated as unavailable.
- Env currently uses the existing delivery routing provider config (`DELIVERY_ROUTING_PROVIDER` etc.); a rides-specific provider/budget config can be added later without changing this service.

## 5. Quote endpoint integration

`RideQuotesService.createQuote` now calls `resolveZoneForTrip`; when not serviceable it returns 422 `{ code: 'RIDE_ZONE_NOT_SERVICEABLE', reasonCode: 'PICKUP_OUTSIDE_ZONE'|'DROP_OUTSIDE_ZONE'|'DIFFERENT_ZONES', ... }`. Vehicle/payment policy errors also include `reasonCode` (`VEHICLE_CLASS_NOT_ENABLED`, `PAYMENT_MODE_NOT_ALLOWED`); max distance keeps `reasonCode: 'MAX_ROAD_KM_EXCEEDED'`. Everything else from Phase 1.4 is unchanged.

## 6. Verification (Phase 1.5)

- `npx jest --runInBand "src/rides"` -> **21 suites / 126 tests passed** (new serviceability spec 7 tests: road exact, approximate fallback policy, out-of-zone/different-zone reasons, class not enabled, routing unavailable/invalid values, maxRoadKm boundary + approximate over-limit, input validation; updated resolver tests, zone service resolver/pincode tests, quote reasonCode tests).
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0.
- OpenAPI regenerated: 52 routes / 46 paths / 57 schemas (serviceability `distanceSource` enum widened).
- Live MongoDB / live routing provider calls not run in this environment (provider mocked in tests; dev provider available at runtime).

## 7. Phase 1 close-out

Phase 1 (P1.1-P1.5) is complete: zone capability schema/CRUD/pincode serviceability, versioned rate cards + Tier 1/2/3 presets/seed CLI, pure fare engine, signed single-use quote service + immutable snapshots, and routing-backed route/zone resolver with clear reason codes and fail-closed behaviour. Next: Phase 2 - local ride domain, atomic dispatch and trip lifecycle.
