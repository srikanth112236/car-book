# Premium experience layer

Implemented in the React app on top of the existing design tokens, without a
second design system.

## Tenant admin — Command Center

Route: `/admin/command-center`
API: `GET /ops/command-center`

- live queue for **unassigned**, **at-risk**, **overdue returns**, **payment
  pending** and **documents expiring** (20s refresh)
- every row states the reason and gives one primary action
- clickable KPI cards filter the queue
- row-level **Timeline** opens the unified booking story
- row-level **Impact** opens the reassignment preview (conflicts, driver hours
  next 7 days, vehicle trips, cost estimates) before assigning
- bulk selection opens the selected bookings in dispatch
- “Since yesterday” digest: new leads, bookings, completed, cancelled, revenue
- responsive layout: list + side panel on desktop, stacked on mobile

Supporting API:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/ops/command-center` | live queues + digest |
| `GET` | `/ops/digest` | digest-only view |
| `GET` | `/bookings/:id/timeline` | lead → quote → booking → driver → inspection → invoice → refund |
| `GET` | `/bookings/:id/assignment-options` | eligible vehicles + drivers |
| `GET` | `/bookings/:id/assignment-impact` | conflicts + impact preview |
| `PATCH` | `/bookings/:id/assign` | apply assignment (existing) |

## Driver — focus dock

Added above the duty console:

- server status badge and pickup countdown
- Navigate (maps), Call, and emergency **SOS**
- today/month allowances and trip counts
- SOS opens a confirmation modal, captures GPS, creates a critical incident,
  pages operations, emits `driver.sos`, and returns the incident ticket number
- only the driver's own active trip is passed into the dock

Supporting API:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/drivers/me/earnings` | today/week/month allowances + completed trips |
| `POST` | `/drivers/me/sos` | create critical incident + page ops |

## Customer — trip experience

Added to the booking detail page:

- live ETA/status card (arrived / on trip / countdown / overdue)
- transparent price breakdown (line items, coupon line, tax, total)
- deposit + refund tracker with ledger rows and expected release
- reschedule modal with **server availability preview** before confirming
- cancel modal with **policy preview**: paid, refund, fee retained, window
- the old `window.prompt` reschedule/cancel flow is removed from this page

Supporting API:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/portal/bookings/:id/cancellation-preview` | policy + refund preview |
| `GET` | `/portal/bookings/:id/reschedule-options?start=` | real availability check |
| `GET` | `/portal/bookings/:id/money` | invoice, deposit ledger, refunds |
| `GET` | `/portal/bookings/:id/tracking` | now includes ETA/state |

## Competitor-gap panels

- **Booking detail / handover**: doorstep delivery card with server-priced fee, delivery and collection OTP actions, and a verified hash-chain evidence card.
- **Driver duty**: the same doorstep card appears for the active trip; drivers never receive the delivery or collection OTP from the API, so the customer must read it to them.
- **Customer portal / public tracking**: waiver coverage, remaining coverage, doorstep status and the customer-held OTPs.
- **Booking create**: doorstep and damage-waiver choices before confirmation; the server prices both.
- **Subscription page**: promo validation before subscribing, with the first-cycle discount shown.

Supporting API:

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/bookings/:id/delivery/assign` | mark a doorstep delivery assigned |
| `POST` | `/bookings/:id/delivery/en_route` | driver is on the way |
| `POST` | `/bookings/:id/delivery/delivered` | verify the customer delivery OTP |
| `POST` | `/bookings/:id/delivery/collected` | verify the customer collection OTP |
| `GET` | `/bookings/:id/evidence-chain` | verify the handover evidence hash chain |
| `POST` | `/subscriptions/validate-promo` | staff promo validation |
| `POST` | `/portal/subscriptions/validate-promo` | customer promo validation |

## Handover and damage claim flow

- **KYC documents**: a submitted KYC inspection is approved through `POST /inspections/:id/approve`; the UI no longer creates a second inspection when the button says “Approve documents”. If no inspection exists yet, the button explicitly says “Submit documents for approval”.
- **Damage claim panel** on handover and booking detail:
  - open or edit a claim from the return inspection;
  - see claim amount, waiver absorption and customer payable;
  - approve with a second person (same-person approval is blocked and explained);
  - create the booking invoice and link it to the claim;
  - open the linked invoice;
  - fully waived claims show that no invoice is needed.

## Design rules

- uses existing `card`, `field-label`, `Button`, `Badge`, `Select`, `Modal`,
  `Drawer`, `EmptyState`, `ErrorState` and brand/ink/surface tokens
- no duplicated socket connection; all live panels use the shared client
- server is authoritative: previews never mutate, and every confirm re-checks
  the server (reschedule, cancel, assignment, SOS)
- mobile-first stacking; 44px controls; visible focus and status text
