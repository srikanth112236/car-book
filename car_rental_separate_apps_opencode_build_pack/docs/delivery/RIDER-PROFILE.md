# Rider Profile, Documents, Vehicles + Expiry Checks (Chunk 5.2)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 10.2 / 11.2 + Track 5 Chunk 5.2
Status: **DONE**

## Delivered

- `GET /api/v1/rider/me` and `PATCH /api/v1/rider/me`: rider profile API with masked PII, live onboarding readiness (`canGoOnline`, `blockingReasons`, computed `kycStatus`/`documentsVerified`/`documentsExpireAt`), masked emergency contact, zone/vehicle-class/detail fields.
- `POST /api/v1/rider/documents` (required `Idempotency-Key`, 201 `RiderDocumentDto`) and `GET /api/v1/rider/documents`: document metadata submission/listing with KYC provider verification, masked document numbers, expiry validation state and document/link checks.
- `POST /api/v1/rider/vehicles` (required `Idempotency-Key`, 201 `RiderVehicleDto`), `GET /api/v1/rider/vehicles` and `PATCH /api/v1/rider/vehicles/{vehicleId}` (required `Idempotency-Key`, 200 `RiderVehicleDto`): vehicle registration/update with class/capacity validation (positive `capacityCbm` mandatory on create/update), normalized registration uniqueness per company, document linking, active vehicle/class snapshot update and ownership scoping.
- All routes are rider-namespace Bearer JWT only (`RiderBearerGuard`), tenant scoped to the authenticated rider/company; `PATCH /me` does not require idempotency; POST/PATCH vehicle and POST document routes validate `Idempotency-Key` through `DeliveryIdempotencyInterceptor`.

## Profile (`RiderProfileService`)

### `GET /rider/me`
- Returns `RiderMeDto` with additive fields: `city`, `zoneIds`, `vehicleClasses`, `emergencyContactName`, `emergencyContactPhoneMasked`, `documentsVerified`, `documentsExpireAt`, `kycVerifiedAt`, `activeVehicleId`, plus Chunk 8.1 masked payout onboarding fields: `payoutMethod?`, `payoutDestinationMasked?`, `payoutDestinationOnboarded` (raw `payoutDetails` is never serialized).
- **Masked PII**: rider `phone` -> `98******10` (`phoneMasked`); emergency contact phone only `90******00` (`maskRiderPhone`); raw phone/emergency numbers never serialized.
- **Live readiness** (`evaluateRiderOnboardingReadiness` in `rider-profile.rules.ts`):
  - mirrors the hard eligibility gate document/vehicle rules: required KYC docs `aadhaar`, `pan`, `driving_licence`, `selfie`; required vehicle docs `rc`, `insurance`, `puc` for the active/selected vehicle; valid statuses `verified|approved` and expiry strictly after now;
  - blockers include `RIDER_NOT_ACTIVE`, `RIDER_SUSPENDED`, `RIDER_BLOCKED`, `SUPPORT_BLOCKED`, `KYC_NOT_APPROVED`, `PROFILE_INCOMPLETE` (fullName/city/emergency contact), `ZONE_NOT_SELECTED`, `VEHICLE_MISSING`, `VEHICLE_INACTIVE`, `RIDER_VEHICLE_CLASS_NOT_ENABLED`, `VEHICLE_CAPACITY_VOLUME_MISSING` (legacy vehicle without CBM), `DOCUMENT_MISSING`, `DOCUMENT_NOT_APPROVED`, `DOCUMENT_EXPIRED`;
  - `canGoOnline` is true only with zero blockers; `kycStatus` is reported as `expired` if a previously approved rider's KYC docs are now expired/missing; `documentsVerified` computed live (never relies on stale snapshot).
- `GET /me` returns 404 when the rider row is missing; never fabricates profile data.

### `PATCH /rider/me`
- Updates optional `fullName` (2-120), `email` (valid, stored lowercase), `city` (2-80), `zoneIds` (trimmed/deduped, max 30), `emergencyContact {name, phone}` (phone validated; raw stored for operational use, masked in response/audit).
- Chunk 8.1 payout destination onboarding: `PATCH /rider/me` also accepts optional `payoutDestination` (`RiderPayoutDestinationDto`: `method: bank|upi`, `accountHolderName` 2-120, bank `accountNumber` 6-18 digits + `ifscCode` `^[A-Z]{4}0[A-Z0-9]{6}$`, UPI `upiId` local@domain). Validation/masking is in `src/delivery/finance/rider-payout-destination.rules.ts` (`******<last4>` bank, `<first2>***@<domain>` UPI). `payoutMethod`/`payoutDestinationMasked` snapshot fields are updated and `payoutDetails` stores `bankAccountNumber`/`ifscCode`/`upiId` encrypted via `encryptValue` (`enc:v1:` AES-256-GCM with `FIELD_ENCRYPTION_KEY`; missing key in production fails rather than storing plaintext). Raw destination details are never returned or audited; only `payoutMethod`/`payoutDestinationMasked` are logged.
- Rejects empty updates (400), invalid email/emergency phone/name, invalid payout destination (400), blocked riders (403).
- Audit `delivery.rider.profile_updated` records changed field names/masked emergency phone/masked payout destination only (no raw phone/PII/bank/UPI).

## Documents

- DTO additions: `RiderDocumentDto.expiryState` (`valid|expiring_soon|expired|not_applicable`), `daysUntilExpiry?`, `verifiedAt?`, `uploadedAt?`, `manualReview?`.
- **Masking**: raw `number` is sent only to the KYC provider for verification, then discarded; only `numberMasked` (last 4 characters visible, e.g. `******234F`) is persisted and returned. `fileReference` is stored on the document row but never returned by the API or written to audit.
- **KYC provider verification** (`DeliveryProvidersService.kyc.verifyDocument`):
  - `verified` -> document status `verified`, `verifiedAt=now`;
  - `manual_review` (including production-safe `manual-kyc`) -> status `pending`, `manualReview: true` (never auto-approved);
  - `rejected` -> status `rejected`, `rejectionReason=provider reasonCode`;
  - provider failure/outage -> request fails (e.g. 503) before any row is persisted (fail closed).
  - Dev fixture behavior remains provider-owned (e.g. number containing `FAIL` rejected; ending `0` manual review; otherwise verified).
- **Expiry validation**:
  - upload `expiresAt` must be in the future (`422 DOCUMENT_EXPIRED` otherwise) and valid ISO (400);
  - `documentExpiryState` computes `expired` when `expiresAt <= now`, `expiring_soon` within warning window (`DELIVERY_DOCUMENT_EXPIRY_WARN_DAYS` default 30, clamp 7-90), `valid` beyond, `not_applicable` when omitted; includes `daysUntilExpiry`;
  - effective DTO status shows `expired` for a previously verified/approved document whose expiry has passed;
  - `RiderDocumentRecord` is never mutated on reads; expiry is evaluated live and by the eligibility gate.
- `vehicleId` if provided must belong to the rider/company (`404 VEHICLE_NOT_FOUND`).
- After each submission the rider snapshot is refreshed (`documentsVerified`, `documentsExpireAt` earliest required expiry, `kycStatus` becomes `approved` + `kycVerifiedAt` when all required KYC docs are valid; previously approved KYC flips to `expired` if docs become invalid). Rider `status` activation remains an explicit admin/verification concern (not auto-approved by upload).
- `GET /rider/documents` returns newest-first documents with masked numbers and live expiry state; tenant/rider scoped.

## Vehicles

- `POST /rider/vehicles`: validates `vehicleClass` (`2W|3W|TEMPO|MINI_TRUCK|TRUCK`), `registrationNumber` (normalized uppercase/no spaces, 4-20 alphanumeric/hyphen), `capacityKg` 1-3000, **required** `capacityCbm` (> 0 and <= 100; missing/zero/negative/>100 or non-numeric -> `400`), `make`/`model` <=80, `documentIds` <=10 belonging to the same rider/company (`400 DOCUMENT_NOT_FOUND` otherwise).
- `PATCH /rider/vehicles/{vehicleId}`: ownership-scoped (`{companyId, riderId, vehicleId}`) update of `capacityKg`, `capacityCbm`, `make`/`model`; requires `Idempotency-Key`, rejects empty body/blocked riders/invalid values, returns `404 VEHICLE_NOT_FOUND` for missing or foreign vehicles, writes audit `delivery.rider.vehicle_updated`, and lets legacy vehicles missing CBM be fixed without re-registering the same registration number.
- Duplicate registration in the same company -> `409 VEHICLE_REGISTRATION_EXISTS` (schema unique index backstop handled).
- Creates active vehicle, links unassigned submitted documents to the new `vehicleId`, updates rider snapshot (`vehicleClasses` union, `activeVehicleId` if unset) and refreshes readiness/document verification.
- `GET /rider/vehicles`: returns the rider's vehicles newest/scoped with class, registration, capacities (legacy vehicles may omit `capacityCbm`) and status.
- UI (`RiderDocumentsPage`): requires a positive CBM value in the vehicle form (`rider-vehicle-capacity-cbm`, client validation mirrors server); vehicles missing CBM show an explicit "volume missing" warning + inline Save CBM control calling the PATCH route with an idempotency key.
- Vehicle document validity/expiry is evaluated live by readiness and the dispatch eligibility gate (expired `rc`/`insurance`/`puc` blocks online/offers). Missing `capacityCbm` blocks online readiness (`VEHICLE_CAPACITY_VOLUME_MISSING`) and dispatch eligibility (same code) instead of being silently excluded.

## Doc expiry blocks online + offers (exit check)

- Online readiness: expired approved `puc` (or any required KYC/vehicle doc) sets `canGoOnline=false` with `DOCUMENT_EXPIRED` even if the stored rider snapshot previously said `documentsVerified=true`.
- Dispatch offers: the existing pure `evaluateRiderEligibility` / `RiderEligibilityGateService` evaluates the same document rows live and rejects with `DOCUMENT_EXPIRED` (`checks.documents.passed=false`); verified in `rider-profile.spec.ts` with the same expired fixture.
- Both rules share `VALID_DOCUMENT_STATUSES`/required document lists so they cannot drift.

## Schema/contract/env

- `riders` originally used existing snapshots only; Chunk 8.1 adds encrypted `payoutDetails` plus `payoutMethod`/`payoutDestinationMasked` snapshot usage (no index changes); `riderdocuments` adds additive provider metadata (`verificationProvider`, `verificationReasonCode`, `manualReview`, Chunk 8.2 KYC lifecycle fields); no new collections/indexes -> manifest **39 collections / 114 indexes / 153 ops** unchanged.
- `response.dto.ts` additive fields on `RiderMeDto`, `RiderDocumentDto` and `RiderProfileUpdateDto`/`RiderPayoutDestinationDto` (Chunk 8.1); current OpenAPI **124 routes / 108 paths / 151 schemas** (adds `PATCH /rider/vehicles/{vehicleId}` + `RiderVehicleUpdateDto`; delivery types regenerated).
- Env: `DELIVERY_DOCUMENT_EXPIRY_WARN_DAYS` (default 30 clamp 7-90) added to `.env.example` and `ENV-CHECKLIST.md`.

## Verification

- `jest rider-profile`: **9 tests passed** (masked profile/live readiness incl. legacy missing-CBM blocker; masking/expiry/offer block; PATCH validation/audit no raw PII; provider verified/manual/rejected/expired/outage/cross-vehicle; snapshot approval + expiry states; vehicle registration/class/capacity incl. mandatory CBM; ownership-scoped PATCH update + audit + readiness transition; controller guards/idempotency metadata incl. `vehicles/:vehicleId`).
- Full delivery suite/build/OpenAPI/static gate recorded in `QUALITY-GATE.md` and `TRACK-5-STATUS.md`.

## Honest limits / next chunks

- Real external KYC provider verification and production credentials remain **blocked** in Track 8.2: Chunk 8.2 landed the generic HTTP KYC adapter (`DELIVERY_KYC_PROVIDER=provider`), signed `/webhook/delivery/kyc`, recheck/SLA fields and `verify:delivery-kyc`; real provider accounts/DPA, provider-specific mapping and sandbox/production verification evidence are still required. Production `manual` selection queues manual review (`pending`), never auto-approves; unconfigured live providers fail closed. Admin document approval tooling exists in Chunk 7.2 (`/admin/riders/{id}/verify`).
- Rider PWA/profile/document UI screens land in Chunk 5.10; this chunk provides the APIs/rules.
- Vehicle document upload is linked through document metadata; binary upload pipelines remain separate storage/proof tasks.
- Ride/vehicle status remains `active` on creation; admin verification/suspension controls and expiry reminder jobs arrive in later chunks (document expiry already blocks readiness/offers live).
- Chunk 8.1 adds encrypted rider payout destination onboarding (`PATCH /rider/me` `payoutDestination`, `GET /rider/me` masked payout fields); live payout provider credentials/transfer evidence and Finance/escrow/refund policy sign-off remain external Track 8.1 blockers (`PAYMENTS-ESCROW-PAYOUTS-COD.md`).
