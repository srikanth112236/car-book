# Controlled Pilot Ops Supply Import (Option B)

Date: 21 Dec 2026
Status: **CONTROLLED OPS IMPORT TOOLING, PURE VALIDATION RULES, IDEMPOTENT APPLY, AUDIT/EVIDENCE AND LIVE-SUPPLY READINESS INTEGRATION COMPLETE (LOCAL/STAGING); ACTUAL HUMAN APPROVALS, REAL KYC/DOCUMENT VERIFICATION AND DEPLOYED PRODUCTION SUPPLY REMAIN OPEN.** No approval, verification, availability, GPS, evidence or launch clearance is fabricated by code, tests or docs.

No new HTTP route, DTO name, collection or index was added. Four existing rider collections (`riders`, `ridervehicles`, `riderdocuments`, `rideravailability`) gain an internal optional `opsImport` provenance object. Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**.

## 1. What Option B adds

Option A added product-grade ride vehicle classes/fields to the rider onboarding API. Option B complements it for a controlled pilot where ops/compliance has already collected and verified rider/vehicle/document evidence offline and needs to import an approved roster into the pilot environment without synthetic flags or direct ad-hoc edits.

| Area | Files / behavior |
|---|---|
| Pure manifest rules | `src/rides/launch/rides-pilot-ops-import.rules.ts` - strict schema/approval/evidence/zone/class/seat/document/availability validation, canonical manifest hash, deterministic IDs, normalized real supply records |
| Rules tests | `src/rides/launch/rides-pilot-ops-import.rules.spec.ts` (4 tests) |
| Import CLI | `scripts/rides-pilot-import.js` - `validate`, `apply` (`--dry-run`), conflict/replay checks, idempotent DB writes, audit-chain writes, evidence JSON, production guard |
| Schema provenance | additive optional `opsImport` object on `Rider`, `RiderVehicle`, `RiderDocumentRecord`, `RiderAvailability` |
| Documentation | this file + link from `PILOT-LAUNCH-AND-STAGED-RAMP.md` |

## 2. Manifest contract (`rides-pilot-ops-import/v1`)

Manifest JSON fields:

```json
{
  "schemaVersion": "rides-pilot-ops-import/v1",
  "batchId": "batch_hyd_wave1_001",
  "companyId": "<tenant>",
  "zoneId": "<zone>",
  "source": "ops-field-onboarding",
  "evidenceRef": "evidence://ops/batches/batch_hyd_wave1_001",
  "preparedBy": { "name": "<real preparer>", "role": "ops_import_operator", "at": "<ISO>" },
  "approvedBy": [
    { "role": "ops_lead", "name": "<distinct approver>", "approvalRef": "<ref>", "at": "<ISO>" },
    { "role": "compliance", "name": "<distinct approver>", "approvalRef": "<ref>", "at": "<ISO>" }
  ],
  "riders": [
    {
      "opsRiderRef": "partner-rider-001",
      "phone": "9876543210",
      "fullName": "Real Rider Name",
      "city": "Hyderabad",
      "emergencyContact": { "name": "Emergency Contact", "phone": "9000000000" },
      "zoneIds": ["<zone>"],
      "kyc": {
        "provider": "ops-manual-review",
        "approvalRef": "kyc-approval-001",
        "verifiedAt": "<ISO>"
      },
      "vehicle": {
        "registrationNumber": "TS09AB1234",
        "vehicleClass": "BIKE",
        "seats": 1,
        "isAC": false,
        "make": "Hero",
        "model": "Splendor",
        "verifiedAt": "<ISO>",
        "verificationProvider": "ops-vehicle-review",
        "providerReference": "vehref-001",
        "verificationEvidenceRef": "evidence://ops/vehicle/001"
      },
      "documents": [
        {
          "type": "aadhaar",
          "status": "approved",
          "fileReference": "evidence://ops/docs/aadhaar",
          "verifiedAt": "<ISO>",
          "verificationProvider": "ops-document-review",
          "providerReference": "docref-aadhaar",
          "verificationEvidenceRef": "evidence://ops/verify/aadhaar",
          "numberLast4": "1234"
        }
      ],
      "availability": {
        "status": "ONLINE",
        "acceptingJobs": true,
        "lat": 17.710833,
        "lng": 78.595736,
        "accuracyM": 12,
        "capturedAt": "<ISO within heartbeat max age>",
        "source": "ops-checkin-app",
        "deviceId": "ops-device-1",
        "evidenceRef": "evidence://ops/checkin/001"
      }
    }
  ]
}
```

### Required evidence/gates (fail closed)
- **Two-person approval**: `approvedBy` must include `ops_lead` and `compliance`, each with non-placeholder name, `approvalRef` and valid non-future `at`; approver names must differ from each other and from `preparedBy.name`; unknown/duplicate roles fail. `preparedBy` and batch `source`/`evidenceRef` must be real non-placeholder references.
- **Synthetic rejection**: any `syntheticSeed`/`seedSource` field or `synthetic: true` anywhere in the manifest fails with `SYNTHETIC_MARKER_FORBIDDEN*`.
- **Providers**: KYC/vehicle/document providers must be real non-dev/non-placeholder strings (rejects e.g. `dev-kyc`, `manual-entry-kyc`, `test-*`, `mock-*`, placeholder terms) with non-placeholder `providerReference` and `verificationEvidenceRef`. `verifiedAt` must not be in the future.
- **Documents**: all seven required types must be present with status `verified` or `approved`: rider `aadhaar`, `pan`, `driving_licence`, `selfie`; vehicle `rc`, `insurance`, `puc`. Required expiring documents (`driving_licence`, `rc`, `insurance`, `puc`) must have a future `expiresAt`; all supplied expiries must be future. Raw `number`/`documentNumber` keys are forbidden; only `numberLast4` (2-4 alphanumeric) or masked `numberMasked` (`******1234` style) are accepted.
- **Vehicle**: class must be a rides class (`BIKE`, `AUTO`, `CAB_MINI`, `CAB_PRIME`, `CAB_SUV`), seats integer 1-20 meeting class minimum (`BIKE 1`, `AUTO 3`, cabs `4/4/6`), valid Indian registration format (standard or BH series), and zone class/permit flags must be enabled when the zone is loaded during `apply`.
- **Availability** (optional per rider; required for that rider to count as online supply): status `ONLINE` or `IDLE`, `acceptingJobs=true`, valid lat/lng, accuracy <=150m, non-spoofed/non-mocked, non-placeholder `source`/`deviceId`/`evidenceRef`, and `capturedAt` future-wise valid and no older than the heartbeat max age (default 45s, clamped 5-300s) at evaluation time. Stale evidence fails rather than being refreshed/fabricated.
- **Batch limits/duplicates**: 1-200 riders; duplicate `opsRiderRef`, phone, registration or document type per scope fails.

## 3. Deterministic IDs, idempotency and conflicts

- `riderId = rider_ops_<sha256(companyId|opsRiderRef).slice(0,20)>`
- `vehicleId = veh_ops_<sha256(companyId|registrationNumber).slice(0,20)>`
- `documentId = rdoc_ops_<sha256(companyId|riderId|type|vehicleIdForVehicleDocs).slice(0,20)>`
- `manifestHash = sha256(stableKeySortedJson(manifest))`

Every imported row stores `opsImport` with `batchId`, `manifestHash`, `source`, `evidenceRef`, `externalRef` (rider ref), `preparedBy`, `approvedBy`, verification/evidence refs and `importedAt`; availability additionally stores check-in source/device/evidence refs.

`apply` preflights every entity before writing:
- Same batch + same manifest hash + identical existing rows -> `unchanged` (idempotent replay); partially written batches can resume missing rows.
- Same batch + different manifest hash -> `IMPORT_BATCH_CONFLICT:*`, no writes.
- Existing non-import rider/vehicle/document/availability or other-batch row -> `*_EXISTS_NOT_IMPORTED` / `*_IMPORTED_BY_OTHER_BATCH` / conflict, no overwrite.
- Same batch/hash but changed row fields -> `IMPORT_REPLAY_MISMATCH:*`, no writes.
- Any blocker stops before mutation; exit 1 with evidence.

## 4. CLI usage

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend

# Structural/approval/evidence validation only (no DB)
node scripts/rides-pilot-import.js validate --manifest=<manifest.json> --json

# Read-only DB preflight against target zone (no writes)
node scripts/rides-pilot-import.js apply --manifest=<manifest.json> --dry-run --json

# Controlled apply (non-production; production also requires env flag below)
$env:NODE_ENV = 'development'
node scripts/rides-pilot-import.js apply --manifest=<manifest.json> --json

# Production apply guard: refuses unless explicitly enabled and approvals exist
$env:NODE_ENV = 'production'
$env:RIDES_PILOT_OPS_IMPORT_ALLOW_PRODUCTION = 'true'

# Verify real non-synthetic supply readiness after apply
node scripts/rides-pilot-launch.js check --company=<tenant> --zone-id=<zone> --require-live-supply --json
```

Options: `--uri=<mongo>`, `--now=<ISO>` (pins evaluation time for availability freshness/approval checks), `--company=<id>`/`--zone-id=<id>` (must match manifest), `--evidence-dir=<dir>` (default `backups/`, gitignored `rides-pilot-import-*.json`), `--json`, `--dry-run`.
Exit codes: 0 valid/applied/dry-run clean; 1 blockers/conflicts; 2 setup/IO/production guard.

Audit chain entries written via the existing `AuditLogService` (append-only hashed chain):
- `rides.pilot_ops_import.rider_imported` per inserted/resumed rider (`rider` entity, no PII beyond riderId/batchId/hash/ids/counts)
- `rides.pilot_ops_import.applied` per successful apply (batch entity with manifest hash, source/evidenceRef, preparer/approvals refs, counts, `noSyntheticSupply: true`)

Evidence files contain validation summary, normalized summary (counts only, no raw manifest/PII), manifest hash, DB plan/actions, inserted/unchanged counts and blockers.

## 5. Local verification (21 Dec 2026)

- New rules spec `rides-pilot-ops-import.rules.spec.ts`: **4 tests passed** (approval/evidence/synthetic/raw-number/class/seat/document/availability/zone rejection cases; deterministic hash/IDs; live-supply readiness fed by normalized non-synthetic rows).
- Targeted launch specs (`rides-pilot-launch.rules.spec.ts` + new import rules): **2 suites / 13 tests passed**; `node --check scripts/rides-pilot-import.js` exit 0; `npx tsc --noEmit` clean.
- Scratch MongoDB smoke (`car_rental_rides_option_b_smoke`, dropped after run; zone anchor `zone_hyd_anchor_wave1`, pinned `--now=2026-12-21T10:00:00.000Z`, pincodes `500032`/`500081` using real centroid coordinates):
  1. `validate`: exit 0.
  2. `apply --dry-run`: exit 0, plan riders insert 6, vehicles insert 6, documents insert 42, availabilities insert 6.
  3. `apply`: exit 0, inserted 6 riders / 6 vehicles / 42 documents / 6 availabilities, manifest hash `5719f58891df5369654729f8d9c137ceb99b3c6344f26cdfc8e435de5ce8f225`.
  4. Same-manifest replay: exit 0, inserted 0, unchanged 6 / 6 / 42 / 6.
  5. Conflicting manifest (same batchId, changed content): exit 1, `IMPORT_BATCH_CONFLICT:*`, no mutation.
  6. Production guard (no allow env): exit 2.
  7. `rides-pilot-launch.js check --require-live-supply`: exit 0, `effectiveOk=true`, `liveSupplyReady=true`, blockers `[]`, counts `verifiedRiders=6`, `onlineVerifiedRiders=6`, `verifiedVehicles=6`, `syntheticRows=0`, per-pincode 3 riders / 3 vehicles / 3 online each.
  8. Stored verification: 6 riders / 6 vehicles / 42 documents / 6 availabilities, all 6 riders `opsImport.batchId=batch_hyd_wave1_001`, zero synthetic-tagged riders, 8 audit entries (`6 rider_imported + 2 applied` from apply+replay) with hash chain values.
- Full backend verification: `npx jest --runInBand "src/rides"` **123 suites / 709 tests passed**; `src/delivery/riders` + `src/delivery/contracts` targeted **9 suites / 94 tests passed**; `npx tsc --noEmit` clean; ESLint changed/new files 0 errors; `node --check scripts/rides-pilot-import.js` exit 0; `npm run build` green. Contract/manifest counts unchanged (84 routes / 73 paths / 104 schemas / 33 global error codes; 24 collections / 98 indexes / 122 migration ops).

These are local technical checks only. The fixture signer names/approval refs/evidence refs are test fixtures and do not represent real approvals; actual pilot ops must prepare and approve real manifests with real evidence.

## 6. OPEN external / operational gates

- Real ops/compliance personnel must prepare, approve and sign real manifests with authentic KYC/vehicle/document/check-in evidence; no approval or verification is created here.
- Real deployed zone/rate card/launchConfig, live KYC/provider credentials/contracts, state AVS/aggregator/insurance/DPDP/legal/security pen-test/WAF/secret-manager approvals, finance/CA/GST/TDS/escrow/Route refs.
- Human five-role UAT sign-off, deployed staging/production E2E/backup/soak/rollback/support staffing/on-call evidence.
- Frontend rider/admin import UI (not added; CLI-only controlled ops path; concurrently dirty frontend untouched).
