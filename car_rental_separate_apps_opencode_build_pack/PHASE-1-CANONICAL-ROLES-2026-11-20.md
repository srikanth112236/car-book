# Phase 1 — Canonical identity and role model

Date: 20 Nov 2026

## Canonical roles

Platform:
- `SUPERADMIN`
- `SUPPORT_ENGINEER`
- `BILLING_MANAGER`
- `SALES_PARTNER`

Tenant:
- `TENANT_ADMIN`
- `STAFF`
- `SALES_EXECUTIVE`
- `SALES_REP`
- `DRIVER`
- `CUSTOMER`

Legacy aliases normalised once:
- `ADMIN` / `OWNER` → `TENANT_ADMIN`
- `PARTNER` → `SALES_PARTNER`
- `SALES` → `SALES_EXECUTIVE`
- `SUPPORT` → `SUPPORT_ENGINEER`
- `BILLING` → `BILLING_MANAGER`

## Implemented

### Backend
- `src/common/auth/roles.ts` — canonical enum, aliases, platform/tenant/sales predicates, landing paths.
- JWT access/refresh payload roles now use the canonical role.
- `JwtAuthGuard` normalises role and uses canonical platform/sales/tenant-admin checks.
- `SuperAdminGuard` uses canonical platform policy.
- `TenantLifecycleGuard` uses canonical platform-role detection.
- Realtime gateway uses canonical platform-role detection for tenant lifecycle bypass.

### Frontend
- `src/app/roles.ts` — the same canonical roles/aliases/landing paths.
- `SidebarNav` chooses the role nav from the canonical role.
- Login redirects use one canonical landing map.
- Legacy labels no longer decide navigation.

### Data / scoping
- Role remains workspace-scoped through `WorkspaceMembership`.
- Branch role grants remain separate from workspace roles.
- JWT carries canonical role + roleIds + branchIds + permission version.
- Tenant admin remains tied to tenant owner/membership/Admin permissions, not the schema default label.

## Acceptance evidence

- Backend build: green.
- Backend tests: **22 suites / 94 tests passed** (includes canonical role tests).
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

## Files

- `car-rental-backend/src/common/auth/roles.ts`
- `src/common/auth/roles.spec.ts`
- `src/auth/auth.service.ts`
- `src/common/guards/jwt-auth.guard.ts`
- `src/common/guards/superadmin.guard.ts`
- `src/common/guards/tenant-lifecycle.guard.ts`
- `src/notifications/realtime.gateway.ts`
- `car-rental-frontend/src/app/roles.ts`
- `src/shared/components/layout/SidebarNav.tsx`
- `src/features/auth/hooks/useLogin.ts`

## Phase 1 exit

- One role enum exists in backend and frontend.
- JWT role is canonical.
- Guards use canonical roles.
- Nav and landing route use canonical roles.
- Legacy aliases do not require DB migration to work.

Remaining Phase 1 hardening is only the full role × route × branch × entitlement E2E matrix, which is Phase 2 work.
