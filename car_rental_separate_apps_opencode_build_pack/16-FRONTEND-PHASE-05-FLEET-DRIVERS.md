# Frontend Phase 05 --- Fleet, Drivers and Operations

## Architecture Rules (Apply From Phase 01)

-   Feature modules: `features/fleet`, `features/drivers`, `features/operations`
-   **No file exceeds 800 lines** — dispatch board and detail pages must be split
-   Admin UI uses the **modern sidebar AppShell**
-   Custom boards, tables, and drawers — no native HTML
-   Responsive + accessible (board usable on tablet; keyboard for actions)

## Fleet

Pages:

-   vehicles
-   vehicle detail
-   categories
-   features
-   documents
-   maintenance

Vehicle detail tabs (separate components):

-   overview
-   specifications
-   features
-   documents
-   maintenance
-   booking history

## Drivers

Pages:

-   driver list
-   driver detail
-   documents
-   assignments
-   performance

Split detail into overview, documents, assignments, and performance
panels — not one mega file.

## Operations

Create dispatch board:

``` text
Unassigned
Assigned
Accepted
Arrived
Started
In Progress
Completed
```

### Suggested splits

``` text
features/operations/
  pages/DispatchBoardPage.tsx
  components/DispatchBoard.tsx
  components/DispatchColumn.tsx
  components/DispatchCard.tsx
  components/DriverAssignDrawer.tsx
  components/EligibleDriversList.tsx
  hooks/useDispatchSocket.ts
```

## Driver Assignment

Show eligible drivers with:

-   availability
-   branch
-   current assignment
-   rating

Allow assignment/reassignment when permitted.

Use a custom drawer/sheet from the design system — not a native dialog.

## Real-Time

Use Socket.IO to update:

-   driver assignment
-   ride state
-   dispatch board

Keep socket logic in hooks; UI components stay presentational.

## Design Notes

-   Board columns scroll independently within the shell content area
-   Status colors meet contrast requirements
-   Mobile: column picker or horizontal snap scroll; keep sidebar as drawer

## Acceptance

-   Operations can execute a booking without leaving the operations module
-   Real-time updates reflect without full page reload
-   No component exceeds 800 lines
-   Modern sidebar + custom responsive accessible UI throughout
