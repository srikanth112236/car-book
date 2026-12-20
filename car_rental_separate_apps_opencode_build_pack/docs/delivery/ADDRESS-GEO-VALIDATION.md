# Address/Geo Validation + Pincode Distance Primitives (Chunk 2.2)

Date: 19 Dec 2026
Status: **Track 2 / Chunk 2.2 complete - address capture confidence + Haversine/provider distance primitives verified**

Sources of truth:
- Distance primitives: `car-rental-backend/src/delivery/address/distance-primitives.ts`
- Provider adapter: `car-rental-backend/src/delivery/address/delivery-distance.service.ts`
- Address validation: `car-rental-backend/src/delivery/address/delivery-address.service.ts`
- Module: `car-rental-backend/src/delivery/address/delivery-address.module.ts`
- Tests: `car-rental-backend/src/delivery/address/delivery-address.spec.ts`

No new HTTP route was added in this chunk; the module exports `DeliveryAddressService` and `DeliveryDistanceService` for Chunk 2.3 serviceability and 2.4 quote.

---

## 1. Distance primitives

### Straight-line Haversine (never called road distance)
- `straightLineMeasurement(origin, destination)` -> `{ distanceKm, approximate: true, basis: 'straight-line-haversine' }`
- `pincodeStraightLineDistance(fromPin, toPin)` resolves both PIN centroids via the Chunk 1.1 19,586-PIN directory and returns `{ from, to, distanceKm, approximate: true, basis: 'straight-line-centroid', note }`.
- Invalid coordinates / malformed / unknown PINs throw clear `BadRequestException`s.

### Road distance via routing provider + honest fallback
`DeliveryDistanceService.route(origin, destination, options?)`:
- Validates lat/lng (`BadRequestException` on invalid).
- Uses the provider abstraction from `DeliveryProvidersService` when usable:
  - dev adapter (deterministic fixture outside production) -> labelled `approximate: true`, `basis: 'dev-approx-road'`, `source: 'dev-haversine'`; dev adapter approximation is allowed by D2 (serviceability exposes it as `distanceSource: 'haversine-dev'`)
  - live adapter -> `basis: 'provider-road'`, `source/provider` from adapter, `approximate` from adapter result
  - malformed provider results are ignored
- Fallback when no usable provider or provider throws:
  - straight-line Haversine × `DELIVERY_ROAD_ETA_FACTOR` (default **1.25**, valid 1..3)
  - duration = `max(3, round(roadKm / DELIVERY_AVG_SPEED_KPH × 60))` (default **22 km/h**, valid 5..120), 0 for same point
  - labelled `{ approximate: true, source: 'haversine-fallback', basis: 'haversine-road-estimate', fallbackUsed: true }`
- **Fail-closed D2 guard** (`options.allowApproximate === false`):
  - missing provider, provider failure, or live approximate-only provider result throws `ServiceUnavailableException` with `{ code: 'ROUTING_PROVIDER_UNAVAILABLE' }` (serviceability maps this to `ROUTING_UNAVAILABLE`)
  - dev adapters are allowed by D2 outside production and stay labelled approximate
  - default `allowApproximate` is `true` for discovery/estimate callers that explicitly surface the approximation label; serviceability (2.3) passes zone `allowApproximateDistance`.
- `routePincodes(fromPin, toPin, options?)` resolves PIN centroids and routes between them, returning `{ from, to, ...measurement }`.

### Known pincode sanity values (verified by tests)
| Route | Centroid straight-line km | Test band |
|---|---|---|
| 560001 (Bengaluru) → 110001 (New Delhi) | **1741.31** | 1700–1790 |
| 400001 (Mumbai) → 110001 (New Delhi) | **1165.55** | 1120–1210 |
| 560001 (Bengaluru) → 600001 (Chennai) | **292.47** | 280–305 |
| 560001 → 560034 (Bengaluru local) | **6.59** | 5–9 |

## 2. Address capture + validation

`DeliveryAddressService` (`validateAddress` / `resolveAddress` / `captureAddress`):
- Input matches `DeliveryAddressDto` (`line1?`, `locality?`, `city?`, `state?`, `pincode`, `geo? {lat,lng}`, `contactName?`, `contactPhone?`, `notes?`).
- Returns `ResolvedDeliveryAddress`:
  - `pincode`, normalized text fields, `city/state/district/areaType`, `canonicalCity/canonicalState/canonicalStateCode`, `displayAddress`
  - `geo {lat,lng}`, `geoJson Point`, `h3r8/h3r9`
  - `accuracyKm`, `precision` (`post-office|geonames|district|city|prefix|state|coordinates`), `source`, `confidence` + `addressConfidence` alias, `confidenceLevel` (`high|medium|low`), `approximate`, `resolvedFrom` (`geo|pincode-centroid`), `warnings[]`
- **Confidence model**:
  | Resolution | precision | accuracy | confidence | approximate |
  |---|---|---|---|---|
  | explicit map pin | `coordinates` | 0.05 km | 0.95 (high) | false |
  | post-office centroid | `post-office` | 1 km | 0.85 (high) | true |
  | GeoNames centroid | `geonames` | record | 0.80 (high) | true |
  | district fallback | `district` | record | 0.60 (medium) | true |
  | city fallback | `city` | record | 0.45 (low) | true |
  | prefix fallback (no pin) | `prefix` | record | rejected as ambiguous | - |
  | state fallback (no pin) | `state` | record | rejected as ambiguous | - |
- **City/state consistency**: city is checked against the PIN record's city/district/state (city aliases like `Bangalore -> Bengaluru` accepted via the location catalog); state checked against state name/code. Mismatches throw clear errors e.g. `city 'Mumbai' does not match pincode 560001 (Bengaluru, Karnataka)`.
- **Ambiguous fallback rejection**: prefix/state-level centroids without `geo` throw `ambiguous address: pincode ... only has a prefix-level centroid (±X km); add an explicit map pin (geo)`. Adding an explicit pin disambiguates.
- **Map-pin consistency**: explicit pin farther than `max(100 km, accuracyKm × 5)` from the pincode centroid throws `ambiguous address: map pin is X km from pincode ... centroid ...`; closer mismatches (>5 km) add a warning.
- **Validation errors**: missing/invalid pincode, unknown pincode, invalid geo lat/lng, invalid `contactPhone` (10-digit Indian mobile) all throw field-specific `BadRequestException` with optional `pickup:`/`drop:` label prefix.
- **`validateAddressPair(pickup, drop)`**: validates both with labels and returns `{ pickup, drop, straightLineKm, distanceKm, approximate, basis: 'straight-line-centroid-or-pin' }`; `approximate` is false only when both sides have explicit pins.
- Normalizes text fields (trim + collapse spaces), clamps lengths, preserves contact fields for downstream booking.

## 3. Module export

`DeliveryAddressModule` imports `DeliveryProvidersModule`, provides and exports `DeliveryDistanceService` + `DeliveryAddressService`; registered in `AppModule`. `.env.example` adds `DELIVERY_ROAD_ETA_FACTOR=1.25` and `DELIVERY_AVG_SPEED_KPH=22`.

## 4. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand delivery-address` | **14 tests passed** — straight-line + known PIN sanity bands, centroid metadata/errors, road fallback/env, live/dev/failing/malformed provider behavior, fail-closed `ROUTING_PROVIDER_UNAVAILABLE`, address confidence/precision/warnings, explicit-pin consistency, city/state mismatch, ambiguous prefix rejection + disambiguation, pickup/drop pair, module exports |
| Backend `npx jest --runInBand delivery` | **7 suites / 83 tests passed** |
| Backend `npm run build` | exit 0 |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** |

## 5. Next

**Chunk 2.3** — Serviceability API + road-distance <=40 km cap: consume these primitives with service zones/pricing rules, produce `POST /api/v1/public/marketplace/delivery/serviceability` with eligible vehicle classes, prohibited check hook, zone resolution, ETA range, address confidence, and fail-closed provider policy.
