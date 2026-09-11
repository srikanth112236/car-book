# Frontend Phase 09 --- UI/UX Hardening

## Design Direction

Premium B2B transportation operations interface:

-   clean
-   modern
-   calm
-   information-rich
-   fast to scan
-   responsive
-   accessible

Avoid:

-   generic template feel
-   excessive gradients
-   oversized cards
-   decorative animation
-   low-contrast status colors
-   native / unstyled HTML aesthetics
-   mega-files and unstructured “page dumps”

## Architecture Hardening (Mandatory)

Audit the whole frontend against Phase 01 rules:

-   **Component-level architecture** enforced in every feature
-   **No source file exceeds 800 lines** — refactor anything over the limit
-   Prefer ~150–350 lines; extract hooks, sections, tables, and drawers
-   Shared layout (`AppShell`, sidebar, header) remains the single admin chrome
-   Dead code, duplicated styles, and one-off page CSS removed or tokenized

### Refactor checklist

-   Split any page/component > 800 lines before marking this phase done
-   Ensure feature folders follow `api / components / hooks / pages / types`
-   Move cross-cutting UI into `shared/components`
-   Normalize naming and prop patterns across modules

## Modern Sidebar Shell (Final Pass)

Verify across the full admin app:

-   Collapsible sidebar (expanded / icon-rail) with persisted state
-   Nested groups, active states, permission-aware items
-   Mobile off-canvas drawer with focus trap and Escape
-   Header + breadcrumbs + `PageHeader` consistency on every admin route
-   No layout shift or content hidden under the sidebar
-   Smooth transitions; respect `prefers-reduced-motion`

Customer portal keeps its mobile-first shell but shares tokens and UI kit.

## Custom Design System (Final Pass)

-   Every control uses the design system — no leftover native selects/tables
-   Tokens cover color, type, space, radius, elevation, focus
-   Status badges, empty states, skeletons, and errors are consistent
-   Forms, tables, drawers, and dialogs share interaction patterns

## Core UX

Every page must have:

-   loading
-   empty
-   error
-   success feedback

Tables:

-   search
-   filters
-   sorting
-   pagination
-   responsive behavior

Forms:

-   validation
-   server errors
-   disabled submit during mutation
-   destructive confirmation

## Motion

Use restrained Framer Motion transitions. Respect reduced-motion
preferences.

## Accessibility

Target WCAG 2.2 AA principles.

-   Keyboard paths for shell, tables, dialogs, drawers, wizards
-   Visible focus rings
-   ARIA for icon buttons, tabs, and live regions (toasts)
-   Contrast-safe status and chart colors
-   Skip-to-content link in admin shell

## Responsive

-   No major mobile/tablet overflow
-   Sidebar → drawer on small screens
-   Tables degrade to stacked/card or horizontal scroll with sticky first column
-   Touch targets usable on phone

## Acceptance

-   Core admin workflows are fast and understandable
-   No major mobile/tablet overflow
-   Keyboard navigation works for core controls
-   **Zero files over 800 lines**
-   Modern sidebar architecture is consistent app-wide
-   Fully custom modern UI — not native HTML — with responsive and accessible design throughout
