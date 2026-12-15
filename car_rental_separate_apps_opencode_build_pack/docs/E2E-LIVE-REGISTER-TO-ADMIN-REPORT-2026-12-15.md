# Live Built-in Browser E2E — Register → Admin Operations (2026-12-15)

## Scope & Environment

- Performed visibly in the OpenCode built-in browser (1000×700 focused tab), not via hidden API shortcuts.
- Frontend: `http://localhost:5174`
- API: `http://localhost:4100/api/v1`
- Registration created a fresh tenant; admin operations were then exercised on the seeded Demo Admin workspace because the fresh tenant was blocked before operations.

## 1. Self-Registration → New Tenant Result

Registered a new account through `/register`:

- Name: `Live E2E Owner`
- Company: `Veda Live E2E Rentals 4137606`
- Email: `live.e2e.4137606@example.com`
- Phone: `9844137606`
- Password: `VedaLive#2026!`

Observed:

- Registration succeeded and redirected to `/login?registered=true&email=live.e2e.4137606%40example.com`.
- Signing in redirected to `/admin/saas-billing` showing **Default Starter / Pending Activation**, "Complete ₹11 token payment to start trial", `0` branches, `0` vehicles, and **Pay ₹0 & Subscribe Plan**.
- Navigating to `/admin/dashboard` and reloading caused `/auth/refresh` 200 followed by `/auth/me` **403**, then redirect to `/login` with **"Session expired"** and `wh-session-ended-at` set.
- **Result:** a freshly self-registered tenant cannot remain signed in or reach admin operations before trial activation/payment. No plan-payment completion was attempted because it enters an external payment flow.

## 2. Seeded Demo Admin — Live Operations

Signed in via UI as `demo@gmail.com` and performed the following from the browser.

### CRM Lead → Customer

- Created lead `Live Browser Lead 4137` / `9876504137` / `Bengaluru → Mysuru` / `2` passengers.
- **Defect found:** leaving optional **Passengers** blank caused the form to silently refuse submission with no visible error. Filling `2` succeeded.
- Lead created: **LD-000534**; list went from 390 → 391 results; toast `Lead created` and notification `New lead received: LD-000534`.
- Converted lead to customer: confirmation dialog accepted → redirect to `/admin/customers`, toast `Lead converted to customer`, customer **CU-000076** visible. `POST /leads/:id/convert` returned 201.

### Booking Wizard, Payment & Invoice

- Opened `/admin/bookings/new`, selected customer `Live Browser Lead 4137`, pickup `Bengaluru`, drop `Mysuru`, date/time `15/03/2027 10:00`, category `Sedan`, package `City Express (4 Hrs / 40 Km)`.
- Server quote **QT-000458**: base fare ₹1,800, total ₹2,124.
- Entered `Collect now: ₹500` via UPI and confirmed booking.
- Booking created: **BK-000852** (`6b214e38b4249b70029084be`), `POST /bookings` 201. Confirmation modal showed invoice preview, but the page toast also surfaced a raw database error: `A record with duplicate 'providerReference' (null) already exists.`
- **Defect found (payment recording fails):** both wizard collect (`POST /payments`) and the booking detail `Record` payment button returned **409** with `A record with duplicate 'providerReference' (null) already exists.` Booking pricing remained **Total ₹2,124 / Paid ₹0 / Balance ₹2,124**.
- Generated invoice from booking detail: **HSR-INV-bcbe32-000067**, status **Issued**, balance **₹2,124** (`POST /invoices/from-booking/:id` 201, toast `Invoice issued`).

### Vehicle / Driver Assignment

- Selected vehicle `TS09OFFJ3KZY` and driver `Relay Driver 025UW646 1`.
- `Check availability` returned conflict data; `Save assignment` opened **Schedule conflict** modal offering `Assign anyway` override. Canceled, so no double-booking override was saved.
- Tried `TS09-YM622`; availability showed `Vehicle Retired` and driver qualification warning (`not qualified for bus; HMV/transport licence required`). Assignment was not persisted.
- Note: seeded fleet/driver data is heavily test-polluted (names such as `Encryption enc-…`, `Relay Driver …`, deleted customers in pickers).

### Settings — Company

- Updated Company Profile address by appending ` · Live E2E`, clicked **Save Settings ✓**: `PATCH /settings` 200, toast `Settings saved`.
- Restored original address and saved again: `PATCH /settings` 200, toast `Settings saved`. Original value restored.

### Settings — Branches

- Created branch `Live E2E Hub 4137`, code `LVE`, phone `9876504137`, email `live.hub.4137@example.com`, address `Bengaluru Live Test Hub, MG Road`, invoice prefix `LVE-INV`.
- `POST /branches` 201; toast `Branch saved`; branch appears in list and hub selector; quota updated **4 / 10 → 5 / 10**; toast `Branch saved`.

### Fleet — Add Vehicle (FAILED)

- Opened Add a vehicle drawer, filled registration `KA01LIVE852`, make `Toyota`, model `Innova Crysta`, variant `2.4 VX`, year `2025`, color `Pearl White`, seats `7`, current KM `1250`, daily rate `4500`.
- Submitting produced `POST /vehicles` **400** with raw toast:
  `property status should not exist`
- No vehicle created; drawer stayed open.

### Fleet — Add Driver (FAILED)

- Filled Personal: `Live E2E Driver 4137`, phone `9876504138`, email `live.driver.4137@example.com`.
- Filled License: license number `KA0120200004137` (other fields left at defaults), skipped optional verification/payroll fields, clicked `Save New Driver →`.
- Submitting produced `POST /drivers` **400** with raw toast:
  `property maxDutyHours should not exist, Aadhaar must be 12 digits, Invalid IFSC code`
- No driver created; modal stayed open.

## Live Findings Summary

| ID | Severity | Finding |
| --- | --- | --- |
| F0 | Blocker (onboarding) | Self-registered tenant is left on pending SaaS billing, then `/auth/me` 403 expires the session on navigation/reload; cannot reach admin operations. |
| F2 | High (CRM form) | Lead form optional blank Passengers silently blocks submit because empty string coerces to 0 and fails min 1; no field error shown. |
| F3 | Critical (payments) | Recording a booking payment always fails with 409 `duplicate 'providerReference' (null)`; booking Paid stays ₹0 despite wizard showing collect-now. |
| F4 | Critical (fleet create) | Add Vehicle UI always fails with 400 `property status should not exist` because payload includes unsupported `status`. |
| F5 | Critical (driver create) | Add Driver UI fails with 400 `property maxDutyHours should not exist, Aadhaar must be 12 digits, Invalid IFSC code`; default/empty optional fields conflict with server validation. |

### Successful Operations

- New account registration + redirect to login.
- Demo Admin UI login.
- CRM lead create → convert to customer (`LD-000534` → `CU-000076`).
- Booking create (`BK-000852`) with server quote (`QT-000458`).
- Invoice generation (`HSR-INV-bcbe32-000067`).
- Branch create (`Live E2E Hub 4137`, quota 4→5 of 10).
- Company settings save + restore (`PATCH /settings` 200).

## Notes

- Working tree was not modified during live testing.
- Final visible browser page: `/admin/bookings/6b214e38b4249b70029084be` showing `BK-000852`, Paid ₹0/Balance ₹2,124, invoice `HSR-INV-bcbe32-000067`.
- Existing F1 customer portal sign-out bug from the earlier built-in browser report remains open and was outside this register→admin run.
