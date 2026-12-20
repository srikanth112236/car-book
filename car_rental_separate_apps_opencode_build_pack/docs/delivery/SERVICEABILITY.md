# Delivery Serviceability API + 40 km Road Cap (Chunk 2.3)

Date: 19 Dec 2026
Status: **Track 2 / Chunk 2.3 complete - serviceability endpoint with zone/class/prohibited/ETA checks + 40 km fail-closed policy**

Sources of truth:
- Endpoint: `car-rental-backend/src/delivery/serviceability/delivery-serviceability.controller.ts`
- Service: `car-rental-backend/src/delivery/serviceability/delivery-serviceability.service.ts`
- Capacity/prohibited rules: `car-rental-backend/src/delivery/serviceability/serviceability-rules.ts`
- Module: `car-rental-backend/src/delivery/serviceability/delivery-serviceability.module.ts`
- Consumes: `delivery/address/*` primitives (2.2), `delivery/admin/schemas/service-zone.schema.ts` (2.1)
- Tests: `car-rental-backend/src/delivery/serviceability/delivery-serviceability.spec.ts`

---

## 1. API contract

`POST /api/v1/public/marketplace/delivery/serviceability`
- Public (`@Public()`), throttled 60/min, returns **HTTP 200** (`@HttpCode(200)`), echoes `X-API-Version: 1`.
- Request: `DeliveryServiceabilityRequestDto` (`pickup`, `drop`, `parcel`, optional `pickupSlotAt`); optional query `companyId` to restrict zone lookup to one tenant (pilot public caller).
- Response: `DeliveryServiceabilityResponseDto`:
  `serviceable`, `reasonCode?`, `distanceKm?`, `durationMin?`, `approximate`, `distanceSource`, `eligibleVehicleClasses[]`, `prohibitedCheck {allowed, flags[]}`, `pickupZoneId?`, `dropZoneId?`, `addressConfidence?`, `etaMinMinutes?`, `etaMaxMinutes?` + additive `warnings[]` when addresses used centroids.
- Validation of body DTO happens via global ValidationPipe; direct service calls re-check parcel/dimension values with clear `BadRequestException`s.

## 2. Reason codes / decision precedence

| Order | Condition | `serviceable` | `reasonCode` |
|---|---|---|---|
| 1 | invalid/unknown/ambiguous address, city/state mismatch, bad parcel | HTTP 400 | - |
| 2 | prohibited/missing attestation | false | `PROHIBITED_ITEM` |
| 3 | pickup not covered by active zone | false | `PICKUP_OUTSIDE_SERVICE_ZONE` |
| 4 | drop not covered by active zone (same company) | false | `DROP_OUTSIDE_SERVICE_ZONE` |
| 5 | routing provider unavailable/fails and approximation not allowed | false | `ROUTING_UNAVAILABLE` |
| 6 | road distance > 40.0 km | false | `OUTSIDE_SERVICE_RADIUS` |
| 7 | no enabled class fits parcel capacity | false | `NO_ELIGIBLE_VEHICLE_CLASS` |
| 8 | all checks pass | true | (omitted) |

- Fail-closed/policy responses still return honesty metadata: `approximate: false`, `distanceSource: 'not-evaluated'` or `'routing-unavailable'`, zones/confidence where known, empty eligible classes.
- **Strict 40 km boundary**: <= 40.0 km (39.9, 40.0) serviceable; 40.1 km rejected `OUTSIDE_SERVICE_RADIUS`.

## 3. D2 road-ETA policy

- Uses `DeliveryDistanceService` + provider abstraction.
- **Dev/staging**: deterministic dev adapter is used and response is labelled `approximate: true`, `distanceSource: 'haversine-dev'` (internal provider name remains `dev-haversine` for Track 0 compatibility).
- **Live provider**: returns real road distance/duration (`approx` per provider result; provider failure falls through below).
- **Production provider unavailable/error**: fails closed with `reasonCode: 'ROUTING_UNAVAILABLE'` (no silent straight-line promise) unless **both** pickup and drop zones have `allowApproximateDistance: true` (admin flag, default false); then the explicitly labelled Haversine fallback (`approximate: true`, `distanceSource: 'haversine-fallback'`) is allowed. The flag never enables production dispatch (serviceability is estimate-only; dispatch/booking gates in later chunks still require live road data).

## 4. Zone matching + vehicle classes

- Active `servicezones` are filtered by `companyId` when supplied; when omitted active zones from all tenants are considered, then drop zone must belong to the same company as pickup zone.
- Coverage matches if address pincode is in `zone.pincodes` **or** address geo lies inside `zone.polygonGeoJson` (uses `geoJsonContainsPoint`, boundary-inclusive). Pincode matches win ties; deterministic `zoneId` tiebreak.
- Eligible vehicle classes = canonical order intersection of pickup/drop zone `vehicleClasses` ∩ capacity fit:
  - Parcel volume = `lengthCm × widthCm × heightCm / 1,000,000` cbm.
  - Provisional class limits: 2W 20 kg / 0.12 cbm / 120 cm; 3W 300 kg / 1.5 cbm / 240 cm; TEMPO 750 kg / 4 cbm / 300 cm; MINI_TRUCK 1500 kg / 8 cbm / 450 cm; TRUCK 7500 kg / 25 cbm / 600 cm.
  - If no class fits → `NO_ELIGIBLE_VEHICLE_CLASS` (e.g., pilot zone 2W/3W with 500 kg parcel).

## 5. Prohibited-item guard

- Mandatory attestation (`prohibitedAttestation === true`) else flag `ATTESTATION_REQUIRED`.
- Description keyword scan for provisional safety terms (`explosive(s)`, `firearm`, `weapon`, `ammunition`, `narcotic(s)`, `illegal drug`, `flammable`, `hazardous chemical`, `corrosive acid`, `live animal`) → `PROHIBITED_DESCRIPTION`.
- Env override: `DELIVERY_PROHIBITED_KEYWORDS` comma-separated replaces the provisional list.
- **D8 legal prohibited-items schedule remains open** — this is a conservative baseline check, not the final legal list.

## 6. Address confidence + ETA

- `addressConfidence` = minimum of pickup/drop `addressConfidence` from Chunk 2.2 (explicit pin 0.95; post-office 0.85; district 0.60; city 0.45).
- `etaMinMinutes = durationMin`; `etaMaxMinutes = durationMin === 0 ? 0 : max(durationMin + 2, ceil(durationMin × 1.2))`.

## 7. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand delivery-serviceability` | **12 tests passed** — capacity/volume/dimension fit, zone class intersection, prohibited attestation/description/env override, serviceable happy path, 39.9/40.0/40.1 km boundary, zone/polygon/cross-company/company-scope reasons, provider failure fail-closed `ROUTING_UNAVAILABLE`, zone-flag approximate fallback, dev adapter labelled `haversine-dev`, address confidence min, malformed input errors, controller metadata/delegation |
| Backend `npx jest --runInBand delivery` | **8 suites / 95 tests passed** |
| Backend `npm run build` | exit 0 |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** |

## 8. Next

**Chunk 2.4** — Transparent quote engine + signed quote token TTL (pricing rule lookup, slabs/fees/GST/cancellation schedule, declared-value disclosure, signed token binding, property tests).
