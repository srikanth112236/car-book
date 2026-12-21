# Local Rides Quote Service & Signed Quote Tokens (Phase 1.4)

Date: 20 Dec 2026
Status: **Phase 1.4 complete** - public quote endpoint, zone/route/rate-card resolution, pure fare calculation, HMAC signed single-use quote token, persisted immutable snapshot, verify/consume/get-snapshot APIs and tests landed. `RideQuotesModule` registered in `app.module.ts`.

Source of truth: `src/rides/quotes/**` (`ride-quote.rules.ts`, `ride-quotes.service.ts`, `ride-quote.controller.ts`, `ride-quotes.module.ts`, `schemas/ride-quote.schema.ts`).

## 1. Endpoint

`POST /api/v1/public/rides/quote` (optional `?companyId=`), `@Public`, throttled 120/min, `RIDES_ENABLED` flag guard (`RidesFeatureGuard`), `RideContractHeadersInterceptor`, HTTP 200 returns `RideQuoteResponseDto`:

```
quoteId, quoteToken, expiresAt, zoneId, vehicleClass, distanceKm, durationMin,
approximate, fare {14 paise fields + currency INR}, rateCardId, rateCardVersion,
passApplied, allowedPaymentModes[], cancellationPolicy{}, contractVersion
```

Requests use `RideQuoteRequestDto` (`pickup`, `drop`, `vehicleClass`, optional `paymentMode`, optional `pickupAt`). Client never supplies amounts.

## 2. Resolution flow (fail closed)

1. Validate points (lat/lng ranges, optional pincode `^[1-9][0-9]{5}$`, addressLabel <=200), vehicle class, optional payment mode.
2. `RideZonesService.resolveZoneForTrip` -> one active zone covering pickup AND drop (pincode/polygon rules). Missing -> **422 `RIDE_ZONE_NOT_SERVICEABLE`** with `reasonCode` (`PICKUP_OUTSIDE_ZONE` / `DROP_OUTSIDE_ZONE` / `DIFFERENT_ZONES`).
3. Vehicle class must be in `zone.enabledVehicleClasses` -> else **422 `RIDE_VEHICLE_CLASS_NOT_ENABLED`**; payment mode (if provided) must be in `zone.paymentMethods` -> else **422 `RIDE_PAYMENT_MODE_NOT_ALLOWED`**.
4. Routing via reused `DeliveryDistanceService.route(origin, destination, { allowApproximate: zone.fallbackDistanceAllowed === true })`:
   - dev/non-prod deterministic provider is labelled approximate;
   - production provider failure/absence fails closed (**503 `RIDE_ROUTING_UNAVAILABLE`**) unless the zone explicitly allows approximate fallback (`fallbackDistanceAllowed=true`), in which case the labelled Haversine road estimate is used with `approximate: true`;
   - invalid/negative provider distance/duration -> **503 `RIDE_ROUTING_UNAVAILABLE`**;
   - `distanceKm > zone.maxRoadKm` -> **422 `RIDE_ZONE_NOT_SERVICEABLE`** with `reasonCode: 'MAX_ROAD_KM_EXCEEDED'`.
   - Note: Phase 1.4 reuses delivery routing provider env (`DELIVERY_ROUTING_PROVIDER` etc); Phase 1.5 can split rides-specific provider config/budget.
5. Active rate card: query `ride_ratecards` (`companyId`, `vehicleClass`, `active: true`), resolve `pickActiveRateCard` at `now` with `zoneId` preference and `zone.tier` fallback. None -> **503 `RIDE_RATE_CARD_NOT_CONFIGURED`**.
6. Fare: `calculateRideFare` (Phase 1.3) on the rate-card snapshot with road km/duration; no waiting/pickup comp at quote time. Pass hook: anonymous public quotes default off (`passApplied=false`, `platformFeeWaived=false`). Phase 6.2: when the request carries an optional customer bearer JWT (`tryResolveRideCustomerFromAuthorization`) for the same company and `RIDES_PASS_ENABLED=true`, the quote evaluates `RidePassEntitlementService.evaluateBenefit(fee_waived_ride)` read-only; active pass + remaining quota (<=40/IST month) applies `platformFeeWaived=true`, `passApplied=true` (`platformFeeChargePaise:0`) and binds the quote/token to `customerId`. The entitlement is consumed atomically at ride creation (`referenceId=rideId`), not at quote time; create fails closed if quota/expiry changed.
7. TTL: `RIDE_QUOTE_TTL_SECONDS` (default **300s**, clamp 1-600s); `ttlSeconds` internal option overrides env. Expiry = `now + ttl`.
8. Sign token + store snapshot (`ride_quotes`).

## 3. Signed quote token

- Format: `base64url(JSON payload) + "." + base64url(HMAC-SHA256(body, secret))`; secret from `RIDE_QUOTE_SECRET` (fallback `RIDES_QUOTE_SECRET`); production requires explicit secret else **503 `RIDE_PROVIDER_NOT_CONFIGURED`**; non-prod dev fallback secret.
- Payload `v:1`: `quoteId, companyId, customerId?, zoneId, vehicleClass, paymentMode?, distanceKm, durationMin, rateCardId, rateCardVersion, fareSubtotalPaise, platformFeeChargePaise, totalChargePaise, iat, exp` (`customerId` is set only when the quote is bound to a pass-entitled customer; payload-vs-record equality is verified on every verify).
- Persisted `RideQuote` (`ride_quotes`, manifest-synced indexes): `quoteId`, `tokenHash` (SHA-256; raw token never stored), `companyId`, `customerId?` (unindexed additive Phase 6.2 field), `zoneId`, `cityTier`, `vehicleClass`, `paymentMode?`, `pickup`, `drop`, `distanceKm`, `durationMin`, `approximate`, `distanceSource`, `rateCardId`, `rateCardVersion`, `rateCardSnapshot`, `fareSnapshot`, `commissionBasePaise`, `appliedSnapshot`, `passApplied`, `platformFeeWaived`, `allowedPaymentModes`, `cancellationPolicy`, `contractVersion`, `expiresAt`, `usedAt?`, `rideId?`, `createdBy`, timestamps.
- Indexes: unique `quoteId`; unique `tokenHash`; `(companyId, createdAt)`; TTL `expiresAt` after 90 days default (`RIDE_QUOTE_RETENTION_DAYS` override; schema/index sync test asserts manifest parity).

## 4. Internal quote APIs (for Phase 2 ride creation)

| Method | Semantics |
|---|---|
| `verifyQuoteToken(token, {now?, env?})` | Verifies signature, payload shape, stored `tokenHash` timing-safe equality, payload-vs-record fields (company/zone/class/card id+version/subtotal/platform fee/total/payment mode), expiry and unused state. Returns immutable snapshot (`fare`, `rateCardSnapshot`, pickup/drop, allowed modes, cancellation policy, `usedAt: null`) without mutating. Errors: **400 `RIDE_QUOTE_INVALID`**, **409 `RIDE_QUOTE_EXPIRED`**, **409 `RIDE_QUOTE_ALREADY_USED`**. |
| `consumeQuoteToken(token, {now?, env?, rideId?, session?})` | Verify then atomic `updateOne({quoteId, usedAt: null, expiresAt: {$gt: now}}, {$set: {usedAt, rideId?}})`; exactly one caller wins; race/used/expired -> **409 `RIDE_QUOTE_ALREADY_USED`**. |
| `getQuoteSnapshot(quoteId)` | Read-only persisted snapshot without token hash/token; missing -> 404. |

Quote tokens are single-use and TTL-bound; fare snapshot is immutable (Phase 2 ride creation copies it; service stores target/status; card version changes never alter issued quotes).

## 5. Environment additions

| Env var | Purpose |
|---|---|
| `RIDE_QUOTE_SECRET` (fallback `RIDES_QUOTE_SECRET`) | HMAC secret for quote tokens; required in production |
| `RIDE_QUOTE_TTL_SECONDS` | Quote TTL override (default 300, max 600) |
| `RIDE_QUOTE_RETENTION_DAYS` | TTL retention after expiry (default 90, max 365; already in manifest doc) |
| `DELIVERY_ROUTING_PROVIDER` / routing keys | Reused routing provider config via `DeliveryDistanceService` in Phase 1.4 (documented; Phase 1.5 may add rides-specific config) |

## 6. Verification (Phase 1.4)

- `npx jest --runInBand "src/rides"` -> **20 suites / 120 tests passed** (quote rules 4 tests, quote service 7 tests, controller wiring 1 test, schema-index sync extended to `ride_quotes`; existing suites green).
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0; `npm run build` -> exit 0.
- OpenAPI regenerated: 52 routes / 46 paths / 57 schemas (RideApiError enum now includes 30th code `RIDE_RATE_CARD_NOT_CONFIGURED`; ERROR-CATALOGUE.md updated).
- Examples covered by tests: successful quote registers snapshot + hash (not token), zone/class/payment policy errors, routing fail-closed vs fallback + maxRoadKm, zone rate card > tier card, pass fee waiver, TTL default/env/clamp/override, signature tamper/malformed/wrong-secret, expiry, stored-hash mismatch, atomic consume race, replay already-used, sanitized snapshot.

## 7. Next (Phase 1.5)

Route/zone resolver polish: wire routing provider road distance into public serviceability (replacing Haversine there), enforce `maxRoadKm`/ETA labels consistently, consider rides-specific provider config/budget, and ensure fallback labelling. Then Phase 2 ride domain/dispatch.
