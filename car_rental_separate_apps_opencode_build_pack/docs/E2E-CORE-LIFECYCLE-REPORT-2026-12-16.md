# Complete Core Lifecycle E2E Report — Admin → Fleet/Dispatcher → Driver → Customer (2026-12-16)

Environment: local Windows Chrome desktop (1440×900), frontend production preview `http://localhost:5174`, API `http://localhost:4100/api/v1`, MongoDB `car-rental` (`comp_demo_seed01`).

## 1. Executive summary

A new connected lifecycle suite was implemented and run end to end:

- New spec: `e2e/core-lifecycle-e2e.spec.ts` — **2 tests, both passed** (51.9s inside the final full suite).
- It covers the complete business chain:
  **Lead intake → Sales assignment → Lead conversion → Portal customer → KYC upload/reject/resubmit/verify → Fleet vehicle + compliance + 4-step driver onboarding → Booking wizard → Contract checklist + staff/customer e-sign + archive verification → Dispatcher assignment → Driver first login/password change/shift accept → QR pickup → Pickup inspection + maker-checker approval → Damage claim maker-checker approval → Partial payment/deposit/overpayment guard → Return payment gate → Driver return inspection → Invoice + credit note → Return approval/auto-completion → Vehicle/driver release → Evidence-chain verification → Customer portal final visibility**, plus a second connected finance test for **refund request → maker-checker approval → simulated gateway execution → idempotent replay → reconciliation → exports → role fences → cancellation**.

### Two new genuine backend defects found and fixed during this pass

1. **Damage claim maker-checker bypass** — a damage claim auto-proposed from a staff inspection did not store `proposedBy`, so the same staff member could approve their own claim (`201` instead of `403`).
2. **`damageCharges` persistence missing from Booking schema** — the service updated `booking.damageCharges`, but Mongoose silently stripped it because the field was not declared; total/balance changed while billed damage metadata disappeared.

Both were fixed, backend rebuilt/restarted, and the full lifecycle rerun passed.

### Final results

| Gate | Result |
|---|---|
| Backend build (`nest build`) after fixes | Green |
| Frontend build (`tsc --noEmit && vite build`, prior fix build unchanged) | Green |
| Backend unit suite | **90 suites / 423 tests passed** |
| New `core-lifecycle-e2e.spec.ts` | **2/2 passed**, 51.9s in full run |
| Full desktop Playwright suite | **96 spec files / 224 unique tests — 222 passed, 0 failed, 2 flaky passed on retry, 17.7 min** |
| Demo cleanup dry-run after full run | **0 test artifacts in every category** |

---

## 2. Genuine defects found and fixed

### C1 (High/RBAC) — Staff could approve their own damage claim created from an inspection

**Observed in new spec:** Owner submitted a pickup inspection with `damage: [{ description: 'Rear bumper scratch', charge: 500 }]`. Calling `POST /inspections/:id/damage-claim/approve` as the same Owner returned **201**, approving a ₹500 claim against the booking.

**Root cause:**
- `saveInspection()` created the auto-proposed claim without `proposedBy`.
- `approveDamageClaim()` only checked `damageClaim.proposedBy === user.sub`; undefined never matched, bypassing maker-checker.

**Fix (`src/inspections/inspections.service.ts`):**
- Auto-proposed staff damage claims now store `proposedBy: submittedById`.
- `approveDamageClaim()` resolves `proposedBy` with fallback to `inspection.submittedById` for legacy rows and rejects same-person approval with `403 A different team member must approve this damage claim`.

**Retest:** Owner self-approval now returns **403**; Booking Agent (different staff) approval succeeds with claim status **billed**, booking total becomes **₹2,624** (original ₹2,124 + ₹500 damage).

---

### C2 (High/Data persistence) — Approved damage charges metadata was stripped by Mongoose

**Observed in new spec:** After claim approval, booking `pricingSnapshot.total` and `paymentSummary.balance` increased by ₹500, but `booking.damageCharges` was `undefined`.

**Root cause:** `approveDamageClaim()` assigns `booking.damageCharges` and reads it for waiver/billing history, but `damageCharges` was absent from `src/bookings/schemas/booking.schema.ts`, so Mongoose strict mode discarded it on save.

**Fix:** Added `@Prop({ type: Object }) damageCharges?: Record<string, any>;` to `Booking` schema.

**Retest:** After approval, booking returns `damageCharges.status = 'billed'`, amount/line items persisted, total **₹2,624**, balance derived correctly.

---

## 3. Complete lifecycle evidence — final full run

Evidence files written by the run: `test-results/core-lifecycle-evidence.json`, `test-results/core-finance-evidence.json`.

| Phase | Actor | Action | Verified result |
|---|---|---|---|
| Lead intake | Owner UI | `/admin/leads` → **New lead** drawer with unique name/phone | Lead `6b2220808977d1e1dc9f9031` created (201) |
| Lead assignment | Owner API + Sales API | Assign to Suresh Sales Executive; add follow-up note; Sales queries assigned leads | Lead assigned; visible to Sales; note stored |
| Lead conversion | Owner UI | Lead detail → **Convert to customer** → confirm | Redirect to `/admin/customers`; customer `6b2220818977d1e1dc9f903b` |
| Portal customer | Owner API + Public auth | Create dedicated customer `e2e.core.9768ysej@example.com`; accept portal invite; portal email login UI | Portal customer `6b2220818977d1e1dc9f903e`; customer context signed in |
| Inspection template | Owner API | Create active car template with required odometer/fuel/exterior/documents items | Template `6b2220838977d1e1dc9f9042` |
| Fleet vehicle | Fleet Manager UI | `/admin/vehicles` → Add vehicle `KA01CR637976` (Maruti Ciaz, Sedan, ₹3,500/day, HSR) + `rc`/`insurance`/`puc` compliance | Vehicle `6b2220848977d1e1dc9f9062`; all compliance created |
| Fleet driver | Fleet Manager UI | 4-step Add Driver: identity → licence → govt verification → **Next: Hub & Payroll** (no premature POST) → HSR branch → Save; credentials overlay | Driver `6b2220878977d1e1dc9f9067`, `e2e.core.driver.9768ysej@example.com`; temp credentials issued |
| Booking wizard | Booking Agent UI | `/admin/bookings/new`: portal customer, Bengaluru → Mysuru (+45 days), fleet vehicle, package, server quote, confirm | Booking **`BK-001096`** (`6b22208a8977d1e1dc9f90be`), total **₹2,124**, status Confirmed; pickup/return QR tokens present |
| Customer portal booking | Customer UI | `/customer/bookings` | `BK-001096` visible |
| Contract | Owner API + Customer API | Checklist saved; e-sign envelope started; invalid signature rejected 400; seeded Driver staff-contract sign rejected 403; Owner signs; Customer signs via portal; Owner + Customer archive verify | Both signatures recorded; archive verify `ok: true` |
| KYC | Customer API/UI upload + Owner API | Accountant KYC upload rejected 403; customer uploads PNG via `/portal/kyc/upload`; submits KYC for booking; Owner rejects with reason “PAN image unreadable, resubmit clear copy”; customer resubmits; Owner approves | First inspection `6b22208c…` rejected; second `6b22208d…` approved; booking `kycDocuments.status = verified`; Owner sees `savedKyc.status = verified`; Accountant response has no `savedKyc` and does not contain PAN number |
| Dispatch | Dispatcher UI | `/admin/dispatch` search `BK-001096` → Assign drawer → select new driver → Assign | Status `Driver Assigned`; driverId linked |
| Driver onboarding | New driver UI + API | Temp login → forced password-change screen → new password → sign in → `/driver/dispatch` Acknowledge Shift | `/drivers/me` matches created driver; status `Driver Accepted` |
| Driver arrival | Dispatcher API | Transition → `Driver Arrived` | Status `Driver Arrived` |
| Partial finance | Accountant API | Payments ₹500 UPI `PAY-000226`; overpayment attempt rejected 400 exceeds balance; deposit ₹2,000 hold → release → 2 ledger entries | Paid ₹500; overpay guard works; deposit held then released |
| Pickup QR | Owner API | Return QR before pickup rejected 400 pickup handover; wrong pickup code rejected; correct pickup token verified | Pickup QR verified |
| Pickup inspection | Owner API + Booking Agent API | Pickup inspection with checklist + odometer 1250 + damage ₹500; Owner self-approval without reason rejected 400; Booking Agent approves | Pickup `submitted → approved`; booking moves to Ride Started; vehicle `currentKm = 1250` |
| Damage claim | Owner API + Booking Agent API | Owner self-approval now rejected 403; Booking Agent approves | Claim `billed`; ₹500 added; booking total **₹2,624**; `damageCharges.status = billed`; `damageClaim/amount` persisted |
| Return payment gate | Driver API | Attempt `/drivers/me/return-inspection` while balance outstanding | Rejected 400 `balance must be settled` |
| Final settlement | Accountant API | Pay remaining balance `PAY-000227` ₹2,124 | Booking paid **₹2,624**, balance **₹0** |
| Return QR | Owner API | Verify return token | Return QR verified |
| Driver return | Driver API | Submit return inspection (checklist, odometer 1450, fuel 75) | Return inspection `6b22209a8977d1e1dc9f9127`, status submitted; booking `returnHandover.status = submitted` |
| Early completion gate | Owner API | Attempt transition to `Completed` before return approval | Rejected 400 |
| Invoice | Accountant API + UI | `/invoices/from-booking/:bookingId`; verify payments/invoices pages show PAY-000227 / invoice | Invoice **`HSR-INV-bcbe32-000080`**, total **₹2,624**, status **Paid**, damage line present |
| Return approval / completion | Booking Agent API | Approve return inspection | Inspection approved; booking auto-transitions → **Completed**; `completedAt` set; vehicle km **1450**, vehicle **Available**, driver **Available** |
| Credit note | Accountant API | Issue ₹100 credit note on invoice | **`CN-000002`**, amount ₹100; appears in `/credit-notes` |
| Evidence chain | Owner API | `/bookings/:id/evidence-chain` | **7 entries, valid true**, types include `kyc`, `pickup`, `return` |
| Customer final | Customer UI | `/customer/bookings` and `/customer/invoices` | Booking `BK-001096` and invoice `HSR-INV-bcbe32-000080` visible |
| Finance refund test | Owner + Accountant API | New API booking + ₹500 Razorpay payment; refund ₹150 requested by Owner; Owner self-approval **403**; Accountant approves & executes; replay execute; payment refundedAmount; reconciliation/runs/reconcile/accounting export/GST/credit-notes; Fleet `/payments` 403; Accountant `/vehicles` 403; cancel booking | Refund Completed with **`rfnd_sim_bed9de75a89cd75964`**, replay idempotent; payment refunded ₹150; reconciliation/export endpoints 200; cancellation recorded; cleanup removes test booking |

---

## 4. Negative and gate coverage verified

- Owner/requester cannot self-approve:
  - own pickup inspection without owner override reason → **400**
  - own damage claim → **403**
  - own refund request → **403**
- Unauthorized KYC upload by Accountant → **403**
- KYC fields redacted for role without `kyc.view` (Accountant) while visible to Owner
- Driver cannot sign staff contract → **403**
- Invalid contract signature data → **400**
- Pickup QR:
  - return QR before pickup recorded → **400**
  - wrong pickup code → **400/404**
- Payment:
  - amount above balance → **400** “Amount exceeds balance”
  - overpayment after damage total change guarded by server calculation
  - return inspection blocked while balance outstanding → **400**
- Completion blocked before return approval → **400**
- Finance role fences: Fleet Manager `/payments` → **403**, Accountant `/vehicles` → **403**
- Deposit hold/release ledger round-trip persisted
- Evidence chain hash validity verified after KYC (including rejected attempt), pickup and return records
- Vehicle/driver released back to `Available` after completion; return odometer advanced to **1450**

---

## 5. New automated tests and final gates

New files:
- `e2e/core-lifecycle-e2e.spec.ts` (2 connected tests)
- Backend fixes:
  - `src/inspections/inspections.service.ts`
  - `src/bookings/schemas/booking.schema.ts`
- Cleanup script enhanced to remove test-linked inspections, e-sign envelopes, refunds, credit notes, deposit transactions and `E2E ` inspection templates, matching both ObjectId/string references.

Final full run:
- **96 spec files, 224 unique tests**
- **222 passed, 0 failed, 0 skipped, 2 flaky passed on retry**
- Duration **17.7 minutes**
- Core spec tests passed inside full run at 50.4s and 1.5s.

Backend unit:
- **90 suites / 423 tests passed** (`npm test -- --runInBand`)

### Flaky (passed on retry — not current app failures)

1. `api-api-key-rotation.spec.ts` — known old-key 401 on attempt 1, passed on retry; revocation correct afterward.
2. `ui-notification-preferences.spec.ts` — cached server API session returned 401 late in the long suite; retry re-authenticated and passed. Test-helper token-cache duration issue, not a notification-preference defect.

---

## 6. Honest scope notes

- Real Razorpay refund gateway is locally simulated via `RAZORPAY_REFUND_SIMULATE=1` (expected local/CI mode); no real money movement.
- Contract e-sign uses the local deterministic verification provider (development-only; production requires configured legal e-sign provider and refuses local signing in production).
- KYC file uploads went through the real private media route and MIME/file checks; no live OCR/KYC vendor verification or Aadhaar/PAN government API was called.
- Real email/SMS/WhatsApp/push delivery was not sent.
- Desktop Chrome only for this pass; `mobile-chrome` Playwright project not rerun.
- UI actions were used for lead create/assign/convert (except note/assignment via API + Sales visibility API), vehicle, driver, booking wizard, portal login/booking/invoice visibility, dispatch assignment, driver first-login/password-change/acceptance, accountant payments/invoices pages, owner approvals/roles page. Contract signing, KYC review, QR handover/inspection approval, damage claim, deposit/refund/reconciliation steps were exercised through role-authenticated API calls with full server gate assertions; visible pages were verified separately via route crawl and built-in browser.
- Cleanup dry-run after full run reports **0** customers/drivers/branches/vehicles/leads/test tenants/staff/roles/templates/bookings/payments/invoices/inspections/refunds/credit notes.
- Demo data after cleanup: **21 customers, 8 drivers, 4 branches, 34 seed vehicles, 24 leads, 1 tenant, 10 active canonical roles**.
- Final visible browser check: Owner `/admin/approvals` renders Approvals with inbox content; left there.
