# Controlled Legal / DPDP / Insurance / State External Approvals Workflow

Date: 21 Dec 2026
Status: **CONTROLLED EXTERNAL-APPROVAL REGISTRY, EVIDENCE REF VALIDATION, PER-DOMAIN CAPTURE, CROSS-DOMAIN CONSISTENCY, PACKET/CHECKLISTS AND GATE-INPUT EXPORT TOOLING COMPLETE (LOCAL); ACTUAL EXTERNAL LEGAL / DPDP / DPIA / CONSENT / INSURANCE / STATE APPROVALS REMAIN OPEN.** No advisor, approval, legal opinion, policy, state permission or evidence reference is fabricated or authenticated by code, tests or docs.

No new HTTP route, DTO, collection, index or migration was added. Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**.

## 1. What landed

| Area | Files / behavior |
|---|---|
| Pure registry/validation rules | `src/rides/security/rides-legal-approval-registry.rules.ts` – five domain definitions/checklists, approval entry validation, existing gate-rule reuse, cross-domain consistency, canonical registry hash, blank packet builder |
| Rules tests | `src/rides/security/rides-legal-approval-registry.rules.spec.ts` (4 tests) |
| Ops CLI | `scripts/rides-legal-approvals.js` – `packet`, `record`, `validate`, `export-input` |
| Existing gate integration | exported gate-input JSON feeds `scripts/rides-security-legal-gate.js --input=<file>` unchanged; existing Phase 8.7 gate rules evaluate each domain exactly as before |
| Documentation | this file + link/summary in `SECURITY-LEGAL-GATE-AND-DPIA.md` |

No new gate semantics are invented: per-domain `gateInput` is validated by the existing `evaluateRideDpdpPiiReviewGate`, `evaluateRideConsentTermsGate`, `evaluateRideDpiaLocationGate`, `evaluateRideInsuranceDeclaredValueGate` and `evaluateRideStateAvsAggregatorGate` functions.

## 2. Registry contract (`rides-external-approvals/v1`)

Registry JSON:

```json
{
  "schemaVersion": "rides-external-approvals/v1",
  "companyId": "<tenant>",
  "zoneId": "<pilot-zone>",
  "stateCode": "TG",
  "updatedAt": "<ISO>",
  "approvals": {
    "<domain>": {
      "domain": "dpdp_pii",
      "status": "approved",
      "approvalRef": "<real external evidence ref>",
      "authority": {
        "organisation": "<real external firm/authority>",
        "name": "<real human name>",
        "title": "<real title>",
        "role": "dpo"
      },
      "issuedAt": "<ISO>",
      "expiresAt": "<ISO optional>",
      "conditions": [],
      "evidenceRefs": ["<real ref>", "<real ref>"],
      "gateInput": { "...existing security/legal gate input fields for this domain..." }
    }
  }
}
```

Required domains:
| Domain | Gate input validated by | Allowed issuer roles (examples) | Owner |
|---|---|---|---|
| `dpdp_pii` | existing DPDP/PII review gate (all PII data categories + approval/PII/breach/erasure/grievance/retention refs) | `legal_counsel`, `external_legal_advisor`, `dpo`, `data_protection_officer` | Legal / DPO / Security |
| `consent_terms` | existing consent/terms gate (consent/terms/privacy legal refs, acceptance storage, withdrawal process, published versions matching policy) | `legal_counsel`, `external_legal_advisor`, `advocate`, `general_counsel` | Legal / Product / DPO |
| `dpia_location` | existing DPIA gate (DPIA/legal refs, location purposes, retention, TTL/sampling/encryption booleans, access roles, erasure/breach refs, India localization, consent version) | `legal_counsel`, `external_legal_advisor`, `dpo`, `data_protection_officer`, `security_advisor` | Legal / DPO / Security |
| `insurance_declared_value` | existing insurance/declared-value gate (policy + legal refs, active=true, positive coverage paise, declared-value/trip facts) | `insurer`, `insurance_broker`, `legal_counsel`, `external_legal_advisor` | Legal / Finance / Insurer |
| `state_avs_aggregator` | existing state AVS/aggregator gate (state/zone, aggregator/AVS/grievance/insurance refs, permit flags, base-fare cap, commission, payout >=80%, optional surge cap) | `state_authority`, `transport_authority`, `legal_counsel`, `external_legal_advisor`, `aggregator_counsel` | State Legal / Ops |

Entry validation (fail closed):
- `status` must be `approved` or `approved_with_conditions`; conditional approvals require at least one non-placeholder condition.
- `approvalRef` and each `evidenceRefs[]` entry must pass the existing `classifyRideEvidenceRef` format/placeholder rules (rejects pending/TBD/test/dev/local/mock/example/sample/placeholder tokens etc). `approvalRef` must be present in `evidenceRefs`; 1-10 unique evidence refs.
- Authority requires non-placeholder organisation/name/title and an allowed role for the domain (optional email validated if present).
- `issuedAt` valid and not future; `expiresAt` (if present) after `issuedAt` and in the future; without `expiresAt`, issued date must be within 365 days (`--max-age-days` can tighten/override within 1-3650; expired/stale fail).
- `gateInput` must be an object and pass the existing domain gate with zero `missingEvidence` and zero `policyFailures`; every resulting gate blocker is surfaced as `GATE_<domain>:<blocker>`.
- For `state_avs_aggregator`, `zoneId` and `stateCode` are required and must match registry/context; zone/state mismatches fail.

Registry-level validation:
- `schemaVersion`, `companyId`, `zoneId`, `stateCode` (2-3 letter state/UT code with optional suffix) are required; optional expected `--company`, `--zone-id`, `--state-code` must match.
- All five domains required for `validate`/`export-input`; partial registry validation is allowed only internally during incremental `record`.
- Cross-domain consistency checks:
  - `insurance.gateInput.policyRef` must equal `state_avs_aggregator.gateInput.insurancePolicyRef`;
  - `dpdp_pii.gateInput.erasureProcessRef` must equal `dpia_location.gateInput.erasureProcessRef`;
  - `dpdp_pii.gateInput.breachProcessRef` must equal `dpia_location.gateInput.breachNotificationProcessRef`;
  - `consent_terms.gateInput.publishedConsentVersion` must equal `dpia_location.gateInput.consentVersion`.
- Canonical registry hash = SHA-256 over stable key-sorted `{schemaVersion, companyId, zoneId, stateCode, approvals}` (ignores `updatedAt`).

## 3. Ops workflow

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend

# 1) Generate blank checklists/template (not an approval)
node scripts/rides-legal-approvals.js packet \
  --company=<tenant> --zone-id=<zone> --state-code=TG --json

# 2) Prepare one real entry JSON per domain from actual external evidence/approval documents.
#    Entry shape: { domain, status, approvalRef, authority, issuedAt, expiresAt?, conditions, evidenceRefs, gateInput }
#    A human explicitly confirms evidence attachment; the CLI refuses wrong --confirm.
node scripts/rides-legal-approvals.js record \
  --registry=backups/rides-legal-approvals.json \
  --entry-file=<path>/<domain-entry.json> \
  --confirm=external-approval-evidence-attached --json

# 3) Validate the complete five-domain registry
node scripts/rides-legal-approvals.js validate \
  --registry=backups/rides-legal-approvals.json --json

# 4) Export gate input and run the existing Phase 8.7 gate report
node scripts/rides-legal-approvals.js export-input \
  --registry=backups/rides-legal-approvals.json \
  --out=backups/rides-legal-gate-input.json --json
node scripts/rides-security-legal-gate.js \
  --input=backups/rides-legal-gate-input.json --json
```

Options: `--now=<ISO>`, `--evidence-dir=backups` (default), `--json`, `--replace` (revise an existing domain entry; otherwise duplicate domain fails `APPROVAL_DOMAIN_EXISTS:<domain>`), `--max-age-days=<1..3650>`. Exit codes: 0 valid/recorded/exported; 1 blockers/missing/incomplete; 2 setup/IO/usage/confirmation error.
Record writes the registry atomically only after entry + partial-registry validation; capture evidence is written as `backups/rides-legal-approval-record-*.json` (no external raw documents or special category PII copied).
`validate` writes `rides-legal-approval-validation-*.json`; `export-input` writes `rides-legal-approval-export-*.json` and refuses incomplete/invalid registries.

## 4. Truthfulness / scope limits

- This is a controlled evidence registry/capture tool, **not** an approval issuer or document authenticity verifier. A human must obtain actual external legal/DPO/insurer/state evidence and enter the real references/metadata; the tool only rejects placeholders, malformed/expired/stale metadata and policy failures.
- Passing legal/DPDP/insurance/state gates with real exported input does **not** make the whole launch ready: `scripts/rides-security-legal-gate.js` still reports separate OPEN gates (e.g. independent penetration test, production secrets manager/WAF, plus finance/CA/GST/TDS/escrow/Route approvals and deployed operations evidence) and `readyForLaunch` remains false until every gate passes.
- Fixture refs/names used in tests/smoke are test data only and are not real approvals/advisor opinions; smoke temp files were deleted.

## 5. Local verification (21 Dec 2026)

- New pure rules spec `rides-legal-approval-registry.rules.spec.ts`: **4 tests passed** (valid five-domain registry + gate input/hash; metadata/placeholder/expiry/staleness/conditions; domain gate failures + cross-domain/context mismatches; blank packet/checklists). Combined with existing security/legal gate rules spec: **2 suites / 16 tests passed**.
- CLI smoke in a temp directory (deleted after run; fixture refs only):
  - `packet` exit 0 (5 checklists + blank template).
  - `record` without exact confirmation exit 2; placeholder-ref entry exit 1 without writing.
  - Recorded all five domains one at a time (remaining domains reported); duplicate domain without `--replace` exit 1; partial `validate` exit 1 missing remaining domains.
  - Complete `validate` exit 0 with `registryHash` and all five domain `gateStatus=pass`.
  - `export-input` exit 0; `rides-security-legal-gate.js --input=<exported>` exit 0 with **dpdp_pii_review PASS, consent_terms PASS, insurance_declared_value PASS, state_avs_aggregator PASS, dpia_location_storage PASS**, while overall remained **OPEN**, `readyForLaunch=false`, open external gates `pen_test, secrets_management`.
- Full backend verification: `npx jest --runInBand "src/rides"` **125 suites / 717 tests passed**; targeted new rules + existing security/legal gate rules **2 suites / 16 tests passed**; `npx tsc --noEmit` clean; ESLint changed/new files 0 errors; `node --check scripts/rides-legal-approvals.js` exit 0; `npm run build` green. Contract/manifest counts unchanged (84 routes / 73 paths / 104 schemas / 33 global error codes; 24 collections / 98 indexes / 122 migration ops).

## 6. OPEN external gates (not claimed)

- Real external legal counsel/DPO/insurer/state authority approvals and authentic evidence references/documents for all five domains; actual publication of consent/terms/privacy versions and acceptance/withdrawal operations evidence.
- Real state-wise AVS/aggregator permits/base-fare/vehicle legality/grievance officer evidence per enabled state/zone/class; actual insurance policy activation/coverage/exclusions/claims and declared-value terms.
- Independent penetration test, DPDP/DPIA/consent legal sign-offs, production secret manager/rotation/WAF/monitoring, finance/CA/GST/TDS/escrow/Route approvals, deployed staging/production E2E/backup/soak/rollback/UAT sign-off remain separate OPEN gates.
