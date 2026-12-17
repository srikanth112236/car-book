# Service Catalogue (Vehicle Types × Rental Models) — Plan & P0 Design

Status date: 2026-12-16
Scope: make every vehicle type × rental model combination first-class across onboarding, settings, packages, pricing, bookings, portal and reports.

## Locked decisions

| # | Decision | Result |
|---|---|---|
| 1 | Scope order | Ship the **10 built-in rental models** first. Custom tenant-defined models arrive later; the architecture reserves string codes, registry lookup and tenant-scoped validation from P0 so no schema rewrite is needed. |
| 2 | Disabling a model | Blocks **new** quotes, packages and bookings only. Existing packages/bookings stay visible and operational; disabled packages are labelled "not bookable". |
| 3 | Asset-class × model matrix | **Strict** at quote/booking creation (hard reject with an actionable message). **Advisory** in onboarding (warn, do not block). |
| 4 | Monthly subscription | Keep the existing **CaaS module** as the implementation; the catalogue links to it and onboarding offers a shortcut to subscription plans. |
| 5 | Plan document | This file, `docs/SERVICE-CATALOGUE-PLAN.md`. |

## Goal and principles

Any tenant can offer any combination of vehicle type and rental model, and the app behaves correctly for each combination: onboarding, packages, pricing, booking, driver, inspection, portal, invoices and reports.

1. **One taxonomy, defined once.** Backend and frontend use the same canonical codes; the five-plus duplicated trip-type lists are retired.
2. **Three axes are separated** (they used to be one free-text field):
   - **Rental model** — what the business sells (`selfDrive`, `chauffeur`, `monthlySubscription`, `wedding` …).
   - **Booking mode** — how the trip operates (`self-drive`, `chauffeur`, `subscription`, `shuttle`, `event`, `tour`, `custom`).
   - **Trip type** — the shape of the trip (`local-hourly`, `outstation-oneway`, `airport-pickup`, `monthly`, `staff-route` …).
3. **Data-driven.** A tenant offering is configuration (enabled, asset classes, trip types, defaults). A new vehicle class or rental model is data, not code.
4. **Nothing breaks for existing tenants.** Legacy strings are mapped on read; every new field is optional with a default.
5. **Validated where it matters.** A booking or package cannot be created for a combination the tenant has disabled.

## Current gap (baseline before P0)

| Area | Today | Problem |
|---|---|---|
| Rental models | `CompanySettings.rentalModels: string[]` | Stored only; does not filter packages, booking modes, portal or pricing. |
| Trip types | Duplicated string lists in `PackageForm`, `OnboardingPage`, `useBookingWizard`, `CustomerSection`, `ExpressBookingModal`, `PortalQuotePage`, public lead form | Inconsistent sets, typo-prone, backend accepts any string. |
| Booking type | Free-form (`one-way`, `chauffeur`, `self-drive`, `relay-chauffeur`, `manual/custom` …) | Same concept has different values per screen. |
| Packages | `tripType?: string` free text; UI offers only 4–5 options | Corporate, wedding, tour, staff and monthly variants cannot be expressed. |
| Asset classes | Good metadata registry (10 classes) | Not connected to rental models; lists duplicated in onboarding/settings/TripSection. |
| Pricing | Packages + rate cards | No per-model rules, no single resolver. |
| CaaS | Separate subscriptions module | Not linked from onboarding or the catalogue. |

## Target architecture

```
Tenant
 └─ ServiceOfferings (per rental model)             ← P1
     ├─ enabled, branchIds[]
     ├─ assetClasses[]            which vehicles can serve it
     ├─ tripTypes[]               enabled trip shapes
     ├─ defaults { rateUnit, minUnits, deposit, driverIncluded, driverPerDay, nightCharge, gstRate }
     ├─ packageTemplates[]        starter packages per model × asset class
     ├─ pricingRules[]            rate cards tagged with rentalModel / tripType
     └─ customFieldsSchema        flight no, itinerary, route, venue, PO …

AssetClassRegistry (existing)
 ├─ code, label, attrSchema
 ├─ supportedModes[], defaultTripTypes[]
 └─ defaultRateUnits[]

Booking / Quote / Package
 ├─ rentalModel : string
 ├─ bookingMode : string
 ├─ tripType    : canonical code (+ legacy label kept for display)
 └─ offeringSnapshot { … }
```

## Canonical taxonomy (P0)

Single source of truth: `car-rental-backend/src/catalog/taxonomy.ts` and `car-rental-frontend/src/features/catalog/taxonomy.ts`.

### Asset classes (10)

`car, bike, threeWheeler, tempo, bus, truck, trailer, jcb, crane, equipment`

### Rental models (10 built-in)

| Code | Label | Default mode | Recommended asset classes | Default trip types |
|---|---|---|---|---|
| `selfDrive` | Self-drive rentals | `self-drive` | car, bike | local-hourly, local-package, one-way, daily, weekly |
| `chauffeur` | Chauffeur-driven | `chauffeur` | car, tempo | local-hourly, local-package, one-way, round-trip, daily, weekly, outstation-oneway, outstation-roundtrip, airport-transfer |
| `outstation` | Outstation trips | `chauffeur` | car, tempo, bus | outstation-oneway, outstation-roundtrip |
| `airportTransfer` | Airport transfers | `chauffeur` | car, tempo, bus | airport-pickup, airport-drop, airport-transfer |
| `monthlySubscription` | Monthly subscription | `subscription` | car, bike | monthly |
| `corporate` | Corporate & employee transport | `chauffeur` | car, tempo, bus | corporate-daily, employee-shuttle, monthly-billing, monthly |
| `wedding` | Wedding & events | `event` | car, tempo, bus | event |
| `tourPackage` | Tour packages | `tour` | car, tempo, bus | tour |
| `busStaff` | Bus & staff transport | `shuttle` | bus, tempo | staff-route, employee-shuttle, tour |
| `other` | Other services | `custom` | any | custom |

### Booking modes (7)

`self-drive, chauffeur, subscription, shuttle, event, tour, custom`

### Trip types (canonical codes and current wire labels)

| Canonical code | Display label | Legacy wire label still stored/compared today |
|---|---|---|
| `local-hourly` | Local Rental (Hourly) | `Local Rental (Hourly)` |
| `local-package` | Local Package | — |
| `one-way` | One Way | — |
| `round-trip` | Round Trip | — |
| `daily` | Daily Rental | — |
| `weekly` | Weekly Rental | — |
| `outstation-oneway` | Outstation One Way | `Outstation One Way` |
| `outstation-roundtrip` | Outstation Roundtrip | `Outstation Roundtrip` |
| `airport-pickup` | Airport Pickup | — |
| `airport-drop` | Airport Drop | — |
| `airport-transfer` | Airport Transfer | `Airport Transfer` |
| `monthly` | Monthly Subscription | `Monthly Subscription` |
| `corporate-daily` | Corporate Daily | — |
| `employee-shuttle` | Employee Shuttle | — |
| `monthly-billing` | Monthly Billing | — |
| `event` | Wedding & Events | — |
| `tour` | Tour Package | — |
| `staff-route` | Staff Route | — |
| `custom` | Custom | — |

**P0 rule:** storage and UI keep emitting the exact legacy wire labels, so behaviour is byte-for-byte unchanged. Normalizers (`normalizeTripType`, `normalizeRentalModel`, `normalizeAssetClass`, `normalizeBookingType`) are shipped and tested now; the migration to canonical codes happens with P1/P3 data migration.

### Normalization helpers

- `normalizeTripType(value)` → canonical `TripTypeCode | undefined` (accepts canonical codes, legacy wire labels and wizard booking tokens such as `hourly`, `local package`, `airport transfer`; bare `outstation` maps to `outstation-roundtrip` to match legacy lead behaviour).
- `normalizeRentalModel(value)` → rental model code (accepts codes and public lead labels such as `With chauffeur`, `Subscription`, `Wedding / event`).
- `normalizeAssetClass(value)` → asset class code (accepts codes and onboarding/public labels).
- `normalizeBookingMode(value)` → booking mode code.
- `normalizeBookingType(value)` → legacy wizard booking token.
- `bookingTypeForTripType(value, { fallbackLocal })` → reproduces the wizard/express mapping from lead `tripType` to `bookingType` in one place.
- `tripTypeLabel(code)` / `legacyTripTypeLabel(code)` → display label / exact wire label.

## Delivery phases

| Phase | Scope | Acceptance |
|---|---|---|
| **P0 – Taxonomy** | Canonical registries + legacy normalization in backend and frontend; replace duplicated lists; no behaviour change. | One source of truth; existing suites green; new taxonomy tests pass. |
| **P1 – Offerings + Settings** | `serviceofferings` collection, CRUD API, tenant defaults, Settings → "Services & pricing" page, migration script with dry-run. | Tenant can enable/disable/configure every model; existing data migrated; old data untouched. |
| **P2 – Onboarding** | Steps 2/3/4/5 wired to offerings; starter packages per model × asset class; review matrix. | New tenant gets a correct setup for any combination. |
| **P3 – Booking & pricing** | Single pricing resolver; `assertBookable` in every creation path (strict); rate-card model/trip targeting; dynamic trip fields; portal filtering. | Every enabled model bookable end to end; disabled combos rejected with clear message. |
| **P4 – Dedicated flows** | Tour itinerary, staff routes + recurring series, wedding event, corporate billing, CaaS link for monthly subscription. | The five partial models become first-class. |
| **P5 – Custom services** | Tenant-defined rental models/trip types, asset-class matrix editor. | "Anything" configurable without code. |

### P0 work breakdown (this change)

Backend:
- Add `src/catalog/taxonomy.ts` (constants + normalizers) and `taxonomy.spec.ts`.
- `onboarding.service.ts` and `settings.service.ts` import canonical lists instead of local copies.
- No schema, DTO or API behaviour changes.

Frontend:
- Add `src/features/catalog/taxonomy.ts` and `taxonomy.test.ts`.
- `onboarding/api.ts` re-exports options/labels from the registry.
- `PackageForm`, `OnboardingPage`, `PortalQuotePage`, `CustomerSection`, `TripSection`, `useBookingWizard`, `ExpressBookingModal` consume the registry.
- Public lead-form labels stay unchanged but are sourced from the registry aliases where applicable.

## Phase status

- **P0 – Taxonomy: completed 2026-12-16.**
  - Backend: `src/catalog/taxonomy.ts` + `taxonomy.spec.ts`; `onboarding.service.ts` and `settings.service.ts` now consume the registry (accepting legacy labels through the normalisers).
  - Frontend: `src/features/catalog/taxonomy.ts` + `taxonomy.test.ts`; `onboarding/api.ts`, `OnboardingPage`, `PackageForm`, `CustomerSection`, `TripSection`, `useBookingWizard`, `ExpressBookingModal` and `PortalQuotePage` consume the registry. The public marketing lead form (`features/public/components/LeadForm.tsx`) keeps its own public-facing service labels unchanged for P0.
  - Verification: backend `nest build` clean; backend unit **99 suites / 479 tests** (was 98 / 469); frontend `tsc --noEmit` clean; frontend unit **17 files / 62 tests** (was 16 / 55); eslint 0 errors on changed files.
  - Stored values, API contracts, pricing and UI copy are unchanged.

- **P1 – Offerings + Settings: completed 2026-12-17.**
  - Backend: `serviceofferings` collection (`companyId + rentalModel` unique), `CatalogModule`, `GET/PUT/PATCH /service-offerings`. Reads are open to signed-in tenant users; writes require `settings.manage`. Strict validation with actionable messages (unknown models/asset classes/trip types, invalid defaults, enabled service needs a vehicle type and trip type, at least one service stays enabled). Audit entries for bulk and single updates.
  - Defaults: `src/catalog/offering-defaults.ts` holds built-in per-model defaults. Tenants with no saved configuration derive from legacy `CompanySettings.rentalModels` / `enabledAssetClasses`; tenants with empty legacy settings stay unrestricted (all 10 enabled).
  - Migration: `scripts/migrate-service-offerings.js` (`npm run migrate:service-offerings`), dry-run by default, `--apply` writes only missing rows (`$setOnInsert`), idempotent. Applied locally: 20 rows across the 2 tenant workspaces; legacy settings untouched.
  - Frontend: Settings → **Services & pricing** (`/admin/settings/services`) with enable switches, vehicle-type and trip-type chips, per-service default pricing fields, CaaS link for monthly subscriptions, dirty tracking, reset/save. Sidebar entry under Settings and link from Company Settings.
  - Verification: backend build clean; backend unit **100 suites / 489 tests** (was 99 / 479); frontend `tsc --noEmit` clean; frontend unit **17 files / 62 tests**; eslint 0 errors on changed files; new E2E `e2e/service-catalogue.spec.ts` passed (8.1s); targeted regression `tenant-first-run.spec.ts` + `ui-admin.spec.ts`: 8 passed, 1 flaky (the flaky retry was a setup test whose `loginAs('platform')` cleanup request timed out; retry passed, no product failure).

- **P2 – Onboarding: completed 2026-12-17.**
  - Backend: `Package.rentalModel` added; `POST /onboarding/complete` accepts structured `offerings` (10 built-ins), derives them from legacy `rentalModels` + `enabledAssetClasses` when omitted, validates unknown/duplicate/all-disabled input before writing, persists all 10 offering rows through `ServiceOfferingsService`, stores quick-add vehicle `attrs`, stores package `rentalModel` and normalises package trip types to the legacy wire labels, and returns `summary.offerings`.
  - Frontend taxonomy: built-in offering defaults (`RATE_UNIT_OPTIONS`, `defaultOfferingDefaults`, `defaultOfferingAssetClasses`, `defaultOfferingTripTypes`, `defaultEnabledOfferingModels`); fixed the missing `Wedding & Events` trip-type alias. New pure module `features/onboarding/offering-plan.ts` (draft hydration, fleet sync, toggles, advisories, validation, serialisation, starter packages per rental model × serving vehicle class).
  - Wizard: Step 2 renders optional class-specific quick-add fields from `/asset-classes` `attrSchema` (saved to vehicle `attrs`); Step 3 shows inline vehicle + trip-type sub-options with advisory-only matrix warnings; Step 4 groups starter packages by rental model with model/trip selectors; Step 5 adds “Advanced: per service defaults”; Step 7 review shows the full service matrix. Enabling a new fleet type extends recommended services' vehicle lists; starter packages pick the primary trip type by the model's canonical order. Draft autosave persists the offering plan.
  - Verification: backend build clean; backend unit **100 suites / 492 tests**; frontend `tsc --noEmit` clean; frontend unit **18 files / 72 tests**; eslint 0 errors on changed files. E2E: new `e2e/onboarding-offerings.spec.ts` passed (18.2s); `e2e/service-catalogue.spec.ts` + `e2e/tenant-first-run.spec.ts` **3 passed** (36.1s). DB after runs: 3 expected tenants, 20 migrated offering rows, demo baseline unchanged, no leftover E2E users.

- **P3 – Booking & pricing: completed 2026-12-17.**
  - Strict bookability: `src/catalog/bookability.ts` + `ServiceOfferingsService.assertBookable` enforce the enabled asset-class × rental-model × trip-type matrix. Wired into package create/update, quote create and booking create (before template validation so catalogue errors win); quote conversion re-checks so disabling a model blocks new bookings only. Legacy callers that omit a model and an inferable trip type keep working.
  - Pricing: `BookingsService.resolveDocumentPricing` is now the single resolver used by quotes and bookings (and therefore express, portal, public and recurring flows): computes base once, resolves the server coupon, re-prices with the discount, and derives usage terms.
  - Rate cards: rules accept `rentalModel` / `tripType` targeting (normalised, unknown codes rejected). Rule selection prefers specific matching rules, then generic rules; `findFor` scores cards with matching targeted rules higher.
  - Schema/DTO: `Quote` and `Booking` store canonical `rentalModel` / `tripType`; `CreateQuoteDto`, `CreateBookingDto`, `CreatePackageDto` accept them. Public booking availability filters out packages that are no longer bookable while existing package rows stay untouched.
  - Frontend: `features/catalog/bookability.ts` mirrors the gate for UI filtering; booking wizard Step “Trip” adds Rental model and Trip type selectors from enabled offerings, filters packages to bookable plans matching the chosen service, and shows dynamic fields per trip type (event venue/guest count, tour itinerary, corporate PO/cost centre, staff route/shift) saved in the trip payload. Quote creation adds the same selectors and filtering. Packages page shows a “Not bookable” badge and reason for disabled or mismatched plans.
  - Follow-ups (documented, not in P3): admin `PackageForm` still relies on trip-type inference for `rentalModel`/`assetClass` (no dedicated selectors yet), and the rate-card rule editor UI does not expose the new targeting fields yet (API supports them).
  - Verification: backend build clean; backend unit **103 suites / 508 tests**; frontend `tsc --noEmit` clean; frontend unit **19 files / 76 tests**. E2E: new `e2e/catalog-booking-guard.spec.ts` passed (2.1s); regressions `e2e/api-branch-config-phase1.spec.ts` + `e2e/api-class-operations.spec.ts` **2 passed** (11.8s). E2E-created vehicles/bookings/inspections were removed and the demo baseline restored (21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 20 offering rows).

- **P4 – Dedicated flows: completed 2026-12-17 (first-class trip details + CaaS links).**
  - Dedicated trip details: `catalog/trip-details.ts` sanitises/bounds `eventVenue`, `guestCount`, `itinerary`, `poNumber`, `costCentre`, `routeName` and merges them into quote/booking `trip` payloads (existing trip fields untouched). Booking wizard already captures these fields per trip type and now has unit coverage for `buildTrip`.
  - Packages/quotes/recurring: wedding, tour, corporate, staff-route and monthly-subscription packages and quotes verified end-to-end under strict bookability; recurring booking series templates carry `rentalModel`, `tripType` and dedicated `trip` fields through to generated bookings.
  - CaaS link for monthly subscriptions: onboarding Step 3 model panel shows “Monthly subscriptions are fulfilled by CaaS plans — Set up subscription plans” (link to `/admin/subscriptions/plans`), the Step 7 review notes CaaS fulfilment, and the booking wizard shows a CaaS banner/link when a monthly subscription trip type is selected.
  - Out of scope / follow-ups: no monthly-subscription-specific autogenerated invoice schedule beyond existing CaaS module; recurring UI remains generic template based (no dedicated staff-route series form yet).
  - Verification: backend build clean; targeted backend units `trip-details` + P3 catalogue/bookability/rate-card specs **4 suites / 19 tests passed**; frontend build clean; frontend unit **20 files / 78 tests passed**; E2E `e2e/dedicated-flows-p4.spec.ts` + `e2e/onboarding-offerings.spec.ts` **2 passed** (13.8s); DB after runs: 3 expected tenants, 20 offering rows, demo baseline unchanged (21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles).

- **Phase 5 – Live-demo blockers (compliance onboarding, contract payloads, tenant-aware portal login): completed 2026-12-17.**
  - Compliance-safe onboarding + booking: `POST /onboarding/complete` accepts per-vehicle `compliance` (`rc` / `insurance` / `puc` number + future expiry) and persists it on the vehicle. `GET /onboarding/state` returns `checklist.papersIncomplete`, `checklist.vehiclesMissingPapers` and `counts.vehiclesMissingPapers` (honours legacy `documents` labels). Onboarding Step 2 quick-add has a collapsible “Vehicle papers — RC, Insurance, PUC (optional now)” block with inline validation (both number and expiry required once a row is started; expiry must be in the future); Step 7 Review warns how many vehicles are still missing papers. `FleetComplianceService.assertVehicleDispatchable` now throws `code: 'COMPLIANCE_BLOCKED'` with human document labels (`Registration certificate (rc)`, `Insurance (insurance)`, `Pollution certificate (puc)`), `missing`, `expired`, `vehicleId` and the action hint “Add or renew these papers under Fleet → vehicle → Legal status”. The booking wizard catches that error and shows a persistent inline alert (`data-testid="compliance-block-alert"`) with an **Add vehicle papers →** CTA deep-linking to `/admin/vehicles/:id?tab=compliance`; `VehicleDetailPage` honours `?tab=` so the Legal status panel opens directly, and after the papers are recorded via the panel (`POST /vehicles/:id/compliance`) the booking succeeds.
  - Contract payload correctness: new `bookings/contract-schedule.ts` (`deriveContractReturnAt`, `contractVehicleSummary`) feeds the customer portal snapshot (`/public/track` now joins the assigned vehicle and derives `returnAt = trip.returnAt ?? scheduledAt + estimatedHours`) and the staff `listContracts` / `getContractDetails` projections (vehicle, `pricingSnapshot`, `estimatedHours`, `returnAt`, `trip.pickup/drop`). `PortalContractsPage` and `CustomerESignPage` derive every value from the booking via `features/customer-portal/contract-view.ts`; the demo placeholders (`Mercedes-Benz E-Class`, `EX-908-NY`, `Downtown Terminal`, `₹24,500`, fixed Sep-2026 dates) are gone and missing data renders as “Not recorded” / “Not assigned” (or the PDF’s own neutral labels). Preview details and the formal PDF use the same booking, vehicle and derived dates.
  - Tenant-aware customer portal login: `POST /auth/login` accepts `companySlug` (workspace links `/customer/login?company=<slug>`) and resolves multi-tenant emails/phones only after the password proves a match; when one identity matches accounts in several tenants it returns `{ requiresWorkspaceSelection: true, code: 'AMBIGUOUS_WORKSPACE', workspaces, message }` (staff and customer alike) instead of failing with “Invalid credentials”. The customer portal store removed the `VITE_LEAD_COMPANY_ID` fallback, exposes the workspace picker (`data-testid="portal-workspace-picker"`) on `PortalLoginPage`, persists the chosen identity and clears identity on logout. Customer invite links (`POST /customers` → `portalInviteUrl`) now carry `&company=<tenant slug>`; `AcceptInvitePage` stores the workspace hint, links to `/customer/login?company=<slug>` and the login form shows it. `PortalBookPage` no longer falls back to a build-time demo tenant.
  - Verification: backend build clean; backend unit **105 suites / 526 tests passed** (new `bookings/contract-schedule.spec.ts` plus onboarding/compliance/auth spec additions); frontend `tsc --noEmit` clean and build clean; frontend unit **21 files / 83 tests passed** (new `customer-portal/contract-view.test.ts`); new E2E specs `e2e/onboarding-compliance.spec.ts`, `e2e/customer-contract.spec.ts`, `e2e/customer-portal-login.spec.ts` **3 passed**; regressions `tenant-first-run`, `customer-logout`, `api-auth`, `workspace-switch`, `service-catalogue-p0-p4`, `onboarding-offerings`, `api-contract-lifecycle`, `api-customer-success`, `roles-synced`, `core-lifecycle-e2e`, `ui-contract-lifecycle` passed (15 + 3 tests) after restoring the demo baseline (3 tenants, 20 offering rows, 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages).
  - Pre-existing failure observed during regressions (not caused by Phase 5): `e2e/customer-booking.spec.ts` — the demo tenant’s only compliant car-class asset at HSR Hub is `Reserved` and the legacy seeded cars have no `assetClass`/compliance, so `/public/booking/availability?assetClass=car` returns 0 vehicles. Resolved in Phase 11: the spec now self-provisions a temporary workspace, compliant car, package and portal customer, and deletes/verifies the tenant in `finally`.

- **Phase 6 – Customer lifecycle end-to-end: completed 2026-12-17.**
  - Portal access controls: customer creation already auto-provisions the `CUSTOMER` login + one-time invite; the admin customer page now has a **Portal access** tab/card (`CustomerPortalAccess.tsx`) backed by `GET /customers/:id/portal-access`, `POST /customers/:id/portal-access/resend-invite`, `POST /customers/:id/portal-access/reset-password`. The card shows the login status (`not_provisioned` / `invite_sent` / `temporary_password` / `active` / `inactive`), last sign-in, invite expiry, a copyable workspace-scoped invite link and a one-time temporary password. Resend provisions a missing login for legacy customers; reset stores a bcrypt hash, clears invite/lock state and increments `tokenVersion` to revoke existing sessions.
  - Helpful `POST /users` conflicts: duplicate email now returns 409 with `code: 'PORTAL_USER_EXISTS'` (customer portal login) or `'USER_EMAIL_EXISTS'` (staff) and a message that points to the customer's Portal access card or to reactivating/editing the existing user; payload includes `conflicts: { existingUserId, existingRole, inactive }`.
  - Payments & receipts verified end-to-end: partial payment via `POST /payments` (UPI) syncs the invoice to `Partially Paid` (paid/balance in admin list/detail and the customer portal invoice wallet), the payment appears in `GET /portal/receipts` and the portal receipt modal (downloadable), overpayment is rejected and an idempotent replay returns the original payment. Razorpay test-mode order → `verify` records an `Online gateway` payment once; a signed `payment.captured` webhook records the remaining balance once and a replay is a no-op; `GET /payments/reconciliation` and `/payments/reconciliation/runs` include the settled totals with no exceptions.
  - E-sign + lifecycle: chauffeur contracts require customer + staff + assigned-driver signatures (`POST /bookings/:id/contract/sign` now accepts the booking's own assigned driver as role `driver` and still rejects other drivers and self-drive driver signatures). The staff contract store reports `partially_signed` → `fully_signed` at the right moments and archives verify after every signature. KYC handover (customer submits → independent staff approves), driver assignment/accept/arrive, QR pickup, pickup inspection (staff submits → independent staff approves → `Ride Started`), the return gate (`balance must be settled`), return inspection → `Completed` and the settled `Paid` invoice are all covered. Self-drive contracts become `fully_signed` with customer + staff only and reject driver signatures.
  - Verification: backend build clean; backend unit **106 suites / 536 tests passed**; frontend `tsc --noEmit` and build clean; frontend unit **21 files / 83 tests passed**; new `e2e/customer-lifecycle-e2e.spec.ts` **2 passed** (31.4s; temp tenants deleted in `finally`, verified absent from `/superadmin/tenants`, cleanup reports under `test-results/customer-lifecycle/`); regressions `core-lifecycle-e2e`, `api-customer-success`, `ui-contract-lifecycle`, `api-contract-lifecycle`, `customer-portal-login`, `customer-contract` **7 passed** (1.4m). Demo-tenant rows created by the regression specs were swept; DB after runs: 3 tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages; demo audit hash chain verified.
  - Note: `e2e/customer-booking.spec.ts` was the known pre-existing failure at Phase 6; resolved in Phase 11 (self-provisioning temporary workspace with compliant car, package and portal customer; no demo dependency).

- **Phase 7 — Catalogue admin UI completion: completed 2026-12-17.**
  - Packages admin form: `PackageForm` now sends explicit `rentalModel`, `assetClass` and `tripType` selected from the tenant catalogue (`useServiceOfferings()`), with `#pk-model`, `#pk-class`, `#pk-trip` (canonical trip-type code saved as its legacy wire label, `''` = all trip types). Selecting a rental model narrows vehicle types and trip types, clears an incompatible trip type and keeps a valid vehicle type. Legacy packages without a saved model/class or with an unknown trip type are prefilled deterministically from enabled offerings (or the stored trip type) and show a visible amber **“Legacy prefill — review”** warning (`data-testid="pkg-catalogue-warnings"`); nothing is silently dropped. Submit re-validates the combination against the catalogue (`validatePackageCatalogue` -> inline `data-testid="pkg-catalogue-error"`), so disabled services, wrong trip types or wrong vehicle types cannot be saved. When no service is enabled the form explains how to fix it in Settings → Services & pricing and the save button is disabled. Pure helpers + unit tests live in `features/bookings/components/package-catalogue.ts` / `.test.ts`.
  - Packages list: each card shows rental model, vehicle type and trip type badges (`data-testid="pkg-model-badge"`, `pkg-asset-badge`, `pkg-trip-badge`) plus the existing **Not bookable** badge (`pkg-not-bookable-badge`) and reason when an active plan is disabled/mismatched.
  - Rate-card rule editor: every price line has optional **Rental model** (`#rc-rule-{i}-model`) and **Trip type** (`#rc-rule-{i}-trip`) selects driven by the taxonomy (trip options narrowed to the chosen model), sent only when set; a live human-readable summary (`rate-rule-summary-{i}`) reads e.g. “Applies to Wedding & events · Wedding & Events — ₹8,999 per day · min 1”. Saved cards display each rule’s scope badge (`data-testid="rate-rule-scope"`). Helpers + unit tests in `features/catalog/rate-rule.ts` / `.test.ts`.
  - Dry-run preview: new `POST /rate-cards/preview` (`quotes.view` permission) validates and normalises the supplied rules, then reports which active packages and recent bookings they would apply to (matching-target rule indexes), scoped by asset class and optional branch. The rate-card modal has a **Preview matches** button (`data-testid="rate-preview-btn"`) showing counts, matched package rows and matched bookings without saving anything. Backend unit tests `src/bookings/rate-card.preview.spec.ts`.
  - Verification: backend build clean; backend unit **107 suites / 541 tests passed** (was 106 / 536); frontend `tsc --noEmit` and build clean; frontend unit **23 files / 98 tests passed** (was 21 / 83); new E2E `e2e/catalogue-admin-ui.spec.ts` **2 passed** (36.3s; desktop + mobile) covering non-default-model package creation, service narrowing, legacy prefill warning, not-bookable badge + validation error, rate-rule targeting, dry-run preview, saved rule scopes and quote pricing from targeted vs generic rules; temp tenant deleted in `finally` and verified absent from `/superadmin/tenants` (cleanup report + screenshots 01–06 under `test-results/catalogue-admin-ui/`). Regressions (desktop): `api-branch-config-phase1`, `api-catalogue`, `api-contract-lifecycle`, `api-fleet-booking-phase3`, `catalog-booking-guard`, `customer-lifecycle-e2e`, `onboarding-offerings`, `service-catalogue-p0-p4`, `ui-admin`, `ui-contract-lifecycle` **19 passed** (1.9m). Demo-tenant rows created by these specs during the run were swept; after cleanup: 3 tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, and `comp_demo_seed01` audit hash chain valid (32,440 entries).

- **Phase 8 (P5) — Tenant-defined rental models, trip types and packages: completed 2026-12-17.**
  - Backend data + API: new `catalogtriptypes` collection (per-tenant custom trip types, unique `companyId + code`, generated readable codes such as `custom_drone-show`); custom services are stored in `serviceofferings` with `custom: true`, editable `label` / `hint` / `mode`, validated `assetClasses` + `tripTypes` and defaults derived from the generic service. `GET /service-offerings` now returns the full `tripTypes` catalogue (built-ins + tenant-defined) alongside each offering's `custom` flag and `tripTypeDetails` labels; `summary` shape is unchanged. New endpoints: `POST /service-offerings/custom`, `DELETE /service-offerings/custom/:code`, `POST /service-offerings/trip-types`, `PATCH /service-offerings/trip-types/:code`, `DELETE /service-offerings/trip-types/:code`; existing `PUT /service-offerings` and `PATCH /service-offerings/:rentalModel` also patch custom services. Validation rejects reserved built-in names/labels, duplicate custom names/labels, unknown vehicle types/trip types, default/disabled rules, and deletes when a service is used by packages or a trip type is used by services/packages. Every create/update/delete writes an audit entry.
  - Tenant catalogue resolution: `catalog/tenant-catalog.ts` (backend) and `features/catalog/tenant-catalog.ts` (frontend) resolve custom model codes/labels and custom trip-type codes/labels alongside the built-ins. `bookability.ts` (backend strict gate + frontend mirror) resolves custom offerings/trip types and produces readable custom labels in errors, so packages, quotes, bookings, public availability and the booking wizard work for tenant-defined services without schema changes. `RateCardService` now reads the tenant catalogue to validate/normalise custom rule targets (`rentalModel` / `tripType`), match custom packages/bookings in the dry-run preview, and price custom-targeted rules in quotes. Existing built-in taxonomy and stored values are untouched; no migration is needed.
  - Admin UI: Settings → Services & pricing (`/admin/settings/services`) now has **Custom trip types** (add, inline rename, remove with guard messaging), **Add a custom service** (name, description, booking mode, vehicle-type and trip-type pickers including custom trip types), and the **Service × vehicle type matrix editor** (rows = all services incl. custom, columns = all 10 vehicle types, tick cells in the draft and save). Custom services get editable name/description/mode controls plus “Remove custom service” on their card. Packages (`PackageForm` / `PackagesPage`) list custom services and trip labels/badges; rate-card rule targeting lists custom services/trip types with readable summaries and preview scope; quote/booking selectors resolve custom labels; custom trip types save their display label on package wire fields and canonical codes on quotes/bookings/rate rules.
  - Verification: backend `tsc` + build clean; backend unit **109 suites / 554 tests passed** (was 107 / 541; new `catalog/tenant-catalog.spec.ts`, `bookings/rate-card.custom.spec.ts` plus service/bookability additions); frontend `tsc --noEmit` + build clean; frontend unit **24 files / 105 tests passed** (was 23 / 98; new `tenant-catalog.test.ts` + custom cases in bookability/package/rate-rule tests). New E2E `e2e/catalogue-custom-services.spec.ts` **2 passed** (28.0s; desktop + mobile) covering custom trip type add + rename, custom service creation with custom trip type, matrix edit + metadata save + reload persistence, delete guards, package creation with custom model/trip badges, booking + quote API resolution to canonical custom codes, rate-rule targeting + dry-run preview (1 package + 1 booking) + stored rule codes + targeted quote subtotal; temp tenant deleted in `finally` and verified absent from `/superadmin/tenants` (screenshots 01–04 + `cleanup.json` under `test-results/catalogue-custom-services/`). Regressions (desktop): `api-branch-config-phase1`, `api-catalogue`, `api-fleet-booking-phase3`, `catalog-booking-guard`, `catalogue-admin-ui`, `dedicated-flows-p4`, `onboarding-offerings`, `service-catalogue`, `service-catalogue-p0-p4`, `ui-admin` **18 passed** (1.6m). Demo-tenant rows created during regressions were swept; after cleanup: 3 tenants, 20 offering rows, 0 `catalogtriptypes` rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, and `comp_demo_seed01` audit hash chain valid (32,441 entries).

- **Phase 9 — Vertical modules (corporate monthly billing, tour itinerary builder, wedding/events checklist): completed 2026-12-17.**
  - Corporate monthly billing: `Invoice` gained optional `invoiceKind` (`booking` | `corporate_monthly`), `billingPeriod` (`YYYY-MM`), `bookingIds[]` and `dueDate`. New pure module `finance/corporate-billing.ts` identifies corporate bookings (`corporate` model or corporate trip types, excluding Draft/Cancelled/No Show/Refunded), assigns UTC billing periods, and builds consolidated line items + GST totals/due date. `FinanceService.corporateBillingSummary` groups a month's corporate bookings by customer with unbilled line items, billed totals and issued invoices (existing corporate invoices' `bookingIds` prevent double-billing); `generateCorporateInvoice` creates one consolidated GST invoice (`CORP-YYYYMM-0001`) for a customer's unbilled bookings for the month, splits CGST/SGST or IGST, writes audit + `invoice.created` events, and rejects empty/already-invoiced months. New endpoints `GET /corporate-billing/summary?period=&branchId=` (`invoices.view`) and `POST /corporate-billing/generate` (`invoices.manage`). Admin UI `/admin/corporate-billing` (`CorporateBillingPage`, Finance nav entry) has a month picker, totals cards, per-customer unbilled line items, “Generate monthly invoice”, issued invoice links and disabled state once fully invoiced; invoice detail labels corporate monthly invoices with their billing period.
  - Tour itinerary builder: `catalog/trip-details.ts` now sanitises structured `trip.itineraryDays` (`day`, `title`, optional `location` and `description`; max 30 days, bounded lengths) and derives the readable `trip.itinerary` summary when no free-text summary is supplied. The booking wizard adds `itineraryDays` to its state and `buildTrip`, with a day-by-day builder in `TripSection` (`itinerary-builder`, Add day, per-day title/details inputs, Remove day) alongside the existing summary field; `BookingDetailPage` renders a **Tour itinerary** card with numbered days or the plain summary.
  - Wedding/events checklist: new `bookings/event-checklist.ts` (`isEventBooking`, default 6-item planning checklist, progress, sanitisation with completion metadata, default-merge) and `Booking.eventChecklist[]` in the schema. New event bookings are seeded with the default checklist on creation. Endpoints `GET /bookings/:id/event-checklist` (`bookings.view`), `PUT /bookings/:id/event-checklist` (`bookings.edit`, full replacement preserving `doneAt`/`doneBy` and recording who ticked new items), `POST /bookings/:id/event-checklist/defaults` (`bookings.edit`); non-event bookings return 400 and closed bookings reject edits. `BookingDetailPage` shows `EventChecklistPanel` for wedding/event bookings with progress (`1 of 6 done · 17%`), optimistic tick toggle, add/remove items, default loading, and venue/guest context.
  - Verification: backend `tsc` + build clean; backend unit **112 suites / 566 tests passed** (was 109 / 554; new `bookings/event-checklist.spec.ts`, `finance/corporate-billing.spec.ts`, `finance/corporate-billing.service.spec.ts` and expanded `catalog/trip-details.spec.ts`); frontend `tsc --noEmit` + build clean; frontend unit **24 files / 107 tests passed** (was 24 / 105; new itinerary-builder cases in `useBookingWizard.test.ts`). New E2E `e2e/vertical-modules.spec.ts` **2 passed** (20.3s; desktop + mobile) covering the itinerary builder UI (add/fill/remove day), saved tour itinerary display, event checklist seeded/progress/toggle/add + API metadata, corporate summary + generated consolidated invoice totals/lines/booking IDs, double-generation guard, invoice detail display; temp tenant deleted in `finally` and verified absent (screenshots 01–06 + `cleanup.json` under `test-results/vertical-modules/`). Regressions (desktop): `api-branch-config-phase1`, `api-catalogue`, `api-contract-lifecycle`, `api-fleet-booking-phase3`, `catalog-booking-guard`, `catalogue-admin-ui`, `customer-contract`, `customer-lifecycle-e2e`, `dedicated-flows-p4`, `onboarding-compliance`, `ui-admin`, `ui-contract-lifecycle` **21 passed** (1.9m). Demo-tenant rows created during regressions were swept; after cleanup: 3 tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, and `comp_demo_seed01` audit hash chain valid (32,441 entries).

- **Phase 10 — Staff route roster UI: completed 2026-12-17.**
  - Backend: new pure module `bookings/staff-route-roster.ts` (`isStaffRouteSeries` for `busStaff` / `staff-route` / `employee-shuttle`, `occurrenceForSeries`, `nextOccurrenceForSeries`, `seriesStops`, `seriesManifest`). `RecurringBookingService` now supports branch-aware listing, a full `update` (name, frequency, interval, count, startAt, template, `status: active|paused`; rejects count below generated occurrences, invalid frequency/interval/startAt, reopening cancelled series), rejects generation for paused/cancelled series, uses the shared occurrence helper, and adds `roster(user, q)` returning staff-route series with generated trips enriched from `getBooking` (route/shift, pickup/drop, stops, manifest + passenger counts, vehicle plate, driver/customer names, `assignmentState` assigned/partial/unassigned, next/last run, last error) plus totals. New endpoints: `GET /recurring-bookings/roster` (`bookings.view`, filters `status`, `branchId`, `from`, `to`) and `PATCH /recurring-bookings/:id` (`bookings.edit`). Existing create/generate/cancel endpoints retained; the generic booking-automation form is untouched.
  - Frontend: new **Staff route roster** page at `/admin/staff-routes` (Bookings nav entry, `bookings.view`) with a **New staff route series** form driven by the tenant catalogue (branch, enabled staff-transport service + trip type + vehicle type from offerings, series name, route/shift name, pickup/drop, route stops, required passenger manifest, matching package and optional customer, frequency/interval/occurrences/first-trip datetime, “Generate trips now”), summary cards (route series, active routes, roster trips, unassigned trips), status filter, and route cards showing schedule state, stops, manifest count, next/last run, generated trips (date/time, booking link, status, assignment badge, manifest/passenger counts, vehicle plate, driver, customer) plus **Generate trips**, **Edit route** modal (metadata, route, stops, manifest, package/customer, schedule), **Pause/Resume route** and **Cancel route** actions. Branch defaults to the active branch (or first branch in All-branches mode) so generated trips always carry a branch.
  - Verification: backend `tsc` + build clean; backend unit **114 suites / 572 tests passed** (was 112 / 566; new `bookings/staff-route-roster.spec.ts`, `bookings/recurring-booking.service.spec.ts`); frontend `tsc --noEmit` + build clean; frontend unit **24 files / 107 tests passed**. New E2E `e2e/staff-route-roster.spec.ts` **2 passed** (22.9s; desktop + mobile) covering UI creation of a weekly 3-occurrence staff route with stops + 3-person manifest, 3 generated trips, weekly spacing, manifest/passenger/stops counts, vehicle assignment reflected in roster (`TS09P10BUS1`, partially assigned), edit modal rename persisted, pause blocking generation (API 400 “Series is paused”) + resume, second route created without immediate generation then generated from roster, and booking-role roster access; temp tenant deleted in `finally` and verified absent (screenshots 01–03 + `cleanup.json` under `test-results/staff-route-roster/`). Regressions (desktop): `api-branch-config-phase1`, `api-catalogue`, `api-contract-lifecycle`, `api-fleet-booking-phase3`, `catalogue-admin-ui`, `dedicated-flows-p4`, `onboarding-compliance`, `service-catalogue-p0-p4`, `ui-admin`, `vertical-modules` **18 passed** (1.8m). Demo-tenant rows created during regressions were swept; after cleanup: 3 tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, `recurringbookings` demo 0, and `comp_demo_seed01` audit hash chain valid (32,441 entries).

- **Phase 11 — Mobile/PWA E2E and hardening: completed 2026-12-17.**
  - Customer portal booking E2E fixed and made self-provisioning: `e2e/customer-booking.spec.ts` now creates its own temporary workspace (`gold_multi`), enables self-drive, onboards a compliant car, creates a package + customer, issues a one-time portal password (reset → forced change → private password), signs into the customer portal UI, exercises the customer PWA manifest + install prompt, books a future trip on `/customer/book`, verifies the server-priced Pending booking via API and portal My Trips, and always deletes/verifies the temp tenant in `finally`. No demo-tenant vehicle or cleanup dependence remains.
  - Service worker / PWA hardening: `public/sw.js` now precaches shell assets individually with `Promise.allSettled` so one failed asset cannot empty the offline cache; `scripts/generate-sw-manifest.mjs` stamps every build with its own cache version (`wh-shell-<build timestamp>`) so the activate handler purges stale hashed chunks. `AdminShell` now sets the admin manifest explicitly, shows an offline status banner (`data-testid="admin-offline-badge"`, “Offline · showing the cached workspace shell…”) and exposes an install affordance (`data-testid="admin-install-app"`) driven by `beforeinstallprompt`, matching the customer and driver shells.
  - New E2E `e2e/mobile-pwa-hardening.spec.ts`: asserts `/sw.js` has a build-versioned cache name, resilient precache markers and no API caching; `/sw-assets.json` contains the shell (`/index.html`, `/offline.html`, manifests, entry JS); all three manifests are standalone with icons; temporary workspace admin logs in on a 390×844 viewport, verifies service-worker registration/scope, admin install prompt callback, update-available toast posting `WH_SKIP_WAITING`, mobile navigation drawer navigation to `/admin/bookings` with no horizontal overflow, offline banner + cached shell reload, and banner clearing on reconnect. Temp tenant deleted/verified in `finally`.
  - Verification: frontend `tsc` + build clean (build logs `Versioned service worker cache: wh-shell-20261217065755612`); frontend unit **24 files / 107 tests passed**; backend unchanged from Phase 10 (114 suites / 572 tests). New E2E `customer-booking.spec.ts` + `mobile-pwa-hardening.spec.ts` **4 passed** (desktop + mobile, 41.1s) with screenshots/cleanup reports under `test-results/mobile-pwa/`. Mobile/PWA regressions on Pixel 7 (`pwa`, `customer-pwa`, `driver-pwa`, `mobile-hardening`, `ui-mobile-phase10`, `driver-offline-merge`) **14 passed** (1.0m); desktop regressions (`ui-admin`, `service-catalogue-p0-p4`, `vertical-modules`) **9 passed** (1.1m). Demo-tenant rows created by regression specs were swept; after cleanup: 3 tenants, 20 offering rows, demo baseline 21 customers / 8 drivers / 4 branches / 34 vehicles / 24 leads / 10 roles / 8 packages, `recurringbookings` + `catalogtriptypes` demo 0, no temp tenants, and `comp_demo_seed01` audit hash chain valid (32,441 entries).

### Out of scope for P0

- No new collections, endpoints or schema fields.
- No change to stored values, pricing, validation strictness or UI copy.

## Risks and mitigations

- **Breaking existing bookings** → P0 changes no stored values; later phases keep new fields optional and migrate with dry-run scripts.
- **Pricing regressions** → single resolver in P3 with golden tests against current quote/booking totals.
- **Scope creep** → custom models explicitly deferred to P5; phases 0–3 make the 10 built-ins real first.
- **CaaS duplication** → monthly subscription stays in the CaaS module and is linked, not rebuilt.
- **UI complexity** → simple defaults in onboarding; per-service advanced settings collapsed.

## Verification baseline (must stay green)

- Backend unit: 98 suites / 469 tests (baseline before P0).
- Frontend unit: 16 files / 55 tests (baseline before P0).
- Playwright desktop: 101 specs / 241 tests; mobile/PWA: 16 tests.
- Seeded demo baseline untouched (21 customers, 8 drivers, 4 branches, 34 vehicles, 24 leads, 10 roles).
