# Human UAT Sign-Off Workflow for Local Rides Pilot (Phase 8.8 gate)

Date: 21 Dec 2026
Status: **HUMAN UAT SIGN-OFF VERIFICATION RULES, REVIEW PACKET GENERATOR, PER-ROLE CAPTURE CLI AND END-TO-END WORKFLOW TOOLING COMPLETE (LOCAL); ACTUAL FIVE-ROLE HUMAN REVIEW/SIGN-OFF REMAINS OPEN.** No signer, approval, identity or external launch clearance is fabricated by code, tests or docs.

No new HTTP route, DTO, collection or index was added. Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**.

## 1. What landed

| Area | Files / behavior |
|---|---|
| Pure evidence/sign-off rules | `src/rides/launch/rides-pilot-launch.rules.ts` (`evaluateRidePilotUatEvidence`, hardened `evaluateRidePilotUatSignoff`, `RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS = 7`) |
| Review packet + role checklists | `src/rides/launch/rides-pilot-uat-review.rules.ts` (`buildRidePilotUatReviewPacket`, `RIDE_PILOT_UAT_ROLE_CHECKLISTS`) |
| Verification rules tests | `src/rides/launch/rides-pilot-uat-signoff.rules.spec.ts` (4 tests) |
| Review packet CLI | `scripts/rides-pilot-uat-packet.js` |
| Per-role capture CLI | `scripts/rides-pilot-uat-signoff-record.js` |
| Verifier CLI (updated) | `scripts/rides-pilot-uat-signoff.js` (excludes packet/capture files from latest-evidence auto-discovery; uses hardened rules) |
| Documentation | this file + updated `PILOT-LAUNCH-AND-STAGED-RAMP.md` |

## 2. Hardened sign-off rules (fail closed)

Technical evidence must:
- have `gate: 'RIDES-PILOT-UAT'`, `technicalOk: true`, `failed: 0`, `passed > 0`, valid non-future `generatedAt`, and matching `technicalEvidenceHash` computed over the stable evidence payload;
- be **fresh**: `now - generatedAt <= RIDE_PILOT_UAT_EVIDENCE_MAX_AGE_DAYS` (default **7 days**); older evidence fails `UAT_EVIDENCE_STALE` and must be regenerated (old sign-offs become stale-hash anyway).

Each required role (`owner`, `ops_lead`, `support_lead`, `finance`, `security_lead`) must have one sign-off entry with:
- allowed `decision`: `approved` or `approved_with_conditions` (rejections/unknown decisions fail);
- real non-placeholder `signerName` **and** `signerTitle` (title is now required; placeholders like `TBD`/`pending` fail);
- `signedAt` at or after `evidence.generatedAt` and not in the future relative to verification time (+5 min clock tolerance);
- `technicalEvidenceHash` exactly matching the fresh technical evidence hash;
- non-empty `conditions` when `decision === 'approved_with_conditions'`;
- no duplicate sign-off entries for the same role and no duplicate signer name across roles (distinct human per role; blocker `UAT_SIGNOFF_DUPLICATE_SIGNER:<role>:<priorRole>`).

Missing, rejected, stale-hash, stale-evidence, invalid-title, signed-before-evidence, duplicate-signer/role and placeholder entries all fail. Verification is local file/declared role validation; it does **not** cryptographically authenticate identity or replace external legal/finance/security/DPDP approvals.

## 3. End-to-end workflow

### Step 1 - Generate fresh technical UAT evidence from the real pilot environment
Use real non-synthetic supply for production/live UAT (see `REAL-RIDER-ONBOARDING-AND-LIVE-SUPPLY.md` and `CONTROLLED-PILOT-OPS-IMPORT.md`):

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
$env:NODE_ENV = 'staging' # or chosen non-prod pilot env
$env:RIDES_ENABLED = 'true'
node scripts/rides-pilot-uat.js --company=<tenant> --zone-id=<zone> --require-live-supply --json
```

Local synthetic fixture UAT (`--allow-synthetic-supply`) is disclosed and never satisfies `--require-live-supply`/live UAT claims.

### Step 2 - Generate the human review packet
```powershell
node scripts/rides-pilot-uat-packet.js \
  --evidence=backups/rides-pilot-uat-<timestamp>.json --json
```

The packet (`backups/rides-pilot-uat-packet-<timestamp>.json`) contains the technical evidence hash/generated time, check results, role-specific responsibilities/confirmations for all five roles, sign-off field requirements and a **blank** sign-off template. Blank template entries are explicitly **not** approvals; the verifier rejects them.

### Step 3 - Each real human records their own role sign-off
Each named human reviews the packet/evidence and runs the capture helper for their own role (never one person signing for another):

```powershell
node scripts/rides-pilot-uat-signoff-record.js \
  --evidence=backups/rides-pilot-uat-<timestamp>.json \
  --signoffs=backups/rides-pilot-uat-signoffs.json \
  --role=owner --decision=approved \
  --signer-name="Real Person Name" --signer-title="Real Role Title" \
  --confirm=reviewed-technical-evidence

# Example conditional approval:
node scripts/rides-pilot-uat-signoff-record.js \
  --evidence=backups/rides-pilot-uat-<timestamp>.json \
  --signoffs=backups/rides-pilot-uat-signoffs.json \
  --role=support_lead --decision=approved_with_conditions \
  --signer-name="Real Person Name" --signer-title="Head of Customer Support" \
  --conditions-json='["Confirm support staffing rota before 06:00 IST"]' \
  --confirm=reviewed-technical-evidence
```

Capture behavior:
- requires explicit `--confirm=reviewed-technical-evidence` (else exit 2, no write);
- defaults `--signed-at` to current time; evaluates evidence freshness, signed-at >= evidence generatedAt, title/name/decision/hash/conditions via pure rules;
- refuses to overwrite an existing role entry unless `--replace` is passed (revision path) and refuses to mix sign-offs bound to a different evidence hash (`SIGNOFF_EXISTING_EVIDENCE_HASH_MISMATCH`);
- validates the new entry before atomic write (`signoffs` JSON written as `rides-pilot-uat-signoffs/v1`); validation failure (exit 1) writes no sign-off file/entry;
- prints/stores capture evidence `rides-pilot-uat-signoff-capture-*.json` with remaining roles; no auto-generated signatures/names exist.

### Step 4 - Verify all five roles
```powershell
node scripts/rides-pilot-uat-signoff.js \
  --evidence=backups/rides-pilot-uat-<timestamp>.json \
  --signoffs=backups/rides-pilot-uat-signoffs.json --json
```

Exits 0 only when evidence is fresh/valid and all five required roles independently approved/conditionally-approved with matching hash. Writes `rides-pilot-uat-signoff-*.json`. The pure rule `evaluateRidePilotUatSignoff` feeds `evaluateRidePilotLaunchGate` (supply readiness + UAT sign-off + optional `requireLiveSupply`).

## 4. Role review scope (from `RIDE_PILOT_UAT_ROLE_CHECKLISTS`)

| Role | Focus | Minimum confirmations |
|---|---|---|
| `owner` | approved business scope/zone/classes/payment modes, thresholds/ramp, support window, rollback authority, separate external approvals tracked | 2 |
| `ops_lead` | real non-synthetic supply per pincode, dispatch eligibility, zone/rate-card/permit config, runbook/on-call/rollback, synthetic disclosure | 2 |
| `support_lead` | support hours/staffing/escalation scripts, cancellation/refund/dispute/SOS handling, disclosures, escalation limitations | 2 |
| `finance` | fare/commission/fee/penalty/settlement/refund/reconciliation integer-paise behavior, payment-mode gating, separate CA/GST/TDS refs, no dev adapter treated as live | 2 |
| `security_lead` | RBAC/tenant isolation/auth/idempotency/abuse, audit chain, PII masking, secrets/WAF/pen-test/incident/DPDP/DPIA evidence status, no production dev bypass | 2 |

## 5. Local verification smoke (21 Dec 2026; test fixtures only, not real sign-offs)

Temporary directory fixture (deleted after run; not committed):
- No sign-offs file -> verifier exit 1 with `UAT_SIGNOFFS_MISSING`.
- Stale evidence (8 days old) -> packet exit 1 with `UAT_EVIDENCE_STALE`.
- Fresh evidence -> packet exit 0, 5 role checklists, blank sign-off template.
- Capture without exact confirmation -> exit 2, no file; placeholder title `TBD` -> exit 1, no file; `signedAt` before evidence -> exit 1, no file.
- Five distinct fixture signers recorded one role at a time (one `approved_with_conditions` with condition); after 4 roles verifier exits 1 with missing `security_lead`; duplicate role without `--replace` exits 1; final verifier exits 0 with 5 approved roles, exact hash, blockers `[]`.
- `src/rides/launch/rides-pilot-uat-signoff.rules.spec.ts` (4 tests) + existing launch/import rules specs: **3 suites / 17 tests passed**; `npx tsc --noEmit` clean; `node --check` on all three UAT scripts exit 0.
- Full backend verification: `npx jest --runInBand "src/rides"` **124 suites / 713 tests passed**; `npx tsc --noEmit` clean; ESLint changed/new files 0 errors; `node --check` on all three UAT scripts exit 0; `npm run build` green. Contract/manifest counts unchanged (84 routes / 73 paths / 104 schemas / 33 global error codes; 24 collections / 98 indexes / 122 migration ops). Fixture names/decisions/conditions in tests/smoke are test data only and are not real human approvals.

## 6. OPEN external gates (not changed)

- **Actual human UAT sign-off remains OPEN**: five real authorized people (owner, ops_lead, support_lead, finance, security_lead) must review real deployed/staging technical evidence and record their own sign-offs; no sign-offs are fabricated here.
- Real deployed/staging environment technical UAT evidence with live verified supply (not synthetic), live support coverage and real rate cards/flags.
- External legal/DPDP/DPIA/consent/insurance/state AVS/aggregator approvals, security pen-test/WAF/secret-manager, finance/CA/GST/TDS/escrow/Route refs, production staging E2E/backup/soak/rollback evidence remain separately OPEN.
- Sign-off verification does not cryptographically authenticate signers; owner-audited identity/authority verification remains an external governance control.
