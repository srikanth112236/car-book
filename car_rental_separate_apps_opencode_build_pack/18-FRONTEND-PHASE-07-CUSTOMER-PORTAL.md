# Frontend Phase 07 --- Customer Portal

## Architecture Rules (Apply From Phase 01)

-   Feature module: `features/customer-portal` (or `features/customer/*`)
-   **No file exceeds 800 lines** — dashboard widgets and pages are split
-   Custom modern portal UI — no native HTML
-   **Mobile-first**, fully responsive and accessible
-   Portal may use a lighter shell (top nav + mobile nav) but must share
    design tokens and UI kit with admin

## Routes

``` text
/customer/login
/customer
/customer/bookings
/customer/bookings/:id
/customer/payments
/customer/invoices
/customer/rewards
/customer/referrals
/customer/offers
/customer/reviews
/customer/profile
```

### Suggested splits

``` text
features/customer-portal/
  layouts/CustomerShell.tsx
  layouts/CustomerMobileNav.tsx
  pages/CustomerDashboardPage.tsx
  components/UpcomingRideCard.tsx
  components/ActiveRideCard.tsx
  components/RewardsSummary.tsx
  pages/CustomerBookingDetailPage.tsx
  components/BookingStatusBlock.tsx
  …
```

## Dashboard

Show as separate widgets (not one monolithic page):

-   upcoming ride
-   active ride
-   recent booking
-   balance
-   rewards
-   offers

## Booking Detail

Show:

-   pickup/drop
-   date/time
-   vehicle
-   driver when assigned
-   status
-   payment
-   invoice
-   review

## Rewards

Show:

-   current points
-   monetary value
-   earning ledger
-   redemption ledger
-   expiry

## Referrals

Show:

-   referral code
-   share/copy
-   total
-   successful
-   pending
-   points

## Reviews

Allow review after eligible completed ride.

Then display configured Google review CTA.

Never claim the external Google review was posted.

## Responsive

Customer portal is **mobile-first** even though the current product is
web-first.

-   Touch-friendly CTAs
-   Readable typography on small screens
-   No horizontal overflow
-   Accessible copy-to-clipboard and share actions

## Design Notes

-   Same design tokens as admin; distinct portal chrome (not the admin sidebar)
-   Calm, clear status presentation for rides
-   Loading / empty / error on every portal page

## Acceptance

-   All listed routes work with real APIs
-   Mobile-first custom UI, accessible keyboard/focus paths
-   No component exceeds 800 lines
-   Design system reused; no native HTML aesthetics
