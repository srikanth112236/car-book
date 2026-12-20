# Delivery & Rider Platform - Track 2 Status (Delivery foundation)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16, Track 2

| Chunk | Deliverable | Status | Evidence |
|---|---|---|---|
| 2.1 | Service zones + pricing rule models/admin CRUD | **DONE** | `docs/delivery/DELIVERY-ADMIN-CONFIG.md` |
| 2.2 | Address/geo validation + pincode distance primitives | **DONE** | `docs/delivery/ADDRESS-GEO-VALIDATION.md` |
| 2.3 | Serviceability API + road-distance <=40 km cap | **DONE** | `docs/delivery/SERVICEABILITY.md` |
| 2.4 | Transparent quote engine + signed token TTL | **DONE** | `docs/delivery/QUOTE-ENGINE.md` |
| 2.5 | Delivery job/stop/parcel models + state machine + outbox | **DONE** | `docs/delivery/DELIVERY-JOBS.md` |
| 2.6 | Idempotency middleware + atomic booking lock | **DONE** | `docs/delivery/IDEMPOTENCY-BOOKING-LOCK.md` |
| 2.7 | Delivery booking API + payment abstraction | **DONE** | `docs/delivery/BOOKING-API.md` |

| 2.8 | Delivery edge-case policy engine | **DONE** | `docs/delivery/EDGE-CASE-POLICY.md` |
| 2.9 | Delivery customer UI | **DONE** | `docs/delivery/CUSTOMER-UI.md` |

---

## Chunk 2.1 summary

Built:
- Schemas + indexes matching the Chunk 0.4 migration manifest (collection names/index names verified by test):
  - `servicezones` (`ServiceZone`): pincodes, polygon, bbox, maxRoadKm<=40, vehicleClasses (D6 default 2W+3W), cutoff/timezone, active, approximate-distance flag.
  - `deliverypricingrules` (`DeliveryPricingRule`): fares, slabs, fees, cancellation policy, commission, active window, active flag.
  - `deliveryslots` (`DeliverySlot`): zone/date/window capacity, booked, derived cutoffAt, vehicle classes (+vehicleClassRules alias).
- Admin API `/api/v1/admin/delivery`: 10 contract routes for zones/pricing-rules/slots CRUD under `settings.manage`, tenant-scoped, `X-API-Version: 1`, `Idempotency-Key` format enforced on POST creates.
- Validation helpers `zone-geometry.ts`: PIN normalization, GeoJSON Polygon/MultiPolygon validation (closed rings, distinct vertices, non-zero area, coordinate ranges, Feature support), polygon intersection/containment, zone overlap by PIN or polygon, calendar dates, HH:mm ranges, IST slot cutoff computation.
- Service validations: active-zone overlap rejection, active-window overlap rejection for pricing rules, slot overlap rejection, capacity >= booked, zone/tenant existence checks, slab/cancellation normalization, before/after audit writes for every mutation.
- Pilot seed `scripts/seed-delivery-pilot.js` (idempotent `$setOnInsert`): Bengaluru Urban zone with 132 PINs + 2W/3W pricing rules (D6/D10 provisional seed).
- Safety: `DeliveryContractHeadersInterceptor` adds `X-API-Version: 1`; controller route parity with manifest tested.

Verification:
- `jest delivery-admin`: 18 passed; `jest delivery`: 6 suites / 69 tests passed; build exit 0.
- Seed dry-run: 132 Bengaluru PINs, zone + 2 rules.
- Static quality gate: 3/3 green.

Next: **Chunk 2.2** - address/geo validation + pincode distance primitives; tests.

## Chunk 2.2 summary

Built:
- `distance-primitives.ts`: `resolvePincodePoint` (centroid + India Post city/state/district metadata), straight-line Haversine measurement labelled not-road, `pincodeStraightLineDistance`, Haversine road estimate fallback (`factor 1.25`, `22 km/h`, env-configurable).
- `DeliveryDistanceService`: routing provider adapter (dev/live), malformed-result guard, labelled fallback (`haversine-fallback`), D2 fail-closed `allowApproximate=false` -> `503 ROUTING_PROVIDER_UNAVAILABLE`, `routePincodes`.
- `DeliveryAddressService`: address capture/validation with explicit map pin vs pincode-centroid resolution, precision (`post-office/geonames/district/city/coordinates`), accuracyKm, confidence + `addressConfidence` + level, warnings, city/state consistency (aliases), ambiguous prefix/state centroid rejection unless geo given, map-pin/pincode mismatch rejection, pickup/drop pair validation.
- `DeliveryAddressModule` exported/registered; `.env.example` adds `DELIVERY_ROAD_ETA_FACTOR` / `DELIVERY_AVG_SPEED_KPH`.

Verification:
- Backend `jest delivery-address`: 14 passed; `jest delivery`: 7 suites / 83 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 2.3** - serviceability API + road-distance <=40 km cap; tests.

## Chunk 2.3 summary

Built:
- `DeliveryServiceabilityService` + `POST /api/v1/public/marketplace/delivery/serviceability` (public, HTTP 200, throttled, X-API-Version header) implementing `DeliveryServiceabilityResponseDto`.
- Address validation reuse (2.2) reporting `addressConfidence` (min pickup/drop) + warnings; strict validation of parcel weight/dimensions.
- Active service-zone resolution by pincode or polygon coverage, company scoping, pickup/drop same-company rule; clear reason codes `PICKUP_OUTSIDE_SERVICE_ZONE`, `DROP_OUTSIDE_SERVICE_ZONE`.
- Road distance via `DeliveryDistanceService`: strict <= 40 km cap (`OUTSIDE_SERVICE_RADIUS`), ETA range (`etaMin=durationMin`, `etaMax=max(duration+2, ceil(1.2×duration))`), dev adapter labelled `approximate:true` / `distanceSource:'haversine-dev'`, live provider exact, fail-closed `ROUTING_UNAVAILABLE` when unavailable; zone `allowApproximateDistance` (both endpoints) permits explicitly labelled Haversine fallback.
- Vehicle-class capacity fit: canonical order intersection of pickup/drop zone classes and parcel weight/volume/dimension limits; `NO_ELIGIBLE_VEHICLE_CLASS` when nothing fits.
- Prohibited guard: attestation required + provisional keyword scan (`DELIVERY_PROHIBITED_KEYWORDS` override), `PROHIBITED_ITEM` reason, honest D8-open note.
- `DeliveryServiceabilityModule` exported/registered in `AppModule`.

Verification:
- Backend `jest delivery-serviceability`: 12 passed; `jest delivery`: 8 suites / 95 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 2.4** - transparent quote engine + signed token TTL; tests.

## Chunk 2.4 summary

Built:
- `quote-engine.ts` pure deterministic formula: base fare + billable road km (minKm) + weight/volume slab + loading/helper + fragile/cold-chain + night slot fee + GST; paise rounding, non-negative clamping, clear slab-boundary errors; default D9 cancellation schedule; declared-value insurance disclosure (`active:false`, D8 open); rider payout preview after commission.
- `DeliveryQuote` schema (`deliveryquotes`) with manifest-matching indexes; stores hash-only token, immutable pickup/drop/parcel/rule snapshots, line items, cancellation/insurance, expiry, `usedAt`.
- `DeliveryQuoteService`: creates quote via serviceability + active pricing rule window lookup (latest activeFrom deterministic), signs HMAC-SHA256 token (payload + signature), default TTL 300s (`DELIVERY_QUOTE_TTL_SECONDS` 1..3600), production fails closed without `DELIVERY_QUOTE_SECRET`; `verifyQuoteToken` rejects tampered/expired/used/mismatched snapshots; atomic `consumeQuoteToken` for one-booking binding (409 on reuse/race).
- `POST /api/v1/public/marketplace/delivery/quote` (public, HTTP 200, throttled, X-API-Version); errors 422 NOT_SERVICEABLE / VEHICLE_CLASS_NOT_ELIGIBLE / PRICING_RULE_UNAVAILABLE.
- `.env.example`: `DELIVERY_QUOTE_SECRET`, `DELIVERY_QUOTE_TTL_SECONDS`.

Verification:
- Backend `jest delivery-quote`: 12 passed (incl. 250 property samples, exact slab/night boundaries, tampered/expired/used token rejection); `jest delivery`: 9 suites / 107 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 2.5** - delivery job/stop/parcel models + state machine + events/outbox; tests.

## Chunk 2.5 summary

Built:
- Schemas matching the migration manifest (collection + exact index names verified by test):
  - `deliveryjobs` (`DeliveryJob`): job identity/number, tenant/customer/seller refs, status, pickup/drop/stops/parcel snapshots, vehicleClass, schedule, pricingSnapshot, quoteId, payment, assignment, proofs, timeline, riskFlags, optimistic `version`, internal monotonic `eventSequence`.
  - `deliverystops` (`DeliveryStop`): D1-enforced single pickup (sequence 1) + single drop (sequence 2), geo/contact/otpHash/status/timestamps/proofRefs/notes.
  - `deliveryparcels` (`DeliveryParcel`): one per job, category/description/weight/dimensions/derived volumeCbm/declaredValue/fragile/coldChain/loadingHelp/prohibitedAttestation/photos.
  - `deliveryevents` (`DeliveryEvent`): append-only per-job event log with monotonic `sequence` and `eventId = evt_<jobId>_<sequence>`.
- `delivery-job-state.ts`: pure transition table for all 19 statuses (full Section 9.1 happy path + cancel/refund/RTO/dispute/no-rider branches), terminal `closed`, helpers and 409 `assertValidDeliveryTransition`.
- `DeliveryJobStateMachineService`:
  - `createJob` atomically writes job + 2 stops + parcel + `job.created` event + outbox in one transaction session; D1/parcel/class/status validation; id/number generation; post-commit audit.
  - `transitionJob`/`transition`: actor/state/`from`/lease/`expectedVersion` validation, atomic conditional `findOneAndUpdate` optimistic version bump, timeline push, monotonic `job.state_changed` event + deterministic-id outbox enqueue in the same transaction, post-commit audit; invalid transition/version/lease/race -> 409 with no side effects.
  - Tenant-scoped reads `getJob`, `getStops`, `listEvents`, `getParcel`.
- `OutboxService.enqueue` extended with `{ session?, strict? }` options: joins transactions, strict rethrow to abort state writes, `$setOnInsert` upsert idempotency preserved. Fixed webhook abort timer leak in `deliver()`.
- Outbox worker skeleton (existing scheduler `outbox.process` + visibility lease + backoff/dead-letter/replay) verified for delivery events: failed attempt backs off, retry sends identical event id/body/signature, published exactly once.
- `DeliveryJobsModule` registered in `AppModule`.

Verification:
- Backend `jest delivery-job-state`: 14 passed; `jest outbox.service`: 5 passed; `jest delivery`: 10 suites / 121 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 2.6** - Idempotency middleware + atomic booking lock; tests.

## Chunk 2.6 summary

Built:
- Manifest extension: **28 collections / 71 indexes / 99 ops** - added `deliveryidempotencykeys` (unique `keyHash`, TTL `expiresAt`, scope/created index) and `deliverybookinglocks` (unique `lockKey`, lease index); manifest spec updated; `delivery-migrations.js plan`/`rollback-check` green.
- `DeliveryIdempotencyRecord` schema (`deliveryidempotencykeys`): hash-only key storage (`keyHash = sha256(scope:rawKey)`), request hash, scope/method/path/tenant metadata, in_progress/completed, cached status/body/isError, lease token/expiry, replay TTL.
- `DeliveryIdempotencyService`: `begin` atomic unique-key reservation, expired-row replacement, stale lease takeover, wait/poll for concurrent owners, 409 `IDEMPOTENCY_KEY_REUSED` / `IDEMPOTENCY_IN_PROGRESS`; `complete` lease-fenced response storage; `release` for retryable failures; `pruneExpired`; env-clamped TTL/lease/wait config; canonical stable request hashing + scoped key hashing.
- `DeliveryIdempotencyInterceptor`: validates `Idempotency-Key`, scopes by method/path/tenant/actor + query/body hash, replays stored responses/4xx errors with restored status (`Idempotency-Replayed: true`), releases on 5xx; wired onto admin POST creates (`zones`, `pricing-rules`, `slots`).
- `DeliveryBookingLock` schema (`deliverybookinglocks`) + `DeliveryBookingLockService`: deterministic sorted lock keys (`quote`, `idem`, `slot`, hashed `customer`, extras), lease acquisition with unique-key contention + wait budget + 409 `BOOKING_LOCK_BUSY`, expired lease takeover, reverse-order release in `finally` (partial failures/throws), `withLockedTransaction` combining locks + `withTransaction`; concurrent same-key booking serialised (`maxActive=1`).
- `.env.example`: `DELIVERY_IDEMPOTENCY_TTL_SECONDS`, `DELIVERY_IDEMPOTENCY_LEASE_SECONDS`, `DELIVERY_IDEMPOTENCY_WAIT_MS`, `DELIVERY_BOOKING_LOCK_TTL_MS`, `DELIVERY_BOOKING_LOCK_WAIT_MS`.
- Modules registered: `DeliveryIdempotencyModule`, `DeliveryBookingLockModule`; `DeliveryAdminModule` imports idempotency module.

Verification:
- Backend `jest delivery-idempotency`: 11 passed; `jest delivery-booking-lock`: 12 passed; `jest delivery`: 12 suites / 144 tests passed; build exit 0.
- Migration plan/rollback-check: 28 collections, 71 indexes, 99 ops; rollback OK.
- Static quality gate: 3/3 green.

Next: **Chunk 2.7** - Delivery booking API + payment abstraction; tests.

## Chunk 2.7 summary

Built:
- Public `POST /api/v1/public/marketplace/delivery/book` (HTTP 201, `Idempotency-Key` required via `DeliveryIdempotencyInterceptor`, `X-API-Version: 1`, throttled) and `POST /api/v1/public/marketplace/delivery/bookings/lookup` (HTTP 200, reference + phone, same 404 on mismatch).
- `DeliveryBookingService`: validates contact/terms/prepaid-only (D7), read-only verifies signed quote, takes booking locks (quote + idem hash + hashed phone), re-verifies under lock, creates idempotent payment intent, issues tracking token, then in one transaction consumes quote (`session` support added), creates job/stops/parcel/events/outbox (`createJob` session + `customerContact`/`tracking` support), appends ledger stub; returns `DeliveryBookingResponseDto` + additive `paymentDisclosure`/`payment` fields; maps duplicate job reference to 409.
- `DeliveryPaymentService` + `DeliveryPaymentModule` using `DELIVERY_PAYMENT_PROVIDER`: deterministic per-quote intent (`pi_<hash24>`), dev no-op adapter with explicit no-charge disclosure and `status: pending` (never `paid`), live-provider pending + webhook disclosure, production unavailable provider fails closed (503) before any job/quote/ledger write; webhook verification delegation.
- New manifest collections (parity tested): `deliverypaymentintents` (unique intentId, unique company+quote, job index) and `deliveryledgerentries` (unique entryId, unique job+type, company+created index, append-only `stub_pending` debit stub with explicit memo/disclosure).
- `DeliveryTrackingTokenService`: HMAC-signed job-scoped expiring tracking tokens (default 7d, env-clamped), production fails closed without secret, raw token never stored (job `tracking.tokenHash/issuedAt/expiresAt/revokedAt`), tracking URL builder; lookup re-derives or rotates expired/revoked tokens.
- Jobs service: `createJob` accepts caller `session`, snapshots `customerContact` + `tracking`; `findByIdentity(reference, phone)` + `updateTracking`; quote consume accepts `session`; lock service exposes `runInTransaction`.
- `.env.example`: `DELIVERY_TRACKING_TTL_SECONDS`, `DELIVERY_TRACKING_SECRET`, `DELIVERY_TRACKING_BASE_URL`; `DeliveryBookingModule` registered in `AppModule`.

Verification:
- Backend `jest delivery-booking` (booking 13 + lock 12): 25 passed; `jest delivery`: 13 suites / 157 tests passed; build exit 0.
- Migration plan/rollback-check: 30 collections, 77 indexes, 107 ops; rollback OK; `openapi:delivery:check` green (84 routes / 104 schemas).
- Static quality gate: 3/3 green.

Next: **Chunk 2.8** - Delivery edge-case policy engine; tests.

## Chunk 2.8 summary

Built:
- `delivery-edge-case-policy.ts`: complete 8-event policy matrix (no-rider, unreachable pickup/drop, prohibited/oversized/unsafe, self-fail before/after pickup) + provisional D9 fee helpers (`calculateCancellationFee`, `calculateRtoReturnFare`, env-clamped `DELIVERY_UNREACHABLE_TIMER_MINUTES` default 10 & `DELIVERY_RTO_RETURN_FARE_PCT` default 50), masked attempt normalization (no raw phone stored), proof/amount validation.
- `RtoCase` schema (`rtocases`, manifest-matching indexes `ux_rtocases_rto_id`, `ix_rtocases_job_status`): timer/no-show/RTO lifecycle with attempts, provisional fee breakdown, waiver, proofRefs, override fields, timeline.
- `DeliveryEdgeCasePolicyService`:
  - `handleNoRider` / `resolveNoRider`: `searching_rider → no_rider_found` with 4 customer options (wait/reschedule/cancel/refund), support alert, zero-fee waiver; retry/cancel/refund resolutions.
  - `startUnreachableTimer` / `expireUnreachableTimer`: arrived_pickup/arrived_drop timers, masked attempts, deadline enforcement (remainingMs), pickup no-show → `failed` with D9 pre-pickup fee, drop → `rto_in_progress` with provisional return fare; RTO case created/updated.
  - `completeRto`: proof-gated (`PROOF_REQUIRED`) `rto_in_progress → rto_completed` with proofRefs/signature + audit.
  - `flagParcelIssue`: photo-proof prohibited/oversized/unsafe flags → `failed`, riskFlags, zero-penalty rider, waived customer fee, support review + audit.
  - `reportSelfFail`: before pickup → `cancelled_by_rider` then auto `searching_rider` re-dispatch with waived fee; after pickup → `rto_in_progress` with waived return fare; support review + audit.
  - `adminOverride` (`waive_fee`, `override_fee`, `force_no_show`, `force_rto_completed`, `cancel_job`, `reinstate_search`): role/permission guard, waiver rules, RTO case overrides, `edgeCase.adminOverrides[]`, mandatory `delivery.policy.admin_override` audit (actorId/before/after).
- Job schema + state machine: `edgeCase` field, `edgeCase` allowed in transition patch, `updateEdgeCase()` (no status change), createJob accepts edgeCase.
- `.env.example`: `DELIVERY_UNREACHABLE_TIMER_MINUTES=10`, `DELIVERY_RTO_RETURN_FARE_PCT=50`; `DeliveryPolicyModule` registered in `AppModule` (no manifest count change; rtocases parity tested).

Verification:
- Backend `jest delivery-policy`: 16 passed; `jest delivery`: 14 suites / 173 tests passed; build exit 0.
- Static quality gate: 3/3 green.

Next: **Chunk 2.9** - Delivery customer UI; Playwright happy path + validation/concurrency states; mobile viewport.

## Chunk 2.9 summary

Built:
- Routes `/delivery`, `/t/:slug/delivery` (`DeliveryBookingPage`) and `/delivery/track/:token` (`DeliveryTrackingPage`); `PublicLayout` metadata added; marketplace delivery shell updated with `Open delivery desk` CTA forwarding PIN/weight/itemType (heading/URL contract unchanged; `MarketplacePage.tsx` untouched at 2317 raw lines).
- `DeliveryBookingForm`: pickup/drop PIN/locality/address, parcel category pills + weight/presets + dimensions + declared value + description + fragile/cold-chain/loading toggles, mandatory prohibited attestation, Send now / Schedule pickup (`<input type="time">` converted to IST `pickupSlotAt`), inline `role=alert` validation + `Fix N fields` badge, loading button states.
- `DeliveryQuotePanel`: serviceability skeleton + result card (road km, ETA, approximate badge/source, address confidence), refusal error mapping (40 km cap etc.), eligible vehicle class cards (`aria-pressed`, refetch quote per class), quote skeleton/error+retry, itemised quote (lines, GST, total, cancellation schedule, insurance not-active disclosure, lock expiry), contact/terms confirm panel with inline errors + retry/refresh actions.
- `DeliveryBookingCard`: confirmation/lookup card with job refs, status, total, honest payment disclosure + dev-no-op badge, OTP-required flags, quote/status, tracking link + copy + internal tracking page link, lookup result variant; `DeliveryBookingOverlay` blocking confirm overlay; `deliveryApi` typed client with `DeliveryApiError` (status/code/reasonCode) and `Idempotency-Key` header.
- State handling: route/parcel edits invalidate quote/selected class/idempotency key; stale quote responses discarded; idempotency key reused across retries of the same quote and regenerated on refreshed quote; double-submit guard (state + ref) + overlay; 409 in-progress / quote-used / 503 / throttle / network mapped to honest copy; guest lookup card (`#delivery-track`) + `?tab=track` support.
- Pure helpers `lib/delivery-booking.ts` + `delivery-booking.test.ts` (6 tests): validation, DTO payload builders, IST next-occurrence slot math, money/cancellation labels, idempotency key format, error mapping.

Verification:
- Frontend `npm test`: 37 files / 170 tests passed; `npx tsc --noEmit` exit 0; build exit 0 via Playwright webServer.
- Playwright `e2e/ui-delivery-booking.spec.ts`: 8 passed (happy path + class switch + lookup, validation, serviceability refusal/schedule/quote retry, concurrency 409 same-key retry + overlay, expired quote refresh + new key, tracking lookup 404/success, marketplace shell CTA prefill, 390×844 mobile no-overflow); regression `e2e/ui-marketplace-geo-radius.spec.ts`: 3 passed.
- Static quality gate: 3/3 green.

**Track 2 (Delivery serviceability, quote and booking foundation) complete through 2.9.**

Next: **Track 3 / Chunk 3.1** - Rider models + eligibility fields + geospatial indexes; schema/index + unique active-assignment tests.
