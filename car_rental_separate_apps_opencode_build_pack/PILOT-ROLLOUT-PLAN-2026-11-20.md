# Pilot Rollout & UAT Plan

**Version:** Phase 6 · 20 Nov 2026  
**Scope:** one workspace, one pilot branch cohort, then all branches

---

## 1. Objective

Prove that the full fleet + booking platform is safe for a controlled pilot:

- no cross-tenant or cross-branch leakage,
- no compliance bypass,
- server pricing reconciles,
- downtime blocks availability,
- branch P&L equals consolidated totals,
- exports are scoped and PII-masked,
- backup/restore/rollback is rehearsed,
- support and branch teams are trained.

---

## 2. Pre-pilot gates

| Gate | Evidence | Status |
|---|---|---|
| Backend build | `npm run build` | PASS |
| Backend unit | `npx jest --silent` — 59/59 | PASS |
| Frontend unit | `npm test -- --run` — 11/11 | PASS |
| Frontend type-check | `npx tsc --noEmit` | PASS |
| Frontend build | `npm run build` | PASS |
| Broad API E2E | 31/31 across core, branch, tenant, role, Phase 3/4/5/6 | PASS |
| Security probes | branch/tenant IDOR, compliance force, security headers | PASS |
| Index audit | `npm run audit:indexes` | PASS |
| Backup/restore/rollback | `npm run rehearse:backup-restore` | PASS |
| Load smoke | 252 requests, 0 errors, p95 733 ms | PASS |

**Note:** Phase 1 `BranchConfig` (branch-specific tax, invoice series, operating hours, default rate cards, class allow-list and inheritance) is **closed**. Overall production sign-off is still conditional on live email/SMS/payment/provider credentials, DPDP/legal sign-off, production observability/on-call and human pilot sign-off.

---

## 3. Pilot cohort

Recommended order:

1. One workspace owner + one branch manager.
2. One fleet manager + one dispatcher.
3. One finance user.
4. One support user (read-only where possible).
5. 3–5 customers with real bookings.
6. One external workshop/vendor.

Do **not** onboard all branches or all customers at once.

---

## 4. Data setup

- Create the pilot branch (or use one existing branch).
- Add:
  - 1 car, 1 bike, 1 tempo/bus or truck, 1 JCB/crane if relevant;
  - compliance documents with future expiry;
  - rate cards for each class;
  - project site for equipment/crane;
  - vendor + parts;
  - preventive plan + fuel/tyre entries.
- Add one owner, one branch manager, one fleet manager, one finance user.
- Verify each user sees only their assigned branch.

---

## 5. UAT scenarios (run in order)

### A. Tenant and branch isolation
1. Log in as branch A manager.
2. Attempt to open branch B booking/vehicle/report by ID.
3. Expected: 403/404; no data leak.
4. Repeat with two tenants.
5. Expected: no list/search/export leakage.

### B. Asset and compliance
1. Create a bus with missing insurance/fitness/permit.
2. Attempt a booking with `force=true`.
3. Expected: rejected; no bypass.
4. Upload/renew documents; verify compliance summary clears.
5. Verify expired permit blocks dispatch.

### C. Pricing
1. Create a rate card (e.g. truck per ton with 5-ton minimum).
2. Create a quote for 2 tons.
3. Expected: billed at 5-ton minimum.
4. Change client price fields; expected: server total unchanged/recomputed.
5. Convert quote to booking; verify snapshot.

### D. Availability and downtime
1. Create a work order with a future downtime window.
2. Check availability in that window: unavailable.
3. Complete the work order: availability restored.
4. Create a breakdown ticket: blocked; resolve: restored.
5. Verify maintenance/fuel/tyre costs appear in P&L.

### E. Bookings end-to-end
1. Car self-drive booking.
2. Bus booking with manifest/passengers.
3. Truck booking with consignor/consignee/load type.
4. JCB/crane booking with project site.
5. Dispatch, handover and completion.
6. Verify no double booking and pricing.

### F. Reports and exports
1. Open Branch P&L and Owner Dashboard.
2. Confirm branch rows sum to consolidated totals.
3. Open Compliance expiry, Fuel efficiency, Maintenance cost.
4. Export CSV; verify phone/email/IDs are masked.
5. Confirm branch-restricted user cannot export another branch.

### G. Resilience
1. Run load smoke against the pilot environment.
2. Run index audit.
3. Run backup/restore/rollback rehearsal.
4. Restore a copy to staging; log in and create a test booking.
5. Confirm evidence files are stored.

---

## 6. Success metrics

- 0 cross-tenant/branch data incidents.
- 0 compliance bypasses.
- 0 pricing mismatches between quote and booking.
- 0 double bookings in the pilot window.
- 100% of tested bookings can dispatch/handover/complete.
- Branch P&L = consolidated totals (within ₹0.01 rounding).
- Export PII masking verified.
- P95 read latency under 1.5 s at pilot concurrency.
- Backup/rollback evidence reviewed by owner.

---

## 7. Rollback plan

If a P0/P1 issue occurs:

1. Freeze writes / enter maintenance mode.
2. Disable affected user(s).
3. Preserve audit logs and request IDs.
4. Take a fresh backup.
5. Restore last known-good backup to staging.
6. Verify health, login, branch scope, booking and reports.
7. Promote or restore in place.
8. Run index audit + smoke.
9. Communicate status to pilot users.
10. Record incident, root cause, corrective action.

Known-good criteria: health ready, login works, 1 test booking + handover, branch totals match, no cross-branch rows.

---

## 8. Communication

- T-2 days: pilot scope, users, support window.
- T-1 day: credentials, training links, runbook, escalation.
- Day 0: go/no-go, health check, first booking walkthrough.
- Daily during pilot: 15-min stand-up, incidents, metrics.
- End of week: go/no-go for next branch cohort.

---

## 9. Go / No-Go

**GO** only when:

- all pre-pilot gates are green,
- pilot users trained,
- backup/restore evidence reviewed,
- support rota confirmed,
- owner signs the UAT checklist.

**NO-GO** if:

- any cross-tenant/branch leak,
- compliance bypass,
- price mismatch,
- backup/restore failure,
- P0/P1 unresolved,
- legal/DPDP notice or consent missing.

---

## 10. Sign-off

| Role | Name | Date | Signature |
|---|---|---|---|
| Owner | | | |
| Branch manager | | | |
| Fleet manager | | | |
| Finance | | | |
| Support lead | | | |
| Engineering | | | |
