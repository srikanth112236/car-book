# Phase 4 — SuperAdmin governance console

Date: 20 Nov 2026

## Implemented

### Unified governance console
New `/superadmin/governance` links to:

- Tenants & Tenant 360
- Subscription matrix
- Unified catalogue
- Support & CSAT
- Partner governance
- Enterprise contracts
- System health
- Audit trail
- Outbox/webhooks
- Release/data governance

### Tenant 360
New `GET /superadmin/tenants/:id/360` and `/superadmin/tenants/:id/360` page shows:

- Tenant record and status
- Plan, limits, usage and features
- Branches, vehicles, bookings, customers and active users
- Memberships and role grants
- Recent support tickets
- Enterprise contracts
- Recent SaaS payments
- Recent login audit
- Link back to tenant management

Tenant business data remains tenant-scoped; the 360 view exposes platform governance metadata and support/finance summaries, not raw business records.

### Audited impersonation
Support impersonation now requires:

- Explicit reason (minimum 5 characters)
- Session length 5–60 minutes
- `impersonationReason` and `impersonationExpiresAt` in the signed token
- Reason recorded in the audit trail
- Short-lived JWT expiry
- Tenant owner impersonation only
- Assigned-support-tenant check
- No token written to browser storage; session uses volatile memory

Support workspace and the tenants page now prompt for reason and duration.

### Governance boundaries
- Platform SuperAdmin does not bypass tenant business data through impersonation.
- Only support engineers may open an impersonated tenant session.
- Platform SuperAdmin can see governance metadata through Tenant 360.
- All actions remain behind canonical platform policy.

## Files

- `src/superadmin/superadmin.service.ts`
- `src/superadmin/superadmin.controller.ts`
- `car-rental-frontend/src/features/superadmin/SuperadminGovernancePage.tsx`
- `car-rental-frontend/src/features/superadmin/SuperadminTenant360Page.tsx`
- `car-rental-frontend/src/features/superadmin/SuperadminTenantsPage.tsx`
- `car-rental-frontend/src/features/support/SupportWorkspacePage.tsx`
- `src/app/router.tsx`
- `src/app/nav.ts`

## Verification

- Backend build: green.
- Backend tests: **22 suites / 94 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

## Phase 4 exit

Code-side complete. Remaining acceptance is staging UAT of Tenant 360 and impersonation with a support engineer/superadmin pair.
