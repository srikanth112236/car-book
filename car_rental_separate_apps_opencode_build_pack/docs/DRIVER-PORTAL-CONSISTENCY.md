# Driver portal consistency and sync

Last updated: 22 November 2026

## Design consistency

The driver portal now uses the same shell language as the customer and tenant portals:

- White collapsible left sidebar with grouped navigation.
- Same brand block, teal active state, typography, spacing and card surfaces.
- Sticky white top header with install prompt, offline state, notifications and profile menu.
- Mobile bottom navigation instead of a separate dark header/bottom bar.
- Driver manifest remains `/manifest-driver.webmanifest`.
- The duplicate driver-duty dark header, quick-link bar and logout action were removed. Duty actions now sit in the standard `PageHeader` actions.

Driver navigation options:

- Duty Console
- Live Offers
- My Bookings
- Trip History
- Duty Roster
- Earnings & Batta
- Duty Alerts
- Driver Profile

## Driver ↔ tenant ↔ customer sync

### Login / tenant link

- Driver creation writes an explicit `driver.userId` and `user.driverId`.
- Admin driver updates sync name, email, phone and branch assignment to the linked DRIVER login.
- `activeBranchId`, `branchIds` and `allBranches` are updated together, so a moved driver can access the correct tenant branch immediately.
- Login linking uses explicit IDs first. Email/phone fallback only claims an unlinked driver/customer row, preventing one login from stealing another principal’s record.

### Driver ↔ linked customer

- If a driver login is also linked to a customer record, name/email/phone changes on the driver record update that customer record too.
- Customer trip tracking resolves the driver and vehicle live from the tenant’s driver/vehicle collections, so name, masked contact and rating changes appear without stale copies.
- Booking chat resolves driver/customer names at read time and exposes masked phone numbers only.

### Duty status

- Driver self status updates write an audit row and publish `driver.status_changed`.
- Tenant/driver realtime handlers invalidate driver, dispatch and dashboard queries.
- Driver status remains authoritative for availability; the stale `availability` flag is derived from it.
- Fatigue/shift rules still block going off duty with an active trip.

### Customer-visible trip data

- Customer tracking, contract signing and trip detail use current server driver/vehicle records.
- Masked driver contact uses the tenant contact policy and does not expose full phone numbers.
- Driver chat and trip evidence are scoped to the booking and tenant.

## Verification

- Backend build and 46 suites / 194 tests passed.
- Frontend typecheck/build and 8 files / 26 tests passed.
- Runtime check: admin updated a temporary driver’s name, phone and branch; the linked DRIVER login reflected all three and the correct `activeBranchId`.
- Runtime check: driver self duty status changed Off Duty → Available through `PATCH /drivers/me/status`.
- Driver portal browser smoke: new sidebar, top header, mobile nav, duty actions, route plan and chat render without application errors.
- Temporary QA driver/login/audit rows were removed after the sync check.
