# Delivery Fraud, Spoof & Abuse Rules (Chunk 7.4)

Date: 20 Dec 2026
Status: **Track 7 / Chunk 7.4 complete — velocity limits, spoof/teleport/device-change handling, repeated cancel/decline controls, duplicate proof evidence, tenant blacklist + admin risk surfaces, adversarial tests and false-positive-safe normal flows**

Sources of truth:
- Pure rules: `car-rental-backend/src/delivery/fraud/fraud.rules.ts`
- Runtime service + admin operations: `car-rental-backend/src/delivery/fraud/fraud-abuse.service.ts`
- Admin controller/module: `car-rental-backend/src/delivery/fraud/delivery-fraud-admin.controller.ts`, `delivery-fraud.module.ts`
- Schemas: `src/delivery/fraud/schemas/fraud-event.schema.ts`, `schemas/fraud-blacklist.schema.ts`
- Tests: `src/delivery/fraud/fraud-abuse.spec.ts` (14 tests) plus integration hook tests added to booking, rider location, proof media, wave dispatch, dispatch accept and rider job flow specs
- Manifest: `src/delivery/schemas/delivery-index-manifest.ts` (bullets in `docs/delivery/DATA-MIGRATION-PLAN.md`)
- Security route audit: `src/delivery/security/delivery-rbac-idor.spec.ts`

---

## 1. Identifier handling (no raw PII)

- `normalizeFraudIdentifier(type, value)` trims identifiers, strips `+91`/leading `0` from Indian phone numbers and lowercases emails.
- `hashFraudIdentifier(type, value, env)` returns a type-prefixed HMAC-SHA256 using `DELIVERY_FRAUD_HASH_SECRET` (fallback `DELIVERY_TRACKING_SECRET`, then `DELIVERY_QUOTE_SECRET`). In production, if none is configured, hashing fails closed with `503 FRAUD_HASH_SECRET_UNAVAILABLE`; dev/test uses a fixed development fallback.
- `maskFraudIdentifier(type, value)` returns masked display values only (`98******10`, `a***@example.com`, `de***34`).
- Fraud events, blacklist rows and audit entries never contain raw phone/email/device/address/lat-lng values. Blacklist storage contains only the HMAC hash + masked display value; admin responses expose the masked value only and never the hash or raw input.

## 2. Policy + env (clamped)

| Env var | Default | Clamp | Purpose |
|---|---|---|---|
| `DELIVERY_FRAUD_HASH_SECRET` | dev fallback (prod requires one of fraud/tracking/quote secrets) | string | HMAC key for all fraud identifier hashes |
| `DELIVERY_FRAUD_VELOCITY_WINDOW_MINUTES` | `60` | `5-1440` | Booking phone velocity sliding window |
| `DELIVERY_FRAUD_REPEAT_WINDOW_MINUTES` | `1440` | `5-10080` | Rolling window for offer-decline and rider-cancel counts |
| `DELIVERY_FRAUD_BOOKING_MAX_PER_PHONE` | `5` | `1-100` | Max bookings per tenant + phone per velocity window; next request is blocked |
| `DELIVERY_FRAUD_CANCEL_WARN_COUNT` | `3` | `1-50` | Cancellations in window that flag risk / warn |
| `DELIVERY_FRAUD_CANCEL_HOLD_COUNT` | `6` | `2-100` | Cancellations in window that hold a rider only when cancellations exceed completed jobs |
| `DELIVERY_FRAUD_DECLINE_WARN_COUNT` | `8` | `1-100` | Declines in window that flag risk / warn |
| `DELIVERY_FRAUD_DECLINE_HOLD_COUNT` | `15` | `2-200` | Declines in window that hold a rider only when accepted offers + completed jobs are both zero |

Location thresholds reuse existing Chunk 4.3/eligibility env: `DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M` (default 50, clamp 5-500), `DELIVERY_LOCATION_MAX_SPEED_KPH` (default 120, clamp 20-300), `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` (default 45, clamp 5-300); future skew is fixed at 5 seconds.

## 3. Rules and decisions

### 3.1 Booking velocity + blacklist gate
- `evaluateBookingVelocity` counts existing jobs for the same tenant + customer phone inside the window (tenant-scoped `deliveryjobs` query on `companyId`, `customerContact.phone`, `createdAt` range). Requests below the limit pass with no event/audit; reaching the limit returns HTTP 429 `VELOCITY_LIMIT_EXCEEDED` with `retryAfterSec` and `windowMinutes`.
- Blacklist check evaluates `phone`, optional `email`, and optional `customerId` against active, non-expired tenant rows. Match returns HTTP 403 `FRAUD_BLACKLISTED` (blacklist takes precedence).
- The gate runs in `DeliveryBookingService.book` inside the booking lock after quote re-verification and **before** quote consumption, payment intent/ledger writes and job creation. Blocked requests leave the quote unused with zero side effects.

### 3.2 Location spoof / teleport / speed / device change
- Location ingestion already rejects mock-location, accuracy, future/stale timestamps, out-of-order seq/time, mid-job device mismatch, impossible speed and teleport jumps with existing reason codes.
- `FraudAbuseService.recordLocationAbuse` maps rejected hard-abuse reasons to fraud flags and appends a `deliveryfraudevents` row, adds flags to the active job `riskFlags` and writes audit `delivery.fraud.location_abuse` with hashed device id (no raw device/coords):
  - `LOCATION_SPOOFED` → `mock_location` (high)
  - `LOCATION_TELEPORT` → `teleport_detected` (high)
  - `LOCATION_SPEED_IMPOSSIBLE` → `speed_impossible` (high)
  - `LOCATION_DEVICE_MISMATCH` → `device_changed_mid_job` (high)
  - `LOCATION_OUT_OF_ORDER` / timestamp invalid/non-monotonic → `out_of_order` / `timestamp_anomaly` (medium)
- Normal telemetry noise (`LOCATION_INACCURATE`, `LOCATION_STALE`, job-mismatch/not-assigned IDOR rejections) is deliberately **not** classified as fraud and writes no fraud event/flag.
- Mid-job device binding: offer acceptance stores the accepting `deviceId` on the assignment and job assignment snapshot. Rider job actions (`pickup_verify`, `deliver_verify`, `fail_job`, `submit_rto`) reject mismatched device ids with `403 DEVICE_CHANGED_MID_JOB` after recording `device_change` fraud evidence + job risk flag + audit `delivery.fraud.device_changed_mid_job`. Requests without a device id (legacy harnesses) are unaffected.
- Evidence/audit failures are swallowed and never turn a rejected spoof ping or device/decline/cancel flow into a 500.

### 3.3 Repeated offer declines / rider cancellations
- Offer decline (`WaveDispatchService.declineOffer` → `recordOfferDecline`) and pre-pickup non-parcel rider cancellation (`RiderJobFlowService.failJob` → `recordRiderCancellation`) count existing `offer_decline` / `rider_cancel` fraud events for the same tenant/rider inside `repeatWindowMinutes`.
- Below warn threshold: event evidence only (no audit, no rider warning, no block).
- At warn threshold: risk flag `repeated_offer_declines` / `repeated_cancellations`, medium severity, `activeWarnings` incremented once, audit `delivery.fraud.repeated_offer_declines` / `delivery.fraud.repeated_cancellations`.
- At hold threshold: high severity hold only with false-positive protection:
  - Cancellations: `cancellations >= cancelHoldCount` **and** `cancellations > completedJobs`; otherwise flagged only.
  - Declines: `declines >= declineHoldCount` **and** completed jobs == 0; otherwise flagged only.
  - Hold sets `riders.cooldownUntil = now + repeatWindow` (once per existing hold; not extended repeatedly) and increments `activeWarnings` once, so dispatch eligibility/cooldown remains the enforcement point. Rider cancellation always increments `cancelledJobs`, updates rolling `recentCancellations`, and adds risk flags to the job when flagged/held.
- The decline/cancel HTTP action itself is never failed by the evidence hook (normal flows remain unblocked).

### 3.4 Duplicate proof/photo
- Existing tenant-wide `proofmedia` unique `imageHash` duplicate detection rejects re-used images with `409 PROOF_MEDIA_DUPLICATE`, flags `job.riskFlags: duplicate_proof_image` and audits `delivery.proof.duplicate_image`.
- `DeliveryProofService` also forwards both pre-check and concurrent `E11000` duplicate paths to `FraudAbuseService.recordDuplicateProof`, creating a `duplicate_proof_image` fraud event + audit `delivery.fraud.duplicate_proof_image` (existing media/job ids + image hash metadata only).

### 3.5 Tenant blacklist + admin surfaces
- Collection `deliveryfraudblacklist` (`FraudBlacklistEntry`): unique `entryId`, unique `(companyId, type, valueHash)` for reactivation, active/type + company/created listing indexes; types `phone|customerId|riderId|deviceId|email`; optional future `expiresAt`; revoke retains row inactive with reason/auditor.
- Service `assertRiderAllowed` gates offer acceptance (`DispatchAcceptService.acceptOffer`) against blacklisted `riderId` and `deviceId` before any assignment mutation, recording `blacklist_match` evidence/audit and returning `403 FRAUD_BLACKLISTED`.
- Admin routes (staff bearer, `settings.manage`, contract headers, tenant-scoped, Idempotency-Key required on mutations):
  - `GET /api/v1/admin/delivery/fraud/blacklist` → `FraudBlacklistEntryDto[]` (`FraudBlacklistListQueryDto`: type/active/q/page/limit)
  - `POST /api/v1/admin/delivery/fraud/blacklist` (201) → `FraudBlacklistCreateDto` → `FraudBlacklistEntryDto`
  - `POST /api/v1/admin/delivery/fraud/blacklist/{id}/revoke` (200) → `FraudBlacklistRevokeDto` → `FraudBlacklistEntryDto`
  - `GET /api/v1/admin/delivery/fraud/events` → `FraudRiskEventDto[]` (`FraudEventListQueryDto`: eventType/severity/riderId/jobId/from/to/page/limit; allow-listed metadata only)
- Cross-tenant list returns empty; cross-tenant revoke returns `404 FRAUD_BLACKLIST_ENTRY_NOT_FOUND`. Duplicate create updates/reactivates the existing row idempotently (`delivery.fraud.blacklist_updated|reactivated`); new row audits `delivery.fraud.blacklist_added`; revoke audits `delivery.fraud.blacklist_revoked`.

## 4. Data model / indexes (manifest extension)

New collections added to `delivery-index-manifest.ts` → **39 collections / 114 indexes / 153 ops** (was 37/106/143; rollback check OK):

- `deliveryfraudevents` (tenant-scoped, retention 7 years):
  - `ux_deliveryfraudevents_event_id` unique `{ eventId: 1 }`
  - `ix_deliveryfraudevents_company_created` `{ companyId: 1, createdAt: -1 }`
  - `ix_deliveryfraudevents_company_rider_action_created` `{ companyId: 1, riderId: 1, action: 1, createdAt: -1 }`
  - `ix_deliveryfraudevents_company_identifier_action_created` `{ companyId: 1, identifierHash: 1, action: 1, createdAt: -1 }`
  - Fields: eventId, companyId, eventType, action, riderId?, jobId?, offerId?, identifierHash?, deviceIdHash?, riskFlags[], severity, blocked, reasonCode?, reasons[], metadata (safe/masked), createdAt.
- `deliveryfraudblacklist` (tenant-scoped, hash + mask only):
  - `ux_deliveryfraudblacklist_entry_id` unique `{ entryId: 1 }`
  - `ux_deliveryfraudblacklist_company_type_hash` unique `{ companyId: 1, type: 1, valueHash: 1 }`
  - `ix_deliveryfraudblacklist_company_active_type` `{ companyId: 1, active: 1, type: 1 }`
  - `ix_deliveryfraudblacklist_company_created` `{ companyId: 1, createdAt: -1 }`
  - Fields: entryId, companyId, type, valueHash, maskedValue, reason, active, expiresAt?, createdBy?, updatedBy?, deactivatedAt?, deactivatedBy?, deactivationReason?.
- Additive schema field on existing `deliveryassignments`: `deviceId?` (no new index; accepting device binding).

## 5. Risk flags + audit actions

Risk flags: `blacklist_match`, `velocity_limit_exceeded`, `mock_location`, `location_spoofed`, `teleport_detected`, `speed_impossible`, `device_changed_mid_job`, `location_inaccurate`, `location_stale`, `timestamp_anomaly`, `out_of_order`, `repeated_cancellations`, `repeated_offer_declines`, `duplicate_proof_image` (event/job flags only include the subset relevant to each signal).

Audit actions: `delivery.fraud.blacklist_blocked`, `delivery.fraud.velocity_blocked`, `delivery.fraud.location_abuse`, `delivery.fraud.device_changed_mid_job`, `delivery.fraud.repeated_offer_declines`, `delivery.fraud.repeated_cancellations`, `delivery.fraud.duplicate_proof_image`, `delivery.fraud.blacklist_added`, `delivery.fraud.blacklist_updated`, `delivery.fraud.blacklist_reactivated`, `delivery.fraud.blacklist_revoked`.

## 6. Integration map

| Flow | Hook | Outcome |
|---|---|---|
| Booking `POST /public/marketplace/delivery/book` | `DeliveryBookingService.book` before payment/quote consume | 403 blacklist / 429 velocity / normal pass |
| Offer accept `POST /rider/offers/{id}/accept` | `DispatchAcceptService.acceptOffer` + `RiderJobFlowService.acceptOffer` | 403 blacklisted rider/device; normal accept stores `deviceId` |
| Rider job actions pickup/drop/fail/RTO | `RiderJobFlowService.assertDeviceBinding` + fail cancellation hook | 403 `DEVICE_CHANGED_MID_JOB` with evidence; cancellation pattern forwarded |
| Offer decline `POST /rider/offers/{id}/decline` | `WaveDispatchService.declineOffer` | decline succeeds; rolling pattern/event/audit |
| Rider location `POST /rider/location` | `RiderLocationService.ingest` reject branch | hard-abuse evidence/job flag/audit; noise ignored |
| Proof upload `POST /rider/jobs/{id}/proof/media` | `DeliveryProofService` duplicate paths | existing 409 + fraud event/audit/job flag |

## 7. Verification

| Check | Result |
|---|---|
| `npx jest --runInBand src/delivery/fraud/fraud-abuse.spec.ts` | **1 suite / 14 tests passed** |
| Integration specs (booking, rider-location, proof, wave-dispatch, dispatch-accept, rider-job-flow) | **6 suites / 82 tests passed** |
| Full `npx jest --runInBand delivery` | **49 suites / 500 tests passed** |
| `npm run build` / `npx tsc --noEmit` | exit 0 |
| `npx eslint --quiet` on new/changed backend files | exit 0 (no errors) |
| `npm run openapi:delivery:check` | exit 0 — **122 routes / 106 paths / 144 schemas**, lint 84 required routes OK, frontend `delivery-api-types.ts` regenerated |
| `node scripts/delivery-migrations.js plan` / `rollback-check` | **39 collections / 114 indexes / 153 ops**, rollback OK |
| Frontend `npx vitest run` / `npx tsc --noEmit` | **48 files / 223 tests passed**, tsc exit 0 |
| `quality-gate.mjs static --no-report` | **3/3 gates green** |

## 8. Notes / follow-ups

- Remaining 7 later-scope manifest routes are unchanged (public cancel/proof-verify/rate, rider chat/call, KYC webhook).
- Track 7.4 adds backend APIs and contracts only; a dedicated admin fraud/blacklist UI is not included in this chunk (admin APIs/types are ready for a later console surface).
- Existing external owner items remain unchanged (D7 COD production enablement/remittance owner, D8 insurance/declared-value, D9 final fee/penalty numbers, Track 8 live providers). Next chunk: **7.5 Observability + SLO dashboards/alerts**.
