# Local Rides Real Rider/Vehicle Onboarding and Live Supply (Option A)

Date: 21 Dec 2026
Status: **REAL-SUPPLY BACKEND ONBOARDING SUPPORT IMPLEMENTED (ADDITIVE); ACTUAL DEPLOYED REAL SUPPLY, EXTERNAL KYC/PROVIDER VERIFICATION AND LAUNCH APPROVALS REMAIN OPEN.** No real rider, vehicle, KYC, document, availability, GPS or approval evidence is fabricated by tests or docs.

No new HTTP route, DTO name, collection or index was added. The shared rider onboarding API (`/api/v1/rider/*`) and delivery route/schema contracts are unchanged in count; the additive fields below extend the existing shared rider vehicle DTOs/schema. Rides contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; delivery manifest remains **24 collections / 98 indexes / 122 migration ops**.

## 1. Problem addressed

Before Option A, the shared delivery rider registry accepted only delivery classes (`2W`, `3W`, `TEMPO`, `MINI_TRUCK`, `TRUCK`) and parcel-capacity fields (`capacityKg`/`capacityCbm`). Local passenger rides dispatch requires rides classes (`BIKE`, `AUTO`, `CAB_MINI`, `CAB_PRIME`, `CAB_SUV`) with `seats`, optional `isAC`, vehicle document verification and a fresh online availability/location heartbeat. Real riders therefore could not be onboarded through the product flow; only synthetic P8.8 pilot seed rows existed.

## 2. Additive changes

| Area | Change |
|---|---|
| Shared classes | `RIDER_VEHICLE_CLASSES` = existing delivery classes + `RIDE_VEHICLE_CLASSES` (`BIKE`, `AUTO`, `CAB_MINI`, `CAB_PRIME`, `CAB_SUV`). Delivery quote/plan DTOs keep `DELIVERY_VEHICLE_CLASSES` only. |
| Rider schema | `Rider.vehicleClasses` enum accepts rider vehicle class union; existing delivery values/default unchanged. |
| Vehicle schema | `RiderVehicle.vehicleClass` enum accepts rider vehicle class union. Added `seats` (1-20), `isAC` (default false), `documentsVerified` (default false), `documentsExpireAt`; existing `verifiedAt` kept. `capacityKg`/`capacityCbm` are optional for passenger vehicles (delivery create still requires payload `capacityKg` and validates supplied `capacityCbm`). |
| Vehicle create/update DTO | `vehicleClass` accepts rider vehicle class union; `seats` (optional integer 1-20) and `isAC` (optional boolean) added; `capacityKg`/`capacityCbm` optional in DTO and validated by service per class. `PATCH /api/v1/rider/vehicles/:vehicleId` accepts `seats`/`isAC` in addition to capacity/make/model. |
| Vehicle response DTO | `RiderVehicleDto` returns rides class fields (`seats`, `isAC`, `documentsVerified`, `documentsExpireAt`, `verifiedAt`) when present/for rides classes; delivery vehicles keep their previous shape/values. |
| Profile service | Create/update validates rides class membership, integer seats meeting class minimum, boolean `isAC`, and persists them; rejects rides-only fields on delivery classes; preserves delivery payload capacity validation. Readiness refresh also persists the selected vehicle's `documentsVerified` + `documentsExpireAt` from live vehicle document rows. |
| Readiness rules | For passenger rides classes, onboarding readiness checks `seats >= RIDE_CLASS_MIN_SEATS[class]` (BIKE 1, AUTO 3, CAB_MINI 4, CAB_PRIME 4, CAB_SUV 6) and no longer demands delivery `capacityCbm`. Delivery classes continue to require positive `capacityCbm`. KYC (`aadhaar`, `pan`, `driving_licence`, `selfie`) and vehicle (`rc`, `insurance`, `puc`) live document/expiry checks and shift selfie remain required. |

The existing rides dispatch loader/eligibility already consumed `vehicleClass`, `seats`, `isAC`, `documentsVerified`, `documentsExpireAt` and document rows; persisted onboarding rows now populate those fields instead of relying on synthetic seed shapes.

## 3. Real onboarding flow using existing APIs

All rider-namespace requests use rider Bearer auth; mutations require `Idempotency-Key`.

1. **Register/login** through the existing rider OTP auth flow -> rider row starts `pending_kyc` for the company.
2. **Profile** `PATCH /api/v1/rider/me`: set `fullName`, `city`, `emergencyContact` and `zoneIds` (the rides service zone, e.g. pilot anchor zone id). Existing profile validation applies.
3. **Vehicle** `POST /api/v1/rider/vehicles`: e.g.
   ```json
   {
     "vehicleClass": "BIKE",
     "registrationNumber": "TS09AB1234",
     "seats": 1,
     "isAC": false,
     "make": "Hero",
     "model": "Splendor"
   }
   ```
   For cabs supply `CAB_MINI`/`CAB_PRIME`/`CAB_SUV` with seats >= class minimum and `isAC` as applicable. Delivery classes keep payload capacity requirements/validation.
4. **KYC and vehicle documents** `POST /api/v1/rider/documents`:
   - rider docs: `aadhaar`, `pan`, `driving_licence`, `selfie`;
   - vehicle docs: `rc`, `insurance`, `puc` with `vehicleId` set to the created vehicle and `expiresAt` where applicable.
   - Format checks run in `rider-document-format.rules.ts`; provider verification decides status (`verified`, `pending`, `rejected`). Admin review can approve pending docs via `POST /api/v1/admin/riders/:id/verify` (requires permission + idempotency).
   - In non-production only, `DELIVERY_KYC_PROVIDER=manual_entry` uses `ManualEntryKycProvider` (explicit devMode, `verificationProvider: 'manual-entry-kyc'`), auto-approves submitted docs and activates `pending_kyc` riders once required KYC docs are valid. It is disabled in production; real production requires a configured live KYC provider / admin review.
5. **Shift selfie** `POST /api/v1/rider/shift/selfie-verify`: request challenge nonce, then submit selfie with challenge to obtain shift liveness verification (required before going online).
6. **Go online** `POST /api/v1/rider/availability/online` with `geo`/accuracy (or seed coordinates), then keep fresh location heartbeats via `POST /api/v1/rider/location/ping`. Going online runs the shared readiness checklist; it now passes for a properly documented rides vehicle with valid seats.
7. **Dispatch/readiness**: rider `active`, KYC approved, documents valid/unexpired, vehicle active with matching class/seats/AC, zone permit true, availability `ONLINE`/`IDLE` with `acceptingJobs=true`, fresh non-spoofed heartbeat/location. The P8.8 pilot CLI then counts these non-synthetic rows.

## 4. Live-supply CLI verification

The existing pilot readiness CLI needs no flag change:

```powershell
node scripts/rides-pilot-launch.js check \
  --company=<companyId> --zone-id=<zoneId> --require-live-supply
```

Real rows pass because `evaluateZoneSupplyReadiness` validates actual rider/vehicle/document/availability fields with no `syntheticSeed`/`seedSource` markers. Synthetic seed rows remain excluded unless explicitly allowed, and `liveSupplyReady` is always false when synthetic supply is included.

## 5. Local verification (21 Dec 2026)

- New spec `src/rides/onboarding/rides-real-supply-onboarding.spec.ts`: **6 tests** covering DTO/schema acceptance, real onboarding via `RiderProfileService` + `ManualEntryKycProvider` (vehicle -> 7 documents -> activated rider/vehicle snapshots -> `canGoOnline=true`), rides/delivery validation, rides-readiness seat/AC/CBM rules, rides dispatch eligibility with real field shapes (including missing-seat and AC-required blocks), and live supply readiness passing on non-synthetic rows / rejecting synthetic rows.
- Targeted Jest: new spec + `rider-profile.spec.ts` + `delivery-rider-models.spec.ts` + `delivery-contracts.spec.ts` -> **4 suites / 37 tests passed**; `npx tsc --noEmit` clean.
- Scratch MongoDB smoke (`car_rental_rides_option_a_smoke`, dropped after run): onboarded **6 real non-synthetic riders / 6 BIKE vehicles / 42 documents / 6 availabilities** via the real `RiderProfileService` + `ManualEntryKycProvider` flow across pincodes `500032`/`500081` with pinned evaluation time `2026-12-21T10:00:00.000Z` (15:30 IST, support window open), zero synthetic-tagged rows. `node scripts/rides-pilot-launch.js check ... --require-live-supply --json` exited **0** with `effectiveOk=true`, `liveSupplyReady=true`, `blockers=[]`, counts `verifiedRiders=6`, `onlineVerifiedRiders=6`, `verifiedVehicles=6`, `syntheticRows=0`, per-pincode 3 riders / 3 vehicles / 3 online each. This is local technical evidence only; it does not claim deployed production supply or external approvals.

## 6. OPEN external / operational gates (not changed)

- Real deployed riders/vehicles KYC-verified by the chosen live provider/ops team (or non-prod manual-entry local fixtures clearly distinguished) in the actual pilot company/zone. Option B (`CONTROLLED-PILOT-OPS-IMPORT.md`) provides the audited offline-evidence import CLI when ops has genuinely prepared/approved a manifest; it does not fabricate approvals.
- Real provider credentials/contracts (`DELIVERY_KYC_PROVIDER` live), document authenticity/legal validity, insurance/RC/PUC/permit compliance and state AVS/aggregator approvals.
- Human five-role UAT sign-off, DPDP/DPIA/consent/insurance/state/security pen-test/WAF/secret-manager approvals, finance/CA/GST/TDS/escrow/Route refs, deployed staging/production E2E/backup/soak/rollback/support staffing.
- Frontend rider app exposure of rides vehicle classes/fields (this Option A change is backend onboarding support only; concurrently dirty frontend files were intentionally untouched).
