# Delivery Production Readiness & Launch Gates (Chunk 8.7)

Date: 20 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16 Track 8 row 8.7

Status: **BLOCKED - launch-gate readiness checker landed; external HA/DR, pen-test, UAT, on-call, rollback, staging soak and signed launch checklist evidence pending.** No production launch sign-off is obtained or claimed. Track 8 is not complete.

## 1. What landed (launch-gate code foundation)

- `car-rental-backend/src/delivery/launch/launch-gates.rules.ts`: pure readiness evaluator `buildDeliveryLaunchGatesReadiness({ env, now })` aggregating the Chunk 8.1-8.6 readiness reports plus Chunk 8.7 operational evidence references.
- `car-rental-backend/scripts/check-delivery-launch-gates-readiness.js` + npm script `verify:delivery-launch-gates` (`[--json] [--require-live]`).
- `car-rental-backend/src/delivery/launch/delivery-launch-gates.spec.ts`: **6 tests** (non-production warnings, production blockers, track blockers with full operational refs, placeholder rejection/trim, full production `launchReady:true`, delivery disabled stays blocked).
- `.env.example` adds the 8.7 evidence-reference placeholders.

### Aggregated readiness checks

| Check id | Underlying check |
|---|---|
| `delivery_enabled` | `DELIVERY_ENABLED=true` |
| `track_8_1_payments` | `buildDeliveryPaymentsReadiness` -> `liveReady` (payment gateway, refund, live payout, finance/GST/escrow/refund refs; COD checks when enabled) |
| `track_8_2_kyc` | `buildDeliveryKycReadiness` -> `liveVerificationReady` (live generic HTTP KYC adapter, account ref, webhook secret, manual fallback SLA ref, webhook code) |
| `track_8_3_maps` | `buildDeliveryMapsReadiness` -> `liveReady` (routing/map/geocoding live providers, budget ref, positive daily caps) |
| `track_8_4_messaging` | `buildDeliveryMessagingReadiness` -> `liveReady` (push/OTP transports, HTTP SMS/WhatsApp fallback, DLT/WhatsApp templates/approval refs, push account ref) |
| `track_8_6_compliance` | `buildDeliveryComplianceReadiness` -> `legalReady` (delivery enabled + insurance/prohibited/liability/DPDP/contractor/GST/legal-signoff refs) |

### Chunk 8.7 operational evidence references (production blockers when missing)

| Check id | Env variable | Required external evidence (reference only, never fabricated) |
|---|---|---|
| `ha_dr_plan` | `DELIVERY_HA_DR_PLAN_REF` | HA/failover/disaster-recovery topology, RPO/RTO targets, ownership and failover runbook |
| `backup_restore_rehearsal` | `DELIVERY_BACKUP_RESTORE_REHEARSAL_REF` | Backup/restore drill evidence (MongoDB provider restore + private media/Blob inventory); supplements `verify:provider-restore` / `BACKUP_PROVIDER_REF` |
| `pentest_closure` | `DELIVERY_PENTEST_CLOSURE_REF` | Pen-test report and disposition/closure (or accepted risk) for findings, including IDOR/security review |
| `uat_sign_off` | `DELIVERY_UAT_SIGN_OFF_REF` | Pilot UAT owner sign-off per `docs/MARKETPLACE-LAUNCH-GATES.md` (supplements existing `PILOT_SIGNOFF_REF` gate) |
| `oncall_runbook` | `DELIVERY_ONCALL_RUNBOOK_REF` | On-call rota, escalation matrix, published delivery runbooks/alert routing (supplements `ONCALL_ROTA_REF`) |
| `rollback_rehearsal` | `DELIVERY_ROLLBACK_REHEARSAL_REF` | Feature-flag-off / application tag rollback / schema rollback rehearsal evidence (see `docs/RELEASE-ROLLBACK.md`) |
| `staging_load_soak` | `DELIVERY_STAGING_LOAD_SOAK_REF` | Staging benchmark + full 5,000-job / 30-minute soak + chaos/reconciliation report (see `docs/delivery/LOAD-SOAK-CHAOS-RECONCILIATION.md`) |
| `launch_gate_signoff` | `DELIVERY_LAUNCH_GATE_SIGN_OFF_REF` | Signed launch gate checklist (`docs/MARKETPLACE-LAUNCH-GATES.md`) with named owner sign-offs |

Behavior:
- Placeholder/blank values (`pending`, `tbd`, `none`, `n/a`, `placeholder`, `change-me`/`change_me`) count as missing; surrounding whitespace is trimmed.
- `sections` summarizes each track (`ok`, `ready`, blocker count); track checks require the actual readiness flag (`liveReady`/`liveVerificationReady`/`legalReady`) even non-production, so `launchReady` is never true with dev adapters/missing refs.
- `externalEvidence` booleans report reference presence only, not verification.
- `ok` is true when there are no production blockers; non-production exits 0 with warnings/`ok:true, launchReady:false`; `--require-live` enforces non-production failure; `NODE_ENV=production` exits 1 until `DELIVERY_ENABLED=true`, all five track readiness flags are true and all eight operational references are supplied (`launchReady:true`).
- Report note states it is not HA/DR, backup/restore, pen-test closure, UAT, on-call, rollback, staging soak or launch sign-off evidence; signed evidence must still be attached. Track 8.5 native app/store approval remains separately tracked; existing production gates (`verify:production-gates`), provider restore, pilot sign-off and launch checklist still apply.

No runtime/provider/API/DTO/schema changes. This chunk adds no collections/fields/indexes; OpenAPI counts unchanged.

## 2. Related existing tooling (still external-owner gated)

- Production gate script: `car-rental-backend/scripts/check-production-gates.js` (`PRODUCTION_GATE=1` / production) already checks secrets, Redis/BullMQ evidence, Razorpay live key/webhook, live credentials, backup provider restore E5 evidence, pilot E6 human UAT, observability approval, on-call rota, DPDP approval, capacity evidence, etc.
- Restore drill: `npm run verify:provider-restore` (`docs/BACKUP-RESTORE.md`); release rollback: `docs/RELEASE-ROLLBACK.md`; launch gates/UAT script: `docs/MARKETPLACE-LAUNCH-GATES.md`; runbook/SLOs: `docs/delivery/OBSERVABILITY-SLO.md`, `docs/MARKETPLACE-RUNBOOK.md`; load/soak/chaos: `docs/delivery/LOAD-SOAK-CHAOS-RECONCILIATION.md`.
- `verify:delivery-launch-gates` is an additive aggregate readiness report; passing it does not replace owner sign-off or evidence review.

## 3. Verification

- `npx jest --runInBand src/delivery/launch/delivery-launch-gates.spec.ts`: **1 suite / 6 tests passed** (synthetic fixture refs only; no real provider network calls, no real restore/load/pen-test/UAT).
- Full delivery Jest `npx jest --runInBand delivery`: **60 suites / 603 tests passed** (was 59/597).
- `npm run verify:delivery-launch-gates` non-production: exit 0, `deliveryEnabled=false ok=true launchReady=false`, 14 warnings; `--json` non-production exits 0 and exposes `ok/launchReady/sections/externalEvidence`.
- `NODE_ENV=production` script: exit 1 with 14 blockers; `--require-live` non-production: exit 1.
- Backend `npx tsc --noEmit` and `npm run build`: exit 0; `npm run openapi:delivery:check` exit 0 (**123 routes / 107 paths / 150 schemas**, lint 84 required routes OK); `node scripts/delivery-migrations.js rollback-check` OK (**39 collections / 114 indexes / 153 ops**).
- Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, **12/12 checks**; backend ESLint 0 errors / 9674 warnings, frontend ESLint 0 errors / 2506 warnings. Frontend unchanged by 8.7 (baseline 50 files / 237 tests; delivery Playwright 24/24 from 8.5).

## 4. Still blocked (external, cannot be faked)

- HA/DR plan and failover drill evidence for delivery platform (MongoDB/Redis/realtime/app replicas, provider failover, RPO/RTO).
- Real backup/restore rehearsal evidence covering MongoDB + private media/Azure Blob, with restore duration and verification; real staging capacity/soak benchmark and full 5,000-job / 30-minute soak report.
- Pen-test/security assessment report and closure/accepted-risk disposition for delivery routes, webhooks, RBAC/IDOR, uploads, realtime and payments/payouts.
- Pilot UAT sign-off with named owners using `docs/MARKETPLACE-LAUNCH-GATES.md`; on-call rota/escalation/runbook publication and paging; rollback rehearsal (feature flag off, tag rollback, schema rollback); consolidated signed launch gate checklist (`DELIVERY_LAUNCH_GATE_SIGN_OFF_REF`).
- All Chunk 8.1-8.6 external credentials/accounts/policy sign-offs and (if native chosen) 8.5 store accounts/signing/background-location permission review/store approval remain blocked.

## 5. Honest limitations

- This chunk does not launch anything, does not perform HA/DR/load/pen-test/UAT/rollback drills, and does not sign off any gate. Passing the script with fixture/real refs only proves env reference presence and provider readiness checks, not that evidence is valid or owner-approved.
- Track 8 remains **BLOCKED** across 8.1-8.7 until external evidence and sign-offs are attached.

---

## 6. Local sign-off pack & drills (20 Dec 2026) â€” still external/unsigned

- Working drafts and blank signature blocks now exist under `docs/delivery/SIGNOFF-PACK/` for legal/finance/insurance/
  DPDP/contractor review, HA/DR, on-call/rota, UAT, pen-test readiness, rollback and the consolidated launch gate
  checklist. Every status remains PENDING/UNSIGNED; no policy/approval/signature is fabricated.
- Local technical drills actually run and logged in `docs/delivery/SIGNOFF-PACK/LOCAL-DRILLS-EVIDENCE-2026-12-20.md`:
  - backup/restore + simulated failed-migration rollback rehearsal on local dev DB (152 collections / 97,359 docs both
    passes; source untouched);
  - schema manifest rollback check (153/153 ops);
  - reduced local load+soak+reconciliation harness (500 jobs, 1,500 offers, 20 s soak; 0 double assignment, 0 payout/COD
    mismatches, outbox replay recovered);
  - local security/OTP/provider Jest 5 suites / 29 tests passed (plus `delivery-rider-auth.spec.ts` 1 suite / 8 tests).
- These are local-only technical checks; provider restore/media restore, staging 5,000-job/30-minute soak, pen-test,
  UAT sign-off, staffed on-call/paging, staging rollback drill and signed launch checklist remain external blockers.

