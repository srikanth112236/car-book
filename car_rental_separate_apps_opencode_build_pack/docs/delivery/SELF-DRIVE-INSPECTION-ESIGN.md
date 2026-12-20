# Self-Drive 360 Inspection + E-Sign (Chunk 6.3)

Status: Chunk 6.3 implemented and verified (19 Dec 2026).

Scope: mandatory pre-ride (pickup) and post-ride (return) 360 photo sets, scratch/odometer/fuel/battery checks, handover checklist, customer e-sign with tamper/staleness detection, and damage evidence linked directly to the booking for self-drive bookings (`withDriver=false`). Built on the existing `inspections` module and `EsignGateway`; chauffeur bookings and legacy inspection flows are unchanged.

## 1. Components

- `src/inspections/self-drive.rules.ts`: pure rules for self-drive asset classes/photo slots (car 8 slots, bike 6 slots), canonical JSON, SHA-256 hashing, 360 photo-set normalization/validation, scratch/odometer/fuel/battery checklist validation, damage-evidence normalization, document hash, handover readiness evaluation, and safe signature summaries.
- `src/inspections/inspections.service.ts`: self-drive integration in `saveInspection` / `submitStaff` / `approve` / `applyApproved`, plus `submitSelfDriveInspection`, `uploadSelfDrivePhoto`, `signSelfDriveHandover`, `getSelfDriveStatus`.
- `src/inspections/inspections.controller.ts`: new routes under the existing `inspections` controller (still guarded by `@RequireFeature('crmBookings')` and bearer auth).
- `src/inspections/schemas/inspection.schema.ts`: additive fields `batteryLevel` and `selfDrive` (photo set, checks, damage evidence, e-sign state).
- `src/bookings/schemas/booking.schema.ts`: additive `damageEvidence` array linked to booking (inspection id/type/phase, booking id/number, damage evidence hash + photo refs).
- `src/inspections/inspections.module.ts`: imports `ContractsModule` to inject `EsignGateway` (optional constructor dependency for legacy direct test constructors).

## 2. Self-drive inspection rules

Self-drive detection: `booking.withDriver === false` (chauffeur/other bookings keep existing behavior).

### 360 photo sets

- Car (default/other 4+ wheel): required slots `front`, `rear`, `left`, `right`, `interior_front`, `interior_rear`, `odometer`, `fuel_battery_gauge` (8 photos).
- Bike (`bike|motorcycle|scooter|two_wheeler|2w`): required slots `front`, `rear`, `left`, `right`, `odometer`, `fuel_battery_gauge` (6 photos).
- Each entry: `{ slot, fileRef, imageHash?, capturedAt? }`; `fileRef` is a private storage ref (from `POST /inspections/self-drive/photo` or existing inspection photo upload), `imageHash` optional 64-char SHA-256 hex, `capturedAt` optional ISO date.
- Duplicate slots are rejected; duplicate `fileRef` or duplicate `imageHash` in the same set -> `SELF_DRIVE_PHOTO_DUPLICATE` (`reason: duplicate_file_ref | duplicate_image_hash`). Missing slots / non-array -> `SELF_DRIVE_PHOTO_SET_INCOMPLETE { missingSlots, requiredSlots }`. Invalid slot/fileRef/hash/date -> `SELF_DRIVE_PHOTO_INVALID`.
- `photoSetHash = sha256(canonicalJson(photoSet sorted by slot))`; stored in `inspection.media.photoSetHash` and `inspection.selfDrive.photoSetHash`.

### Scratch / odometer / fuel / battery + handover checklist

`checklist` must include:
- `documentsOk: true`, `lightsOk: true`, `tyresOk: true`, `exteriorOk: true` (all required true; missing/false -> `SELF_DRIVE_CHECKLIST_INCOMPLETE { incomplete }`)
- `odometerKm` finite number >= 0 (`SELF_DRIVE_ODOMETER_INVALID` otherwise); on post-ride it cannot be lower than the pickup reading (`SELF_DRIVE_ODOMETER_ROLLBACK { odometerKm, previousOdometer }`)
- `fuelLevelPct` 0-100 required for fuel vehicles; `batteryLevelPct` 0-100 required for electric vehicles (`fuelType` matching `electric|ev|battery`); out-of-range/missing gauge -> `SELF_DRIVE_FUEL_INVALID` / `SELF_DRIVE_BATTERY_INVALID`
- `helmetCount` integer >= 0 for bikes
- `exteriorScratches`: required array; each entry `{ zone (2-80 chars), description (3-500 chars), severity? 'minor'|'major', photoSlots: string[] (non-empty, must exist in the photo set), preExisting?, charge?/amount? 0..1000000 }`. Invalid entries -> `SELF_DRIVE_DAMAGE_INVALID`. Pre-ride scratches are forced `preExisting: true` (baseline condition evidence); post-ride scratches default `preExisting: false` unless explicitly `true`. Optional top-level `damage[]` entries are validated/merged the same way.

Normalized checklist stores booleans, `odometerKm`, readings, `scratchCheck: 'none'|'noted'`, and cleaned `exteriorScratches` (no internal hashes). Top-level inspection fields `odometer`, `meterReading`, `meterType: 'km'`, `fuelLevel`, `batteryLevel` are populated.

### Damage evidence linked to booking

- Each scratch/damage item becomes evidence: `{ zone, description, severity, preExisting, photoSlots, photoRefs, photoHashes, charge?, source: 'self_drive_360', evidenceHash }` where `evidenceHash = sha256(canonicalJson(...))`.
- Stored on `inspection.selfDrive.damageEvidence` and `inspection.damage`.
- Damage claim behaviour:
  - pre-ride (`type: pickup`): `damageClaim = { status: 'none', baseline: true, baselineDamageCount }` (baseline scratches are never billed automatically).
  - post-ride with new (`preExisting: false`) items: `damageClaim = { status: 'proposed', lineItems: newDamage, amount: sum(charge), proposedBy, proposedAt }` (existing maker-checker damage-claim approval/billing applies).
  - post-ride with only pre-existing items: `damageClaim = { status: 'none', baseline: true, damageCount, newDamageCount: 0 }`.
- `submitStaff` writes linked entries to `booking.damageEvidence` (`inspectionId`, `inspectionType`, `phase`, `bookingId`, `bookingNumber`, `linkedAt`, plus the damage evidence fields); `applyApproved` preserves/re-links the same entries on pickup/return approval.
- The booking `evidenceChain` payload (hash-only chain) includes `damageEvidence`, `selfDrive.photoSetHash`, photo set and signature metadata; `GET /bookings/:id/evidence-chain` continues to verify the chain.

## 3. E-sign + handover gate

Endpoints (all under `/api/v1/inspections`, staff bearer auth, feature `crmBookings`):
- `POST /inspections/self-drive/photo` (`inspection.manage`, multipart field `photo`, max 8 MB): validates JPEG/PNG/WebP MIME + magic bytes, stores privately via `StorageProvider.savePrivate` in category `handover` (7-day signed URL TTL arg, company-scoped), returns `{ fileRef, url, mimeType, sizeBytes, fileName, imageHash, uploadedAt }`. Raw signature/photo bytes are not stored in Mongo.
- `POST /inspections/self-drive` (`inspection.manage`): body `{ bookingId, phase: 'pre'|'post', photoSet, checklist, notes?, damage?, media? }`; maps to pickup/return inspection, enforces all rules above, sets `media.photoSet/photoRefs/photoSetHash`, `selfDrive` metadata (`photoSetComplete`, `checklistComplete`, checks, damage evidence, `signStatus: 'pending'`), sets booking `pickupHandover`/`returnHandover` to `submitted`, links damage evidence, writes audit + evidence chain + events. Existing `POST /inspections/staff` also enforces the same self-drive rules for self-drive bookings.
- `POST /inspections/:id/self-drive/sign` (`inspection.verify`): body `{ role?: 'customer'|'staff' (default customer), signatureDataUrl, signerName?, otpVerified? }`.
- `GET /inspections/:id/self-drive` (`inspection.view`): returns sanitized `selfDrive` summary, signature summaries (no raw signature/certificate), and `readiness`.

E-sign behavior:
- Signature must be a `data:image/(png|jpeg|webp);base64,...` URL <= 1,500,000 chars; invalid -> `SELF_DRIVE_SIGNATURE_INVALID`; too large -> `SELF_DRIVE_SIGNATURE_TOO_LARGE`.
- `documentHash` = SHA-256 of canonical JSON over `{ version, companyId, bookingId, bookingNumber, inspectionId, type, phase, photoSetHash, photoSetComplete, checklistComplete, checklist, damage, damageEvidence, odometer, fuelLevel, batteryLevel }`.
- Calls `EsignGateway.verify(...)` with signer role/id/name, booking/contract numbers (`HANDOVER-<bookingNumber>`), signature data URL, signedAt, IP/user agent. Local deterministic provider works outside production only; production fails closed (`ESIGN_PROVIDER=local` refused; `generic-http` needs `ESIGN_BASE_URL` + `ESIGN_API_KEY`). Provider failure writes audit `inspection.selfdrive.sign_failed` and leaves inspection/signatures unchanged (no mutation before verification).
- Verified signature is stored under `inspection.signatures[role]` with `signatureHash`, `documentHash`, `verified: true`, `provider`, `envelopeId`, `verificationMethod`, `signedAt`, `certificate`, `otpVerified`, `ip`, `userAgent`; the raw `signatureDataUrl` is never persisted or audited.
- Duplicate signature for an already-verified role -> `SELF_DRIVE_ALREADY_SIGNED`; approved -> `SELF_DRIVE_ALREADY_APPROVED`; rejected -> `SELF_DRIVE_INSPECTION_REJECTED`; non-pickup/return or non-self-drive booking -> `SELF_DRIVE_NOT_APPLICABLE`; invalid role -> `SELF_DRIVE_SIGN_ROLE_INVALID`; unsigned photo/checklist -> `SELF_DRIVE_INSPECTION_REQUIRED`; missing provider -> 503 `ESIGN_PROVIDER_UNAVAILABLE`.
- `signComplete` / `selfDrive.signStatus='signed'` requires a verified `customer` signature (`requiredSigners: ['customer']`); a staff witness signature is optional and does not unblock approval by itself.
- Audit: `inspection.selfdrive.signed` (role, envelopeId, provider, documentHash, signatureHash, signComplete).

Handover gate (`InspectionsService.approve`):
- Before marking a self-drive `pickup`/`return` inspection approved, `assertSelfDriveHandoverReady` evaluates readiness:
  - missing/partial self-drive inspection metadata -> `400 SELF_DRIVE_INSPECTION_REQUIRED`
  - no verified customer signature -> `400 SELF_DRIVE_ESIGN_REQUIRED`
  - evidence changed after signing (documentHash mismatch, e.g. supplemental evidence merged after sign) -> `400 SELF_DRIVE_ESIGN_STALE`
- On success the pickup/return handover is approved, booking transitions (`Ride Started` / `Completed`) as before, and the approved handover includes `selfDrive` summary (`phase`, `photoSetHash`, `photoSetComplete`, `checklistComplete`, `signStatus`, `signComplete`, `documentHash`, `signedAt`, `damageCount`).
- Idempotent approval retry of an already-approved inspection keeps existing self-heal behavior.

## 4. Contracts / schema

- No new delivery-manifest routes/DTOs: legacy `inspections` controller endpoints (not part of `delivery-route-manifest.ts`). Delivery OpenAPI stays **103 routes / 90 paths / 125 schemas**; lint 84 required routes OK; frontend delivery types unchanged/regenerated.
- Manifest unchanged **35 collections / 95 indexes / 130 ops**; rollback check OK.
- Additive fields only on existing legacy collections: `inspections.batteryLevel`, `inspections.selfDrive`, `bookings.damageEvidence`.
- No new env vars: e-sign uses existing `ESIGN_PROVIDER` / `ESIGN_BASE_URL` / `ESIGN_API_KEY` / `ESIGN_WEBHOOK_SECRET` / `ESIGN_TIMEOUT_MS` (`EsignGateway`).

## 5. Verification (Chunk 6.3)

- `npx jest --runInBand src/inspections`: **4 suites / 18 tests passed** (3 existing inspection suites / 10 tests + new `self-drive-inspection.spec.ts` / 8 tests):
  - rules: photo slots/normalization/duplicates, scratch/odometer/fuel/battery checks incl. EV + bike, damage evidence/claim mapping, readiness + stale signature detection, controller route/permission metadata;
  - upload photo: magic-byte validation, size limit, SHA-256 hash, private storage call;
  - pre-ride flow: 360 inspection submission, baseline damage evidence linked to `booking.damageEvidence`, approval blocked until customer e-sign, staff-only signature does not unblock, customer signature verified via `EsignGateway` with no raw signature persisted/audited, approval unlocks `Ride Started` with signed summary, stale post-sign evidence rejected;
  - post-ride flow: odometer/scratch checks, new damage claim proposed and linked evidence, approval blocked until e-sign, completion after signature, odometer rollback rejected before persistence;
  - non-self-drive/invalid phase rejection.
- Regression run `npx jest --runInBand src/inspections src/bookings src/portal`: **24 suites / 109 tests passed**.
- Full delivery platform regression `npx jest --runInBand delivery`: **41 suites / 428 tests passed**.
- `npm run build`: exit 0; ESLint clean on modified/new files.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: 35 collections / 95 indexes / 130 ops, rollback OK.
- `npm run openapi:delivery:check`: exit 0 — 103 routes / 90 paths / 125 schemas.
- Frontend `npx tsc --noEmit`: exit 0; static quality gate: **3/3 green** (no frontend edits in this chunk).

## 6. Deferred / open items

- Rider/customer self-drive inspection UI (camera capture, 360 guided overlay, signature pad) is not added in this backend-focused chunk; the APIs and validation are ready.
- Live legal e-sign provider integration/credentials are Track 8 external launch gates (`EsignGateway` fail-closed in production until configured).
- Post-ride damage billing uses the existing inspection damage-claim approval flow (`POST /inspections/:id/damage-claim/approve`), not auto-charging on handover approval.
