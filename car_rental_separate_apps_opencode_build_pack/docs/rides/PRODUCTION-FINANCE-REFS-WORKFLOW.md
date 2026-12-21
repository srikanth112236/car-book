# Controlled Production Finance References Workflow

Date: 21 Dec 2026
Status: **CONTROLLED PRODUCTION FINANCE REF REGISTRY, VALIDATION, PER-DOMAIN CAPTURE, CROSS-DOMAIN CHECKS AND ENV/ZONE-LAUNCH-APPROVAL EXPORT TOOLING COMPLETE (LOCAL); ACTUAL EXTERNAL FINANCE / CA / GST / TDS / RAZORPAY ROUTE / ESCROW / REFUND / RECONCILIATION / MANUAL-PAYOUT / CASH-EXCEPTION APPROVALS AND LIVE MONEY REMAIN OPEN.** No approval, tax advice, Route activation, provider credential, escrow policy or live-money permission is fabricated or authenticated by code, tests or docs.

No new HTTP route, DTO, collection, index or migration was added. Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**.

## 1. What landed

| Area | Files / behavior |
|---|---|
| Pure finance-ref registry rules | `src/rides/finance/rides-production-finance-refs.rules.ts` – required + optional domains/checklists, ref/attestor/freshness validation, cross-domain refund policy check, export mapping for env refs + zone `launchConfig.approvals`, canonical registry hash, existing launchConfig normalizer compatibility |
| Rules tests | `src/rides/finance/rides-production-finance-refs.rules.spec.ts` (4 tests) |
| Ops CLI | `scripts/rides-production-finance-refs.js` – `packet`, `record`, `validate`, `export-refs` |
| Existing gate integration | exported `envRefs` map to documented Rides env reference variables; `zoneLaunchApprovals` match the `ridezones.launchConfig.approvals` fields consumed by existing quote/payment/transfer/payout/manual-payout gates |
| Documentation | this file + links in `COMPLIANCE-GATED-LAUNCH-MODE.md` and `PAYMENTS-AND-ROUTE-COMPLIANCE.md` |

The tool captures real evidence refs/metadata only. It does **not** enable `RIDES_ENABLED`, settlement mode/flags, cash mode, live provider credentials, split transfer, instant payout or manual batch payout; those remain fail-closed deployment/zone config controlled by humans.

## 2. Registry contract (`rides-production-finance-refs/v1`)

Registry JSON (`backups/rides-production-finance-refs.json` or chosen path):

```json
{
  "schemaVersion": "rides-production-finance-refs/v1",
  "companyId": "<tenant>",
  "zoneId": "<pilot-zone>",
  "environment": "production",
  "updatedAt": "<ISO>",
  "approvals": {
    "<domain>": {
      "domain": "finance_signoff",
      "status": "approved",
      "approvalRef": "<real external approval ref>",
      "authority": {
        "organisation": "<real firm/team>",
        "name": "<real person>",
        "title": "<real title>",
        "role": "finance_controller"
      },
      "issuedAt": "<ISO>",
      "expiresAt": "<ISO optional>",
      "conditions": [],
      "evidenceRefs": ["<real ref>", "<real ref>"],
      "gateInput": { "...domain-specific fields..." }
    }
  }
}
```

Validation:
- `schemaVersion`, `companyId`, `zoneId`, `environment` (`staging`|`production`) required; expected context flags must match.
- `approvalRef` and all `evidenceRefs` (1-12 unique) must pass the existing evidence-ref format/placeholder classifier (rejects pending/TBD/test/dev/local/mock/example/sample/placeholder tokens); `approvalRef` must be in `evidenceRefs`; launch-config-mapped refs are capped at 160 characters (the existing `launchConfig.approvals` limit).
- Authority requires non-placeholder organisation/name/title and a domain-allowed role (optional email validated). `status` is `approved` or `approved_with_conditions`; conditional approvals require non-placeholder conditions (max 10).
- `issuedAt` valid and not future; `expiresAt` if present must be after issuedAt and in future; without `expiresAt`, issued date must be within 365 days (`--max-age-days` can override 1-3650).
- Required domains: `finance_signoff`, `gst_tax`, `route_pa`, `escrow_refund_policy`, `settlement_reconciliation`. Optional exception domains validated if present: `manual_payout_exception`, `cash_pilot_exception`, `legal_aggregator_approval`. Unknown domain keys fail.
- Export builds `zoneLaunchApprovals` and validates them through existing `normalizeRideZoneLaunchConfig` (unknown field/types/length cannot pass).

### Required domains -> refs, checks and export mappings

| Domain | Allowed authority roles | Required `gateInput` fields / checks | Exported env refs | Exported zone `launchConfig.approvals` |
|---|---|---|---|---|
| `finance_signoff` | `finance_controller`, `finance_lead`, `cfo`, `chartered_accountant` | `financeSignoffRef`, `commissionBasePolicyRef`, `payoutFeePolicyRef`, `tdsTcsPolicyRef` (commission base, payout fee/instant policy, TDS/TCS/PAN reporting) | `RIDES_FINANCE_SIGNOFF_REF` | `financeSignoffRef` |
| `gst_tax` | `chartered_accountant`, `tax_advisor`, `gst_consultant`, `finance_controller` | `gstApprovalRef`, `invoiceCreditNotePolicyRef`, `eInvoiceThresholdPolicyRef` | `RIDES_GST_APPROVAL_REF` | `gstApprovalRef` |
| `route_pa` | `payment_provider`, `razorpay_route`, `finance_lead`, `finance_controller` | `routePaApprovalRef`, `providerActivationRef`, `webhookConfigurationRef`; `providerName` in `razorpay`/`razorpay_route`; `providerMode: 'live'`; `liveCredentialsAttested: true` (no credentials stored) | `RIDES_ROUTE_ELIGIBILITY_REF` | `routePaApprovalRef` |
| `escrow_refund_policy` | `legal_counsel`, `external_legal_advisor`, `finance_controller`, `finance_lead` | `escrowPolicyRef`, `refundPolicyRef`, `disputeReservePolicyRef`, `legalApprovalRef` | `RIDES_ESCROW_POLICY_REF`, `RIDES_REFUND_POLICY_REF` | `escrowPolicyRef`, `refundPolicyRef`, `legalApprovalRef` |
| `settlement_reconciliation` | `finance_controller`, `finance_lead`, `ops_lead` | `reconRef`, `reconciliationProcessRef`, `varianceEscalationRef`; `dailyCadence: true` | `RIDES_RECON_REF` | `reconRef` |

### Optional exception domains (validated only if present)

| Domain | Allowed roles | Required fields / checks | Exported refs |
|---|---|---|---|
| `manual_payout_exception` | `legal_counsel`, `external_legal_advisor`, `finance_controller`, `cfo` | `manualPayoutLegalApprovalRef`, `manualPayoutFinanceApprovalRef`; optional `manualPayoutProcessRef` if provided valid ref | env `RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF`, `RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF` (zone manual feature still also needs zone `legalApprovalRef` + `financeSignoffRef` + `manualBatchPayout=true`) |
| `cash_pilot_exception` | `owner`, `finance_controller`, `legal_counsel` | `cashPilotApprovalRef`, `cashScopeRef`, `refundPolicyRef`; if escrow/refund domain present, `refundPolicyRef` must match (`CROSS_DOMAIN_REFUND_POLICY_REF_MISMATCH`) | env `RIDES_CASH_PILOT_APPROVAL_REF`; zone `cashPilotApprovalRef` |
| `legal_aggregator_approval` | `legal_counsel`, `external_legal_advisor`, `aggregator_counsel` | `legalAggregatorApprovalRef`, `stateGuidelinesRef` | env `RIDES_LEGAL_AGGREGATOR_APPROVAL_REF`; zone `legalAggregatorApprovalRef` |

Canonical registry hash = SHA-256 over stable key-sorted `{schemaVersion, companyId, zoneId, environment, approvals}` (ignores `updatedAt`).

## 3. Ops workflow

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend

# 1) Blank checklist/template (not an approval)
node scripts/rides-production-finance-refs.js packet \
  --company=<tenant> --zone-id=<zone> --environment=production --json

# 2) Prepare one real entry JSON per domain from actual external approvals/advice.
#    Human explicitly confirms attached evidence; wrong --confirm exits 2.
node scripts/rides-production-finance-refs.js record \
  --registry=backups/rides-production-finance-refs.json \
  --entry-file=<path>/<domain-entry.json> \
  --confirm=production-finance-refs-attached --json

# 3) Validate complete registry (required 5 domains; optional exceptions if present)
node scripts/rides-production-finance-refs.js validate \
  --registry=backups/rides-production-finance-refs.json --json

# 4) Export env refs + zone launchConfig approvals JSON
node scripts/rides-production-finance-refs.js export-refs \
  --registry=backups/rides-production-finance-refs.json \
  --out=backups/rides-production-finance-export.json --json
```

Options: `--now=<ISO>`, `--evidence-dir=backups`, `--json`, `--replace` (revise existing domain; duplicate without replace fails `FINANCE_APPROVAL_DOMAIN_EXISTS:<domain>`), `--max-age-days=1..3650`. Exit codes: 0 valid/recorded/exported; 1 blockers/missing/incomplete; 2 setup/IO/usage/confirmation error.
Record writes registry atomically after entry + partial-registry validation; evidence capture is `rides-production-finance-refs-record-*.json`.
Export JSON shape: `{ schemaVersion, companyId, zoneId, environment, registryHash, exportedAt, envRefs, zoneLaunchApprovals }`. Operators apply `envRefs` through secure deployment config (never commit real secrets) and update the zone's `launchConfig` approvals via audited admin zone update; launchMode/cash/split/instant/manual feature flags, provider credentials/webhooks and Phase 5 go/no-go remain separate explicit controls. Export does not enable live money.

## 4. Truthfulness / scope limits

- The CLI never creates approvals/tax advice/Route activation/credentials or enables money movement. A human must obtain real external finance/CA/GST/TDS/Route/escrow/refund/reconciliation/manual-payout/cash-exception approvals and enter real refs/metadata; the tool only rejects placeholders/malformed/expired/stale/inconsistent/policy-failing entries.
- Route `liveCredentialsAttested=true` is an operator attestation backed by the entry metadata/evidence refs; actual live Razorpay keys/webhook secret/staging E2E are checked separately by deployment/security gates and are never stored here.
- Fixture refs/attestors used in tests/smoke are test data only and were deleted; they are not real approvals.

## 5. Local verification (21 Dec 2026)

- New pure rules spec `rides-production-finance-refs.rules.spec.ts`: **4 tests passed** (core refs/export/hash; metadata/placeholder/stale/expired/attestor checks; domain/route/escrow/recon/optional/cross-domain failures; blank packet/context checks). Combined with existing launch gating spec: **2 suites / 10 tests passed**.
- CLI smoke in a temp directory (deleted after run; fixture refs only):
  - `packet` exit 0 (8 checklists: 5 required + 3 optional; blank template).
  - `record` without exact confirmation exit 2; placeholder-ref entry exit 1 without writing.
  - Recorded all five required domains plus all three optional exception domains; duplicate domain without `--replace` exit 1; partial `validate` exit 1 missing remaining required domains.
  - Complete `validate` exit 0 with `registryHash` and all eight domain `gateStatus=pass`.
  - `export-refs` exit 0 exporting 10 env refs and 9 zone launch approval fields.
  - Applying exported refs to existing `normalizeRideZoneLaunchConfig` / `resolveRideZoneLaunchReadiness` in production `route_split_instant` mode produced `configured=true`, `blockers=[]`, online/split/instant enabled and manualBatchPayout disabled (`ZONE_MANUAL_PAYOUT_DISABLED`) with feature off.
- Full backend verification: `npx jest --runInBand "src/rides"` **127 suites / 725 tests passed**; `npx tsc --noEmit` clean; ESLint changed/new files 0 errors; `node --check scripts/rides-production-finance-refs.js` exit 0; `npm run build` green. Contract/manifest counts unchanged (84 routes / 73 paths / 104 schemas / 33 global error codes; 24 collections / 98 indexes / 122 migration ops).

## 6. OPEN external / operational gates (not claimed)

- Actual finance/CA sign-off on commission base, payout fee/instant policy, TDS/TCS/PAN compliance; GST treatment/invoice/credit-note/e-invoice policy; Razorpay Route eligibility/activation/live credentials/webhook delivery; escrow/nodal/refund/dispute reserve policy; daily reconciliation process/owner/variance escalation; optional manual payout legal/finance approval, cash pilot exception and legal aggregator approval.
- Live money flags/modes, live provider credentials/webhooks, staging/live E2E, load/soak/backup/rollback, human UAT sign-off, legal/DPDP/insurance/state/security ops evidence and deployed operations remain separately OPEN; dev adapters never mark paid or move money.
