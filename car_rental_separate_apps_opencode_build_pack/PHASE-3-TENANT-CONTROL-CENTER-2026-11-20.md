# Phase 3 — Tenant admin control center

Date: 20 Nov 2026

## Goal

Every tenant-admin governance action must have a UI, be permission/entitlement/audit aware, and not require direct server or database access.

## Implemented

### Tenant Control Center
New `/admin/control-center` links to:

- Plan, usage & entitlements
- API keys & webhooks
- Audit logs
- Outbox & dead-letter
- Account & billing
- Approval inbox
- Compliance & safety
- Roles & team
- Reconciliation
- SaaS billing

### Plan, usage & entitlements
New `/admin/entitlements`:

- Current plan and tenant status
- Used vs limit for branches, vehicles, drivers, staff, bookings, customers, leads, storage, API calls
- At-limit / unlimited / OK badges
- All 15 feature gates
- Upgrade/change-plan action

Backend `/saas/entitlements` now returns usage from the quota snapshot.

### API keys & webhooks
New `/admin/integrations`:

- List/create/revoke tenant API keys
- One-time key display
- List/add/delete/test webhooks
- Event selection and delivery status

Route is gated by `settings.manage` + `apiWebhooks`.

### Audit logs
New `/admin/audit-logs`:

- Tenant-scoped audit table
- Actor, action, entity, branch and detail
- Search and pagination

### Inspection-template editor
Compliance Center now supports:

- Template name
- Asset class
- JSON item schema
- Create template
- Existing default seed list

### Existing surfaces consolidated
- Outbox/dead-letter UI
- Account & billing UI
- Approval inbox
- Compliance Center
- Reconciliation UI

## Files

- `src/features/settings/pages/TenantControlCenterPage.tsx`
- `src/features/settings/pages/TenantEntitlementsPage.tsx`
- `src/features/settings/pages/TenantIntegrationsPage.tsx`
- `src/features/settings/pages/TenantAuditLogsPage.tsx`
- `src/features/fleet/pages/ComplianceCenterPage.tsx`
- `src/app/router.tsx`
- `src/app/nav.ts`
- `src/saas-billing/saas-tenant-billing.service.ts`

## Acceptance

- Tenant admin can reach every governance surface from the control center.
- All routes use `RequireAccess`/`RequirePermission`.
- API key/webhook route requires plan feature `apiWebhooks`.
- Entitlement page shows server-enforced limits and usage.
- Audit page reads tenant-scoped audit logs.
- Inspection templates can be created from UI.

## Verification

- Backend build: green.
- Backend tests: **22 suites / 94 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

## Phase 3 exit

Code-side complete. Remaining acceptance evidence is UAT of the control center with a tenant admin on staging.
