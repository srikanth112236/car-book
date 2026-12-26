# Delivery Launch Sign-Off Pack (Track 8.6 / 8.7) — DRAFT, UNSIGNED

Date: 20 Dec 2026
Status: **DRAFT / UNSIGNED — every item is PENDING external owner review.** This pack turns the remaining Track 8 legal,
finance, insurance, DPDP, contractor, HA/DR, on-call, UAT, pen-test, rollback and launch-gate items into concrete
working materials and local technical drills, but it does **not** create a signature, approval, policy, insurance cover,
legal opinion, pen-test report, UAT acceptance or production-ready sign-off. Nothing here may be represented as
external evidence until the named owner reviews it, attaches the real signed document/evidence and records the
reference in the deployment evidence store.

## 1. Rules for using this pack

1. Owners review each draft against the actual business, provider contracts and applicable law; update it in place.
2. A real signed copy (PDF/scan/e-sign envelope) is stored outside the repo in the approved evidence store; the repo
   only keeps the reference id / non-sensitive summary.
3. Record the reference in the matching env var checked by `npm run verify:delivery-*` / `verify:delivery-launch-gates`.
   Passing those scripts only proves a non-placeholder reference exists — it never proves the document was reviewed or signed.
4. Never fill a signature or approval date on behalf of another person; leave `PENDING` until the signatory signs.
5. Local technical drill evidence in `LOCAL-DRILLS-EVIDENCE-2026-12-20.md` is labelled **local only** and cannot close a
   staging/production gate by itself.

## 2. Register (all unsigned)

| # | Workstream | Working material | Required signatory / evidence owner | Env reference(s) checked by readiness scripts | Status | Signature / date / evidence ref |
|---|---|---|---|---|---|---|
| 1 | Finance, GST, escrow, refund, COD & reconciliation | `LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` §1 | Founder + Finance/CA + payment provider account owner | `DELIVERY_FINANCE_RECON_REF`, `DELIVERY_FINANCE_SIGNOFF_REF`, `DELIVERY_GST_APPROVAL_REF`, `DELIVERY_ESCROW_POLICY_REF`, `DELIVERY_REFUND_POLICY_REF`, `DELIVERY_PAYOUT_PROVIDER_ACCOUNT_REF` (as applicable) | PENDING | ____________________ |
| 2 | KYC/KYB manual fallback SLA & ops queue | `LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` §2 | Ops lead + Compliance owner + KYC provider owner | `DELIVERY_KYC_PROVIDER_ACCOUNT_REF`, `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF` | PENDING | ____________________ |
| 3 | Goods-in-transit insurance, prohibited items, liability/claims | `LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` §3 | Founder + insurer/broker + Legal counsel + Ops lead | `DELIVERY_INSURANCE_POLICY_REF`, `DELIVERY_PROHIBITED_ITEMS_POLICY_REF`, `DELIVERY_LIABILITY_TERMS_REF` | PENDING | ____________________ |
| 4 | DPDP notice, consent, retention, grievance/DPO & deletion | `LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` §4 | Legal/DPO owner + Ops lead + Security owner | `DELIVERY_DPDP_RETENTION_POLICY_REF`, `DELIVERY_LEGAL_SIGNOFF_REF` (consolidated) | PENDING | ____________________ |
| 5 | Rider independent-contractor agreement, payout/TDS, tax | `LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` §5 | Founder + Legal counsel + Finance/CA | `DELIVERY_CONTRACTOR_TERMS_REF` | PENDING | ____________________ |
| 6 | Consolidated legal/insurance launch sign-off | `LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` §6 | Legal counsel + Founder | `DELIVERY_LEGAL_SIGNOFF_REF` | PENDING | ____________________ |
| 7 | HA/DR plan & failover topology | `HA-DR-PLAN-DRAFT.md` | CTO/Platform owner + Ops on-call lead | `DELIVERY_HA_DR_PLAN_REF` | PENDING (draft only; no failover drill) | ____________________ |
| 8 | Backup/restore rehearsal (MongoDB + private media/Blob) | `LOCAL-DRILLS-EVIDENCE-2026-12-20.md` §2 + `docs/BACKUP-RESTORE.md` | Platform owner + Security/Ops witness | `DELIVERY_BACKUP_RESTORE_REHEARSAL_REF`, `BACKUP_PROVIDER_REF` | PENDING (local scratch drill done; provider restore pending) | ____________________ |
| 9 | On-call runbook, rota & escalation/paging | `ONCALL-RUNBOOK-AND-ROTA-TEMPLATE.md` | Ops lead + Engineering manager + Founder | `DELIVERY_ONCALL_RUNBOOK_REF`, `ONCALL_ROTA_REF` | PENDING (template; rota unstaffed) | ____________________ |
| 10 | Pen-test / security assessment closure | `PENTEST-READINESS-CHECKLIST.md` | Security owner + external pen-test vendor + Founder | `DELIVERY_PENTEST_CLOSURE_REF` | PENDING (local automated checks only; no vendor test) | ____________________ |
| 11 | Pilot UAT sign-off | `UAT-SCRIPT-AND-CHECKLIST.md` | Business/UAT owner + Ops lead + Support lead | `DELIVERY_UAT_SIGN_OFF_REF`, `PILOT_SIGNOFF_REF` | PENDING (script ready; human sign-off pending) | ____________________ |
| 12 | Rollback rehearsal | `ROLLBACK-DRILL.md` | Release owner + DBA/Platform owner | `DELIVERY_ROLLBACK_REHEARSAL_REF` | PENDING (local checks done; staging feature-flag/tag rollback pending) | ____________________ |
| 13 | Staging load/soak/chaos benchmark | `LOCAL-DRILLS-EVIDENCE-2026-12-20.md` §4 + `docs/delivery/LOAD-SOAK-CHAOS-RECONCILIATION.md` | Platform owner + QA lead + Finance/Ops observer | `DELIVERY_STAGING_LOAD_SOAK_REF` | PENDING (reduced local soak done; 5,000-job / 30-minute staging soak pending) | ____________________ |
| 14 | Consolidated signed launch gate checklist | `SIGNED-LAUNCH-CHECKLIST-TEMPLATE.md` + `docs/MARKETPLACE-LAUNCH-GATES.md` | Founder + CTO + Legal + Finance + Ops + Security named owners | `DELIVERY_LAUNCH_GATE_SIGN_OFF_REF` | PENDING — UNSIGNED | ____________________ |

## 3. Related working documents

- `LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` — draft checklists, questions and blank signature blocks.
- `HA-DR-PLAN-DRAFT.md` — draft HA/DR topology, proposed RPO/RTO, failover and restore procedures.
- `ONCALL-RUNBOOK-AND-ROTA-TEMPLATE.md` — on-call roles, escalation matrix, runbooks and blank rota.
- `UAT-SCRIPT-AND-CHECKLIST.md` — executable UAT scenarios mapped to existing automated tests.
- `PENTEST-READINESS-CHECKLIST.md` — scope, local automated security checks, pre-engagement checklist and blank findings register.
- `ROLLBACK-DRILL.md` — rollback procedure and actual local rollback drill results.
- `SIGNED-LAUNCH-CHECKLIST-TEMPLATE.md` — consolidated unsigned go/no-go checklist.
- `LOCAL-DRILLS-EVIDENCE-2026-12-20.md` — actual local technical drill outputs with explicit scope/limits.
- `../PRODUCTION-LAUNCH-GATES.md`, `../LEGAL-COMPLIANCE-INSURANCE.md`, `../ENV-CHECKLIST.md` — readiness scripts/env refs.

## 4. Explicit non-claims

- No signature on this page or any linked draft is a real approval; all statuses are `PENDING`.
- No insurance policy, GST opinion, DPDP legal review, contractor agreement, DPO appointment, pen-test report, UAT
  acceptance, on-call staffing, staging DR test or signed launch checklist exists yet.
- The local drills prove only that the local code paths/scripts work on a local machine; they are not production,
  staging or external-assessor evidence.
