# Frontend Phase 02 --- Authentication and RBAC UI

## Architecture Rules (Apply From Phase 01)

-   Component-level architecture under `features/auth` and `features/rbac`
-   **No file exceeds 800 lines** — split screens into form sections, tables, and hooks
-   Reuse `AppShell` + modern sidebar for all authenticated admin screens
-   Custom design-system components only — no native HTML forms/tables
-   Fully responsive and accessible (keyboard, focus, ARIA, WCAG 2.2 AA)

## Screens

Create (each as composed pages + small components):

-   login
-   forgot password
-   reset password
-   profile
-   staff list
-   staff create/edit
-   role list
-   role create/edit
-   permission matrix
-   access denied

### Suggested splits

``` text
features/auth/
  pages/LoginPage.tsx
  components/LoginForm.tsx
  components/ForgotPasswordForm.tsx
  …
features/rbac/
  pages/StaffListPage.tsx
  components/StaffTable.tsx
  components/StaffForm.tsx
  pages/RoleEditPage.tsx
  components/PermissionMatrix.tsx   # split by resource groups if large
  hooks/usePermissions.ts
```

If `PermissionMatrix` grows large, split by domain groups (Bookings,
Fleet, Finance, …) — never one 800+ line matrix file.

## Auth Layout vs Admin Shell

-   Public auth screens: centered custom layout (brand, form card, calm background)
-   Authenticated admin: **modern collapsible sidebar** + header + breadcrumbs
-   Do not drop users into a bare page without the shell after login

## Permission-Aware UI

Use a centralized permission helper.

Example:

``` text
can('bookings.create')
can('payments.refund')
can('vehicles.manage')
```

Hide or disable actions based on permissions.

Sidebar nav items must also respect permissions.

Frontend checks are UX only. Backend remains authoritative.

## Route Guards

Protect:

-   admin routes
-   customer routes

Redirect unauthorized users. Show the shared `AccessDenied` component when
appropriate.

## Design Notes

-   Custom inputs, buttons, and validation messages (React Hook Form + Zod)
-   Clear loading / error / success feedback on every auth mutation
-   Mobile-friendly staff and role tables (responsive DataTable patterns)

## Acceptance

-   Role changes immediately affect visible actions after refreshed auth state
-   Unauthorized API responses are handled cleanly
-   Sidebar and shell remain consistent with Phase 01
-   No component file exceeds 800 lines
-   UI is custom, responsive, and accessible — not native HTML
