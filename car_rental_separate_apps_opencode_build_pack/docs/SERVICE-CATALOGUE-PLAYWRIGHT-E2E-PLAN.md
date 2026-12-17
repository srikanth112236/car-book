# Service Catalogue (P0–P4) — Playwright E2E Test Plan & Demo

Status: 2026-12-17. Scope: verify the full Service Catalogue programme — P0 taxonomy, P1 offerings + Settings, P2 onboarding wiring, P3 strict bookability + pricing + rate-card targeting + booking wizard UI, P4 dedicated trip-detail flows + CaaS links — end to end against the live API (`:4100`) and built preview (`:5174`).

## 1. Test architecture & data strategy

- **Every spec provisions its own temporary tenant** through the platform SuperAdmin API (`POST /superadmin/tenants`, `PATCH /superadmin/tenants/:id/activate-subscription`), signs in as that tenant's owner, drives the UI/API, and deletes the tenant in `finally`. The seeded demo tenant data is never mutated by catalogue specs.
- **Real browser** (`desktop-chrome`, 1440×900, built preview on `:5174`) for UI flows; `APIRequestContext` for assertions and gated negative cases.
- **Cleanup:** tenant delete via `DELETE /superadmin/tenants/:id`. Post-run check: tenants list = `comp_demo_seed01`, `comp_srikanth_mtvfvgs8`, `platform_global`; demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles; service offerings stay 20 rows (10 per seeded workspace).
- **Artifacts:** master demo screenshots are written to `car-rental-frontend/test-results/demo-p0-p4/`.

### Commands

```powershell
# From car-rental-frontend (API on :4100 and preview on :5174 must be running)
npx playwright test e2e/service-catalogue-p0-p4.spec.ts --project=desktop-chrome --reporter=line

# Phase specs individually
npx playwright test e2e/service-catalogue.spec.ts --project=desktop-chrome --reporter=line            # P1
npx playwright test e2e/onboarding-offerings.spec.ts --project=desktop-chrome --reporter=line       # P2
npx playwright test e2e/catalog-booking-guard.spec.ts --project=desktop-chrome --reporter=line      # P3
npx playwright test e2e/dedicated-flows-p4.spec.ts --project=desktop-chrome --reporter=line         # P4

# Whole catalogue suite
npx playwright test e2e/service-catalogue.spec.ts e2e/onboarding-offerings.spec.ts e2e/catalog-booking-guard.spec.ts e2e/dedicated-flows-p4.spec.ts e2e/service-catalogue-p0-p4.spec.ts --project=desktop-chrome --reporter=line
```

## 2. Phase-to-spec coverage map

| Phase | What it proves | Existing automated spec | Master demo coverage |
|---|---|---|---|
| **P0** | Canonical taxonomy, legacy label normalisation, asset classes × models registry | unit: `catalog/taxonomy.spec.ts`, frontend `catalog/taxonomy.test.ts`, `taxonomy` E2E implicit in all flows | Step 3 service cards, inline chips, review matrix |
| **P1** | `serviceofferings` CRUD, Settings → Services & pricing, validation, migration, "not bookable" rule | `e2e/service-catalogue.spec.ts`, backend `catalog/service-offerings.service.spec.ts` | Toggle services on/off, save, reload, packages badge |
| **P2** | Onboarding steps 2–5 wired to catalogue, structured offerings persisted, starter packages per model × vehicle class, class-specific quick-add specs | `e2e/onboarding-offerings.spec.ts`, `onboarding.service.spec.ts`, `offering-plan.test.ts` | Full wizard run for a fresh tenant with 6 services + car/bus classes + dynamic specs + per-service defaults |
| **P3** | Strict bookability (package/quote/booking/public availability), unified pricing resolver, rate-card targeting, wizard/quote/package filtering, dynamic trip fields | `e2e/catalog-booking-guard.spec.ts`, backend `bookability.spec.ts`, `catalog-gating.spec.ts`, rate-card targeting specs | Disable model → existing package shows "Not bookable"; booking wizard shows rental model / trip type selectors + dynamic fields; API rejects disabled service |
| **P4** | Dedicated trip details (event, tour, corporate, staff route), recurring template passthrough, CaaS links for monthly subscription | `e2e/dedicated-flows-p4.spec.ts`, backend `trip-details.spec.ts`, `useBookingWizard.test.ts` | Onboarding monthly card CaaS hint; booking wizard CaaS banner + link; corporate PO/cost-centre & wedding venue/guest fields; recurring series API assertion |

## 3. Master demo flow (`e2e/service-catalogue-p0-p4.spec.ts`)

One continuous browser story with screenshots so every phase can be seen in action.

| # | Step | Phase | Checkpoints | Screenshot |
|---|---|---|---|---|
| 1 | Platform provisions + activates a temporary workspace; owner logs in | setup | Lands on `/admin/get-started` | — |
| 2 | Step 1 — business + hub | P2 | Valid company/city/branch | `01-onboarding-business.png` |
| 3 | Step 2 — fleet: Cars (default) + Buses & Coaches; quick-add `TS09P0CAR1`; open **Class-specific specs** and set chassis no + luggage | P2 | `attrSchema` driven fields persisted to `attrs` | `02-onboarding-fleet-specs.png` |
| 4 | Step 3 — select Self-drive, Airport transfers, Wedding & events, Bus & staff transport, Monthly subscription, Corporate & employee transport; wedding off car→bus + add Tour package trip; monthly panel shows CaaS hint | P0–P2, P4 | Inline vehicle/trip chips; advisory/validation; CaaS link "Set up subscription plans" | `03-onboarding-services.png` |
| 5 | Step 4 — starter packages grouped per model × class, edit base price | P2 | First plan `Sedan 8H / 80KM`; `Bus Staff Route`; `Sedan Monthly Subscription`; `Bus Wedding & Events` | `04-onboarding-packages.png` |
| 6 | Step 5 — global timing/deposit + Advanced per-service defaults (airportTransfer included km 45, deposit 1500) | P2 | Per-service values saved | — |
| 7 | Step 6 skip team → Step 7 review matrix | P2, P4 | Review shows "Rental models & services" and CaaS monthly note | `05-onboarding-review.png` |
| 8 | Finish setup → 10s setup splash → skip after 2s → dashboard | P2 | Splash visible and skippable | `06-setup-splash.png` |
| 9 | API: token login, branches, companyId; create a self-drive package `Self-drive Sedan Daily` | P3 | Package stored with `rentalModel: selfDrive` | — |
| 10 | Settings → **Services & pricing**: starts at 7 of 10 (6 onboarded + chauffeur demo?) *6/10 before enabling chauffeur*; enable Chauffeur-driven; disable Self-drive rentals; Save | P1 | Toast "Services & pricing saved"; badge count updates | `07-settings-services.png` |
| 11 | Packages & plans page | P1, P3 | `Self-drive Sedan Daily` remains visible with **Not bookable** badge and actionable reason | `08-packages-not-bookable.png` |
| 12 | Settings → re-enable Self-drive rentals, save; API creates customer + self-drive quote | P1, P3 | Existing packages untouched; new quotes allowed again | — |
| 13 | Booking wizard (`/admin/bookings/new` → pick the created customer → Continue to Trip step) → choose Corporate → PO number/cost centre fields; choose Monthly subscription → CaaS banner + link; choose Wedding & events → venue/guest count | P3, P4 | Dynamic fields per trip type; CaaS link visible | `09-booking-wizard-caas.png`, `10-booking-wizard-dynamic-fields.png` |
| 14 | API: staff-route recurring series template; quote for never-enabled service rejected | P3, P4 | Series stores `rentalModel`/`tripType`/`routeName`; 400 message names disabled service + Settings pointer | — |
| 15 | Cleanup: delete temporary tenant | — | Only 3 expected tenants remain | — |

## 4. Scenario matrix (explicit checks)

### P0 — Taxonomy
- TC-P0-01 Registry codes unique and non-empty across asset classes, rental models, booking modes, trip types, booking tokens (unit).
- TC-P0-02 Legacy labels normalise (`Local Rental (Hourly)`, `Outstation One Way`, `Airport Transfer`, `Wedding & Events`, `Self-drive`, `With chauffeur`, …) and wire labels stay unchanged (unit, backend + frontend).
- TC-P0-03 Every UI list (wizard Step 3 chips, review matrix, Settings page, package form) is driven by the shared registry; no duplicated trip-type arrays remain in feature code.

### P1 — Offerings + Settings
- TC-P1-01 `GET /service-offerings` derives 10 built-ins from legacy settings or returns persisted rows; `enabled` summary correct.
- TC-P1-02 Settings page shows all 10 services; toggling + saving persists; reload keeps state; toast confirms.
- TC-P1-03 Validation rejects unknown model/asset/trip, invalid defaults, zero enabled services, enabled service with empty vehicles or trips (unit + API via P3 spec).
- TC-P1-04 Migration script dry-run/apply creates missing rows only, idempotent (applied locally: 20 rows, old settings untouched).

### P2 — Onboarding
- TC-P2-01 Wizard hydrates draft; structured `offerings` payload stored as 10 rows on completion; legacy payloads without `offerings` still derive defaults.
- TC-P2-02 Step 2 renders optional class-specific fields from `/asset-classes` `attrSchema`; values stored in vehicle `attrs`.
- TC-P2-03 Step 3 inline vehicle/trip chips, "Show all trip types", advisory-only matrix warning; enabling a fleet type extends recommended services.
- TC-P2-04 Step 4 auto-suggested packages grouped per model × vehicle class, first package `Sedan 8H / 80KM`, model/trip selectors; package `rentalModel` persisted.
- TC-P2-05 Step 5 "Advanced: per service defaults" persisted on offerings; Step 7 review matrix shows vehicles + trips per enabled service.
- TC-P2-06 Package quick-create/update respects bookability; existing packages untouched.

### P3 — Booking & pricing
- TC-P3-01 Strict gate on packages/quotes/bookings: disabled model, wrong trip type, wrong asset class, unknown model → 400 with actionable `Settings → Services & pricing` message.
- TC-P3-02 Legacy callers without model/inferable trip keep working; unambiguous tokens (`self-drive`, `chauffeur`) map to models.
- TC-P3-03 Unified pricing resolver: package path markup (base + extra km + extra hours + driver days), coupon discount re-price, rate-card path passes resolved model/trip and preserves usage terms (unit).
- TC-P3-04 Rate-card rules target `rentalModel`/`tripType`; most specific rule wins; generic fallback; incompatible-only card rejected; `findFor` prefers targeted cards.
- TC-P3-05 Disabling a service blocks new quotes/bookings; existing package remains visible (Packages page "Not bookable" badge + reason); public availability excludes it.
- TC-P3-06 Booking wizard Rental model / Trip type selectors list only enabled offerings, filter packages, clear stale selection; Quote creation page same filtering.
- TC-P3-07 Dynamic trip fields per trip type captured in trip payload (flight, return, event venue/guests, tour itinerary, corporate PO/cost centre, staff route/shift).

### P4 — Dedicated flows
- TC-P4-01 Trip-detail sanitiser bounds/truncates fields, drops invalid/empty values, merges with core trip fields (unit).
- TC-P4-02 Packages + quotes for wedding, tour, corporate, staff-route, monthly subscription succeed under strict catalogue; mismatched asset class rejected.
- TC-P4-03 Dedicated trip fields returned/persisted on quotes/bookings (`eventVenue`, `guestCount`, `itinerary`, `poNumber`, `costCentre`, `routeName`).
- TC-P4-04 Staff-route recurring series template keeps `rentalModel`, `tripType` and `trip.routeName`; generated bookings go through the same strict gate.
- TC-P4-05 Monthly subscription surfaces CaaS links in onboarding Step 3/Step 7 and booking wizard banner/link to `/admin/subscriptions/plans`.

## 5. Selectors & IDs cheat-sheet

- Onboarding: `#ob-company #ob-email #ob-city #ob-branch-name #ob-branch-code`, `#veh-reg-0 #veh-model-0 #veh-price-0 #veh-0-attr-chassisNo`, service cards by accessible name (`/Self-drive rentals/`, `/Airport transfers/`, `/Wedding & events/`, `/Bus & staff transport/`, `/Monthly subscription/`, `/Corporate & employee transport/`), panels `[data-testid="offering-config-<model>"]`, packages `#pkg-name-0`, groups `[data-testid="pkg-group-<model>"]`, `#ob-min-hours`, `[data-testid="ob-offering-defaults-airportTransfer"]`, `#ob-off-airportTransfer-included-km/#ob-off-airportTransfer-deposit`.
- Settings: route `/admin/settings/services`, panel `[data-testid="offering-<model>"]`, switch accessible name `Enable <Service label>`, buttons `Save changes` / `Reset changes`, badge text `N of 10 services enabled`.
- Packages page: route `/admin/packages`, badge text `Not bookable`, reason text, `#pkg-model-0` etc.
- Booking wizard: route `/admin/bookings/new?quoteId=<id>`, `#bw-rental-model #bw-trip-type #bw-class #bw-pickup #bw-drop #bw-venue #bw-guests #bw-itinerary #bw-po #bw-cc #bw-route-name #bw-flight #bw-return`.

## 6. Pass criteria & post-run checklist

1. Master spec and all four phase specs pass on `desktop-chrome`; no unhandled console errors blocking steps.
2. Negative API assertions return HTTP 400 with messages naming the disabled/mismatched service and pointing to Settings → Services & pricing.
3. Only the three expected tenants exist; demo baseline counts unchanged; `serviceofferings` = 20 rows for the two seeded workspaces; no leftover E2E users/bookings/vehicles from the run.
4. Working tree contains only intended doc/spec changes; feature builds remain clean (`npm run build` backend and frontend).

## 7. Known gaps / future coverage

- ~~Admin `PackageForm` still infers `rentalModel`/`assetClass` from trip type (no dedicated selectors yet) — cover once added.~~ Resolved in Phase 7 (`e2e/catalogue-admin-ui.spec.ts`).
- ~~Rate-card rule editor UI does not expose `rentalModel`/`tripType` targeting yet; targeting is API + unit tested.~~ Resolved in Phase 7 (rule targeting selects + dry-run preview).
- ~~Staff-route recurring series has API coverage only (no dedicated series form in UI yet).~~ Resolved in Phase 10 (`/admin/staff-routes` staff route roster + E2E).
- Mobile/PWA viewport runs for the master flow are not included; phase unit/mobile suites are unchanged.

## 8. Phase 5 — live-demo blocker specs (added 2026-12-17)

| Spec | Covers | Key assertions / selectors |
|---|---|---|
| `e2e/onboarding-compliance.spec.ts` | Onboarding quick-add papers (UI), checklist flag, half-filled-row validation, Step 7 missing-papers warning, API compliance block message/code, booking wizard inline CTA, `?tab=compliance` deep link, adding papers in the Legal status panel, booking then succeeds | `[data-testid="veh-papers-0"]`, `#veh-0-rc-number`, `#veh-0-rc-expiry`, `#veh-0-ins-number`, `#veh-0-ins-expiry`, `#veh-0-puc-number`, `#veh-0-puc-expiry`; `POST /bookings` returns 403 `code: COMPLIANCE_BLOCKED`; `[data-testid="compliance-block-alert"]` + link `Add vehicle papers →` → `/admin/vehicles/:id?tab=compliance`; `role=tab` `Legal status` `aria-selected=true`; panel “Save document”; onboarding flag flips to `papersIncomplete: false` |
| `e2e/customer-contract.spec.ts` | Customer invite link carries `&company=<slug>`, accept-invite → workspace login, real contract cards (vehicle, plate, derived + explicit end dates, total), preview modal, formal PDF document, staff `/contracts` projection | No `Mercedes-Benz E-Class`, `EX-908-NY`, `Downtown Terminal`, `₹24,500`, fixed Sep dates; `#digital-agreement-paper-container`; dates rendered with the browser's `toLocaleString()`; each card shows its own plate (`TS09CONTR1` vs `TS09CONTR2`); derived end = `scheduledAt + 8h`, explicit end = `trip.returnAt` |
| `e2e/customer-portal-login.spec.ts` | Wrong password reveals nothing; shared email across two tenants → workspace picker (`AMBIGUOUS_WORKSPACE`) → picking Beta signs into Beta's workspace; `/customer/login?company=<slug>` signs in directly to Alpha; single-tenant customer skips the picker | `[data-testid="portal-workspace-picker"]` (2 workspace buttons + “use a different email”), `[data-testid="portal-workspace-hint"]`, `wh-customer-identity.companyId` matches the picked workspace; every temp tenant deleted in `finally` |

Post-run checklist (Phase 5): only the 3 baseline tenants exist; demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages; `serviceofferings` = 20 rows; screenshots under `test-results/demo-phase5/`.

- **Resolved in Phase 11 (mobile/PWA hardening):** the customer booking portal spec and mobile/PWA hardening are covered by `e2e/customer-booking.spec.ts` (self-provisioning temp tenant, no demo leftovers) and `e2e/mobile-pwa-hardening.spec.ts` (versioned SW cache, install/offline/update affordances, mobile admin navigation).

## 9. Phase 6 — customer lifecycle spec (added 2026-12-17)

| Spec | Covers | Key assertions / selectors |
|---|---|---|
| `e2e/customer-lifecycle-e2e.spec.ts` (test 1) | Admin customer detail → **Portal access** tab: status badge, `Reset temporary password` (one-time password shown), `Resend invite` (link carries `&company=<slug>`); `POST /users` duplicate portal email returns helpful 409; customer portal temp-password login → forced `#new-password` / `#confirm-password` change → sign in; customer e-sign on `/customer/esign/:bookingId` by drawing on the canvas → PDF modal; staff contract store `partially_signed` → staff signs → still `partially_signed` for chauffeur → assign driver → driver signs (`POST /bookings/:id/contract/sign`) → `fully_signed`; self-drive variant signs with customer + staff only and rejects driver signatures; KYC submit + independent staff approve; dispatch board visibility (`/admin/dispatch` search); driver accept/arrive; QR pickup; pickup inspection submit/approve → `Ride Started` → `Ride In Progress`; partial `POST /payments` (UPI) → invoice `Partially Paid` + admin `/admin/invoices` + `/admin/payments` + portal `/customer/invoices` (tax invoice + payment receipt modal) + `/customer/payments`; return blocked until balance settled; final payment → invoice `Paid`; return QR + return inspection approve → `Completed`; admin visibility on `/admin/bookings`, `/admin/bookings/:id`, `/admin/calendar` (booking chip), `/admin/contracts` (search + row `Fully signed` + `Signatures` detail), `/admin/invoices`, `/admin/payments`; customer `/customer/bookings`, `/customer/bookings/:id`, `/customer/invoices`, `/customer/contracts` vault | `[data-testid="customer-portal-access"]`, `[data-testid="portal-access-status"]`, `[data-testid="portal-reset-password"]`, `[data-testid="portal-temp-password"]`, `[data-testid="portal-resend-invite"]`, `[data-testid="portal-invite-url"]`; `#new-password`, `#confirm-password`; e-sign canvas + `#digital-agreement-paper-container`; contract stages via `GET /contracts?search=`; `#receipt-print`; `Cleanup: delete temp tenant in finally + verify absent from GET /superadmin/tenants` (report in `test-results/customer-lifecycle/cleanup-*.json`) |
| `e2e/customer-lifecycle-e2e.spec.ts` (test 2) | Razorpay test-mode (`gold_multi` plan so `onlinePayments` is enabled): `POST /payments/razorpay/order` for a partial amount → bad signature rejected → valid signature via `POST /payments/razorpay/verify` records one `Online gateway` payment and invoice `Partially Paid`; second order for the balance → `payment.captured` webhook with invalid signature rejected → valid signed webhook records the payment once → exact replay is a no-op (still 2 payments, paid sum = invoice total); `GET /payments/reconciliation` and `/payments/reconciliation/runs` include the settled totals with no exception for the booking. Skips cleanly if Razorpay keys/gateway are unavailable | HMAC-SHA256 signatures via backend `.env` values (`RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`); `POST /payments/razorpay/webhook` with `x-razorpay-signature`; `GET /payments?bookingId=`; `cleanup-razorpay-payments.json` |

Screenshots for the phase are under `test-results/customer-lifecycle/` (01–13). Post-run checklist: 3 baseline tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, and no `comp_p6-*` tenants remain.

## 10. Phase 7 — catalogue admin UI spec (added 2026-12-17)

| Spec | Covers | Key assertions / selectors |
|---|---|---|
| `e2e/catalogue-admin-ui.spec.ts` | Temp tenant (`starter_single`, self-provisioned onboarding with `selfDrive` + `wedding` + `airportTransfer` enabled and one compliant car) plus a legacy package created through the API with no stored rental model. Packages page: legacy card initially shows `No rental model` / `Car` / `All trip types`; **New plan** drawer selects **Wedding & events** + **Wedding & Events** via explicit catalogue selects, saves, and the card shows the model/asset/trip badges; API confirms canonical `rentalModel: 'wedding'`, `assetClass: 'car'`, wire label `tripType: 'Wedding & Events'`; switching model narrows trip options and resets an invalid trip type; editing the legacy plan shows the **Legacy prefill — review** warning and saving stores `selfDrive`/`car`; disabling `wedding` in the catalogue makes the card **Not bookable** with reason and blocks saving with the inline catalogue error; re-enabling removes the badge. Rate cards page: **New rate card** with a rule targeted at `Wedding & events` / `Wedding & Events` (narrowed trip options) and a generic `km` rule, live readable summaries, **Preview matches** dry run lists 2 matching packages + 1 wedding booking with per-rule scope labels, save persists `rentalModel`/`tripType` only on the targeted rule, saved card renders scope badges, and real quotes prove pricing picks the targeted `day` rule for the wedding request while a self-drive request falls back to the generic `km` rule | `#pk-model #pk-class #pk-trip #pk-name #pk-base #pk-hours #pk-km #pk-xkm #pk-xhr #pk-driver-day`; `[data-testid="pkg-catalogue-warnings"]` (`Legacy prefill — review`), `[data-testid="pkg-catalogue-error"]`, `pkg-model-badge`, `pkg-asset-badge`, `pkg-trip-badge`, `pkg-not-bookable-badge`; `#rc-name`, `#rc-asset-class`, `#rc-rule-{i}-unit/base/min/model/trip`, `rate-rule-summary-{i}`, `rate-preview-btn`, `rate-rule-preview`, `rate-preview-package`, `rate-preview-booking`, `rate-rule-scope`; `POST /rate-cards/preview`; temp tenant deleted in `finally` + verified absent from `/superadmin/tenants` |

Screenshots and cleanup report for the phase are under `test-results/catalogue-admin-ui/` (01–06). Post-run checklist: only the 3 baseline tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, `comp_demo_seed01` audit chain valid, and no `comp_p7-*` tenants remain.

## 11. Phase 8 (P5) — tenant-defined services spec (added 2026-12-17)

| Spec | Covers | Key assertions / selectors |
|---|---|---|
| `e2e/catalogue-custom-services.spec.ts` | Temp tenant (`starter_single`, `selfDrive` enabled, one compliant car, one customer). Services & pricing: add custom trip type “Drone Show” then rename it inline to “Drone Showcase”; add custom service “Drone Light Shows” (mode Event, hint, vehicle Car, trip type “Drone Showcase”); verify API `custom: true`, generated `custom_drone-light-shows…` code, canonical custom trip code `custom_drone-show`, `tripTypeDetails` label; tick matrix cell custom service × Tempo and edit the card description; save bulk changes, verify API + reload persistence; delete guards for in-use trip type/service and unknown trip type. Packages: create “Drone Light Show Plan” via explicit custom model + custom trip select, verify card badges (model/asset/trip) and stored `tripType: 'Drone Showcase'`. APIs: create a booking with the custom combination → canonical `rentalModel`/`tripType` stored; create rate card rule targeted at custom service + custom trip type via UI selects with readable summary; dry-run preview lists 1 package + 1 booking with custom scope label; save card and verify stored canonical custom codes; create a quote on the custom combination and verify targeted rule pricing (`₹24,999` day, subtotal 24999) | `custom-trip-types`, `#new-trip-type-label`, `add-trip-type-btn`, `custom-trip-type-custom_drone-show`, `add-custom-service`, `#custom-service-label`, `#custom-service-hint`, `#custom-service-mode`, `add-custom-service-btn`, `asset-class-matrix`, `matrix-cell-<code>-tempo`, `#custom-hint-<code>`, `offering-<code>`; `#pk-model`, `#pk-trip`, `pkg-model-badge`, `pkg-trip-badge`, `pkg-asset-badge`; `#rc-rule-0-model`, `#rc-rule-0-trip`, `rate-rule-summary-0`, `rate-preview-btn`, `rate-rule-preview`, `rate-preview-package`, `rate-preview-booking`, `rate-rule-scope`; temp tenant deleted in `finally` + verified absent from `/superadmin/tenants` |

Screenshots and cleanup report for the phase are under `test-results/catalogue-custom-services/` (01–04). Post-run checklist: only the 3 baseline tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, `comp_demo_seed01` audit chain valid, and no `comp_p8-*` tenants remain.

## 12. Phase 9 — vertical modules spec (added 2026-12-17)

| Spec | Covers | Key assertions / selectors |
|---|---|---|
| `e2e/vertical-modules.spec.ts` | Temp tenant (`gold_multi`, corporate/wedding/tourPackage enabled, four compliant cars, one corporate customer, three packages). Booking wizard: select Tour packages → day-by-day **itinerary builder** add two days, fill title/details, remove day 2. Booking detail: structured tour itinerary days + location/description; wedding booking shows seeded 6-item **events checklist** with `0 of 6 done`, ticking `evt-1` persists `done` + `doneBy`/`doneAt`, adding “Confirm firework timing” updates progress to `1 of 7 done`; non-event booking rejects checklist GET (400). Corporate monthly billing: API summary shows 2 unbilled corporate bookings with consolidated total; `/admin/corporate-billing` month picker shows customer card/unbilled lines/booking numbers; **Generate monthly invoice** creates `CORP-YYYYMM-0001` with `invoiceKind: corporate_monthly`, `billingPeriod`, both `bookingIds`, 2 line items and matching total/balance; UI flips to **Fully invoiced** with invoice link; repeat generate returns 400 “already invoiced”; invoice detail shows corporate monthly description + both booking numbers | `itinerary-builder`, `itinerary-add-day`, `#bw-itinerary-day-{i}-title/description`, `Remove day 2`, `tour-itinerary-card`, `tour-itinerary-day-{n}`; `event-checklist-panel`, `event-checklist-progress`, `event-checklist-check-evt-1`, `#event-checklist-new`, `event-checklist-add`; `#corp-billing-period`, `corporate-customer-<customerId>`, `corporate-unbilled-total-<customerId>`, `generate-corporate-invoice-<customerId>`, `corporate-invoice-link-<invoiceId>`; temp tenant deleted in `finally` + verified absent from `/superadmin/tenants` |

Screenshots and cleanup report for the phase are under `test-results/vertical-modules/` (01–06). Post-run checklist: only the 3 baseline tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, `comp_demo_seed01` audit chain valid, and no `comp_p9-*` tenants remain.

## 13. Phase 10 — staff route roster spec (added 2026-12-17)

| Spec | Covers | Key assertions / selectors |
|---|---|---|
| `e2e/staff-route-roster.spec.ts` | Temp tenant (`gold_multi`, `busStaff` offering on `bus` with `staff-route`, compliant bus `TS09P10BUS1`, customer, `Staff Shift Bus Plan` package). `/admin/staff-routes`: form shows Bus & staff transport / Staff Route / Bus / coach; create weekly 3-occurrence “Morning Shift Staff Bus” with route name, pickup/drop, stops, 3-person manifest, package, customer, start date and Generate trips now → 3 trips generated. API roster verifies series metadata, weekly 7-day spacing, `passengers/manifestCount 3`, `stopsCount 2`, unassigned state and totals. Assign bus via `PATCH /bookings/:id/assign` → roster shows `TS09P10BUS1`, partially assigned, unassigned count 2. Edit modal renames series + route (API verified). Pause hides Generate + API generate returns 400 “Series is paused”; resume restores active + disabled Generate (all occurrences generated). Second route created with Generate trips now unchecked → empty state → **Generate trips** creates 2 trips. Booking-role roster read 200; temp tenant deleted in `finally` + verified absent | `staff-route-create-card`, `#staff-route-branch/service/trip-type/asset-class/name/route-name/pickup/drop/stops/manifest/package/customer/frequency/interval/count/start/generate-now`, `staff-route-create`; `staff-route-card-<id>`, `staff-route-trip-<id>`, `staff-route-generate-<id>`, `staff-route-edit-<id>`, `staff-route-toggle-<id>`, `staff-route-empty-<id>`; modal `Edit staff route`, `#staff-route-edit-name`, `#staff-route-edit-route-name`, `staff-route-edit-save`; `GET /recurring-bookings/roster`, `PATCH /recurring-bookings/:id` |

Screenshots and cleanup report for the phase are under `test-results/staff-route-roster/` (01–03). Post-run checklist: only the 3 baseline tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, `comp_demo_seed01` audit chain valid, and no `comp_p10-*` tenants remain.

## 14. Phase 11 — mobile/PWA hardening spec (added 2026-12-17)

| Spec | Covers | Key assertions / selectors |
|---|---|---|
| `e2e/customer-booking.spec.ts` (rewritten) | Temp tenant (`gold_multi`, self-drive enabled, compliant car, package, customer with portal password). Customer portal login → manifest link `/manifest-customer.webmanifest` + synthetic install prompt callback → `/customer/book` availability/package/vehicle → future date/time pickup/drop/consent → server-priced booking review screen → API verifies booking/customer/total → `/customer/bookings` My Trips renders | `#portal-email`, `#portal-password`, `Install app`, `#book-vehicle`, `#book-package`, `#book-date`, `#book-time`, `#book-pickup`, `#book-drop`, privacy checkbox, `Continue to secure checkout`, heading `Booking BK-…`, `/bookings?search=`; temp tenant delete + `test-results/mobile-pwa/customer-booking-cleanup.json` |
| `e2e/mobile-pwa-hardening.spec.ts` | PWA build artifacts + temp-workspace admin shell at 390×844: `/sw.js` versioned `wh-shell-<digits>` cache (not `wh-shell-v6`), `Promise.allSettled`, skip-wait/sync handlers, no API cache line; `/sw-assets.json` shell list; admin/customer/driver manifests standalone with icons; service worker ready/scope; admin install prompt; synthetic `wh:sw-update` toast → `Update now` → `WH_SKIP_WAITING`; mobile nav drawer → `/admin/bookings` no overflow; offline banner → cached shell reload still renders shell + banner → online clears banner | `const CACHE = 'wh-shell-…'`, `#root` offline shell, `admin-install-app`, `wh:sw-update`, `Update now`, `Open navigation`, `[aria-label="Mobile Navigation"]`, `admin-offline-badge`, `test-results/mobile-pwa/02-admin-mobile-offline.png`, `mobile-pwa-cleanup.json` |

Post-run checklist (Phase 11): only the 3 baseline tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, `comp_demo_seed01` audit chain valid, and no `comp_p11-*` tenants remain.
