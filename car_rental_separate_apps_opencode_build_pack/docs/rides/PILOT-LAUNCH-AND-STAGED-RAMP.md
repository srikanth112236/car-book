# Local Rides Pilot Launch, Supply Readiness, UAT Sign-Off and Staged Ramp (Phase 8.8)

Date: 21 Dec 2026
Status: **LOCAL/STAGING PILOT TOOLING, SYNTHETIC WAVE 1 SEED, READINESS RULES, CONFIG-ONLY RAMP PLAN, TECHNICAL UAT EVIDENCE, HUMAN UAT SIGN-OFF WORKFLOW TOOLING, SIGN-OFF VERIFIER AND READ-ONLY DEPLOYED-ENVIRONMENT PROBE TOOLING (LOCAL FIXTURE TESTED) COMPLETE; REAL PILOT SUPPLY, ACTUAL HUMAN SIGN-OFFS, REAL DEPLOYED VERIFICATION EVIDENCE AND EXTERNAL LAUNCH APPROVALS REMAIN OPEN.** No production supply, human approval, external security/legal/DPDP/finance/state clearance or live payment/provider/deployed evidence is fabricated or claimed.

No new HTTP route, DTO, collection or index was added. `minimumSupply` gains one additive optional integer field `minVerifiedVehiclesPerPincode` (default 0; legacy zones without it fall back to `minRidersPerPincode` during pilot readiness). Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**.

## 1. What landed

| Area | Files / behavior |
|---|---|
| Pure pilot/ramp/UAT rules | `src/rides/launch/rides-pilot-launch.rules.ts` |
| Rules tests | `src/rides/launch/rides-pilot-launch.rules.spec.ts` (9 tests) |
| Additive threshold field | `RideZoneSupplyThresholds.minVerifiedVehiclesPerPincode` in `src/rides/zones/ride-zone.rules.ts` (`normalizeRideZoneSupplyThresholds` accepts/validates it, default 0) + existing zone rule/service fixture expectations updated |
| Seed/readiness/enable/ramp CLI | `scripts/rides-pilot-launch.js` (`seed`, `check`, `enable`, `ramp`) |
| Shared DB/pincode helpers | `scripts/lib/rides-pilot-store.js` (read-only raw-Mongo loaders, pincode-centroid nearest lookup, evidence writer) |
| Technical UAT evidence CLI | `scripts/rides-pilot-uat.js` |
| UAT sign-off verifier CLI | `scripts/rides-pilot-uat-signoff.js` |
| Documentation | this file + updated `ZONES-AND-SERVICEABILITY.md` |

The CLI commands are run directly with `node scripts/...`; `package.json` and `.env.example` remain concurrently dirty and were intentionally not edited.

## 2. Wave 1 anchor-zone config (limited classes/payment modes)

`buildRidePilotAnchorZoneConfig` defaults (overridable by CLI flags/env for a chosen anchor city/zone; real pilot city/state legal approvals remain external):

| Field | Wave 1 default / rule |
|---|---|
| Anchor zone | `zone_hyd_anchor_wave1` - `Hyderabad Anchor (Wave 1)`, `tier_1`, city `Hyderabad` (local default; override `--zone-id`, `--city`, `--name`, `--tier`) |
| Pincodes | `500032`, `500081` (override `--pincodes=...`; valid 6-digit Indian PINs, deduped/sorted) |
| Vehicle classes | `['BIKE']` only (override `--classes=...`; max 2 classes by default) |
| Payment modes | `['online']` only (override `--payment-modes=...`; max 2 modes by default; explicit launch compliance gates still enforced) |
| Permits | mapped class permit flags set true (`BIKE -> bikeTaxi`, `AUTO -> auto`, cabs -> `cab`); missing/false permit fails readiness |
| Support window | `06:00`-`23:00` `Asia/Kolkata` (`--support-start`, `--support-end`, `--support-timezone`); config is invalid/missing unless explicit valid schedule; readiness fails when closed at evaluation time |
| Supply thresholds | `minOnlineRiders=6`, `minVerifiedVehicles=6`, `minRidersPerPincode=2`, `minVerifiedVehiclesPerPincode=2`; all four must be positive for pilot readiness |
| Rate cards | Active tier/class preset seeded if absent (`ride_ratecards`, `$setOnInsert`; existing admin newer versions/edits never overwritten); only enabled zone classes seeded |
| Launch config | Optional `--launch-config=<json>` / `--launch-config-file=<path>`; not fabricated. Local non-prod can run with legacy dev settlement behavior, while production requires explicit approved `launchConfig` refs per Phase 5.6 |
| Zone flag | New zone is created `active=false`; enabled only by `enable` after readiness passes |

`evaluateRidePilotZoneConfig` fails closed on: missing/invalid classes or payment modes, too many classes/modes, missing/invalid pincodes, missing class permit, non-positive/invalid thresholds, missing/invalid support window, and blocked payment-mode compliance gates.

## 3. Supply readiness threshold check

`evaluateZoneSupplyReadiness({ zone, supply, now, env }, options)` is pure and deterministic.

### Verified rider criteria
- `riderStatus === 'active'`, `kycStatus === 'approved'`, `suspended !== true`, `supportBlocked !== true`, documents snapshot/expiry not expired;
- when actual document rows are present, required rider document `driving_licence` (dispatch alignment) must exist with status `verified|approved` and unexpired `expiresAt`; when rows are absent, `documentsVerified === true` fallback is used;
- rider assigned to the zone (`zoneIds` includes zoneId or empty) and mapped to one of the zone's pincodes.

### Verified vehicle criteria
- attached to a verified rider, `status === 'active'`, class in `RIDE_VEHICLE_CLASSES` and enabled by the zone, class permit flag true;
- seats >= `RIDE_CLASS_MIN_SEATS[class]` (BIKE 1, AUTO 3, CABS 4/6);
- vehicle documents (`rc`, `insurance`, `puc`) approved/verified and unexpired when document rows exist, else `documentsVerified === true` or a `verifiedAt` timestamp;
- vehicle document expiry not past.

### Online verified supply
`onlineVerifiedRiders` requires verified rider + verified vehicle + valid rider coordinates + availability status `ONLINE|IDLE` + `acceptingJobs=true` + not stale/mock-flagged + fresh heartbeat <= `RIDE_HEARTBEAT_MAX_AGE_SECONDS` (default 45s, clamped 5-300s via `resolveRideHeartbeatMaxAgeSeconds`).

### Counts and blockers
- Zone totals: `onlineVerifiedRiders >= minOnlineRiders`, `verifiedVehicles >= minVerifiedVehicles`.
- Per zone pincode: `verifiedRiders >= minRidersPerPincode` and `verifiedVehicles >= minVerifiedVehiclesPerPincode` (legacy missing field falls back to `minRidersPerPincode`; explicit field takes precedence). Every pincode shortfall is reported (`riderShortfall`, `vehicleShortfall`, `MIN_RIDERS_PER_PINCODE_NOT_MET:...`, `MIN_VERIFIED_VEHICLES_PER_PINCODE_NOT_MET:...`).
- Support window: `SUPPORT_WINDOW_REQUIRED` / `SUPPORT_WINDOW_INVALID` for bad config, `SUPPORT_WINDOW_CLOSED_NOW` when evaluated outside configured `supportCoverageWindow` (handles overnight windows and timezone with `Intl.DateTimeFormat`).
- Zone active flag: `ZONE_NOT_ACTIVE` when `requireActive=true` and `zone.active !== true`.
- Synthetic supply provenance: seed rows carry `syntheticSeed: true` and `seedSource: 'rides-pilot-launch:wave1'`. By default synthetic rows are **excluded** from verified counts and reported as `skippedSyntheticRows`. With explicit `allowSyntheticSupply: true` they may satisfy a local-fixture readiness check, but the result always reports `includesSyntheticSupply: true` and `liveSupplyReady: false`. Production/live verification must use `--require-live-supply`, which requires `liveSupplyReady` and rejects synthetic-only supply.

### Pincode mapping
- DB loader reads `rideravailability.lat/lng` and maps each rider to the nearest zone pincode centroid from committed `src/delivery/geo/data/pincode-centroids.json` using Haversine distance (max 50 km default); no coordinates or pincodes are invented. Riders missing valid coordinates/pincode mapping are counted as unassigned, not verified.
- Seeded rows are placed at small deterministic offsets around the real pincode centroid, explicitly labelled as synthetic local fixtures.

## 4. Seed supply + enable zone (local/staging only)

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend

$env:NODE_ENV = 'development'
$env:RIDES_ENABLED = 'true'

# 1) Seed/ensure limited anchor zone (inactive) + synthetic local supply + rate cards
node scripts/rides-pilot-launch.js seed --company=comp_demo_seed01 --zone-id=zone_hyd_anchor_wave1

# 2) Read-only readiness check (local synthetic fixture allowed explicitly; liveSupplyReady stays false)
node scripts/rides-pilot-launch.js check --company=comp_demo_seed01 --zone-id=zone_hyd_anchor_wave1 --allow-synthetic-supply

# 3) Enable zone flag only if readiness passes (refuses production)
node scripts/rides-pilot-launch.js enable --company=comp_demo_seed01 --zone-id=zone_hyd_anchor_wave1 --allow-synthetic-supply

# For real/live supply verification (synthetic rows excluded):
node scripts/rides-pilot-launch.js check --company=<id> --zone-id=<zoneId> --require-live-supply
```

- `seed` is non-production only (`NODE_ENV=production` refused) and uses `$setOnInsert` for zone/riders/vehicles/documents/rate cards, so existing admin edits are kept; availability rows for its own synthetic IDs refresh heartbeat/status for idempotent reruns (no duplicates). It never modifies rides, payments, ledgers or real rider rows.
- If the zone already exists (e.g. created by admin API), `seed` keeps the existing zone config and seeds temporary local fixture supply for its pincodes/classes/thresholds. If the zone does not exist, it inserts the limited Wave 1 anchor config with `active=false`.
- `enable` refuses production and refuses to set `active=true` unless readiness passes; after mutation it re-evaluates with `requireActive=true` and writes evidence under `backups/rides-pilot-zone-enable-*.json` (or `*-enable-refused-*.json`).
- Real production pilot supply must come from actual rider onboarding/KYC/vehicle/document verification and real online availability; no synthetic row can satisfy `--require-live-supply`. Option A adds backend onboarding support for rides vehicle classes/seats/AC/documents through the shared rider profile API; see `REAL-RIDER-ONBOARDING-AND-LIVE-SUPPLY.md`. Option B adds a controlled, two-person-approved, evidence-referenced, idempotent ops manifest import CLI (`scripts/rides-pilot-import.js`); see `CONTROLLED-PILOT-OPS-IMPORT.md`. Actual deployed supply remains OPEN.
- `--now=<ISO date>` can pin evaluation time (support-window tests/evidence).

## 5. Staged ramp to next zones/tiers using config only

`planRidePilotRamp` uses only existing zone config + readiness results; no code changes per zone/tier.

| Wave | Stage id | Zones |
|---|---|---|
| 1 | `wave_1_anchor` | explicit anchor `zoneId` (`tier_1`) |
| 2 | `wave_2_tier_1_next_zones` | other configured `tier_1` zones |
| 3 | `wave_3_tier_2_zones` | configured `tier_2` zones |
| 4 | `wave_4_tier_3_zones` | configured `tier_3` zones |

Rules:
- Anchor must be configured and active + ready before Wave 2 can activate (`ANCHOR_NOT_ACTIVE`, `ANCHOR_SUPPLY_NOT_READY`, `ANCHOR_ZONE_NOT_CONFIGURED`).
- Wave 2+ zones are activatable only when their own config/supply readiness passes and every zone in earlier configured stages is active + ready; unready/inactive earlier-stage zones block later stages (`PRIOR_STAGE_INCOMPLETE`).
- Empty tiers are allowed (skipped); a configured stage is complete only when all its zones are active + ready.
- `nextActivatableZoneIds` lists ready inactive zones in stage order. `requireLiveSupply` excludes synthetic-only zones.
- CLI:

```powershell
node scripts/rides-pilot-launch.js ramp --company=comp_demo_seed01 --zone-id=zone_hyd_anchor_wave1 --dry-run
node scripts/rides-pilot-launch.js ramp --company=comp_demo_seed01 --zone-id=zone_hyd_anchor_wave1 --activate-next --require-live-supply
```

`--activate-next` only flips the first ready inactive zone's `active` flag (non-production mutation guard; writes `backups/rides-pilot-ramp-*.json`). Next zones must already be configured (admin API or DB config) and have real verified supply; adding a zone/tier requires config only.

## 6. UAT script + sign-off

### Technical UAT evidence (`scripts/rides-pilot-uat.js`)

Generates hash-bound technical UAT evidence (read-only on DB) with 7 checks:
1. `zone_configured_active` - anchor zone exists, active flag true, limited config valid;
2. `rides_enabled_flag` - `RIDES_ENABLED=true` in env;
3. `supply_readiness` - readiness passes (`--require-live-supply` enforces live supply);
4. `support_window_open` - configured valid support window open at evaluation time;
5. `payment_modes_allowed` - enabled modes pass compliance launch gates;
6. `rate_cards_active` - active effective rate card exists for every enabled zone class/tier;
7. `dispatch_eligible_supply` - actual DB rider/vehicle/document/availability rows pass `evaluateRideRiderEligibility` for Wave 1 (no fabricated eligibility).

```powershell
$env:RIDES_ENABLED = 'true'
node scripts/rides-pilot-uat.js --company=comp_demo_seed01 --zone-id=zone_hyd_anchor_wave1 \
  --allow-synthetic-supply --now=2026-12-21T10:00:00.000Z
# real/live UAT must use --require-live-supply without synthetic seed
```

Output JSON contains `gate: 'RIDES-PILOT-UAT'`, `pilotId`, `checks`, `passed/failed`, `technicalOk`, `syntheticSupplyIncluded`, `liveSupplyReady`, and `technicalEvidenceHash` (SHA-256 of stable evidence payload). Evidence file: `backups/rides-pilot-uat-<timestamp>.json`.

### Human sign-off workflow (`scripts/rides-pilot-uat-packet.js`, `scripts/rides-pilot-uat-signoff-record.js`, `scripts/rides-pilot-uat-signoff.js`)

Required roles: `owner`, `ops_lead`, `support_lead`, `finance`, `security_lead`. Each sign-off entry must have an allowed decision (`approved` or `approved_with_conditions`), real non-placeholder `signerName` and `signerTitle`, `signedAt` at/after technical evidence `generatedAt` and not future, matching `technicalEvidenceHash`, and non-empty `conditions` if approved-with-conditions. Signers must be distinct across roles; duplicate roles/signers, stale evidence older than 7 days, placeholders, rejections and missing roles fail closed. No sign-off is ever fabricated by code.

```powershell
# 1) Generate blank review packet + role checklists from fresh technical evidence
node scripts/rides-pilot-uat-packet.js --evidence=backups/rides-pilot-uat-<timestamp>.json --json
# 2) Each real human records their own role (repeat for all 5; --replace only for revisions)
node scripts/rides-pilot-uat-signoff-record.js --evidence=backups/rides-pilot-uat-<timestamp>.json \
  --signoffs=backups/rides-pilot-uat-signoffs.json --role=ops_lead --decision=approved \
  --signer-name="Real Name" --signer-title="Head of Operations" \
  --confirm=reviewed-technical-evidence
# 3) Verify all five roles
node scripts/rides-pilot-uat-signoff.js \
  --evidence=backups/rides-pilot-uat-<timestamp>.json \
  --signoffs=backups/rides-pilot-uat-signoffs.json --json
```

Local file/declared sign-off verification only: it checks fresh evidence hash binding, field/role rules and distinct signers, not cryptographic identity or external legal authority. Full workflow/role checklists: `HUMAN-UAT-SIGNOFF.md`. Write packet/capture/verification evidence under `backups/rides-pilot-uat-*.json`; exit 0 only when all five required roles are validly approved on fresh evidence. Actual human UAT sign-off remains OPEN until real owners review/sign.

## 7. Local smoke evidence (scratch MongoDB, 21 Dec 2026)

Database used: scratch `car_rental_rides_pilot_pl88_smoke` (not the working app DB; dropped after smoke). `NODE_ENV=development`, `RIDES_ENABLED=true`, pinned `--now=2026-12-21T10:00:00.000Z` (15:30 IST inside 06:00-23:00 support window).

1. **Seed**: created anchor zone `zone_hyd_anchor_wave1` (inactive, BIKE + online, pincodes `500032`/`500081`, support 06:00-23:00 IST, thresholds 6/6/2/2); upserted **6 synthetic riders / 6 vehicles / 42 documents / 6 availability rows / 1 rate card** (3 riders + 3 vehicles per pincode). Local fixture readiness `ok=true`, `liveSupplyReady=false`, `includesSyntheticSupply=true`; live-supply readiness `ok=false` (all 6 synthetic rows excluded). Evidence: `backups/rides-pilot-seed-2026-12-21T13-45-38-164Z.json`.
2. **Readiness check**: `allowSyntheticSupply=true` -> `ok=true`, per pincode riders 3/2, vehicles 3/2, onlineVerified 3; `liveSupplyReady=false`. Evidence: `backups/rides-pilot-readiness-2026-12-21T13-45-50-993Z.json`.
3. **Enable zone**: readiness allowed; zone `active` flipped false -> true (`mutated=true`), after-enable `requireActive=true` readiness `ok=true`, `zoneActive=true`. Evidence: `backups/rides-pilot-zone-enable-2026-12-21T13-45-56-752Z.json`.
4. **Technical UAT**: **7/7 checks passed** (`zone_configured_active`, `rides_enabled_flag`, `supply_readiness`, `support_window_open`, `payment_modes_allowed`, `rate_cards_active`, `dispatch_eligible_supply`); `technicalOk=true`, `syntheticSupplyIncluded=true`, `liveSupplyReady=false`, hash `68acf3694574250b04a0cabdc84bbaecf361b9ec5c5d803447e7373f84f64553`. Evidence: `backups/rides-pilot-uat-2026-12-21T13-46-06-912Z.json`.
5. **Ramp plan**: anchor complete, no other configured zones, `nextActivatableZoneIds=[]`. Evidence: `backups/rides-pilot-ramp-2026-12-21T13-46-17-443Z.json`.
6. **Sign-off verifier without signoffs** (expected): `ok=false`, `evidenceOk=true`, missing all 5 roles (`UAT_SIGNOFFS_MISSING` + per-role missing blockers), exit 1. Evidence: `backups/rides-pilot-uat-signoff-2026-12-21T13-46-20-495Z.json`. This confirms no fake sign-off pass.

These are local fixture/technical checks only; they are not real pilot supply, human UAT sign-off or production launch approval.

## 8. Verification (21 Dec 2026)

- New `rides-pilot-launch.rules.spec.ts`: **9 tests**; targeted launch/zone specs **4 suites / 24 tests passed**.
- Full backend rides Jest: **120 suites / 694 tests passed**.
- `npx tsc --noEmit` clean; ESLint changed/new files **0 errors**; `node --check` for all new scripts exit 0; `npm run build` green.
- CLI smoke on scratch MongoDB (dropped after smoke): seed local readiness ok with synthetic disclosure / live readiness false; enable active flag after readiness; technical UAT **7/7 checks passed** (`technicalEvidenceHash=68acf3694574250b04a0cabdc84bbaecf361b9ec5c5d803447e7373f84f64553`); ramp dry-run anchor complete/no next; sign-off verifier with no sign-offs failed closed (exit 1, all 5 roles missing).
- Contract/manifest unchanged: **84 routes / 73 paths / 104 schemas / 33 global error codes**; **24 collections / 98 indexes / 122 migration ops**.

## 9. OPEN external gates (not claimed)

| Gate | Why still OPEN |
|---|---|
| Real anchor-zone supply (verified riders/vehicles per pincode) | Local seed is synthetic and marked; real onboarding/KYC/vehicle/document verification + fresh online heartbeats and pincode coverage must exist in the pilot environment |
| Real pilot city/state legal/AVS/aggregator approval and permits | P8.7 security/legal gate + state approvals remain OPEN; default Hyderabad anchor is only a local fixture |
| Human UAT sign-off | Required five roles must actually execute/review technical UAT evidence and independently record hash-bound sign-offs; workflow tooling is complete (`HUMAN-UAT-SIGNOFF.md`), local smoke uses fixture signers only |
| Production launchConfig/finance/GST/TDS/escrow/Route/insurance/DPDP/pen-test approvals | Existing Phase 4-8 external gates remain OPEN; no refs fabricated |
| Real staging API/browser E2E, support window staffing, on-call/paging, rollback rehearsal, production WAF/metrics | Local CLI/rules/UAT evidence and local-fixture probe tests do not replace deployed staging/production checks. Read-only deployed probe tooling (`scripts/rides-deployed-verification.js`, see `DEPLOYED-ENVIRONMENT-VERIFICATION.md`) is complete/local-fixture tested, but the real staging/production probe run and full deployed E2E evidence remain OPEN |
| Next-zone/tier real supply + staged ramp operations | Ramp plan/rules and `--activate-next` config path are local/staging tooling; real supply and approvals for each next zone/tier must be recorded before activation |
