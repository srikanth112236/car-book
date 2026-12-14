# Subscription matrix, governance and DB/UI sync — 20 Nov 2026

## One source of truth

`SaaSPlan` is the single persisted commercial source:

- price monthly/yearly
- location mode and branch limit
- vehicles, drivers, staff, bookings/month, customers, leads
- storage MB and API calls/month
- display features
- `featureMatrix` boolean entitlements
- Razorpay plan IDs
- version number

`GET /api/v1/superadmin/subscription-matrix` returns plans, limit columns, feature columns and governance metadata. The SuperAdmin UI reads this endpoint and writes through `GET/POST /superadmin/saas-plans` and `PATCH /superadmin/feature-matrix`.

## SuperAdmin-only governance

Implemented in the UI Governance tab and enforced by backend `SuperAdminGuard` on `/superadmin/saas-plans`, `/superadmin/subscription-matrix` and `/superadmin/feature-matrix`.

| Capability | SuperAdmin | Tenant Admin | Tenant Staff |
|---|---|---|---|
| Create/edit plan price | Yes | No | No |
| Edit limits and feature gates | Yes | No | No |
| Buy or switch plan | Yes | Yes | No |
| View entitlement and usage | Yes | Yes | Role-gated |

Tenant APIs (`/saas/plans`, `/saas/my-subscription`, checkpoint/usage) consume the persisted plan but cannot write it.

## Recommended limit matrix

Applied by the “Apply recommended matrix” action and used for new-plan seeding:

| Limit | Starter | Pro | Gold | Enterprise |
|---|---:|---:|---:|---:|
| Branches | 1 | 5 | 10 | 999 |
| Vehicles | 50 | 250 | 1,000 | Unlimited |
| Drivers | 10 | 50 | 250 | Unlimited |
| Staff | 5 | 20 | 100 | Unlimited |
| Bookings/month | 500 | 5,000 | 50,000 | Unlimited |
| Customers | 1,000 | 10,000 | 100,000 | Unlimited |
| Leads | 500 | 5,000 | 50,000 | Unlimited |
| Storage | 10 GB | 100 GB | 1 TB | Unlimited |
| API calls/month | 100k | 1M | 10M | Unlimited |

## Recommended feature matrix

The matrix UI renders all 15 stable feature keys from the server:

- CRM, quotes and bookings
- 10 asset classes + dynamic forms
- compliance + expiry alerts
- rate cards + availability
- dispatch + driver duty
- customer portal
- online payments
- GST invoices
- e-invoice / e-way bill
- WhatsApp / SMS
- API / webhooks
- multi-branch
- custom branding
- SSO / enterprise identity
- dedicated account manager

Starter, Pro, Gold and Enterprise receive the recommended defaults. SuperAdmin can override each key.

## Compatibility and sync

- Existing plans are never deleted or overwritten by seeding.
- Existing plans with an empty `featureMatrix` receive recommended gates; custom limits/prices stay intact.
- `getActivePlans` remains insert-only when empty.
- Legacy `currentPlanId` values that are codes still resolve by code fallback.
- Unknown/legacy feature keys are ignored; all 15 current keys are always returned as booleans.
- `updatePlan` uses a whitelist and numeric validation, so arbitrary MongoDB fields cannot be written from the UI.
- Plan edits increment `version`, preserving the commercial snapshot used by subscriptions/invoices.

## Verification

- Backend build: green.
- Backend tests: **20 suites / 90 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

Razorpay live plan/mandate IDs and live subscription charges remain external.
