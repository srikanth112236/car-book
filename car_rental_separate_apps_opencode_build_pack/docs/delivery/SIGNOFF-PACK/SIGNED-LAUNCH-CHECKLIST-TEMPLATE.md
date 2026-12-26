# Signed Launch Gate Checklist — TEMPLATE (UNSIGNED)

Date: 20 Dec 2026
Status: **TEMPLATE — UNSIGNED. Do not mark any gate PASS/APPROVED until the named owner has real evidence and signs.**
This checklist is the human sign-off companion to `docs/MARKETPLACE-LAUNCH-GATES.md`, `docs/delivery/PRODUCTION-LAUNCH-GATES.md`
and the readiness scripts. All rows below start `PENDING`. No signatures, dates or approval references exist yet.

## 1. How to complete

1. For each gate, attach the real evidence in the approved evidence store (signed policy/contract/cover note, live
   provider smoke evidence, drill report, UAT sheet, pen-test closure letter, rota/paging test, signed policies).
2. Record the non-sensitive reference in the matching env var (see `docs/delivery/ENV-CHECKLIST.md`) and run
   `npm run verify:delivery-launch-gates` / `verify:production-gates` only after real evidence exists.
3. Owner marks `PASS`/`N/A (justified)` and signs; Founder/CTO + IC own final Go/No-Go. Any open P0/P1, open
   critical/high security finding, unsigned legal item or failed production gate = **NO-GO**.

## 2. Launch gates (all PENDING)

### Product, technical & data

| Gate | Required evidence (real, external where noted) | Env reference (if applicable) | Owner | Status | Evidence ref |
|---|---|---|---|---|---|
| Delivery feature flag intentionally enabled & smoke | Production config reviewed; smoke booking/accept/proof/tracking/admin on target environment | `DELIVERY_ENABLED=true` | CTO | PENDING | |
| Customer booking + tracking | E2E/local automated pass + human UAT pass; realtime/polling fallback verified | `DELIVERY_UAT_SIGN_OFF_REF` | QA + Ops | PENDING | |
| Rider onboarding/KYC | Live KYC provider account/DPA + sandbox/prod verification evidence + manual-fallback SLA; non-prod `manual_entry` never in prod | `DELIVERY_KYC_PROVIDER_ACCOUNT_REF`, `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF` | Compliance/Ops | PENDING | |
| Handover OTP & proof | Live OTP provider/DLT templates or approved fallback; wrong/expired/lockout verified; dev OTP disabled in prod | `DELIVERY_DLT_TEMPLATE_APPROVAL_REF` | Ops + Backend | PENDING | |
| Payments/COD/payouts | Razorpay live smoke/refund + COD remittance/reconciliation (if enabled) + payout provider smoke | `DELIVERY_FINANCE_RECON_REF`, `DELIVERY_PAYMENT_PROVIDER_ACCOUNT_REF` (as used) | Finance + Payments | PENDING | |
| Maps/routing/geocoding | Provider accounts/keys + budget approval + route matrix/ETA/geocoding evidence + cost alerts | `DELIVERY_MAPS_BUDGET_APPROVAL_REF` | Platform + Finance | PENDING | |
| Push/SMS/WhatsApp | Real device Web Push + FCM/APNs + SMS/WhatsApp receipts with live accounts/templates | `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF`, `DELIVERY_DLT_TEMPLATE_APPROVAL_REF` | Platform + Ops | PENDING | |
| Realtime scale/soak | Staging benchmark + full 5,000-job / 30-minute soak + chaos/reconciliation report | `DELIVERY_STAGING_LOAD_SOAK_REF` | Platform + QA | PENDING | |
| HA/DR + backup/restore | Approved HA/DR plan + failover drill + provider MongoDB/PITR + private-media restore drill with measured RPO/RTO | `DELIVERY_HA_DR_PLAN_REF`, `DELIVERY_BACKUP_RESTORE_REHEARSAL_REF`, `BACKUP_PROVIDER_REF` | Platform + Security | PENDING | |
| Rollback rehearsal | Feature-flag off + application tag rollback + schema rollback rehearsed in staging/production-like env | `DELIVERY_ROLLBACK_REHEARSAL_REF` | Release owner | PENDING | |
| Security / pen-test closure | External report + findings fixed/retested or accepted risk signed; no open critical/high | `DELIVERY_PENTEST_CLOSURE_REF` | Security + Founder | PENDING | |
| Observability & alerting | SLOs/dashboards/alerts live; synthetic/health checks verified; alert routing tested | Existing observability gate refs | Platform + Ops | PENDING | |
| Native rider app/background GPS (if native chosen) | Signed build + store review approval + real-device background tracking evidence; if PWA-only launch, explicit product decision that background GPS is unavailable | Store/permission evidence refs (outside code) | Mobile + Product | PENDING | |

### Legal, finance, privacy & operations

| Gate | Required evidence | Env reference | Owner | Status | Evidence ref |
|---|---|---|---|---|---|
| Goods-in-transit insurance | Signed policy/cover note with sum insured/exclusions/claims | `DELIVERY_INSURANCE_POLICY_REF` | Founder + Broker | PENDING | |
| Prohibited items & liability terms | Approved list/attestation wording + liability/claims policy + UI wording check | `DELIVERY_PROHIBITED_ITEMS_POLICY_REF`, `DELIVERY_LIABILITY_TERMS_REF` | Legal + Ops | PENDING | |
| DPDP/privacy/retention | Approved notice/consent, retention/deletion schedule, rights/grievance/DPO, DPAs, breach plan | `DELIVERY_DPDP_RETENTION_POLICY_REF` | DPO/Legal | PENDING | |
| Rider contractor terms/tax | Signed agreement, TDS/tax review, payout terms, acceptance audit | `DELIVERY_CONTRACTOR_TERMS_REF` | Legal + Finance | PENDING | |
| Finance/GST/escrow/refund | CA-reviewed GST invoicing, finance reconciliation, escrow/reserve, refund/dispute policies + Finance sign-off | `DELIVERY_GST_APPROVAL_REF`, `DELIVERY_FINANCE_SIGNOFF_REF`, `DELIVERY_ESCROW_POLICY_REF`, `DELIVERY_REFUND_POLICY_REF` | Finance/CA | PENDING | |
| Consolidated legal sign-off | Legal counsel + Founder signed consolidated approval | `DELIVERY_LEGAL_SIGNOFF_REF` | Legal + Founder | PENDING | |
| On-call runbook/rota/paging | Published rota with named owners + paging test + game-day drill | `DELIVERY_ONCALL_RUNBOOK_REF`, `ONCALL_ROTA_REF` | Ops lead | PENDING | |
| Support & incident comms | Support macros/channels, status page, severity matrix, incident/breach comms approved | Support/ops evidence refs | Support + Ops | PENDING | |
| Pilot UAT sign-off | Human UAT sheet completed with evidence + named business owner signature | `DELIVERY_UAT_SIGN_OFF_REF`, `PILOT_SIGNOFF_REF` | Business owner | PENDING | |
| Data migration / cutover | Migration plan, dry-run, manifest verification, rollback plan and backup verified for launch data | Migration evidence refs | DBA/Platform | PENDING | |
| Production gates script | `verify:production-gates` passes with real evidence refs (not placeholders) | Existing production gate env refs | CTO/IC | PENDING | |

## 3. Go / No-Go decision record (to complete at launch review)

- Target launch date/time (IST): ____________________  Release tag/commit: ____________________
- Open P0/P1 defects: ____________________  Open critical/high security findings: ____________________
- Unexpired/unsigned gates: ____________________
- Decision (circle one): **GO** / **CONDITIONAL GO (conditions: ____________________)** / **NO-GO**
- Conditions/rollback trigger: ____________________
- War-room/incident channel: ____________________  On-call IC: ____________________

## 4. Required signatures (ALL BLANK — PENDING)

| Role | Name | Signature | Date |
|---|---|---|---|
| Founder / Authorised Signatory | ____________________ | ____________________ | __________ |
| CTO / Engineering owner | ____________________ | ____________________ | __________ |
| Legal counsel | ____________________ | ____________________ | __________ |
| Finance / CA | ____________________ | ____________________ | __________ |
| Insurance broker/insurer (policy ref) | ____________________ | ____________________ | __________ |
| DPO / Privacy owner | ____________________ | ____________________ | __________ |
| Ops / Support lead | ____________________ | ____________________ | __________ |
| Security / Pen-test owner | ____________________ | ____________________ | __________ |
| Business / UAT owner | ____________________ | ____________________ | __________ |

Consolidated signed checklist evidence reference (stored externally): ____________________

Status: **UNSIGNED TEMPLATE — NOT A LAUNCH APPROVAL**
