# Phase 2 — Role-based UI and route hardening

Date: 20 Nov 2026

## Implemented

### One central access gate
`RequireAccess` now evaluates, in order:

1. hydration
2. authentication
3. platform SuperAdmin bypass
4. canonical role
5. permission (`all` / `any`)
6. plan entitlement
7. branch scope

`RequirePermission` and `RequireRole` delegate to this gate. No page decides access from a role label alone.

### Standard denied states
`AccessDenied` now distinguishes:

- role denied
- permission denied
- plan entitlement denied
- branch denied

Entitlement denial shows a direct **View plans & upgrade** action.

### Navigation hardening
`NavItem` supports `feature` and `SidebarNav` filters items by the tenant entitlement matrix.

Plan-gated nav entries added:

- AI Route & Shift Dispatcher → `dispatchDriverDuty`
- Promotions & Campaigns → `whatsappSms`
- Branches → `multiBranch`

### Route hardening
`/admin/ai-optimizer` now requires both `bookings.view` and `dispatchDriverDuty`.
All routes using `RequirePermission`/`RequireRole` now inherit the central access gate.

### Portal boundary
`AdminPortalGuard` now uses canonical roles instead of lower-cased label matching.

## Role → namespace matrix

| Role | Allowed namespace | Additional gates |
|---|---|---|
| SUPERADMIN | `/superadmin/*` | platform role |
| SUPPORT_ENGINEER | `/support/*` | support role, assigned tenants |
| BILLING_MANAGER | `/superadmin/payouts-*`, `/commissions`, `/subscriptions-roster` | billing policy |
| SALES_PARTNER | `/partner/*` | partner role, own referrals |
| TENANT_ADMIN | `/admin/*` | permission + entitlement + branch |
| STAFF | `/admin/*` | permission + entitlement + branch; finance-only subset |
| SALES_EXECUTIVE / SALES_REP | `/sales/*` | sales role + permission |
| DRIVER | `/driver/*` | driver identity + own trips |
| CUSTOMER | `/customer/*` | customer session |
| PUBLIC | public routes only | no private data |

## Phase 2 exit criteria

- [x] One route gate.
- [x] Canonical role checks.
- [x] Permission + entitlement ordering.
- [x] Branch-denied state.
- [x] Upgrade CTA for entitlement denial.
- [x] Feature-aware navigation.
- [x] Admin portal boundary uses canonical roles.
- [ ] Full browser E2E role × route matrix against staging (Phase 2 acceptance evidence).
- [ ] Every route audited for an explicit permission/feature pair.

## Verification

- Backend build: green.
- Backend tests: **22 suites / 94 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

## Files

- `src/features/auth/components/RequireAccess.tsx`
- `src/features/rbac/components/RequirePermission.tsx`
- `src/features/auth/components/RequireRole.tsx`
- `src/shared/components/feedback/AccessDenied.tsx`
- `src/shared/components/layout/SidebarNav.tsx`
- `src/features/auth/components/AdminPortalGuard.tsx`
- `src/app/nav.ts`
- `src/app/router.tsx`
