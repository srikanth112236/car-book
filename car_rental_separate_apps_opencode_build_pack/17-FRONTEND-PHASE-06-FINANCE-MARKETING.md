# Frontend Phase 06 --- Finance, Discounts, Offers, Rewards and Referrals

## Architecture Rules (Apply From Phase 01)

-   Feature modules: `features/finance`, `features/discounts`, `features/offers`,
    `features/rewards`, `features/referrals`
-   **No file exceeds 800 lines** — split list/detail/forms/ledgers
-   Admin screens use the **modern sidebar AppShell**
-   Custom money/ledger UI — no native HTML tables/forms
-   Responsive + accessible; clear labels for financial amounts

## Finance

Pages:

-   payments
-   payment detail
-   invoices
-   invoice detail
-   refunds where authorized

Split invoice/payment detail into summary, line items, activity, and
actions components.

## Discounts

Admin UI:

-   list
-   create
-   edit
-   enable/disable
-   usage

## Offers

Create:

-   title
-   description
-   dates
-   eligibility
-   discount
-   status

Use sectioned form components (basics, eligibility, discount, schedule).

## Rewards

Admin:

-   reward configuration
-   customer reward accounts
-   reward ledger
-   manual adjustment with permission

Ledger tables reuse shared `DataTable` + filters.

## Referrals

Admin:

-   referral configuration
-   referral list
-   successful referrals
-   rewards issued

## Customer Portal

Customer pages (portal shell from Phase 07; keep components reusable):

-   rewards
-   referrals
-   offers

## Design Notes

-   Format currency consistently via shared formatters
-   Destructive refund actions require confirmation dialog
-   Permission-gated actions in page headers and row menus
-   Dense but scannable financial tables with responsive card fallbacks

## Acceptance

-   Financial/reward values are always supplied or validated by backend
-   No component exceeds 800 lines
-   Modern sidebar + custom design system used for all admin finance UI
-   Responsive and accessible lists, details, and forms
