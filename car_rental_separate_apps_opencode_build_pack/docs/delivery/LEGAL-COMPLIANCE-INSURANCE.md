# Delivery Legal, Compliance, DPDP, Insurance & GST (Chunk 8.6)

Date: 20 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16 Track 8 row 8.6; Decisions D3, D7, D8 and open items in `docs/delivery/DECISIONS.md`

Status: **BLOCKED - readiness/sign-off foundations landed; external Legal/insurance sign-off pending.** No legal review, insurance policy/cover note, contractor agreement, DPDP approval or GST sign-off has been obtained or is claimed. Track 8 is not complete.

## 1. What landed in this chunk

### Readiness rules + script (env refs only; never fabricates approval)

- `car-rental-backend/src/delivery/compliance/compliance-readiness.rules.ts`: pure readiness evaluator `buildDeliveryComplianceReadiness({ env, now })`.
- `car-rental-backend/scripts/check-delivery-compliance-readiness.js` + npm script `verify:delivery-compliance` (`[--json] [--require-live]`).
- `car-rental-backend/src/delivery/compliance/delivery-compliance-readiness.spec.ts`: **5 tests** (non-prod warnings, production blockers, placeholder rejection/trim, full production refs -> `legalReady:true`, delivery disabled stays blocked).

Checks (all env refs are references only; signed documents/cover notes must be verified and attached manually):

| Check id | Env / condition | Covers |
|---|---|---|
| `delivery_enabled` | `DELIVERY_ENABLED=true` (production blocker) | Delivery flag must be intentionally enabled |
| `goods_in_transit_insurance` | `DELIVERY_INSURANCE_POLICY_REF` | Goods-in-transit insurance policy/cover note (D8) |
| `prohibited_items_policy` | `DELIVERY_PROHIBITED_ITEMS_POLICY_REF` | Final prohibited-items list + customer attestation terms (D8) |
| `liability_terms` | `DELIVERY_LIABILITY_TERMS_REF` | Loss/damage liability, claims and dispute terms (D8) |
| `dpdp_retention_policy` | `DELIVERY_DPDP_RETENTION_POLICY_REF` | DPDP consent, notice, data-retention and deletion policy |
| `contractor_terms` | `DELIVERY_CONTRACTOR_TERMS_REF` | Rider independent-contractor agreement, tax/TDS terms (D3) |
| `gst_approval` | `DELIVERY_GST_APPROVAL_REF` (shared with Chunk 8.1) | GST invoicing treatment approval (platform fee/commission vs rental) |
| `legal_signoff` | `DELIVERY_LEGAL_SIGNOFF_REF` | Consolidated Legal/insurance launch sign-off reference |

Behavior:
- Placeholder/blank values (`pending`, `tbd`, `none`, `n/a`, `placeholder`, `change-me`/`change_me`) count as missing; surrounding whitespace is trimmed.
- `externalEvidence` booleans report which references are present (not that they were verified).
- `ok` is true when there are no production blockers (non-production reports warnings with `ok:true, legalReady:false` until refs are complete and delivery is enabled).
- `legalReady` requires `DELIVERY_ENABLED=true` and every check passing; production exits 1 until then. `--require-live` makes non-production exit 1 as well.
- The report note explicitly states it is not legal, insurer, CA or DPDP sign-off and does not prove policies were issued/reviewed/attached.

### Existing code/policy foundations this chunk links to

- Quote/job insurance disclosure: quote rule returns `insurance: { active:false, disclosure:'Insurance not yet active (D8 open).' }` (or equivalent explicit disclosure) until D8 closes; never claims cover.
- Prohibited-items customer attestation: serviceability/quote contracts require `prohibitedAttestation: true`; rider failed-job reasons include `prohibited_item`; parcel-issue flagging policy supports `prohibited_item`/`oversized_item`/`unsafe_condition` with proof and zero/waived rider penalty rules.
- Rider independent-contractor model (D3) and provisional plan/commission snapshots; payout destination/tax-ready ledger fields from Chunk 5.9/8.1.
- DPDP/data-retention tooling already present: privacy retention dry-run/owner sign-off/execution in `docs/PRIVACY-RETENTION-DELETION-2026-12-15.md`, location TTL retention (`DELIVERY_LOCATION_RETENTION_DAYS`), proof-media retention/purge, and privacy request/admin pages.
- GST/finance readiness checks from Chunk 8.1 (`verify:delivery-payments`) share `DELIVERY_GST_APPROVAL_REF`.

No API routes, DTOs, database collections/fields/indexes or migrations were added. Backend runtime behavior and frontend are unchanged.

## 2. Env additions (external references only)

`.env.example` and `docs/delivery/ENV-CHECKLIST.md` list:
`DELIVERY_INSURANCE_POLICY_REF`, `DELIVERY_PROHIBITED_ITEMS_POLICY_REF`, `DELIVERY_LIABILITY_TERMS_REF`, `DELIVERY_DPDP_RETENTION_POLICY_REF`, `DELIVERY_CONTRACTOR_TERMS_REF`, `DELIVERY_LEGAL_SIGNOFF_REF`, plus existing shared `DELIVERY_GST_APPROVAL_REF` and `DELIVERY_ENABLED`.

No real values are supplied in the repository, and no readiness pass is claimed. Tests use synthetic fixture refs only.

## 3. Verification

- `npx jest --runInBand compliance-readiness`: **1 suite / 5 tests passed**; full delivery Jest `npx jest --runInBand delivery`: **59 suites / 597 tests passed** (was 58/592).
- `npx tsc --noEmit` and `npm run build`: exit 0.
- `npm run verify:delivery-compliance` (non-production default env): exit 0, `deliveryEnabled=false ok=true legalReady=false`, warnings for all missing refs and notes; placeholder/blank refs rejected; `NODE_ENV=production` exits 1 with 8 blockers; `--require-live` non-production exits 1; `--json` exposes `ok/legalReady/externalEvidence`.
- No API/schema/migration changes: `npm run openapi:delivery:check` exit 0 (**123 routes / 107 paths / 150 schemas**, lint 84 required routes OK); manifest **39 collections / 114 indexes / 153 ops** with rollback check OK.
- Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, **12/12 checks**; backend ESLint 0 errors / 9674 warnings, frontend ESLint 0 errors / 2506 warnings. No frontend files changed in 8.6 (frontend baseline remains 50 files / 237 tests, delivery Playwright 24/24 from 8.5).

## 4. Still blocked (external, cannot be faked)

- Goods-in-transit insurance policy/cover note issued by insurer/broker, sum insured/declared-value rules, exclusions, claims process and premium owner (D8).
- Final prohibited-items list, customer attestation/terms copy, liability/claims policy and rider self-fail/parcel-flag SOP approved by Legal/Ops.
- DPDP notice/consent, data-retention schedule, grievance/DPO contact, cross-border/storage and deletion policy approved by Legal/DPO/Ops.
- Rider independent-contractor agreement, payout/TDS/tax reporting and insurance/liability allocation (D3) approved by Founder/Legal/Finance.
- GST invoicing treatment and invoice templates approved by CA/Finance (`DELIVERY_GST_APPROVAL_REF` shared with 8.1).
- Signed consolidated Legal/insurance launch sign-off (`DELIVERY_LEGAL_SIGNOFF_REF`) and evidence references attached in the deployment secret/evidence store; Finance sign-off also required for 8.1.

## 5. Honest limitations

- The script only verifies configuration references are present and non-placeholder. A passing production run with refs set would still not constitute legal or insurance approval; the signed policy, terms and CA/legal review must be verified manually.
- No legal text, policy, insurance cover or GST approval is created or modified by this chunk.
- Track 8.6 remains **BLOCKED** until external sign-offs are evidenced; Track 8.7 (production readiness/launch gates) remains not started.

---

## 6. Sign-off pack and local drill evidence (20 Dec 2026)

- `docs/delivery/SIGNOFF-PACK/LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` consolidates the review checklists and
  blank signature blocks for finance/GST/escrow/refund/COD/payout, KYC manual-fallback SLA, goods-in-transit insurance &
  liability/prohibited items, DPDP notice/consent/retention/rights/breach, rider contractor terms and consolidated legal
  sign-off. All are DRAFT/UNSIGNED/PENDING; no legal, tax, insurance or DPDP approval is claimed.
- `docs/delivery/SIGNOFF-PACK/README.md` registers every Track 8.6/8.7 workstream, owner, env reference and blank
  signature/evidence column. `LOCAL-DRILLS-EVIDENCE-2026-12-20.md` records local-only drills (backup/restore copy,
  rollback manifest check, reduced soak, security Jest). These do not replace external review/sign-off.
