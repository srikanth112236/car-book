# Frontend Phase 08 --- Dashboard, Reports and Settings

## Architecture Rules (Apply From Phase 01)

-   Feature modules: `features/dashboard`, `features/reports`, `features/settings`
-   **No file exceeds 800 lines** — KPI grids, charts, and settings sections split
-   All admin pages use the **modern sidebar AppShell**
-   Custom charts/widgets/settings forms — no native HTML
-   Responsive + accessible (charts have text alternatives / tables where needed)

## Dashboard

KPI cards:

-   bookings
-   active rides
-   revenue
-   pending payments
-   new leads
-   available vehicles
-   available drivers
-   rating

Widgets:

-   booking trend
-   revenue
-   lead conversion
-   fleet utilization
-   upcoming bookings
-   pending actions

### Suggested splits

``` text
features/dashboard/
  pages/DashboardPage.tsx          # grid orchestrator only
  components/KpiGrid.tsx
  components/KpiCard.tsx
  components/BookingTrendChart.tsx
  components/RevenueChart.tsx
  components/LeadConversionWidget.tsx
  components/FleetUtilizationWidget.tsx
  components/UpcomingBookingsWidget.tsx
  components/PendingActionsWidget.tsx
```

Never build the entire dashboard in one file.

## Reports

Pages:

-   bookings
-   revenue
-   leads
-   fleet
-   drivers
-   customers
-   rewards
-   referrals

Support:

-   filters
-   date range
-   branch when enabled
-   export when authorized

Reuse shared Filters + DataTable + chart components.

## Settings

Sections (each section = route or tab with its own component file):

-   company
-   booking
-   pricing
-   rewards
-   referrals
-   payments
-   notifications
-   integrations
-   users/roles

Settings nav can nest under the main sidebar. Do not dump all settings
into a single scroll page over 800 lines.

## Multi-Branch UI

Only render Branch Settings and branch selectors when backend feature
configuration says enabled and user has permission.

## Developer Feature Area

Do not expose developer-only commercial feature controls to ordinary
admins.

## Design Notes

-   Dense but calm operations dashboard — scannable KPIs, restrained charts
-   Settings forms use design-system controls with clear save feedback
-   Reports must not overflow the sidebar content area on tablet

## Acceptance

-   Dashboard, reports, and settings are wired to real APIs
-   Feature/permission gates respected
-   No component exceeds 800 lines
-   Modern sidebar + custom responsive accessible UI throughout
