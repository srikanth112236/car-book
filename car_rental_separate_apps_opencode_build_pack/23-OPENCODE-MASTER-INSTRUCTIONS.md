# OpenCode Master Instructions

You are building a production-grade self-hosted car rental management
system.

## CRITICAL ARCHITECTURE

This is NOT a monorepo.

There are two applications NOW:

``` text
car-rental-backend
car-rental-frontend
```

A third application will exist in the FUTURE:

``` text
car-rental-mobile
```

Do not merge backend and frontend into one repository. Do not create a
shared monorepo package. Do not copy backend source into frontend.

The frontend must consume backend APIs.

## Execution

Read all specification files before major implementation.

Build in phases.

### Backend first

Complete: 1. foundation 2. auth/RBAC 3. CRM 4. bookings 5. fleet/drivers
6. finance 7. rewards/referrals 8. notifications/reports 9.
settings/features 10. AI

### Frontend second

Complete: 1. foundation 2. auth/RBAC 3. CRM 4. bookings 5. fleet/drivers
6. finance/marketing 7. customer portal 8. dashboard/reports/settings 9.
UI/UX

Then integration and deployment.

## Do Not

-   build mobile now
-   build public marketplace
-   put business logic in React
-   trust client totals
-   hard-code permissions
-   hard-code branch assumptions
-   expose developer feature flags to normal admins
-   use fake data after APIs exist
-   claim a phase is complete while tests/build fail
-   ship native / unstyled HTML as the product UI
-   build monolithic page files or duplicate one-off UI per screen
-   exceed 800 lines in any frontend source file
-   invent a second admin layout outside the shared AppShell / sidebar

## Backend Is Source of Truth

Backend owns: - pricing - availability - booking state - discounts -
rewards - referrals - permissions - payments - company scope - branch
scope

## Frontend Global Gate (Mandatory — All Frontend Phases)

These rules apply to every frontend phase (12–20). Treat them as a hard
gate, not optional polish.

### 1. Component-level architecture

``` text
src/
  app/                 # providers, router, layouts
  features/<name>/     # api, components, hooks, pages, types
  shared/components/   # layout, ui, feedback, data
  lib/                 # api client, permissions, helpers
  styles/              # design tokens, globals
```

-   Pages **orchestrate** only (data wiring + composition)
-   Presentation lives in small child components
-   Feature UI stays in `features/<name>/components`
-   Cross-cutting UI lives in `shared/` — never copy-paste across features
-   One responsibility per component; prefer composition over inheritance
-   Extract hooks for fetching, filters, forms, and sockets

### 2. File size hard limit

-   **No source file exceeds 800 lines**
-   Prefer **~150–350 lines** per component
-   If a file grows toward the limit, **split immediately** (sections,
    tables, drawers, tabs, charts, hooks)
-   Phase is incomplete if any file is over 800 lines

### 3. Reusable component strategy (best practice)

Build once in the design system; consume everywhere.

| Layer | Lives in | Examples | Rule |
| --- | --- | --- | --- |
| Primitives | `shared/components/ui` | Button, Input, Select, Dialog, Tabs, Badge | Zero domain knowledge |
| Patterns | `shared/components/data` + `feedback` | DataTable, Filters, Pagination, EmptyState, Skeleton, ConfirmDialog | Reused by every feature |
| Layout | `shared/components/layout` | AppShell, Sidebar, Header, Breadcrumbs, PageHeader | Single admin chrome |
| Feature blocks | `features/*/components` | LeadPipelineCard, BookingWizard sections | Domain-specific only |

**Reuse rules:**

-   Before creating a new control, check `shared/` first
-   If the same UI appears in 2+ features, promote it to `shared/`
-   Props-driven variants (`variant`, `size`, `tone`) — not duplicated CSS files
-   Compose complex screens from shared primitives + feature blocks
-   Tables, filters, forms, drawers, toasts, and empty/error states must
    always come from shared patterns — never reinvent per page
-   Shared formatters for currency, dates, status labels

### 4. Modern sidebar-first admin shell

Admin uses one modern **sidebar AppShell** everywhere:

``` text
Sidebar (collapsible) | Header + Breadcrumbs + Page content
```

Required:

-   Expanded / icon-rail modes with persisted preference
-   Nested nav groups; active route state
-   Permission-aware menu items via `can(...)`
-   Mobile: off-canvas drawer + overlay; focus trap; Escape to close
-   Desktop: fixed sidebar; content never hidden underneath
-   Smooth transitions; respect `prefers-reduced-motion`

Customer portal may use a lighter mobile-first shell, but **must share
the same design tokens and UI kit**.

### 5. Modern custom design (not native HTML)

Ship a premium, fully custom B2B operations UI:

-   Tailwind + shadcn/ui primitives, restyled with product tokens
-   CSS variables for color, typography, spacing, radius, elevation, focus
-   Custom controls for every interaction — no browser-default forms/tables
-   Calm, scannable, information-rich — not template-generic
-   Avoid excessive gradients, oversized cards, decorative motion,
    low-contrast status colors

### 6. Responsive + accessible (everywhere)

-   Mobile-first; no horizontal overflow on phone/tablet
-   Touch targets usable; tables degrade gracefully
-   Semantic landmarks; visible focus rings; keyboard paths for shell,
    dialogs, drawers, tables, wizards
-   ARIA on icon-only and collapsed nav controls
-   Target WCAG 2.2 AA
-   Every page: loading, empty, error, success feedback

### 7. Data & API discipline in UI

-   API client + TanStack Query hooks only — no scattered `fetch` in JSX
-   Frontend permissions are UX only; backend remains authoritative
-   Never trust client-calculated financial totals

## AI

DeepSeek is an optional assistant layer.

Use:

``` env
DEEPSEEK_MODEL=deepseek-v4-flash
```

Keep it configurable.

AI may: - summarize - classify - extract - suggest

AI may not: - authorize - bypass - directly mutate financial/security
state

## Quality Gate

At the end of each phase:

-   lint
-   typecheck
-   tests
-   build
-   review security
-   review API contracts
-   update status

**Additionally for every frontend phase:**

-   no file > 800 lines
-   shared UI kit used (no native HTML product UI)
-   AppShell / sidebar consistent on admin routes
-   reusable patterns used for tables/forms/feedback (no one-off clones)
-   responsive check (mobile + tablet + desktop)
-   accessibility spot-check (keyboard + focus + contrast)

Only proceed when the phase is stable.

## Final Product

A real company owner must be able to operate:

``` text
Leads
→ Customers
→ Bookings
→ Vehicles
→ Drivers
→ Rides
→ Payments
→ Invoices
→ Discounts
→ Rewards
→ Referrals
→ Reviews
→ Reports
```

from the web system.

The future mobile application must be able to consume the same backend
without redesigning the domain model.
