# Local Rides API Contracts (Phase 0 lock)

Date: 21 Dec 2026
Status: **Phase 8.8 local/staging pilot launch tooling, synthetic Wave 1 seed/readiness check, config-only staged ramp and UAT sign-off verifier complete (real pilot supply, human UAT sign-off, P8.7 external security/legal/DPDP/DPIA and finance/state approvals OPEN)** - HTTP contract remains 84 operations / 73 paths / 104 schemas (route manifest + generated OpenAPI + tests green). Realtime `/rides` Socket.IO namespace and offline/push resilience are documented in `docs/rides/OFFLINE-RECONNECT-AND-PUSH.md`; Phase 7.5 was frontend-only accessibility/responsive/copy work (`docs/rides/ACCESSIBILITY-RESPONSIVE-AND-COPY.md`); Phase 8.1 added backend-internal Redis GEO/H3 presence + cached eligibility projection (`docs/rides/REDIS-PRESENCE-AND-ELIGIBILITY-CACHE.md`); Phase 8.2 added backend-internal queue/stream backbone, delayed scheduler, DLQ tooling and worker/API deployment separation (`docs/rides/QUEUE-STREAM-BACKBONE-AND-WORKERS.md`); Phase 8.3 added backend-internal per-ride/zone Redis Pub/Sub gateway fan-out, sequence/gap handling, SSE/poll fallback and the realtime connection load harness (`docs/rides/REALTIME-SCALE-AND-PUBSUB.md`); Phase 8.5 added local real-Mongo load/soak race harness, Redis/Mongo/worker/provider fault-injection tests, backup/restore rehearsal and RTO/RPO evaluation (`docs/rides/LOAD-SOAK-CHAOS-AND-DISASTER-RECOVERY.md`); Phase 8.6 added Rides metrics (`rides_*` in `/health/metrics` + `/health/slo` rides snapshot), tenant SLO/alert aggregation/report CLI, runbooks and on-call escalation rules (`docs/rides/OBSERVABILITY-SLO-AND-ONCALL.md`); Phase 8.7 added local security/legal gate rules/scan/report CLI, PII/secret redaction/scan, DPIA data inventory and controller throttles (`docs/rides/SECURITY-LEGAL-GATE-AND-DPIA.md`); Phase 8.8 added local/staging pilot launch CLI (synthetic Wave 1 anchor supply seed, readiness thresholds including per-pincode verified vehicles, support window, zone enable gate, config-only staged ramp) and technical UAT evidence + role sign-off verifier (`docs/rides/PILOT-LAUNCH-AND-STAGED-RAMP.md`) without changing the rides HTTP contract. Contract locked in Phase 0; phases 1+ implement to this manifest.

Sources of truth:

- Route manifest: `car-rental-backend/src/rides/contracts/ride-route-manifest.ts`
- Headers / auth namespaces: `car-rental-backend/src/rides/contracts/ride-contract-headers.ts`
- Domain enums / state machine / errors / flags: `car-rental-backend/src/rides/contracts/ride-domain.ts`
- Money rules: `car-rental-backend/src/rides/contracts/ride-money.rules.ts`
- Shared DTO classes (class-validator, Phase 0.3): `car-rental-backend/src/rides/contracts/{common,ride,rider-ride,admin-ride}.dto.ts` + `dto-registry.ts` + `index.ts`
- Error code catalogue doc: `docs/rides/ERROR-CATALOGUE.md`
- OpenAPI builder + schemas (derived from DTO metadata): `car-rental-backend/src/rides/contracts/ride-openapi.ts`
- Generated OpenAPI: `docs/rides/openapi-rides.json`
- RBAC matrix: `car-rental-backend/src/rides/security/ride-rbac.matrix.ts`

---

## 1. Versioning and headers

| Concern | Contract |
|---|---|
| Major version | URI `/api/v1` (same as platform). Breaking changes go to `/api/v2`; additive fields ship in v1. |
| Response version | Every rides 2xx response includes `X-API-Version: 1`. |
| Correlation | Every response includes `X-Correlation-Id`. |
| Idempotency | `Idempotency-Key` header REQUIRED on all money/state mutations. Pattern `^[A-Za-z0-9._:-]{8,128}$`, TTL 24h. Same key + same body replays result; same key + different body -> 409. |
| Client identity | Optional `X-Client-Version`; rider location/device payloads carry platform/app version (reuse delivery pattern). |
| Gateway webhooks | `X-Razorpay-Signature` over raw body + `X-Razorpay-Event-Id` (or timestamped HMAC `X-Rides-Signature` over `${X-Rides-Timestamp}.${rawBody}`, `X-Rides-Timestamp` +/-300s, `X-Rides-Event-Id`). Raw body preserved before JSON parsing. |
| Errors | JSON `RideApiError`: `{ statusCode, code, message, correlationId?, details? }`. Status mapping: 400 validation, 401 unauthenticated, 403 forbidden/wrong namespace/ownership, 404 missing, 409 conflict/expired/already-taken/invalid transition, 422 policy rejection (caps, online-only, serviceability, amount mismatch), 429 rate-limited, 503 provider unavailable/disabled. |
| Money | All money fields are integer paise named `...Paise`; currency `INR`; never decimal rupee floats. |

---

## 2. Auth namespaces (must stay isolated)

| Namespace | Paths | Auth scheme |
|---|---|---|
| Public discovery / quote / tracking | `/api/v1/public/rides/*` | none (`security: []`); tracking requires valid ride-scoped signed token |
| Customer portal | `/api/v1/portal/rides/*`, `/api/v1/portal/pass*` | `customerBearer` (customer JWT only; same portal customer identity pattern as marketplace customer portal) |
| Rider workspace (ride mode) | `/api/v1/rider/rides/*` | `riderBearer` (rider-namespace JWT only; staff/customer tokens rejected) |
| Admin / ops | `/api/v1/admin/rides/*` | `bearerAuth` (staff JWT + proposed `rides.*` permissions) |
| Webhooks | `/webhook/rides/*` | `webhookSignature` (raw-body HMAC / provider signature) |

Reused rider endpoints NOT duplicated in the rides manifest: `/api/v1/rider/me`, `/rider/documents`, `/rider/vehicles`, `/rider/availability/online|offline|pause`, `/rider/location`, `/rider/devices` (existing delivery rider namespace; Phase 2/7 decides whether ride mode shares availability state with delivery or keeps a separate ride online flag if both verticals are active on the same account).

`RIDE_PRINCIPAL_MATRIX` proves `anonymous`, `customerA/B`, `riderA/B`, `tenantAdminA/B`, `tenantStaffNoOpsA` and `webhookSigner` scope isolation; cross-tenant access is always false.

Realtime WebSocket (Phase 7.4, not part of the HTTP manifest): Socket.IO namespace `/rides` with the same rider/customer/staff JWT namespaces plus HMAC share tracking token; `ride:subscribe { rideId, lastSeq, resume: true }` replays persisted `ride.events` (seq > lastSeq) and resumes live updates on `ride:{rideId}`. See `docs/rides/OFFLINE-RECONNECT-AND-PUSH.md`.

---

## 3. Route inventory (84 operations / 73 paths)

### Public (5)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/public/rides/serviceability` | Zone check, enabled classes, road distance/ETA (fail-closed prod; approximate flag only when zone allows) |
| POST | `/api/v1/public/rides/quote` | Itemized all-in upfront quote + signed quote token (TTL 300s default, max 600s, single-use) |
| GET | `/api/v1/public/rides/track/{token}` | Share-link tracking read model |
| GET | `/api/v1/public/rides/track/{token}/stream` | SSE live stream with `?lastSeq=` replay |
| GET | `/api/v1/public/rides/track/{token}/events` | Poll/resume events after `lastSeq` |

### Customer portal rides (16)

| Method | Path | Idempotency | Purpose |
|---|---|---|---|
| POST | `/api/v1/portal/rides` | required | Create ride from quote token (`RIDES_ENABLED`) |
| GET | `/api/v1/portal/rides` | none | List my rides |
| GET | `/api/v1/portal/rides/{id}` | none | Ride detail (fare snapshot, live status) |
| POST | `/api/v1/portal/rides/{id}/cancel` | required | Cancel with policy fee/refund snapshot (no fee if driver hasn't moved 3+ min or moving away) |
| POST | `/api/v1/portal/rides/{id}/rate` | required | Rate/review completed ride (1..5, comment/tags; one per ride; updates rider aggregate; Phase 6.5) |
| GET | `/api/v1/portal/rides/preferences` | none | Minimal passenger preferences profile (store-for-later disclosure; Phase 6.5) |
| PATCH | `/api/v1/portal/rides/preferences` | required | Update quiet/AC/extra-luggage flags/tags (stored for later; not applied to matching/pricing) |
| GET | `/api/v1/portal/rides/{id}/chat` | none | Masked ride chat thread (capped, no raw phones/internal sender ids) |
| POST | `/api/v1/portal/rides/{id}/chat` | required | Send masked in-app chat message on active ride (`RIDE_CHAT_CLOSED` when not active) |
| POST | `/api/v1/portal/rides/{id}/call-session` | required | Create masked call session relay number (provider fail-closed; no live carrier stub in prod) |
| POST | `/api/v1/portal/rides/{id}/sos` | required | One-tap SOS with honest location snapshot to ops (`ride_safety_events`) |
| POST | `/api/v1/portal/rides/{id}/dispute` | required | Open dispute |
| POST | `/api/v1/portal/rides/{id}/share-link` | required | Expiring live share link (ride-scoped HMAC token; no-app public tracking; no chat/SOS/rating exposure) |
| POST | `/api/v1/portal/rides/{id}/payment/order` | required | Create online payment order/intent for locked charge (end-of-ride or `prepaid:true`; amount always server-side, client amount fields rejected) |
| GET | `/api/v1/portal/rides/{id}/payment` | none | Payment status / receipt reference (includes UX guardrails, zone-derived mode availability, failure retry/change-mode guidance) |
| GET | `/api/v1/portal/rides/{id}/receipt` | none | Deterministic customer ride receipt (locked fare, payment/refund facts, no tips, provider disclosure) |

### Customer WheelHouse Pass (4)

| Method | Path | Idempotency | Purpose |
|---|---|---|---|
| GET | `/api/v1/portal/pass` | none | Pass status, plan config, IST-month usage/limits/benefits, pending gateway order, latest receipt |
| GET | `/api/v1/portal/pass/receipts` | none | Deterministic pass receipts from verified payments |
| POST | `/api/v1/portal/pass/subscribe` | required | Purchase/renew via gateway order (`RIDES_PASS_ENABLED` + `RIDES_ENABLED`); activation only on verified webhook |
| POST | `/api/v1/portal/pass/cancel` | required | Cancel auto-renew at period end (entitlement until periodEnd, no silent renewal charge) |

### Rider ride mode (23)

| Method | Path | Idempotency | Purpose |
|---|---|---|---|
| GET | `/api/v1/rider/rides/offers` | none | Active offers with pickup/drop area, km, payment mode, net earnings preview |
| POST | `/api/v1/rider/rides/offers/{id}/accept` | required | Atomic accept (Redis lock + conditional DB + unique partial index); losers get 409 |
| POST | `/api/v1/rider/rides/offers/{id}/decline` | required | Decline with reason |
| GET | `/api/v1/rider/rides/active` | none | Current active ride |
| POST | `/api/v1/rider/rides/{id}/arrived-pickup` | required | Geofence <=100m verified arrival |
| POST | `/api/v1/rider/rides/{id}/pickup-verify` | required | Pickup OTP -> `in_progress` |
| POST | `/api/v1/rider/rides/{id}/arrived-drop` | required | Geofenced arrival at drop |
| POST | `/api/v1/rider/rides/{id}/drop-verify` | required | Drop OTP -> `payment_pending` |
| POST | `/api/v1/rider/rides/{id}/payment-mode` | required | Select `online` / `company_qr` / `cash`; enforces ONLINE_ONLY and dues caps |
| POST | `/api/v1/rider/rides/{id}/payment-qr` | required | Create/regenerate/expire company dynamic UPI QR bound to rideId + locked amount (TTL 60..3600s; provider dev no-op/HTTP HTTPS; prod fail-closed; paid appends voice-chime event) |
| POST | `/api/v1/rider/rides/{id}/cash-collected` | required | Driver confirms cash received after verified drop OTP; exact server-locked amount; dues recorded immediately |
| POST | `/api/v1/rider/rides/{id}/cancel` | required | Driver cancel with reason/policy snapshot |
| GET | `/api/v1/rider/rides/finance/summary` | none | Balance, dues, today earnings, slab progress, online ratio, policy, caps |
| GET | `/api/v1/rider/rides/ledger` | none | Append-only ledger entries (signed paise) |
| GET | `/api/v1/rider/rides/linked-account` | none | Masked payout linked-account/KYC status + fail-closed readiness blockers (missing row -> `not_onboarded`, `payoutReady:false`) |
| POST | `/api/v1/rider/rides/linked-account` | required | Onboard bank/UPI linked account via `RIDES_PAYOUT_PROVIDER`; KYC status recorded; identifiers encrypted at rest and masked in responses/audits; prod provider failures fail closed |
| GET | `/api/v1/rider/rides/{id}/chat` | none | Masked ride chat thread for assigned rider (capped, no raw phones) |
| POST | `/api/v1/rider/rides/{id}/chat` | required | Send masked chat message on active assigned ride (`RIDE_CHAT_CLOSED` when not active) |
| POST | `/api/v1/rider/rides/{id}/call-session` | required | Create masked call session relay number (same fail-closed provider gates as customer) |
| POST | `/api/v1/rider/rides/{id}/sos` | required | One-tap rider SOS with honest reported/availability location snapshot to ops |
| POST | `/api/v1/rider/rides/{id}/smooth-driver-signals` | required | Ingest capped smooth-driver signals (stored only; `enforcement:"none"`, no penalty/rating/dispatch effect) |
| GET | `/api/v1/rider/rides/penalties` | none | Own driver penalties + appeal state (`applied -> appealed -> upheld|waived`; filters status/type, paged) | 
| POST | `/api/v1/rider/rides/penalties/{id}/appeal` | required | File an appeal on an `applied` penalty within the zone policy appeal window (reason 10..500, optional evidenceRefs; 409 `PENALTY_APPEAL_*`; audited) |

### Admin / ops (34)

| Method | Path | Idempotency | Permission (proposed) |
|---|---|---|---|
| GET | `/api/v1/admin/rides/zones` | none | `rides.zones.manage` |
| POST | `/api/v1/admin/rides/zones` | required | `rides.zones.manage` (`RIDES_ENABLED`) |
| GET | `/api/v1/admin/rides/zones/{id}` | none | `rides.zones.manage` |
| PATCH | `/api/v1/admin/rides/zones/{id}` | required | `rides.zones.manage` |
| GET | `/api/v1/admin/rides/rate-cards` | none | `rides.ratecards.manage` |
| POST | `/api/v1/admin/rides/rate-cards` | required | `rides.ratecards.manage` |
| GET | `/api/v1/admin/rides/rate-cards/{id}` | none | `rides.ratecards.manage` |
| PATCH | `/api/v1/admin/rides/rate-cards/{id}` | required | `rides.ratecards.manage` |
| GET | `/api/v1/admin/rides/pass/config` | none | `rides.settlements.manage` — read-only environment-resolved `RidePassAdminConfigDto` (plan config/defaults/env keys/bounds/flag state; no admin write path v1) |
| GET | `/api/v1/admin/rides/live` | none | `rides.ops.manage` |
| GET | `/api/v1/admin/rides/settlements` | none | `rides.settlements.manage` |
| GET | `/api/v1/admin/rides/settlements/exceptions` | none | `rides.settlements.manage` |
| POST | `/api/v1/admin/rides/settlements/reconcile` | required | `rides.settlements.manage` |
| POST | `/api/v1/admin/rides/settlements/provider-report` | required | `rides.settlements.manage` — idempotent daily provider settlement report import (gross - fee = net; conflicts fail closed) |
| POST | `/api/v1/admin/rides/settlements/bank-credits` | required | `rides.settlements.manage` — idempotent bank credit statement import (one row per company bank reference/UTR) |
| GET | `/api/v1/admin/rides/settlements/daily` | none | `rides.settlements.manage` — daily variance report (`date=YYYY-MM-DD` IST, default today) |
| GET | `/api/v1/admin/rides/settlements/daily/exceptions` | none | `rides.settlements.manage` — exception queue (`date` or `from`/`to`, max 31 days) |
| GET | `/api/v1/admin/rides/settlements/daily/csv` | none | `rides.settlements.manage` — line-level CSV export (column sums equal report totals; audited) |
| GET | `/api/v1/admin/rides/settlements/launch-gates` | none | `rides.settlements.manage` — read-only per-zone launch mode/cash/QR/settlement feature readiness + blockers |
| GET | `/api/v1/admin/rides/settlements/manual-payout-batches` | none | `rides.settlements.manage` — list legal/finance-approved manual batch payouts (masked destinations only) |
| POST | `/api/v1/admin/rides/settlements/manual-payout-batches` | required | `rides.settlements.manage` — create manual batch payout via existing adapter; requires explicit zone + global legal/finance approval refs; posts `payout` ledger debits; audited |
| GET | `/api/v1/admin/rides/disputes` | none | `rides.disputes.manage` |
| PATCH | `/api/v1/admin/rides/disputes/{id}` | required | `rides.disputes.manage` |
| GET | `/api/v1/admin/rides/riders/{riderId}/compliance` | none | `rides.compliance.manage` |
| PATCH | `/api/v1/admin/rides/riders/{riderId}/compliance` | required | `rides.compliance.manage` — supports `duesCaps?` per-rider override `{softPaise?, hardPaise?}` and `clearDuesCaps?` (Phase 7.3; audited) |
| POST | `/api/v1/admin/rides/riders/{riderId}/ledger-adjustments` | required | `rides.compliance.manage` |
| GET | `/api/v1/admin/rides/riders/{riderId}/linked-account` | none | `rides.compliance.manage` |
| GET | `/api/v1/admin/rides/penalties` | none | `rides.compliance.manage` — tenant penalty/appeal queue (status/type/riderId/rideId filters, paged) |
| POST | `/api/v1/admin/rides/penalties/{id}/resolve` | required | `rides.compliance.manage` — uphold or waive an appealed penalty; waive posts append-only ledger reversal credit + releases penalty cooldown; audited |
| GET | `/api/v1/admin/rides/sos` | none | `rides.ops.manage` — tenant SOS queue (`status`, `rideId` filters, paged; honest location snapshots; no raw PII) |
| PATCH | `/api/v1/admin/rides/sos/{id}` | required | `rides.ops.manage` — acknowledge/resolve SOS (`open -> acknowledged|resolved`, `acknowledged -> resolved`; resolved immutable; audited) |
| POST | `/api/v1/admin/rides/{id}/reassign` | required | `rides.ops.manage` |
| POST | `/api/v1/admin/rides/{id}/cancel` | required | `rides.ops.manage` — `reasonCode: driver_no_show` forces driver outcome/full refund and applies zone no-show driver penalty |
| GET | `/api/v1/admin/rides/{id}` | none | `rides.ops.manage` |

Note: `{id}` detail route is last in the manifest so literal admin prefixes resolve first.

### Webhooks (2)

| Method | Path | Purpose |
|---|---|---|
| POST | `/webhook/rides/payment` | Payment captured/failed/refunded (orders, dynamic QR, pass purchase); idempotent by provider event id; amount/order/currency verified before state change |
| POST | `/webhook/rides/settlement` | Route-style transfer/settlement/reversal events; verified raw-body signature, 200 ack, dedupe by event id, idempotent reconciliation with `settlement_transfers`, ride financial + ledger (Phase 5.3) |

---

## 4. Shared DTO classes and error catalogue (Phase 0.3)

All 104 schemas referenced by the 84-operation manifest are real class-validator DTO classes registered in `RIDE_DTO_REGISTRY`; the OpenAPI document is generated from class-validator metadata (not a hand-written schema map). Validation is covered by `ride-dto-validation.spec.ts`.

- `common.dto.ts`: `PageQueryDto`, `RideGeoPointDto`, `RideFareBreakdownDto`, `RideDriverSnapshotDto`, `RideActionAckDto`, `RideApiError`, `RideDynamicQrDto`, realtime/tracking envelopes (`RideRealtimeEnvelopeDto`, `RideTrackResumeQueryDto`, `RideTrackPollResponseDto`).
- `ride.dto.ts`: serviceability, quote, create, `RideDto` (incl. Phase 6.5 `rating/ratedAt/ratingComment/ratingTags`), cancel/rate/dispute/share-link, masked safety (`RideChatMessageRequestDto`, `RideChatMessageDto`, `RideChatThreadDto`, `RideCallSessionRequestDto`, `RideCallSessionDto`, `RideSosRequestDto`, `RideSafetyEventDto`), preferences (`RidePreferencesDto`, `RidePreferencesUpdateDto`), payment order/status, `RidePaymentGuardrailsDto` / `RidePaymentModeAvailabilityDto` / `RidePaymentFailureGuidanceDto`, `RideReceiptDto` / `RideReceiptRefundDto`, pass status/subscribe, `RidePassPaymentOrderDto`, `RidePassReceiptDto`, track read model.
- `rider-ride.dto.ts`: offer/decline/assignment, arrival, OTP verify, payment mode select, QR request, `RideCashCollectionConfirmDto` (optional note only; client amounts rejected), finance summary, ledger entry, compliance + update, ledger adjustment, linked account onboarding (`RiderLinkedAccountOnboardDto`) + masked status (`RiderLinkedAccountDto`), driver penalties (`RidePenaltyDto`, `RidePenaltyListQueryDto`, `RidePenaltyAppealDto`, `RidePenaltyResolveDto`), smooth-driver signals (`RideSmoothDriverSignalItemDto`, `RideSmoothDriverSignalRequestDto`, `RideSmoothDriverSignalAckDto`).
- `admin-ride.dto.ts`: zone DTO/upsert (+ optional `launchConfig`), rate card DTO/query/upsert, live ops snapshot, settlement transfer/query/exception/reconcile, daily settlement report/query/exception/DTOs, provider-report + bank-credit import DTOs + CSV DTO, launch gate readiness DTO, manual payout batch create/response/item DTOs, ride detail (+ additive Phase 6.5 `safety`, `smoothDriverSignals`, `smoothDriverSummary`), SOS ops queue (`RideSosQueueQueryDto`, `RideSafetyEventUpdateDto`), reassign, `RidePassAdminConfigDto` (Phase 7.3 read-only env-managed pass plan config view), webhook DTOs + ack.

Validation rules exercised by tests: required nested objects (`IsDefined` + `ValidateNested`), enum membership from code constants, pincode `^[1-9][0-9]{5}$`, OTP `^[0-9]{4,6}$`, bounded page/limit, integer paise (`@IsInt`, non-negative for charges, signed for adjustments), bank account `^[0-9]{6,18}$`, IFSC `^[A-Za-z]{4}0[A-Za-z0-9]{6}$`, UPI `^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,80}$`, unknown fields rejected with whitelist + forbidNonWhitelisted, webhook DTOs are open raw objects verified before parsing.

Errors: 33 locked codes in `RIDE_ERROR_CODES` (`ride-domain.ts`) documented in `docs/rides/ERROR-CATALOGUE.md`; `RideApiError.code` validates against the code list and the catalogue doc is checked against code/status drift by the DTO validation spec.

## 4.1 Core DTO shapes (see generated OpenAPI for all 104 schemas)

### Quote

`RideFareBreakdownDto` (all integer paise):

```
baseFarePaise, distanceFarePaise, timeFarePaise, nightFarePaise,
waitingFarePaise, pickupCompensationPaise, extraStopFarePaise,
fareSubtotalPaise, platformFeePaise, platformFeeChargePaise,
taxPaise, passThroughPaise, totalChargePaise, currency: "INR"
```

`RideQuoteResponseDto`: `quoteId`, `quoteToken`, `expiresAt`, `zoneId`, `vehicleClass`, `distanceKm`, `durationMin`, `approximate`, `fare`, `rateCardId`, `rateCardVersion`, `passApplied`, `allowedPaymentModes`, `cancellationPolicy`, `contractVersion`.

`RideCreateRequestDto`: `quoteToken` (required), `paymentMode?`, `pickupNote?`, `dropNote?`. Server revalidates token single-use + TTL + zone + payment mode + pass. Phase 6.2: `POST /public/rides/quote` optionally accepts a customer bearer JWT; when the same-company customer has an active WheelHouse Pass with fee-waiver quota, the quote applies the platform-fee waiver (`passApplied:true`, `platformFeeChargePaise:0`) and is bound to that customer. Ride creation consumes the `fee_waived_ride` entitlement atomically (40/IST month); a pass-waived quote redeemed by another customer fails `403 RIDE_FORBIDDEN` (`PASS_QUOTE_CUSTOMER_MISMATCH`) and stale quota/expiry fails `422 RIDE_PASS_NOT_ACTIVE` (`PASS_LIMIT_REACHED|RIDE_PASS_NOT_ACTIVE`). Customer cancellation consumes up to 2 `free_cancellation` waivers/IST month (`PASS_FREE_CANCELLATION` + `passWaiver` snapshot).

### Ride

`RideDto`: `rideId`, `companyId`, `status` (enum of 16), `vehicleClass` (`BIKE|AUTO|CAB_MINI|CAB_PRIME|CAB_SUV`), `zoneId`, `quoteId`, `pickup`, `drop`, `fare` (`RideFareBreakdownDto`), optional `lockedFarePaise` + `personalQrWarning` (exact locked customer fare + warning against paying driver personal QR), `paymentMode`, `paymentStatus`, `driver` snapshot, `distanceKm`, `durationMin`, `etaMin`, `approximate`, timestamps, `pickupOtp` (customer handover only while pending). Phase 6.4 additive: `lineItems` (`RideFareLineItemDto[]`), `waiting` (`RideWaitingMeterDto`), `pickupCompensation` (`RidePickupCompensationDto`), `fareFinalization` summary object. Phase 6.5 additive: `rating?`, `ratedAt?`, `ratingComment?`, `ratingTags?`.

Phase 6.4 line-item/evidence DTOs: `RideFareLineItemDto` (`code`, `label`, `kind: fare|fee|tax|pass_through`, `amountPaise`, optional `quantity`, `unitPaise`, `verified`, `basis`, `reason`, `note`, `waived`, `listPaise`); `RideWaitingMeterDto` (`status: running|stopped|unverified`, `running`, `arrivalVerified`, timestamps, waited/billable seconds/minutes, freeMinutes, perMinutePaise, billablePaise, `source?`, `reason?`, sanitized `evidence?`); `RidePickupCompensationDto` (`verified`, `capturedAt?`, `pickupRoadKm`, `freePickupKm`, `chargeableKm`, `perKmPaise`, `compensationPaise`, `currency`, `source`, `approximate`, `zoneFallbackAllowed`, `reason?`, `basis?`, `provider?`, `straightLineKm?`, sanitized `baseline?`/`pickup?`). `RideDisputeDto` adds `evidenceSnapshot?`, `evidenceSnapshotHash?`, `resolutionSnapshot?`.

Phase 6.5 safety DTOs: `RideChatMessageRequestDto` (`text` 1..1000, `quickReply?` <=80), `RideChatMessageDto` (`messageId`, `rideId`, `senderRole: customer|rider|support|system`, `text`, `quickReply?`, `createdAt`), `RideChatThreadDto` (`messages[]` <=100, no senderId/phone), `RideCallSessionRequestDto` (`purpose?: pickup|drop|support`), `RideCallSessionDto` (`callSessionId`, `rideId`, `actorRole`, `purpose`, `maskedNumber`, `provider`, `devMode`, `live`, `disclosure`, `expiresAt`, `createdAt`), `RideSosRequestDto` (optional `lat/lng/accuracyM/capturedAt/note`), `RideSafetyEventDto` (`eventId`, `rideId`, `type:'sos'`, `status: open|acknowledged|resolved`, `priority`, `actorRole`, `rideStatus?`, `locationSnapshot`, `note?`, `resolutionNote?`, timestamps/ops ids, `message?`), `RidePreferencesDto` (`quietRide`, `acPreferred`, `extraLuggage`, `tags: quiet|ac|extra_luggage[]`, `disclosure`, `updatedAt?`), `RidePreferencesUpdateDto` (optional booleans/tags), `RideSmoothDriverSignalItemDto` (`type: harsh_brake|harsh_acceleration|sharp_turn|speeding|smooth`, `occurredAt`, `speedKmh?` 0..300, `magnitude?` 0..100), `RideSmoothDriverSignalRequestDto` (`signals[]` 1..50), `RideSmoothDriverSignalAckDto` (`ok`, `rideId`, counts, `enforcement:'none'`, `disclosure`), `RideSosQueueQueryDto` (`status?`, `rideId?`, `page?`, `limit?`), `RideSafetyEventUpdateDto` (`status: acknowledged|resolved`, `note?` <=500).

`RideOfferDto` (driver upfront card): `offerId`, `rideId`, `vehicleClass`, `expiresAt`, `pickupAreaLabel`, `dropAreaLabel`, `pickupDistanceKm`, `roadKm`, `estimatedDurationMin`, `paymentMode`, `fareSubtotalPaise`, `pickupCompensationPaise`, `netEarningsPaise`, `slabPreview`, `approximate`.

### Payment

- `RidePaymentModeSelectDto`: `{ mode: online|company_qr|cash, confirmedCashReceived? }` (cash requires verified drop OTP)
- `RideCashCollectionConfirmDto`: `{ note?: string (max 300) }` - driver confirms cash received after drop OTP; amount always server-derived, client amount fields rejected
- `RidePaymentQrRequestDto`: `{ ttlSeconds?: 60..3600, regenerate?: boolean, expire?: boolean, action?: create|regenerate|expire }`
- `RidePaymentOrderRequestDto`: `{ mode?: online|company_qr, prepaid?: boolean }` (`prepaid:true` allows active/searching ride prepaid order; client amount fields rejected)
- `RideDynamicQrDto`: `qrId`, `rideId`, `provider`, `upiUri`, `qrPayload`, `amountPaise`, `currency`, `expiresAt`, optional `status` (`active|expired|paid|replaced`), `createdAt`, `expiredAt`, `paidAt`, `live`, `devMode`, `disclosure`
- `RidePaymentOrderDto`: `paymentId`, optional `intentId`, `rideId`, `provider`, `providerOrderId`, `amountPaise`, `currency`, `status`, optional `paymentStage` (`end_of_ride|prepaid`), `live`, `devMode`, `disclosure`, `checkout`
- `RidePaymentStatusDto`: `rideId`, `mode`, `status` (`pending|paid|failed|refunded|partially_refunded`), `amountDuePaise`, `amountPaidPaise`, optional `lockedFarePaise` + `personalQrWarning` (exact locked fare + warning against personal QR), `paymentReference`, optional `paymentStage`, `intentId`, `qr`, optional `qrStatus` (`active|expired|paid|replaced`), `pollIntervalMs`/`pollAfterMs` (500..10000), `paidAt`, plus Phase 4.5 additive `guardrails`, `paymentModeAvailability`, optional `failureGuidance`
- `RidePaymentGuardrailsDto`: `tipPromptPolicy:'disabled'`, `advanceTipPrompts:false`, `postBookingFeePrompts:false`, `midCheckoutPriceChanges:false`, `fareLockedAtStart`, `fareLockedAtEnd`, `showExactLockedFare:true`, `personalQrWarning`, `policyCopy`
- `RidePaymentModeAvailabilityDto`: `mode`, `available`, optional `reasonCode` (`NOT_CONFIGURED_IN_ZONE|PROVIDER_NOT_CONFIGURED|UPI_QR_PROVIDER_NOT_CONFIGURED|CASH_MODE_DISABLED|SETTLEMENT_MODE_DISABLED|CASH_MODE_GATE_BLOCKED` plus Phase 5.6 zone launch blockers such as `ZONE_LAUNCH_CONFIG_MISSING|ZONE_LAUNCH_DISABLED|ZONE_FINANCE_SIGNOFF_REF_REQUIRED|ZONE_ROUTE_PA_APPROVAL_REF_REQUIRED|ZONE_CASH_PERSONAL_QR_DISABLED|ZONE_COMPANY_QR_DISABLED|ZONE_SPLIT_SETTLEMENT_DISABLED|ZONE_INSTANT_PAYOUT_DISABLED`), `label`
- `RidePaymentFailureGuidanceDto`: `failed`, `failedAttempts`, `retryAllowed`, `changeModeAllowed`, `recommendedActions` (`retry|change_mode`), optional `lastFailureReason`/`lastFailedAt`, `message`
- `RideReceiptDto` / `RideReceiptRefundDto`: deterministic customer receipt with locked fare, fare breakdown, payment/provider disclosure facts, `tipPaise:0`, `tipPrompted:false`, personal-QR warning, guardrails and optional refund summary (`refundId`, `amountPaise`, `status`, `providerRefundStatus?`, `processedAt?`)
- `RidePassReceiptDto`: deterministic pass receipt (`planId`, amount, period, `paid|pending|failed|refunded`, `live`/`devMode`/disclosure, `tipPaise:0`); `RidePassStatusDto.latestReceipt?`; `GET /portal/pass/receipts` returns all customer receipts newest-first.
- `RidePassStatusDto` (Phase 6.1 additive): `active`, `status` (`none|active|cancelled_at_period_end|expired`), `pricePaise`, optional `periodStart/periodEnd`, `feeWaivedRidesUsed/Limit`, optional `freeCancellationsUsed/Limit`, `entitlements` (plan config, IST month bounds/key, usage counters, limits, benefits with used/limit/remaining/eligible, disclosure; Phase 6.2 additive `benefits.rentalCoupon.code: 'WHEELHOUSE_PASS_RENTAL'`, `benefits.deliveryInsurance.insuranceActive: false` + `disclosure`), `latestReceipt?`, additive `planId?`, `plan?`, `autoRenew?`, `cancelledAt?`, `pendingPayment?` (`RidePassPaymentOrderDto`: `paymentId`, `passId`, `planId`, `provider`, `providerOrderId`, `amountPaise`, `currency`, `status pending|paid|failed|cancelled`, `periodStart?`, `periodEnd?`, `renewal?`, `live`, `devMode`, `disclosure`, `checkout?`, `createdAt?`).
- Phase 6.2 rental coupon hook (outside rides contract): reserved booking coupon code `WHEELHOUSE_PASS_RENTAL` resolves via the existing rental quote/booking coupon endpoints (`BookingsService`/`FinanceService`) from pass entitlement (Rs 100 off one rental > Rs 1,500/IST month); snapshot source `wheelhouse_pass`; consumed once at booking creation.

### Rider finance / compliance

- `RiderLedgerEntryDto`: `entryId`, `riderId`, `type` (10 locked types), `amountPaise` (signed: positive credit/payable, negative debit), `balanceAfterPaise`, `rideId`, `referenceType`, `referenceId`, `description`, `occurredAt`
- `RideCancellationResultDto`: `ride`, `cancelledBy`, `feePaise`, `refundDuePaise`, `driverCompensationPaise`, `policySnapshot`, plus additive `chargeBreakdown` (cancellation/pickup/waiting/cap), `evidenceSnapshot` (movement incl. wrong-way heading/bearing/delta/speed + vehicle-class fee rule, pickup/waiting evidence), `refund` (snapshot/status/provider dev disclosure), Phase 6.3 additive `driverPenalty?` (penaltyId, riderId, rideId, type `post_accept_cancel|no_show`, status, amountPaise, cooldown/appeal/ledger refs, applied/replayed)
- Rider penalties (Phase 6.3): `RidePenaltyDto` (`penaltyId`, `riderId`, `rideId?`, `type` `post_accept_cancel|no_show`, `status` `applied|appealed|upheld|waived`, `amountPaise`, `currency`, `reasonCode?`, `rideStatus?`, `cooldownMinutes?`, `cooldownUntil?`, `ledgerEntryId?`, `reversalEntryId?`, `evidenceRefs[]?`, `policySnapshot?`, `appealDeadlineAt?`, `appealReason?`, `appealEvidenceRefs[]?`, `appealSubmittedAt?`, `appealDecision?` `uphold|waive`, `appealResolvedAt?`, `appealResolvedBy?`, `appealResolutionNote?`, `upheldAt?`, `waivedAt?`, `createdAt?`, `updatedAt?`); `RidePenaltyListQueryDto` (`status?`, `type?`, `riderId?`, `rideId?`, `page?`, `limit?` <=200); `RidePenaltyAppealDto` (`reason` 10..500, `evidenceRefs?` <=10); `RidePenaltyResolveDto` (`decision: uphold|waive`, `note` 5..500)
- `RiderFinanceSummaryDto`: `payablePaise`, `duesPaise`, `todayEarningsPaise`, `todayRideCount`, `todayCommissionPaise`, `slabNumber`, `rateBps`, `nextSlabRidesRemaining`, `onlineSharePct`, `rollingWindowRides`, `paymentPolicy` (`standard|online_only`; FULL label), optional `paymentPolicyLabel` (`FULL|ONLINE_ONLY`), `duesCaps`, `instantPayout` (Phase 5.4 payout speed/fee/free-instant UX data + legacy defaults), `commissionSlabs`, `onlinePolicy`
- `RiderComplianceDto`: `paymentPolicy`, `paymentPolicyLabel` (`FULL|ONLINE_ONLY`), `rollingPaymentPolicy`, `onlineSharePct`, `rollingWindowRides`, `payablePaise`, `duesPaise`, `slabOverrideRateBps`, `onlineOnlyOverride`, `duesCaps`, `reason`, `updatedAt`, `cooldownUntil?`, `cooldownActive?`, `cooldownReason?`
- `RiderComplianceUpdateDto`: `slabOverrideRateBps?`, `onlineOnlyOverride?`, `clearOverrides?`, `cooldownUntil?`, `clearCooldown?`, required `reason` (5..500)

### Zone / rate card / settlement

- `RideZoneDto`: `zoneId`, `name`, `city`, `tier` (`tier_1|tier_2|tier_3`), `pincodes`, `maxRoadKm`, `enabledVehicleClasses`, `paymentMethods`, `serviceHours`, `supportCoverageWindow`, `fallbackDistanceAllowed`, `permitFlags`, optional Phase 5.6 `launchConfig` (`launchMode`, `cashAndPersonalQrEnabled`, `settlementFeatures{splitSettlement,instantPayout,manualBatchPayout}`, `approvals{routePaApprovalRef,financeSignoffRef,legalApprovalRef,...}`, `notes?`), `cancellationPolicy` (Phase 6.3 v2: `freeWindowMinutes`, `freeIfDriverNotMovedMinutes`, legacy `customerFeePaise`/`driverPenaltyPaise`/`noShowFeePaise`, `wrongWayWaiverEnabled`, `wrongWayHeadingThresholdDegrees`, `wrongWayMinSpeedKmh`, `customerFeeMatrix{afterAssignBeforeArrivalPaise, arrivedPickupNoShowPaise, perVehicleClass{BIKE|AUTO|CAB_MINI|CAB_PRIME|CAB_SUV}}`, `driverPenaltyPolicy{postAcceptCancelPenaltyPaise, postAcceptCancelCooldownMinutes, noShowPenaltyPaise, noShowCooldownMinutes, appealWindowHours, exemptReasonCodes[]}`), `commissionRuleRef`, `minimumSupply`, `active`; `RideZoneUpsertDto.launchConfig?` validated/normalized and snapshotted onto new rides
- `RideRateCardDto`: `rateCardId`, `version`, `zoneId`, `cityTier`, `vehicleClass`, `currency`, `effectiveFrom/To`, `baseFarePaise`, `includedKm`, `perKmPaise`, `perMinPaise`, `minFarePaise`, `nightWindow`, `nightMultiplierBps`, `waitingFreeMinutes`, `waitingPerMinPaise`, `freePickupKm`, `pickupPerKmPaise`, `platformFeePaise`, `taxPct`, `active`
- `RideSettlementTransferDto`: `transferId`, `rideId`, `riderId`, `paymentMode`, `grossChargePaise`, `commissionPaise`, `platformFeePaise`, `duesOffsetPaise`, `platformSharePaise`, `riderTransferPaise`, `settlementMode`, optional Phase 5.4 `payoutSpeed` (`standard|same_day|instant`), `payoutFeePaise`, `netPayoutPaise`, `freeInstantApplied`, `status`, `providerReference`, `createdAt`
- `RidePaymentModeSelectDto` optional `payoutSpeed` (`standard|same_day|instant`; online/company_qr only; default `standard`); `RidePaymentStatusDto` echoes `payoutSpeed` when selected.
- `RideSettlementReconcileResultDto`: period bounds, matched/exception counts, totals (commission, fee, dues offset, rider transfer), `ledgerDriftPaise`
- Daily settlement reconciliation (Phase 5.5): `RideProviderSettlementReportImportDto` (`provider?`, `statementId?`, `reportDate`, `entries[]` with `providerEntryId`, `providerReference`, optional `transferId/rideId/riderId`, `grossPaise`, `feePaise?`, `netPaise?`, `currency?`, `status?`, `utr?`, `settledAt?`), `RideProviderSettlementReportImportResultDto`; `RideBankCreditImportDto` (`statementId?`, `creditDate`, `entries[]` with `bankReference`, `amountPaise`, optional `providerReference/narration/currency/creditedAt`), `RideBankCreditImportResultDto`; `RideSettlementDailyQueryDto` (`date?`), `RideSettlementDailyExceptionQueryDto` (`date?|from?|to?`), `RideSettlementVarianceDto` (`code`, `label`, `expectedPaise`, `actualPaise`, `variancePaise`, `severity`), `RideSettlementDailyReconciliationDto` (`date`, `currency`, `providerReport`, `rideFinancials`, `transfers`, `ledger`, `bankCredits`, `variances[]`, `rows[]`, `exceptions[]`, `exceptionCount`, `unexplainedVariancePaise`, `matched`), `RideSettlementDailyCsvDto` (`filename`, `contentType`, `date`, `rowCount`, `csv`, `totals`); `RideSettlementExceptionDto` additive optional `date`
- Compliance-gated launch mode + manual batch payout (Phase 5.6): `RideLaunchGateDto` (`zoneId`, `name`, `city`, `active`, `production`, `configured`, `enforced`, `launchMode`, `cashAndPersonalQrEnabled`, `settlementFeatures`, `approvals`, `approvalFieldsPresent`, `paymentModes`, `features`, `blockers[]`, `disclosure`); `RideManualPayoutBatchCreateDto` (`zoneId`, `method: bank|upi`, `riderIds[1..200]`, `notes?`); `RideManualPayoutBatchItemDto` (`itemId`, `riderId`, `amountPaise`, `status`, `providerReference?`, `ledgerEntryId?`, `destinationMasked?`, `ledgerError?`); `RideManualPayoutBatchDto` (`batchId`, `zoneId`, `method`, `status`, `currency`, `totalAmountPaise`, `riderCount`, `provider`, `providerReference`, `live`, `devMode`, `disclosure`, `notes?`, `items[]`, `ledgerPostError?`, `createdAt?`)

---

## 5. Contract rules encoded now

- D1/D2: every fare/payment/ledger/settlement money field is integer paise; tests assert fare schema fields ending `Paise` are integer.
- D3/D5: quote exposes `platformFeePaise` and `platformFeeChargePaise` separately; fee additive.
- D7: status enums come from locked state machine; client never receives an invented status.
- D8: payment modes locked to `online|company_qr|cash`; cash availability is server-decided from zone config + rider compliance (never client-set).
- D11/D12: finance summary exposes policy/caps/online share so UI never invents or hides them.
- D15: all money/state mutations require `Idempotency-Key`; webhooks dedupe by provider event id.
- D16: auth namespaces isolated; public tracking only via signed expiring token.
- Honesty: serviceability/quote/track carry `approximate` and `distanceSource`; no fabricated ETA/GPS; production fail-closed when routing unavailable.

---

## 6. Verification commands

From `car-rental-backend`:

```powershell
npm run openapi:rides                     # regenerate docs/rides/openapi-rides.json
npx jest --runInBand "src/rides"          # 100 suites / 585 tests (Phase 7.4)
npx tsc --noEmit
npx eslint "src/rides/**/*.ts" --quiet
```

Expected: `Wrote 84 rides contract routes (73 paths, 104 schemas)`, tests pass, zero TS/ESLint errors.

## 7. Change process

1. Change domain constants/money rules in `src/rides/contracts/*` and tests together.
2. Change manifest + schema registry together, run `npm run openapi:rides`.
3. Run the rides Jest suites + tsc + eslint.
4. Controllers added in later phases must match manifest paths/methods/auth/idempotency; a spec failure blocks merge.
