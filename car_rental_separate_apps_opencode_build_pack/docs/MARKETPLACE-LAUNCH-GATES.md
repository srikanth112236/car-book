# Marketplace launch gates and UAT script

Date: 17 Dec 2026 (automated quality gate linked 18 Dec 2026)

Automated evidence for the marketplace build is produced by `node scripts/quality-gate.mjs all` (see `docs/QUALITY-GATE.md` and `docs/quality-gate-latest.json`). That gate covers lint/typecheck/tests/build/bundle budget, capability guards, marketplace API/UI E2E, accessibility/responsive smoke, FX/storefront/enterprise contracts and runtime readiness probes. The ten launch gates below remain manual/owner-signed gates — automation does not replace finance, legal, ops, monitoring or pen-test sign-off.

## Production gates (each needs a named owner and evidence)

| # | Gate | Owner | Evidence required |
|---|---|---|---|
| 1 | Razorpay live keys + Route activated | Finance | Live key config, Route enabled screenshot, webhook secret set |
| 2 | Seller beneficiary KYC with provider | Finance | At least one test seller verified end to end |
| 3 | GST treatment reviewed (platform fee vs rental) | CA | Signed note; invoice templates approved |
| 4 | Marketplace terms, seller agreement, privacy notice reviewed | Legal | Approved documents; consent copy versioned |
| 5 | KYC process operational (manual review SLA or provider) | Ops | Queue staffing + SLA defined |
| 6 | Backups verified + restore drill | Engineering | Restore rehearsal log |
| 7 | Monitoring, alerts and runbook live | Engineering | Dashboards + alert routing; runbook published |
| 8 | Rollback tested (feature flag off hides marketplace) | Engineering | Flag-off drill: no marketplace surfaces, existing flows green |
| 9 | Data retention policy active for KYC media | Engineering/Legal | Retention config + purge job evidence |
| 10 | Security review / pen test findings closed or accepted | Engineering | Report + disposition |

Launch only when all ten are green. The `marketplace` feature flag lets the pilot cohort use it while everyone else sees nothing.

## UAT script (pilot cohort)

Setup: one tenant, two sub-vendors, one independent seller, two customers, support, billing and superadmin accounts; `node scripts/seed-marketplace.js` in staging.

### Tenant admin
1. Enable marketplace for the company; see the seller row appear as draft.
2. Submit KYC with GSTIN + RC/insurance docs; status becomes under review.
3. After approval, create a sub-vendor with an invite email.
4. Log in as the sub-vendor; confirm it sees no sibling data or parent settlements.

### Seller (each type)
5. Create a listing for a car and one for a truck; confirm drafts.
6. Try to submit without insurance -> clear error. Add insurance + submit -> in review.
7. After admin approval -> live with trust badges.
8. Set blocked dates.

### Customer
9. Search the public marketplace (city/category/dates); open the listing.
10. Get a quote; confirm GST and deposit lines; request a booking.
11. As the seller, confirm the booking; start and complete it.
12. Confirm a ledger entry appears for the seller with net = rental - commission.
13. Submit a review; as admin, publish it; the seller rating updates.
14. Raise a damage dispute; as the seller, respond; as support, resolve with a deduction.

### Billing / SuperAdmin
15. Generate a settlement for the seller for the period.
16. Try generating again while a dispute is open -> held with a clear message.
17. Approve the settlement. Confirm no "processed" status without a provider transfer reference.
18. Open the reconciliation page: zero or explained exceptions.

### Every role
19. Sign in as each role and confirm the nav shows only permitted marketplace items and direct URLs to forbidden pages are blocked.
20. Turn the marketplace feature flag off: all marketplace surfaces disappear and existing booking flows still work.

Sign-off: record role, name, date and pass/fail per step in the pilot sign-off document.

## Delivery platform launch-gate supplement (Track 8.7)

The local-delivery/rider platform adds `docs/delivery/PRODUCTION-LAUNCH-GATES.md` and `car-rental-backend` script `npm run verify:delivery-launch-gates` (`node scripts/check-delivery-launch-gates-readiness.js [--json] [--require-live]`). It aggregates Chunk 8.1-8.6 readiness (payments/escrow/payouts, KYC, maps/routing/geocoding, push/OTP/SMS-WhatsApp DLT, legal/compliance/insurance refs) and checks external references for HA/DR, backup/restore rehearsal, pen-test closure, UAT sign-off, on-call runbook, rollback rehearsal, staging load/soak and `DELIVERY_LAUNCH_GATE_SIGN_OFF_REF`. These references are not approval evidence by themselves; the ten gates and UAT above still require named owner sign-off and attached evidence.

---

## Unsigned launch sign-off pack (20 Dec 2026)

Working drafts, checklists and blank signature blocks for Track 8.6/8.7 now live in `docs/delivery/SIGNOFF-PACK/` (register:
`README.md`; legal/finance/insurance/DPDP/contractor draft; HA/DR plan draft; on-call runbook/rota template; UAT script;
pen-test readiness checklist; rollback drill; unsigned launch checklist template; local-only drill evidence). Every item is
**PENDING / UNSIGNED** — this pack is a reviewer aid, not a launch approval, insurance policy, legal opinion, pen-test report
or human UAT sign-off. Do not record any reference in launch-gate env vars until the real signed evidence exists.
