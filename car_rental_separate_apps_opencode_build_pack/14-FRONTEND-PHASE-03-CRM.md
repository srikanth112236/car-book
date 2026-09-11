# Frontend Phase 03 --- Leads and Customers

## Architecture Rules (Apply From Phase 01)

-   Feature modules: `features/leads`, `features/customers`
-   **No file exceeds 800 lines** — split list, pipeline, detail tabs, and forms
-   Admin screens live inside the **modern sidebar AppShell**
-   Custom UI kit only — no native HTML tables/forms
-   Responsive + accessible across list, pipeline, and detail views

## Leads

Pages:

-   lead list
-   lead pipeline
-   lead detail
-   lead create/edit
-   follow-ups

### Suggested component splits

``` text
features/leads/
  pages/LeadListPage.tsx
  components/LeadFilters.tsx
  components/LeadTable.tsx
  pages/LeadPipelinePage.tsx
  components/PipelineBoard.tsx
  components/PipelineColumn.tsx
  components/PipelineCard.tsx
  pages/LeadDetailPage.tsx
  components/LeadOverview.tsx
  components/LeadTimeline.tsx
  components/LeadNotes.tsx
  components/LeadFollowUps.tsx
```

## Lead List

Features:

-   search
-   source filter
-   status filter
-   assigned staff
-   date range
-   priority
-   pagination

Use shared `DataTable` + `Filters` from the design system.

## Pipeline

Columns:

``` text
New
Contacted
Qualified
Quote Sent
Negotiation
Confirmed
Lost
```

Drag/drop is allowed only when backend confirms the status update.

Pipeline must remain usable on tablet (horizontal scroll with snap or
column collapse) — do not break the sidebar shell.

## Lead Detail

Show via tabbed or sectioned child components:

-   customer data
-   trip request
-   assignment
-   status
-   timeline
-   notes
-   follow-ups
-   quote action
-   booking action

## Customers

Pages:

-   list
-   detail
-   edit

Customer detail tabs (each tab = its own component file):

-   overview
-   bookings
-   payments
-   invoices
-   rewards
-   referrals
-   reviews
-   activity

Do not put all tabs in one 800+ line file.

## Design Notes

-   Custom status badges, filters, drawers for quick edit
-   Empty / loading / error states on every list and detail section
-   Keyboard-friendly pipeline cards and table actions

## Acceptance

-   All lists use real APIs
-   All forms validate
-   Loading / empty / error states exist
-   Sidebar shell + custom design system used throughout
-   No component exceeds 800 lines
-   Responsive and accessible on mobile, tablet, and desktop
