# car-rental-frontend (Phase 1: foundation)

React + Vite + TypeScript operations console. Talks to the backend only via
`VITE_API_URL` (`/api/v1`) and the `/realtime` Socket.IO namespace.

## Run

```bash
cp .env.example .env   # VITE_API_URL=http://localhost:4000/api/v1
npm install
npm run dev            # http://localhost:5173
npm run build          # tsc + vite build
```

Login with a tenant admin account created in your deployment. For the bundled
demo data, use the credentials in the root `README.md`. Platform SuperAdmin
accounts are seeded only when `SEED_SUPERADMIN_EMAIL` /
`SEED_SUPERADMIN_PASSWORD` are set.

## Structure (mandatory component-level architecture)

```text
src/
  app/        # providers, router, store, permissions, nav, layouts, pages
  features/   # auth, dashboard, customer (crm, bookings, … in later phases)
  shared/     # components/{layout,ui,feedback,data}
  lib/        # api-client, query-client, socket, cn
  styles/     # tokens.css (design tokens), globals.css
```

Rules: no file over 800 lines (current max ~120), pages compose small
components, all fetching through `lib/api-client` + TanStack Query hooks,
no business logic in components (backend owns it).

## What Phase 1 ships

- Sidebar-first admin shell: collapsible persisted sidebar, nested
  permission-aware nav, mobile drawer (Escape to close), header, breadcrumbs
- Customer portal light shell (top nav + mobile bottom bar)
- Custom UI kit: Button, Input, Select, Combobox, DatePicker, Textarea,
  Checkbox, Switch, Badge/StatusBadge, Card, Tabs, Modal, Drawer, Icon
- Feedback: Toast, Skeleton, EmptyState, ErrorState, AccessDenied, ConfirmDialog
- Data: DataTable (TanStack Table), Filters, Pagination
- API layer: token auth + transparent refresh, error normalization,
  typed responses; Socket.IO client wired on login
- Login page (RHForm + Zod), protected routes, dashboard placeholders,
  design tokens (brand teal identity, status colors, radius, elevation)
