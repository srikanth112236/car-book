# Retest report after live-browser fixes (2026-12-15)

Environment: Windows local, backend `http://localhost:4100/api/v1`, frontend production preview `http://localhost:5174`, MongoDB `car-rental`, Chrome desktop.

## 1. Fixes implemented

| Defect | Fix |
|---|---|
| Payment recording 409 `duplicate 'providerReference' (null)` | Replaced compound unique `sparse` indexes with partial unique indexes for `providerReference`, `idempotencyKey` and `refundRequestId` (payments/refunds), plus `bookingId`/`paymentId` on invoices. Normalised empty provider/reference strings to `undefined` in `FinanceService.recordPayment`. Updated and ran `scripts/sync-index-options.js` (7 live indexes repaired). |
| Add Vehicle 400 `property status should not exist` | `VehicleForm` no longer sends `status` on create (backend owns `Available`); edit still carries existing status. |
| Add Driver 400 `property maxDutyHours ... / Aadhaar / IFSC` | Added optional `maxDutyHours` (1–24) to `CreateDriverDto` and `UpdateDriverDto`. `DriverForm` now omits blank optional text fields (`aadhaarNumber`, `ifscCode`, bank, notes, etc.) and uppercases IFSC. |
| Lead optional blank Passengers blocked submit | Added shared `optionalNumber()` Zod preprocess helper so blank optional numeric inputs become `undefined` instead of `0`; applied to Lead, Vehicle and Driver numeric optional fields. Lead `passengers` now also renders its validation error. |
| Silent client form validation (root cause discovered during retest) | Replaced `@hookform/resolvers/zod` v3 usage with local `src/lib/zod-resolver.ts` adapter that reads Zod v4 `issues` instead of removed `.errors`. All 18 zod-resolved forms now render field errors instead of rejecting silently. |
| Assignment conflict wording mislabelled restrictions as double-booking | `ConflictConfirmModal` now distinguishes real booking clashes (`Schedule conflict` / `Assign anyway`) from policy/status/qualification restrictions (`Availability restriction` / `Override & assign`). Updated booking assign bar and dispatch driver drawer contexts. |
| Seeded data polluted by test artifacts | Added `backend/scripts/cleanup-demo-test-artifacts.js` (`npm run cleanup:demo-artifacts`). Dry-run/apply removes test customers, drivers, branches, vehicles, leads and test tenants from `comp_demo_seed01` while preserving the seeded base records. Applied after test runs. |
| Customer portal sign-out stale session (known F1 from prior live report, fixed proactively) | `usePortalStore.logout()` now calls `POST /auth/logout`, clears both access-token sets and invokes `clearAllSessions()`; added `wh-customer-identity` and `wh-cust-*` to session teardown. |
| Customer portal booking blocked for seeded legacy vehicles | `fleet-compliance.service.ts findDoc()` now falls back to legacy embedded `vehicle.documents` rows (label-normalised), so seeded cars with embedded RC/insurance/PUC papers pass compliance instead of reporting all three missing. |

## 2. Automated test results (final build)

| Gate | Result |
|---|---|
| Backend build | green |
| Backend unit (`npm test -- --runInBand`) | **90 suites / 423 tests passed** |
| Frontend build + typecheck (`npm run build`: `tsc --noEmit && vite build`) | green |
| Frontend unit (`npm test -- --run`) | **14 files / 50 tests passed** |
| Index option sync dry-run | all target indexes OK |
| New regression specs | `e2e/live-fixes.spec.ts` (4) and `e2e/customer-logout.spec.ts` (1) all passed |
| Clean-data focused rerun | `customer-booking`, `customer-logout`, `driver-offline-merge`, `live-fixes` (7 tests) **7/7 passed** |
| **Final full desktop Playwright** (`npx playwright test --project=desktop-chrome`) | **208 executed across 93 spec files — 207 passed, 0 failed, 0 skipped, 1 flaky passed on retry** |
| Duration | 12.2 minutes (Playwright summary; report JSON duration 719.5s of test time) |

Final full-run artifacts:
- Log: `docs/E2E-RETEST-AFTER-FIXES-LOG-2026-12-15.txt`
- Per-spec summary: `docs/E2E-RETEST-AFTER-FIXES-SUMMARY-2026-12-15.md`
- Backend unit log: `docs/E2E-RETEST-BACKEND-UNIT-LOG-2026-12-15.txt`

Known flaky (unchanged, passed retry): `api-api-key-rotation.spec.ts` — old key lookup returned 401 on attempt 1, passed on retry.

### New regression coverage
- `live-fixes.spec.ts`
  1. Lead form accepts blank optional passengers; explicit `0` shows `Passengers must be ≥ 1`; blank creates lead (201).
  2. Vehicle form creates with optional numeric fields blank (201), visible in list.
  3. Driver form creates with blank verification/bank fields, default `maxDutyHours = 10` (201), credentials modal shown.
  4. Two manual payments without `providerReference` both return 201 and update `paymentSummary` paid/balance.
- `customer-logout.spec.ts`: customer signs out from dashboard, `/auth/logout` 200, `wh-staff-user`/`wh-customer-identity`/`wh-portal` cleared, `/auth/refresh` rejected, staff `/login` stays staff login and signs in to `/admin/dashboard`.

### Clean demo data verification
After applying cleanup twice (post-suite and post-live-smoke):
- `comp_demo_seed01`: 21 seeded customers, 8 seeded drivers, 4 base hubs, 34 preserved seed vehicles, 24 preserved leads; only 3 retained tenants (demo, Srikanth tenant, platform global).

## 3. Live built-in browser retest (final build, visible tab)

After clearing service worker/cache and logging into the seeded Demo Admin:

- **Lead:** `/admin/leads` → New lead with Passengers left blank → saved as **LD-000582** (`Live Retest Lead 2026`), toast `Lead created`, notification emitted, modal closed.
- **Vehicle:** `/admin/vehicles` → Add a vehicle with only Registration `KA01LIVE2026`, Make `Maruti`, Model `Ciaz` (year/seats/KM/price blank) → toast `Vehicle added successfully`, drawer closed, vehicle visible.
- **Driver:** `/admin/drivers` → 4-step Add Driver with blank Aadhaar/IFSC/bank, default payroll → toast `Driver added successfully`, **Driver Created Successfully!** credentials modal shown, default salary 22000.
- **Booking + payment:** `/admin/bookings/new` → customer `Srikanth`, Bengaluru → Mysuru `15/03/2027 10:00`, City Express package, quote **QT-000479**, total ₹2,124, Collect now ₹500 UPI → confirmed **BK-000982**; toasts included `Booking BK-000982 created` and `Payment received: Payment PAY-000194 received (500)` (no 409).
- **Booking page:** `BK-000982` showed **Paid ₹500 / Balance ₹1,624**; generated invoice **HSR-INV-bcbe32-000072** (`Partially Paid`, balance ₹1,624).
- **Assignment conflict copy:** selected a retired seed vehicle + seeded driver and clicked Save assignment → modal rendered **Availability restriction** with accurate message (`Assigning to booking BK-000982 will override the availability restrictions below...`) and button **Override & assign** (not “Schedule conflict / double-book”); cancelled without overriding.
- Final visible browser page left on `http://localhost:5174/admin/bookings/6b216b3565bbdf78729b6dbf` (`BK-000982`).

## 4. Sidebar / route coverage in the full browser suite

The final full Playwright run includes all complete-crawl suites:
- `ui-complete-public.spec.ts`: 25 public/auth/legal routes + interactions.
- `ui-complete-admin.spec.ts`: all **91** static `/admin/*` sidebar routes.
- `ui-complete-superadmin.spec.ts`: all **23** static `/superadmin/*` routes.
- `ui-complete-portals-roles.spec.ts`: customer **17**, driver **8**, sales **14**, partner **6**, support **3** routes.
- `api-complete-inventory.spec.ts`: OpenAPI inventory + **100 safe GET endpoints** + RBAC.
- Plus all action/flow specs: CRM, bookings, fleet/catalogue, finance/payments/refunds, contracts/inspections, subscriptions, notifications/templates/ops, privacy/retention, Meta, messaging/push, telematics, roles/RBAC, tenant isolation, workspace switch, PWA/offline, mobile/responsive, a11y.

## 5. Residual notes

- Self-registration onboarding blocker from the earlier live report (fresh `trial_pending_payment` tenant gets `/auth/me` 403 after landing on SaaS billing) was **not changed** in this pass; it remains a product decision/flow outside the requested defect list.
- Booking/invoice/payment records created by full E2E runs remain in the demo transaction history (visible lists for customers/drivers/leads/branches/vehicles are cleaned).
