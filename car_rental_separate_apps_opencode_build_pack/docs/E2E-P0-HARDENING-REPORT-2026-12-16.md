# P0 Security, Data Integrity & Product Blockers — Implementation Report (2026-12-16)

Environment: Windows local build, MongoDB `car-rental` (`comp_demo_seed01`), API `http://localhost:4100/api/v1`, frontend preview `http://localhost:5174`.

## 1. Result summary

All five P0 workstreams were implemented and verified against the running seeded app.

| Gate | Result |
|---|---|
| Backend build (`nest build`) | Green |
| Backend unit suite | **92 suites / 432 tests passed** |
| Focused P0 + entitlements desktop run | **4/4 passed** (`p0-hardening.spec.ts` 3 + `api-entitlements.spec.ts` 1) |
| Final full desktop Playwright run | **97 specs / 227 tests — 225 passed, 0 failed, 2 flaky passed on retry, 19.7 min** |
| Core lifecycle suite inside final run | **2/2 passed** (54.9s + 1.7s) |
| P0 hardening suite inside final run | **3/3 passed** |
| Cleanup dry-run after final run | **0 remaining test artifacts in every category** |
| Demo DB after cleanup | 21 customers, 8 drivers, 4 branches, 34 vehicles, 24 leads; plan `gold_multi`; explicit overrides `rewards`/`referrals`; 0 legacy `featureflags`; 0 leftover P0 users |

Evidence logs:

- `docs/E2E-P0-HARDENING-BACKEND-UNIT-LOG-2026-12-16.txt`
- `docs/E2E-P0-HARDENING-FOCUSED-LOG-2026-12-16.txt`
- `docs/E2E-P0-HARDENING-ENTITLEMENTS-LOG-2026-12-16.txt`
- `docs/E2E-P0-HARDENING-FULL-LOG-2026-12-16.txt`
- `docs/E2E-P0-HARDENING-FULL-SUMMARY-2026-12-16.md`

---

## 2. P0-1 — Atomic inspection approval and retry safety

**Defect:** `InspectionsService.approve()` saved `inspection.status = 'approved'` before applying the booking transition/completion gates. If a gate threw (held deposit, pending payment, damage balance), the inspection stayed `approved` while the booking stayed in its prior state; a retry returned early without ever applying the handover.

**Changes (`car-rental-backend/src/inspections/inspections.service.ts`):**

- For return inspections, `approve()` now preflights both `assertPaymentSettled(booking)` and `BookingStateService.assertCompletionGates()` with the merged approved return handover **before** mutating the inspection.
- If an already-approved inspection is submitted again, the service loads its booking and re-runs `applyApproved()` (self-healing idempotent retry) instead of returning a wedged record.
- Maker-checker checks were moved onto the central helper (P0-3).

**Regression test (`e2e/p0-hardening.spec.ts` — "return inspection gate failure is atomic and retryable after deposit release"):**

1. Creates booking, pays, moves to `Ride In Progress`, holds a ₹1,000 deposit, submits return inspection.
2. Approves return while deposit is held → expects **400** deposit gate.
3. Verifies inspection is still `submitted`, booking is still `Ride In Progress`, and `returnHandover.status` is unchanged.
4. Releases deposit and retries approval → **201 approved**, booking auto-transitions to **Completed**, `returnHandover.status` is **approved**.

**Scope note:** This is preflight validation + idempotent re-apply, not a multi-document MongoDB transaction. That closes the observed wedge and retry behavior without introducing cross-collection transaction plumbing; a future hardening step could wrap booking/asset/event writes in a transaction or outbox.

---

## 3. P0-2 — Fresh pending-payment registration session/lifecycle blocker

**Defect:** Requests arrive as `/api/v1/...`, but `TenantLifecycleGuard` and `TenantLifecycleService` whitelists compared against un-prefixed paths (`/auth`, `/saas`, …). A newly registered tenant in `trial_pending_payment` therefore received **403** on `/api/v1/auth/me`, blocking session bootstrap and refresh.

**Changes:**

- Added exported `normalizeLifecyclePath()` in `src/common/lifecycle/tenant-lifecycle.service.ts`: strips query string, lowercases, and removes an optional `/api` or `/api/vN` prefix.
- Guard and lifecycle service now both normalize paths before whitelist/write decisions.
- `tenant-lifecycle.guard.spec.ts` covers `/api/v1/auth/me`, `/api/v1/saas/...`, `/api/v1/users/profile` and confirms `/api/v1/bookings` remains gated.

**Live regression (`e2e/p0-hardening.spec.ts`):**

- Self-registers a new tenant (`201`), logs in (`200`), calls `/auth/me` (`200`, status `trial_pending_payment`), refreshes the token (`200`), calls `/auth/me` with the new token (`200`), reads `/saas/my-subscription` and `/saas/entitlements` (`200`).
- Confirms workspace APIs remain blocked: `/bookings?limit=1` → **403** awaiting plan payment.
- Deletes the temporary test tenant via platform SuperAdmin in `finally`; cleanup verification confirms no leftover P0 tenant or user.

---

## 4. P0-3 — Central maker-checker invariants

**New shared helper (`src/common/approvals/maker-checker.ts`):**

- `assertIndependentApprover({ actorId, requesterId, forbiddenMessage, allowOverride, overrideReason, overridePrompt })`
- Different actor is always allowed.
- Same actor is rejected with `403 ForbiddenException` unless `allowOverride` is true.
- When override is enabled, a trimmed reason of at least five characters is required, otherwise `400 BadRequestException`.
- Returns `true` when an allowed self-override was used.

**Applied to all approval paths:**

- Inspection handover approval and rejection (`inspections.service.ts`).
- Inspection damage-claim approval (`inspections.service.ts`), retaining `proposedBy || submittedById` fallback for legacy records.
- Refund request approval (`finance.service.ts`).
- Approval inbox decisions (`common/approvals/approvals.service.ts`), preserving the existing platform SuperAdmin exception.
- Expense decisions (`expenses.service.ts`) with company self-approval policy override.

**Provenance backfill:**

- New script `scripts/backfill-approval-provenance.js` and npm script `repair:approval-provenance`.
- Finds legacy inspection damage claims missing `proposedBy` and backfills from `submittedById`; dry-run on the current database reports **0 inspections** needing backfill.

**Tests:**

- New `src/common/approvals/maker-checker.spec.ts` (4 tests) covers different-user allow, same-user deny, override policy requirement, and minimum reason length.
- Existing expenses, finance-refunds, inspections and lifecycle specs pass; core lifecycle E2E verifies self-approval denials and independent approver success.

**Scope note:** `damageClaim` is stored as a free-form object on the inspection schema, so the schema does not enforce `proposedBy` as a required nested field. Runtime fallback plus backfill keeps legacy records safe; a future schema migration could formalize nested claim provenance.

---

## 5. P0-4 — Mongoose schema-write discipline

**Change (`src/bookings/schemas/booking.schema.ts`):**

- `BookingSchema.set('strict', 'throw')` so undeclared assignments fail loudly instead of being silently stripped.

**Regression tests (`src/bookings/schemas/booking-schema.spec.ts`):**

- Asserts `damageCharges` and `damageWaiver` are declared and `strict === 'throw'`.
- Confirms assigning an undeclared field via `doc.set(...)` throws, while declared `damageCharges` assignment succeeds.
- Static scan verifies every field assigned on booking document variables (`b`, `booking`, `updated`, `existingBooking`, `doc`) across:
  - `src/bookings/bookings.service.ts`
  - `src/bookings/booking-state.service.ts`
  - `src/inspections/inspections.service.ts`
  - `src/portal/portal.service.ts`
  exists on `BookingSchema`.

**Scope note:** Strict-throw enforcement and the parity scan were applied to the Booking schema, where the silent-strip regression was observed. Other schemas were not bulk-converted in this pass and should get the same treatment incrementally.

---

## 6. P0-5 — Unified branch-aware entitlements and demo plan discipline

### Shared resolver

- `QuotaService` now builds one entitlement bundle (`tenantOverrides`, plan `featureMatrix`, legacy `flags`) and branch `featureOverrides`.
- `resolveFeature()` and `resolveFeatures()` both use the same precedence:
  **tenant override > branch override > plan matrix > legacy company flag > false**.
- `resolveFeatures(companyId, branchId?)` returns the effective map for all sources.

### API + auth scoping

- `GET /saas/entitlements` accepts `branchId` query or `x-branch-id` header.
- `SaasTenantBillingService.getEntitlements(user, branchId?)` validates branch access with `assertBranchAccess`, resolves through `QuotaService.resolveFeatures`, and returns `branchId` plus the effective feature map.
- No endpoint-local merging remains.

### Frontend

- `src/app/entitlements.ts` caches entitlement responses per `companyId + active branch`, passes `?branchId=` for an active branch, and clears cache/in-flight state on logout/invalidation.

### Demo plan/flag discipline

- Seeder scripts now assign a real plan and explicit overrides instead of seeding legacy `featureflags`:
  - `seed-demo-user.js`: `gold_multi` plan + `featureOverrides: { rewards: true, referrals: true }`; deletes legacy flags.
  - `seed-complete-tenant.js`: `pro_multi` plan + the same explicit overrides; deletes legacy flags.
- Applied to the live demo tenant: `currentPlanId` points to `gold_multi`, overrides are set, and all 15 legacy `featureflags` rows were removed. Effective features remain enabled for the demo.

### Tests

- `quota-entitlements.spec.ts`: asserts `resolveFeatures()` equals `resolveFeature()` for every key on both global and branch scope; precedence coverage retained.
- `saas-billing.spec.ts`: endpoint contract test confirms `getEntitlements()` passes branch through to `resolveFeatures()`, returns its map unchanged, includes plan/usage, and rejects cross-branch access without calling the resolver.
- `e2e/p0-hardening.spec.ts`: branch override flips both `/saas/entitlements` map and the `FeatureGuard`-protected `/dispatch/board` for the branch manager; removing the override restores both; restricted staff cannot request another branch's map (403). Also asserts demo payload plan is `gold_multi` and rewards/referrals are enabled.
- `e2e/api-entitlements.spec.ts`: tenant/branch override precedence still passes.

---

## 7. Final full-suite details

- Full report: `docs/E2E-P0-HARDENING-FULL-SUMMARY-2026-12-16.md`
- New/updated desktop regressions:
  - `e2e/p0-hardening.spec.ts` — 3 tests, all pass in final run.
  - `e2e/core-lifecycle-e2e.spec.ts` — 2 tests, all pass in final run.
- Two flaky tests passed on retry in the final run (not caused by the P0 changes):
  - `api-api-key-rotation.spec.ts` — old-key grace-window request returned 401 on first attempt, passed retry.
  - `ui-contract-lifecycle.spec.ts` — setup request returned 401 on first attempt, passed retry.
- Cleanup after final run removed:
  - 8 customers, 6 drivers, 1 branch, 20 vehicles, 15 leads, 1 test tenant/staff/role, 5 templates, 14 bookings, 8 payments, 4 invoices, 6 inspections, 1 refund request, 1 credit note.
- Dry-run after cleanup returned zero in every category and no sample leftovers.

---

## 8. Changed files

Backend:

- `src/common/approvals/maker-checker.ts` (new)
- `src/common/approvals/maker-checker.spec.ts` (new)
- `src/common/approvals/approvals.service.ts`
- `src/common/lifecycle/tenant-lifecycle.service.ts`
- `src/common/guards/tenant-lifecycle.guard.ts`
- `src/common/guards/tenant-lifecycle.guard.spec.ts`
- `src/common/utils/quota.service.ts`
- `src/common/utils/quota-entitlements.spec.ts`
- `src/inspections/inspections.service.ts`
- `src/finance/finance.service.ts`
- `src/finance/expenses.service.ts`
- `src/bookings/schemas/booking.schema.ts`
- `src/bookings/schemas/booking-schema.spec.ts` (new)
- `src/saas-billing/saas-tenant-billing.service.ts`
- `src/saas-billing/saas-tenant-billing.controller.ts`
- `src/saas-billing/saas-billing.spec.ts`
- `scripts/backfill-approval-provenance.js` (new)
- `scripts/seed-demo-user.js`
- `scripts/seed-complete-tenant.js`
- `package.json`

Frontend:

- `src/app/entitlements.ts`
- `e2e/p0-hardening.spec.ts` (new)

Docs/evidence:

- This report and the P0 logs/summary listed in section 1.

## 9. Remaining caveats

- Inspection approval hardening is preflight + self-healing retry, not a multi-document transaction.
- Maker-checker override policy remains per-surface configuration (role/settings); the shared helper centralizes the invariant and reason validation.
- Strict-write enforcement is applied to Booking; other schemas still need the same incremental audit.
- Flaky session/token specs remain a separate test-harness/reliability follow-up (both passed on retry).
