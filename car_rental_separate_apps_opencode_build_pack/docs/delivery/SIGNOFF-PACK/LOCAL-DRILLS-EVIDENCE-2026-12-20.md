# Local Technical Drills & Verification Evidence — 20 Dec 2026

Status: **LOCAL DEVELOPMENT ONLY — NOT staging/production/external-assessor/human sign-off evidence.**
This file records commands actually run on the local Windows dev machine and their actual results. It closes no external
Track 8 gate and does not replace any signature/evidence in the sign-off pack.

## 1. Scope summary

| Area | What was verified locally | What remains external/blocked |
|---|---|---|
| Manual KYC bypass + format validation | Backend unit tests; real browser E2E (client+server invalid refusals, 7 valid docs, provider label/admin detail, auto-activation, go online/offline) | Live KYC provider account/DPA, sandbox/production verification, Ops manual SLA sign-off |
| Google Maps integration | Backend Google map provider unit tests; frontend helper unit tests; keyless Google Maps embed/link in tracking + marketplace map link; real browser E2E suite regression | Google Maps Platform billing/keys/quota approval, route matrix/geocoding accuracy evidence, cost alerts |
| OTP dev mode | Existing dev OTP path + hashed/attempt/expiry/resend unit tests + real realtime E2E handover OTP; production rejects dev providers | Live OTP provider (MSG91/Twilio) credentials + registered DLT/WhatsApp templates + real delivery receipts |
| Browser/Web Push | `delivery-realtime-push.spec.ts`: real browser Notification permission/SW `showNotification`/`getNotifications`, real `/rider/devices` POST, backend device persistence, real dispatch offer creates durable inbox notification + UI inbox. PushManager subscription mocked in automation (real Chromium PushManager fails in automation; see report) | Firebase/FCM project creation (needs Google login/credentials), real Web Push delivery to installed browser/device with real VAPID push service, APNs/FCM/APNs store credentials |
| Native wrapper/background GPS | Mobile app expo-location/expo-task-manager/react-native-webview deps installed; `tsc --noEmit` pass, `expo lint` 0 errors; 5 Node unit tests (URL/origin allowlist, bridge message validation, clamping, injected `WheelHouseNative` bridge round-trip in VM); Android/iOS config plugin settings added | Real device build/emulator run, store accounts/review/permissions, real background location tracking evidence, signing/build pipeline |
| Legal/finance/insurance/DPDP/contractor | Unsigned draft checklists, questions and blank signature blocks created in `docs/delivery/SIGNOFF-PACK/` | Every external review/signature/policy/cover/DPO/GST/contractor approval |
| HA/DR/backup/restore/soak/pen-test/UAT/on-call/rollback | Local restore rehearsal, reduced soak, schema rollback check, security Jest, unsigned ops/UAT/pen-test/launch templates | Real HA/DR topology + failover drill, provider restore + private media restore, staging 5,000-job/30-min soak, external pen-test, human UAT, staffed rota/paging, staging rollback, signed launch checklist |

## 2. Backup / restore / simulated failed-migration rollback drill (local)

Command (in `car-rental-backend`):

```bash
REHEARSAL_DB_PREFIX=localdrill EVIDENCE_DIR=backups/local-drills-20261220 node scripts/rehearse-backup-restore.js
```

Actual result (exit 0):

- Source: `.env` `MONGODB_URI` database `car-rental`; scratch DB created `car_rental_localdrill_2026_12_20T09_07_31_402Z`.
- Restore #1 verified: 152 collections, 97,359 documents, indexes present.
- Failure simulation: one probe document in scratch DB only.
- Scratch DB dropped; restore #2 verified: 152 collections, 97,359 documents; indexes present.
- Scratch DB dropped again; source DB untouched.
- Evidence JSON (gitignored): `car-rental-backend/backups/local-drills-20261220/rehearsal-2026-12-20T09-07-31-402Z.json`.

Limits: local MongoDB dev DB only; no provider PITR, no private media/Blob restore, no traffic cutover; not a staging DR test.

## 3. Schema migration manifest rollback check

```bash
node scripts/delivery-migrations.js rollback-check
```

Actual result (exit 0): `Rollback check OK: all 153 migration ops declare a matching rollback action.`

## 4. Reduced local load + soak + reconciliation drill

Command (in `car-rental-backend`):

```bash
node scripts/delivery-load-soak.js --jobs=500 --concurrency=100 --soak-seconds=20 --soak-batch=10 \
  --soak-interval-ms=200 --fixture-batches=20 --evidence-dir=backups/local-drills-20261220
```

Actual result (exit 0; isolated scratch DB auto-created and dropped; evidence JSON `backups/local-drills-20261220/delivery-load-soak-2026-12-20T09-09-12-347Z.json`):

- Load: 500 synthetic jobs × 3 offers = 1,500 offers, concurrency 100 → 500 winners, 1,000 clean `OFFER_ALREADY_TAKEN`,
  zero double assignment/duplicate active job or rider/orphan assignments; latency p50 516 ms, p95 935 ms, p99 987 ms;
  throughput 162.3 offers/s.
- Soak: 20 s requested / 20,010 ms actual, 53 cycles × 10 jobs = 530 jobs (1,590 offers), 0 invariant failures/errors,
  latency p50 100 ms, p95 145 ms, p99 163 ms, memory peak ~315.8 MB (heap).
- Reconciliation: 20 payout batches / 0 mismatches; 40 COD collections + 5 remittances checked / 0 mismatches.
- Outbox replay: 10 eligible dead rows replayed/published; 2 fresh dead rows left for cooldown.
- `failures: []`, `passed: true`.

Limits: **reduced local harness** (500 jobs, 20 s soak, local MongoDB), not the required staging benchmark + 5,000-job /
30-minute soak + chaos drill; does not exercise live providers or multiple app instances.

## 5. Security / auth / OTP / provider regression tests (local)

Command (in `car-rental-backend`):

```bash
npx jest --runInBand src/delivery/security src/delivery/otp/handover-otp.spec.ts \
  src/delivery/providers/manual-entry-kyc.spec.ts src/delivery/providers/google-map-provider.spec.ts \
  src/delivery/providers/delivery-live-geo.spec.ts
```

Actual result: **5 suites / 29 tests passed** (`delivery-rbac-idor.spec.ts`, `handover-otp.spec.ts`,
`manual-entry-kyc.spec.ts`, `google-map-provider.spec.ts`, `delivery-live-geo.spec.ts`). Separately
`npx jest --runInBand src/delivery/auth/delivery-rider-auth.spec.ts` passed **1 suite / 8 tests**. These are local
developer regression tests, not a penetration test; full delivery Jest/build/static results are recorded in
`docs/QUALITY-GATE.md` and `docs/delivery/REALTIME-BROWSER-E2E-REPORT.md`.

## 6. OTP dev mode (local)

- Non-production backend config supports `DELIVERY_OTP_PROVIDER=dev` with `DELIVERY_DEV_OTP_CODE=123456` /
  `DELIVERY_DEV_JOB_OTP_CODE=123456`; production rejects dev OTP/provider configs and readiness scripts exit non-zero
  until live providers + templates + approval refs exist.
- Handover OTP is stored hashed, single-use, attempt-limited/lockout, resend-limited; raw OTP is never logged/audited
  (`handover-otp.spec.ts`). Real browser realtime E2E uses the dev code for pickup/drop handover.
- Dev OTP is a local/sandbox testing convenience only; no real SMS/WhatsApp delivery is claimed.

## 7. Reproduction pointers

- Quality gate / full regression counts: `docs/QUALITY-GATE.md`, `docs/delivery/REALTIME-BROWSER-E2E-REPORT.md`.
- Readiness scripts: `npm run verify:delivery-payments|kyc|maps|messaging|compliance|launch-gates` — non-production
  exits 0 with warnings; `NODE_ENV=production` / `--require-live` exits non-zero until real config/refs exist.
- Sign-off templates: `docs/delivery/SIGNOFF-PACK/README.md`.
