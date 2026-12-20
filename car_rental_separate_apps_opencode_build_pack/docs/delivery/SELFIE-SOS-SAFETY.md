# Selfie/Liveness + SOS Safety (Chunk 5.3)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Sections 7.1 / 10.2 / 11.2 + Track 5 Chunk 5.3
Status: **DONE**

## Delivered

- `POST /api/v1/rider/shift/selfie-verify` -> `200 RiderSelfieResultDto`; riderBearer only, required `Idempotency-Key`.
- `POST /api/v1/rider/sos` -> `201 DeliveryActionAckDto`; riderBearer only, required `Idempotency-Key`.
- `DeliverySafetyModule` (`src/delivery/safety/`) registered in `AppModule`; shared pure rules in `rider-safety.rules.ts`; safety evidence schema in `schemas/safety-event.schema.ts` (`safetyevents`).

## Shift selfie/liveness hook

### Challenge + verification flow
1. First call without `challengeNonce` issues a server-random, single-use, device-bound challenge nonce (`slf_...`), stores **only its SHA-256 hash** + expiry on the rider, and returns:
   `{ verified: false, reasonCode: 'SELFIE_CHALLENGE_REQUIRED', challengeNonce }`.
   It does **not** call the provider and does **not** clear an existing valid shift selfie.
2. Second call includes `challengeNonce` + `selfieReference` + `deviceId`. The nonce must match the stored hash, be unexpired, and match the challenge device; it is atomically consumed (single-use, one concurrent winner).
3. Provider verification goes through `DeliveryProvidersService.kyc.verifySelfie` (same KYC adapter selection as document verification):
   - `verified` -> rider `shiftSelfieVerifiedAt=now`, `shiftSelfieExpiresAt=now+TTL` (default 8h, env `DELIVERY_SHIFT_SELFIE_TTL_SEC` clamp 1-24h), `shiftSelfieLastStatus='verified'`, challenge fields cleared; returns `{ verified: true, reasonCode? }`.
   - `rejected` / `manual_review` -> failure path: clears `shiftSelfieVerifiedAt`/`shiftSelfieExpiresAt`, sets `shiftSelfieLastStatus='failed'`/reason/failedAt, returns `{ verified: false, reasonCode }`.
   - Provider throws/outage -> failure path recorded (`SELFIE_PROVIDER_UNAVAILABLE`), then the provider error (503 fail-closed) is rethrown before any verification is granted.
4. Invalid/replayed/expired/mismatched nonce or device -> failure path (`SELFIE_CHALLENGE_INVALID` / `SELFIE_CHALLENGE_EXPIRED`), clearing any existing shift selfie.
5. Constraints: blocked/suspended/non-active rider -> 403; missing rider -> 404; `deviceId` must match authenticated rider device when present in the rider JWT (403 `DEVICE_MISMATCH`); challenge TTL env `DELIVERY_SHIFT_SELFIE_CHALLENGE_TTL_SEC` default 120s (clamp 30-600).

### Selfie failure blocks shift
- `evaluateRiderOnboardingReadiness` now evaluates `evaluateShiftSelfieState(rider, now, env)` and adds blockers:
  - `SELFIE_VERIFICATION_FAILED` after a failed attempt,
  - `SELFIE_VERIFICATION_EXPIRED` when `shiftSelfieExpiresAt <= now` (or `verifiedAt + TTL`),
  - `SELFIE_VERIFICATION_REQUIRED` when no verified selfie exists.
- `GET /rider/me` therefore reports `canGoOnline=false` with the blocker after any failure; `RiderMeDto` adds optional `shiftSelfieVerified`, `shiftSelfieVerifiedAt`, `shiftSelfieExpiresAt`. Chunk 5.4's availability state machine will reuse the same readiness/selfie state before transitioning online.
- Verified fixture behavior (dev/staging KYC adapter): selfie reference containing `FAIL` -> rejected; containing `MANUAL` or ending in `0` -> manual_review (never auto-approved); otherwise verified. Production-safe `manual-kyc` always returns `manual_review` (`verified:false`); unconfigured live providers fail closed (503). Live liveness provider wiring remains Track 8.2.

### Privacy
- Raw selfie capture reference and raw challenge nonce are never stored on the rider, evidence rows, audit, or logs; only SHA-256 hashes (`shiftSelfieLastReferenceHash`, challenge hash, evidence hashes) are kept. Selfie capture ref is sent only to the provider.
- Audit actions: `delivery.rider.selfie.verified`, `delivery.rider.selfie.failed` (entity `delivery.safety_event`, entityId = `slf_...` event id, summary has hashes/reason/provider/device, no raw reference/nonce).

## SOS endpoint

- `POST /rider/sos` accepts `geo {lat,lng}`, optional `accuracyM` (0-5000), optional `jobId` (<=80), optional `note` (<=500).
- **Safety-first**: SOS always creates an alert/evidence row and fans out alerts; missing rider profile row, missing availability row, or a `jobId` that isn't assigned to this rider do not block the emergency request. A job is linked only when `companyId+jobId` exists and `job.assignment.riderId === authenticated riderId`; unlinked reported jobId is retained only in evidence.
- Persists a `safetyevents` row: `type:'sos'`, `status:'open'`, `priority:'critical'`, `geo`, `accuracyM`, `jobId` (when linked), `jobLinked`, `zoneIds` from rider profile, `locationShareUntil = now + DELIVERY_SOS_LOCATION_SHARE_MINUTES` (default 30, clamp 5-120), and `evidence` with reported geo/accuracy, availability location snapshot (if any), job link info, note (if any), and `riderPhoneMasked` (never raw phone).
- Updates `rideravailability` SOS state (`sosRaisedAt`, `sosActiveUntil`, `sosEventId`, `sosJobId?`, `sosZoneIds`) using an upsert (minimal OFFLINE row if missing).
- **Live location share**:
  - alert fan-out to rider's private room (`rider:sos`) and each rider zone ops/admin room (`zone:{zoneId}`) via `publishToZone`; **not** published to the customer/job room so customer tracking sockets never receive rider safety alerts;
  - while `rideravailability.sosActiveUntil > now`, accepted GPS pings from `RiderLocationService.ingest` also publish `rider:sos_location` to the rider's SOS zone rooms with lat/lng/seq/shareUntil (ops-only), then stop automatically after the share window.
- Audit `delivery.rider.sos.raised`: entity `delivery.safety_event`, entityId = `sos_...` event id, summary includes eventId/type/status/priority/linked job/zoneIds/geo/accuracy/locationShareUntil/hasNote/riderPhoneMasked; raw note and raw phone are not written to audit/realtime alert payloads.
- Response: `{ ok: true, id: sosEventId, status: 'open', message: 'SOS raised; live location sharing is active and support has been alerted' }`.

## Schema / manifest / contract

- New collection `safetyevents` in manifest (`ux_safetyevents_event_id` unique, `ix_safetyevents_company_type_status_created`): manifest **31 collections / 82 indexes / 113 ops** (was 30/80/110), rollback-check green for all 113 ops. `scripts/delivery-migrations.js plan` / `rollback-check`.
- `riders` additive selfie/challenge state fields; `rideravailability` additive SOS state fields (no new indexes on existing collections).
- `RiderMeDto` additive selfie fields; OpenAPI routes/paths/schemas unchanged (**88 routes / 76 paths / 115 schemas**), frontend delivery types regenerated.
- Env added to `.env.example` + `ENV-CHECKLIST.md`: `DELIVERY_SHIFT_SELFIE_TTL_SEC`, `DELIVERY_SHIFT_SELFIE_CHALLENGE_TTL_SEC`, `DELIVERY_SOS_LOCATION_SHARE_MINUTES`.

## Verification

- New `jest rider-safety`: **1 suite / 7 tests passed** (policy clamps + selfie state boundaries; challenge->verify with hash-only persistence/audit; rejection/manual/expired/outage/device mismatch/non-active/missing rider; provider adapter fixtures; SOS evidence/live share/zone alerts/audit no raw PII; unlinked job/missing profile/upsert/validation; controller metadata + schema/manifest index parity).
- Updated `rider-profile` + `rider-location` + `delivery-providers` spec assertions for selfie readiness and SOS zone location sharing.
- Full `jest delivery`, build, `openapi:delivery:check`, static gate recorded in `TRACK-5-STATUS.md`.

## Honest limits / next chunks

- Live external liveness/selfie provider and production credentials remain blocked in Track 8.2: Chunk 8.2 wires generic HTTP `verifySelfie` + provider webhook/recheck foundations, but real provider account/evidence and manual fallback SLA sign-off are still required. Production `manual-kyc` queues manual review and cannot auto-verify a selfie, so shifts stay blocked until a live provider or manual override path exists (safe fail-closed default).
- Ops acknowledgment/resolution UI and admin SOS queue screens are not in this chunk; the evidence rows carry `open/acknowledged/resolved` status fields for later admin/support tooling. The zone rooms and evidence rows are the operational alert surface.
- Online/offline/pause availability state machine is Chunk 5.4; this chunk exposes and enforces selfie readiness state and the selfie endpoint, so 5.4 can gate `online` on readiness.
- Rider SOS/selfie UI screens land in Chunk 5.10.
