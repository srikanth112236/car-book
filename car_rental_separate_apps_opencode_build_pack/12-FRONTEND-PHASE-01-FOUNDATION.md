# Frontend Phase 01 --- Web Application Foundation

## Repository

Create a completely independent repository:

``` text
car-rental-frontend/
```

No backend source code.

The frontend communicates only through HTTP/WebSocket APIs.

## Stack

-   React
-   Vite
-   TypeScript
-   React Router
-   TanStack Query
-   Zustand where needed
-   React Hook Form
-   Zod
-   Tailwind
-   shadcn/ui
-   Framer Motion
-   TanStack Table
-   Recharts
-   Socket.IO client

## Application Areas

``` text
/admin
/customer
```

Future driver/staff mobile is NOT part of this repository.

## Frontend Architecture (Mandatory)

Use a **component-level architecture**. Every screen is composed of small,
focused components — never a single monolithic page file.

### Folder structure

``` text
src/
  app/                 # providers, router, layouts
  features/            # domain modules (auth, crm, bookings, …)
    <feature>/
      api/
      components/
      hooks/
      pages/
      types/
  shared/              # reusable UI, utils, hooks, types
    components/
      layout/          # AppShell, Sidebar, Header, Breadcrumbs
      ui/              # design-system primitives (Button, Input, …)
      feedback/        # Toast, Skeleton, EmptyState, ErrorState
      data/            # DataTable, Filters, Pagination
  lib/                 # api client, permissions, cn helpers
  styles/              # tokens, globals, themes
```

### Hard rules

-   **No file exceeds 800 lines.** Prefer ~150–350 lines per component.
-   If a page approaches the limit, **split immediately**: extract sections,
    tables, forms, drawers, and hooks into sibling files.
-   Pages orchestrate data and composition only; presentation lives in
    child components.
-   Colocate feature code under `features/<name>/`. Put cross-cutting UI in
    `shared/`.
-   Prefer composition over inheritance. One responsibility per component.
-   Extract hooks for data fetching, filters, and form logic.
-   No business logic in React components beyond UI orchestration.
-   Do not scatter fetch calls — use the API layer and TanStack Query hooks.

## Design System (Mandatory)

Build a **fully custom modern design** on Tailwind + shadcn/ui primitives.

### Forbidden

-   Native / unstyled HTML forms and tables as the final UI
-   Browser-default look (default blue links, plain `<select>`, raw `<table>`)
-   Generic admin-template feel
-   Copy-paste dashboard kits with no product identity

### Required

-   Design tokens (CSS variables): color, radius, spacing, elevation, typography
-   Custom styled components for every interactive control
-   Consistent focus rings, hover/active states, and disabled styles
-   Status colors with sufficient contrast (not low-contrast pastels)
-   Dark-capable tokens optional later; ship a polished light operations UI first

## Modern App Shell + Sidebar (Mandatory)

Build a production-grade **sidebar-first** admin layout:

``` text
┌──────────┬─────────────────────────────┐
│ Brand    │ Header (search / user / …)  │
│ Nav      ├─────────────────────────────┤
│ Groups   │ Breadcrumbs                 │
│          ├─────────────────────────────┤
│ Collapse │ Page content (Outlet)       │
│ Footer   │                             │
└──────────┴─────────────────────────────┘
```

### Sidebar requirements

-   Collapsible (expanded / icon-rail) with persisted preference
-   Nested nav groups (CRM, Bookings, Fleet, Finance, Settings, …)
-   Active route highlighting
-   Permission-aware menu items (hide or disable by `can(...)`)
-   Mobile: off-canvas drawer with overlay; desktop: fixed sidebar
-   Keyboard accessible (focus trap in mobile drawer, Escape to close)
-   Smooth width transition; respect `prefers-reduced-motion`

### Shell pieces (separate components — never one mega file)

-   `AppShell`
-   `Sidebar` / `SidebarNav` / `SidebarNavItem` / `SidebarGroup`
-   `Header`
-   `Breadcrumbs`
-   `PageHeader` (title, description, primary actions)
-   `MainContent`

Customer portal may use a lighter top-nav + mobile bottom bar, but **admin
must use the modern sidebar shell**.

## Core UI Kit

Build as reusable shared components (each under the 800-line cap):

-   app shell, sidebar, header, breadcrumbs, responsive layout
-   modal, drawer, sheet
-   form controls (Input, Select, Combobox, DatePicker, Textarea, Checkbox, Switch)
-   Button, Badge, Tabs, Card (use sparingly — not for every block)
-   DataTable + column helpers + Filters + Pagination
-   Toast, confirmation dialog
-   Skeleton, EmptyState, ErrorState, AccessDenied

## Responsive & Accessibility (Mandatory)

-   Mobile-first breakpoints; no horizontal overflow on tablet/phone
-   Touch-friendly targets (≥ 44px where primary)
-   Semantic landmarks (`nav`, `main`, `header`)
-   Visible focus indicators; full keyboard navigation for shell + core controls
-   ARIA labels on icon-only buttons and collapsed sidebar items
-   Target WCAG 2.2 AA contrast and interaction patterns

## API Layer

Create a dedicated API client:

-   base URL from environment
-   auth handling
-   error normalization
-   request cancellation
-   typed responses

Do not scatter fetch calls across components.

## Environment

``` env
VITE_API_URL=http://localhost:4000/api/v1
```

## Acceptance

-   Frontend runs independently and connects via configured URL
-   No backend code is copied into frontend
-   Sidebar shell works on desktop and mobile
-   Shared UI kit is custom-styled (not native HTML)
-   No source file exceeds 800 lines
-   Layout, tokens, and component structure are ready for later phases
