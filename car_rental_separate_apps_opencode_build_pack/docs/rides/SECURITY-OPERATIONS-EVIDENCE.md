# Security and Operations Evidence Workflow (External/Deployed Gates)

Date: 21 Dec 2026
Status: **CONTROLLED SECURITY/OPS EVIDENCE REGISTRY, VALIDATION, PER-DOMAIN CAPTURE, CROSS-POLICY CHECKS AND GATE-INPUT EXPORT TOOLING COMPLETE (LOCAL); ACTUAL EXTERNAL PEN-TEST, PRODUCTION SECRETS/WAF/MONITORING/ON-CALL AND DEPLOYED STAGING/PRODUCTION VERIFICATION EVIDENCE REMAIN OPEN.** No test result, credential, dashboard, paging, drill, soak or approval is fabricated or authenticated by code, tests or docs.

No new HTTP route, DTO, collection, index or migration was added. Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**.

## 1. What landed

| Area | Files / behavior |
|---|---|
| Pure evidence registry rules | `src/rides/security/rides-security-ops-evidence.rules.ts` – five domains/checklists, evidence-ref/attestor/freshness validation, existing pen-test/hardening-policy checks, canonical registry hash, blank packet builder |
| Rules tests | `src/rides/security/rides-security-ops-evidence.rules.spec.ts` (4 tests) |
| Ops CLI | `scripts/rides-security-ops-evidence.js` – `packet`, `record`, `validate`, `export-input` |
| Existing gate integration | exported `{ penTest, secrets }` gate input feeds `scripts/rides-security-legal-gate.js --input=<file>`; existing source scan and deployment secret env checks still run separately |
| Documentation | this file + link/update in `SECURITY-LEGAL-GATE-AND-DPIA.md` |

This complements existing local tooling (`rides-observability-report.js`, `rides-load-soak.js`, `rides-backup-restore-drill.js`, `rides-security-legal-gate.js`, `rides-pilot-uat.js`) by providing a controlled place to record real external/deployed evidence refs and metadata; it does not replace those tools or turn local drills into deployed evidence.

Read-only deployed-environment probing is provided separately by `scripts/rides-deployed-verification.js` + `src/rides/security/rides-deployed-verification.rules.ts` (see `DEPLOYED-ENVIRONMENT-VERIFICATION.md`): it probes an explicit HTTPS staging/production base URL against expected release commit/version (health/live/ready/release/SLO/metrics, public rides serviceability contract headers, unauthenticated denials and optional authenticated read-only endpoints) and writes a sanitized report. Its report can be attached as an additional ref for the `deployed_verification` domain, but it does not replace the domain's required E2E/24h soak/backup-restore/PITR/rollback/fault-injection refs, measured RTO/RPO and staffing attestations, and local-fixture mode is explicitly never counted as deployed verification. Real deployed probe evidence remains OPEN.

## 2. Registry contract (`rides-security-ops-evidence/v1`)

Registry JSON (`backups/rides-security-ops-evidence.json` or chosen path):

```json
{
  "schemaVersion": "rides-security-ops-evidence/v1",
  "companyId": "<tenant>",
  "zoneId": "<pilot-zone>",
  "environment": "staging",
  "updatedAt": "<ISO>",
  "evidence": {
    "<domain>": {
      "domain": "pen_test",
      "status": "verified",
      "evidenceRef": "<real primary evidence ref>",
      "attestedBy": {
        "organisation": "<real firm/team>",
        "name": "<real person>",
        "title": "<real title>",
        "role": "pen_test_vendor"
      },
      "verifiedAt": "<ISO>",
      "expiresAt": "<ISO optional>",
      "conditions": [],
      "evidenceRefs": ["<real ref>", "<real ref>"],
      "gateInput": { "...domain-specific fields..." }
    }
  }
}
```

All refs are validated with the existing `classifyRideEvidenceRef` format/placeholder rules (rejects pending/TBD/test/dev/local/mock/example/sample/placeholder tokens). `evidenceRef` must be included in `evidenceRefs` (1-12 unique refs). Attestor requires non-placeholder organisation/name/title and a permitted role for the domain; optional email validated. `status` is `verified` or `verified_with_conditions`; conditional entries require non-placeholder conditions. `verifiedAt` must be valid and not future; `expiresAt`, if present, must be after verifiedAt and in the future; without `expiresAt` the domain max age applies. No raw secret values are stored in the registry.

### Domains and policy checks

| Domain | Allowed attestor roles | Gate-input/policy checks (all fail closed) | Default metadata max age |
|---|---|---|---|
| `pen_test` | `pen_test_vendor`, `security_lead`, `external_security_advisor` | Existing `evaluateRidePenTestGate`: real report ref, completedAt valid/not future and within policy max age (default 180d), scope covers `auth`, `payments`, `webhooks`, `tracking`, `realtime`, `admin`, critical/high open findings 0, residual medium/low requires accepted-risk ref, optional retest date not before report | 365d (report age enforced by gate) |
| `secrets_management` | `security_lead`, `devops_lead`, `platform_lead` | `secretManagerRef` + `rotationPolicyRef` valid refs; `lastRotatedAt` valid/not future and age <= policy max rotation age (default 90d). The security gate CLI separately checks actual deployment secret env groups, placeholder/dev fallback values, test gateway keys and source-leak scans | 90d |
| `production_edge_monitoring` | `security_lead`, `devops_lead`, `platform_lead`, `sre_lead` | Valid refs: `wafConfigRef`, `edgeRateLimitRef`, `sharedThrottleStoreRef`, `observabilityDashboardRef`, `apmAlertRouteRef`, `incidentRunbookRef`; required booleans true: `wafEnabled`, `edgeRateLimitEnabled`, `sharedThrottleStoreEnabled`, `dashboardsProvisioned`, `alertsRouted`, `incidentRunbookPublished` | 180d |
| `oncall_rota` | `ops_lead`, `support_lead`, `sre_lead`, `incident_commander` | Valid refs: `primaryRotaRef`, `secondaryRotaRef`, `incidentCommanderRef`, `pagingProviderRef`, `pagingTestRef`; `lastPagingTestAt` valid/not future and age <= 90d; integer `ackTargetMinutes` 1-60; integer `escalationMinutes` 1-120 and >= ack target; booleans `staffedCoverageConfirmed`, `escalationPolicyAcknowledged` true | 90d |
| `deployed_verification` | `ops_lead`, `qa_lead`, `release_manager`, `sre_lead` | Valid refs: `deployedE2eRef`, `loadSoakRef`, `backupRestoreRef`, `pitrEvidenceRef`, `rollbackDrillRef`, `faultInjectionRef`; `soakDurationSec` >= hardening policy soak target (default 86400s/24h); `measuredRtoSec` <= RTO target (default 3600s); `measuredRpoSec` <= RPO target (default 300s); booleans `deployedE2ePassed`, `targetPeakSoakCompleted`, `backupRestoreVerified`, `pitrVerified`, `rollbackRehearsed`, `faultInjectionVerified`, `supportStaffingConfirmed` true | 180d |

Registry-level checks: `companyId`, `zoneId`, `environment` (`staging`|`production`) required and match optional expected context; unknown domain keys fail; all five domains required for `validate`/`export-input`; partial validation allowed only internally during incremental `record`. Canonical registry hash = SHA-256 over stable key-sorted `{schemaVersion, companyId, zoneId, environment, evidence}` (ignores `updatedAt`).

## 3. Ops workflow

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend

# 1) Blank checklist/template (not evidence/approval)
node scripts/rides-security-ops-evidence.js packet \
  --company=<tenant> --zone-id=<zone> --environment=staging --json

# 2) Prepare one real entry JSON per domain from actual evidence (external report,
#    platform config/monitoring, on-call rota/paging drill, deployed verification).
#    Human explicitly confirms attached evidence; wrong --confirm exits 2.
node scripts/rides-security-ops-evidence.js record \
  --registry=backups/rides-security-ops-evidence.json \
  --entry-file=<path>/<domain-entry.json> \
  --confirm=security-ops-evidence-attached --json

# 3) Validate complete five-domain registry
node scripts/rides-security-ops-evidence.js validate \
  --registry=backups/rides-security-ops-evidence.json --json

# 4) Export pen-test/secrets gate input and run existing security/legal gate
node scripts/rides-security-ops-evidence.js export-input \
  --registry=backups/rides-security-ops-evidence.json \
  --out=backups/rides-security-ops-gate-input.json --json
node scripts/rides-security-legal-gate.js \
  --input=backups/rides-security-ops-gate-input.json --json
```

Options: `--now=<ISO>`, `--evidence-dir=backups`, `--json`, `--replace` (revise existing domain; duplicate without replace fails `OPS_EVIDENCE_DOMAIN_EXISTS:<domain>`), `--max-age-days=1..3650`. Exit codes: 0 valid/recorded/exported; 1 blockers/missing/incomplete; 2 setup/IO/usage/confirmation error.
`record` writes registry atomically after entry + partial registry validation; capture evidence is written as `rides-security-ops-evidence-record-*.json` (no raw secrets/external docs).
`export-input` writes only `{ penTest, secrets }` for the existing security/legal gate CLI; all five ops domains remain recorded in the registry and validation/export evidence. The gate CLI still evaluates actual deployment secret env groups/scans and all other gates independently; `readyForLaunch` stays false until every gate passes.

## 4. Truthfulness / scope limits

- The CLI never creates credentials, certificates, tests, dashboards, paging rota/contacts, drills or approvals. A human must obtain real evidence and enter real refs/metadata; the tool only rejects placeholders/malformed/expired/stale/policy-failing entries.
- Local quick drills/15s accelerated soak/in-process fault tests/local DB observability smoke do **not** satisfy `deployed_verification`; 24h target-peak staging soak, provider-native backup/PITR restore, deployed E2E/rollback and real paging/on-call staffing evidence must come from the deployed environment.
- Fixture refs/attestors/test env values used in tests/smoke are test data only and are deleted; they are not real pen-test findings, production secrets, monitoring, paging or drills.

## 5. Local verification (21 Dec 2026)

- New pure rules spec `rides-security-ops-evidence.rules.spec.ts`: **4 tests passed** (valid five-domain registry + gate input/hash; metadata/placeholder/stale/expired/attestor checks; pen-test/secrets/edge/on-call/deployed policy failures; blank packet/context checks).
- CLI smoke in a temp directory (deleted after run; fixture refs only):
  - `packet` exit 0 (5 checklists + blank template).
  - `record` without exact confirmation exit 2; placeholder-ref entry exit 1 without writing.
  - Recorded all five domains one at a time; duplicate domain without `--replace` exit 1; partial `validate` exit 1 with missing domains.
  - Complete `validate` exit 0 with `registryHash` and all five domain `gateStatus=pass`.
  - `export-input` exit 0; `rides-security-legal-gate.js --input=<exported>` (test-only non-secret env values) exit 0 with **pen_test PASS, secrets_management PASS, rate_limit_abuse PASS**; overall remained **OPEN**, `readyForLaunch=false`, open external gates still included DPDP/consent/insurance/state/DPIA legal domains (not hidden).
- Full backend verification: `npx jest --runInBand "src/rides"` **126 suites / 721 tests passed**; `npx tsc --noEmit` clean; ESLint changed/new files 0 errors; `node --check scripts/rides-security-ops-evidence.js` exit 0; `npm run build` green. Contract/manifest counts unchanged (84 routes / 73 paths / 104 schemas / 33 global error codes; 24 collections / 98 indexes / 122 migration ops).

## 6. OPEN external / operational gates (not claimed)

- Real independent penetration test report + remediation/retest/risk acceptance; production secret manager/rotation/access audit/live credentials; actual deployed WAF/CDN/edge rate limits/shared throttler store/Prometheus-Grafana-APM dashboards/alert routing; staffed on-call rota/paging provider/paging drill; deployed staging/production E2E, 24h target-peak soak, provider-native backup/restore/PITR, rollback drill, network-level fault injection and support staffing evidence. The read-only probe CLI (`DEPLOYED-ENVIRONMENT-VERIFICATION.md`) is complete and local-fixture tested, but its real staging/production run remains OPEN (no real deployed report exists yet).
- External legal/DPDP/insurance/state approvals, finance/CA/GST/TDS/escrow/Route refs, human five-role UAT sign-off, real live supply and deployed staging/production operations evidence remain separately OPEN.
