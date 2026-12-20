# Transparent Quote Engine + Signed Token TTL (Chunk 2.4)

Date: 19 Dec 2026
Status: **Track 2 / Chunk 2.4 complete - itemised quote formula, signed 5-minute token, one-use binding verified**

Sources of truth:
- Pure formula engine: `car-rental-backend/src/delivery/quotes/quote-engine.ts`
- Quote service/token: `car-rental-backend/src/delivery/quotes/delivery-quote.service.ts`
- Schema: `car-rental-backend/src/delivery/quotes/delivery-quote.schema.ts`
- Endpoint: `car-rental-backend/src/delivery/quotes/delivery-quote.controller.ts`
- Module: `car-rental-backend/src/delivery/quotes/delivery-quote.module.ts`
- Tests: `car-rental-backend/src/delivery/quotes/delivery-quote.spec.ts`

---

## 1. Endpoint contract

`POST /api/v1/public/marketplace/delivery/quote`
- Public (`@Public()`), HTTP **200**, throttled 30/min, echoes `X-API-Version: 1`; optional `companyId` query.
- Request: `DeliveryQuoteRequestDto` (`pickup`, `drop`, `parcel`, `vehicleClass`, optional `pickupSlotAt`).
- Flow: runs Chunk 2.3 serviceability (address/zone/prohibited/40 km road cap/vehicle capacity), resolves the active pricing rule for `(pickupZoneId, vehicleClass)` at quote time, calculates immutable itemised quote, persists snapshot, returns signed token.
- Errors:
  - `400` invalid request/vehicleClass or invalid pickupSlotAt.
  - `422` `{ code: 'NOT_SERVICEABLE', reasonCode }` when serviceability fails (e.g. `DROP_OUTSIDE_SERVICE_ZONE`, `OUTSIDE_SERVICE_RADIUS`, `ROUTING_UNAVAILABLE`, `PROHIBITED_ITEM`).
  - `422` `{ code: 'VEHICLE_CLASS_NOT_ELIGIBLE', eligibleVehicleClasses }`.
  - `422` `{ code: 'PRICING_RULE_UNAVAILABLE' }` when no active rule window covers now.
  - `409` reused quote token; `400` expired/tampered/invalid token; `503` production without `DELIVERY_QUOTE_SECRET`.
- Response `DeliveryQuoteResponseDto`: `quoteId`, `quoteToken`, `expiresAt`, `vehicleClass`, `distanceKm`, `durationMin`, `approximate`, `distanceSource`, `lineItems[]`, `subtotal`, `taxPct`, `tax`, `total`, `cancellationSchedule[]`, `insurance {active, disclosure, declaredValue?}`, `capacityFitConfirmed`, `riderPayoutPreview?`.

## 2. Formula (pure, deterministic, non-negative)

```
billableKm  = max(distanceKm, rule.minKm)
subtotal    = baseFare
            + billableKm × perKm                 (line code: distance)
            + weightSlab.fee                     (weight_slab, first tier with weightKg <= upToKg)
            + volumeSlab.fee                     (volume_slab, first tier with volumeCbm <= upToKg)
            + loadingFee + helperFee             (when parcel.loadingHelp, only positive fees)
            + fragileFee                         (when parcel.fragile, positive fee)
            + coldChainFee                       (when parcel.coldChain, positive fee)
            + nightFee                           (when pickupSlotAt is in night window, positive fee)
tax         = round2(subtotal × taxPct / 100)    (line code: gst, added when tax > 0)
total       = round2(subtotal + tax)
payoutPreview = round2(subtotal × (1 - commissionPct / 100))
```

- Money is rounded to paise and clamped `>= 0`; negative rule values are clamped to 0, negative distance / invalid slot date throw `BadRequestException`.
- **Slab boundaries**: `<= upToKg + 1e-9` picks the tier (`2.0 kg -> upTo 2`, `2.001 kg -> upTo 5`); value above the highest configured slab throws a clear `No weight/volume slab configured ... (max ...)` error. If no slabs are configured, no slab fee/line is added.
- **Volume**: computed from parcel dimensions `lengthCm × widthCm × heightCm / 1,000,000`.
- **Night slot**: IST (`+05:30` default) 22:00–06:00 (start inclusive, end exclusive); env override `DELIVERY_TZ_OFFSET_MINUTES`, `DELIVERY_NIGHT_START_HOUR`, `DELIVERY_NIGHT_END_HOUR`.
- **Cancellation schedule**: rule `cancellationPolicy` when present/valid; otherwise D9 proposed defaults `[before_assign: none, after_assign_before_pickup: percent_base 20, after_pickup: not_allowed]`.
- **Declared-value insurance disclosure**: always `active: false` with explicit `Insurance not yet active ...` text and `declaredValue` echoed when supplied (D8 pending legal sign-off; no fake coverage claim).
- `lineItems` sum = `total` (after cent rounding); `riderPayoutPreview` uses pre-tax subtotal minus commissionPct (tax excluded).
- Pricing rule selection: active rules for `(companyId, pickupZoneId, vehicleClass)` whose `activeFrom <= now <= activeTo` (missing bounds open-ended); if multiple, latest `activeFrom` then `ruleId` deterministic; full rule snapshot stored in quote.

## 3. `deliveryquotes` collection

Collection name + indexes match `delivery-index-manifest.ts` exactly (asserted by test):
- `quoteId` (unique), `quoteTokenHash` (SHA-256 hex of raw token; raw token never stored), `companyId`, `pickup`, `drop` (resolved address snapshots), `distanceKm`, `durationMin`, `approximate`, `distanceSource`, `vehicleClass`, `parcel`, `lineItems[]`, `subtotal`, `taxPct`, `tax`, `total`, `payoutPreview`, `pricingRuleSnapshot`, `cancellationSchedule[]`, `insurance`, `capacityFitConfirmed`, `pickupZoneId`, `dropZoneId`, `pickupSlotAt`, `expiresAt`, `usedAt?`, `bookingId?`, `createdBy`.
- Indexes: `ux_deliveryquotes_quote_id` unique `{quoteId}`, `ix_deliveryquotes_company_created` `{companyId, createdAt:-1}`, `ix_deliveryquotes_expires_at` `{expiresAt}`.

## 4. Signed quote token TTL + one-use

- Token format: `base64url(JSON payload).HMAC-SHA256(base64url payload)` using `DELIVERY_QUOTE_SECRET` (fallback `MARKETPLACE_QUOTE_SECRET` / `PUBLIC_BOOKING_SECRET`; dev default `dev-delivery-quote-secret`; **production fails closed if no secret configured**).
- Payload: `{v:1, quoteId, companyId, zoneId, dropZoneId?, vehicleClass, subtotal, taxPct, tax, total, iat, exp}`.
- TTL default **300 s** (5 minutes), env `DELIVERY_QUOTE_TTL_SECONDS` (1..3600; invalid -> 300). `expiresAt` stored on quote and enforced in token/service; expiry boundary `exp <= now` rejected.
- `verifyQuoteToken(token)` (alias `verifyQuote`): validates signature (timing-safe), payload shape, token hash against stored `quoteTokenHash`, payload/record financial + tenant + class consistency, record + token expiry, and `usedAt === null`; returns the full immutable verified snapshot.
  - tampered body/signature/stored hash/mismatched payload -> `400 Invalid quote token`
  - missing record -> `400 Quote not found`
  - expired -> `400 Quote token expired`
  - used -> `409 Quote token has already been used`
- `consumeQuoteToken(token, {bookingId?})` (alias `consumeQuote`): verifies then atomically `updateOne({quoteId, usedAt:null, expiresAt:{$gt:now}}, {$set:{usedAt, bookingId?}})`. Only one caller can win; races/reuse return `409 Quote token has already been used or expired` (one-booking binding).

## 5. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand delivery-quote` | **12 tests passed** — line-item breakdown/GST/payout, default cancellation + disclosure, slab/minKm exact boundaries, >max slab rejection, IST night boundaries/env override, **250 property samples (no negative fares; line-sum/subtotal/tax/total identities)**, schema index parity, persisted quote/token hash-only, env TTL override/clamp, expired/tampered/wrong-secret/missing-record rejection, production secret fail-closed, atomic one-use reject reuse, serviceability/class/rule errors, night/add-on quote, controller metadata/route delegation |
| Backend `npx jest --runInBand delivery` | **9 suites / 107 tests passed** |
| Backend `npm run build` | exit 0 |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** |

`.env.example` adds `DELIVERY_QUOTE_SECRET` and `DELIVERY_QUOTE_TTL_SECONDS`.

## 6. Next

**Chunk 2.5** — Delivery job/stop/parcel models + state machine + events/outbox (consume consumed quote snapshot in Chunk 2.7 booking).
