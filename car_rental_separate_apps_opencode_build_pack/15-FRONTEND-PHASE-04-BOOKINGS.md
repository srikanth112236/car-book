# Frontend Phase 04 --- Quotes, Pricing and Bookings

## Architecture Rules (Apply From Phase 01)

-   Feature modules: `features/quotes`, `features/bookings`, `features/availability`
-   **No file exceeds 800 lines** — booking wizard and detail must be split
-   All admin pages use the **modern sidebar AppShell**
-   Custom design-system forms/tables/calendar — no native HTML
-   Responsive + accessible (especially multi-step forms and calendar)

## Pages

-   quote list
-   quote detail
-   booking list
-   booking create
-   booking detail
-   booking calendar
-   availability

### Suggested component splits

``` text
features/bookings/
  pages/BookingCreatePage.tsx          # orchestrator only
  components/BookingWizard.tsx
  components/sections/
    CustomerSection.tsx
    TripSection.tsx
    VehicleSection.tsx
    PackageSection.tsx
    PricingSection.tsx
    DiscountSection.tsx
    RewardsSection.tsx
    PaymentSection.tsx
    ConfirmationSection.tsx
  pages/BookingDetailPage.tsx
  components/BookingStatusTimeline.tsx
  components/BookingPricingSummary.tsx
  components/BookingActivity.tsx
  pages/BookingCalendarPage.tsx
  components/CalendarToolbar.tsx
  components/CalendarDayView.tsx
  components/CalendarWeekView.tsx
  components/CalendarMonthView.tsx
```

## Booking Form

Sections:

1. Customer
2. Trip
3. Vehicle/category
4. Package
5. Pricing
6. Discount
7. Rewards
8. Payment
9. Confirmation

Each section is its own component. Wizard state lives in a hook, not a
giant page file.

## Booking Detail

Show via composed sections:

-   booking ID
-   customer
-   trip
-   vehicle
-   driver
-   status timeline
-   pricing
-   payments
-   invoice
-   notes
-   activity

## Important

Do not calculate authoritative totals locally.

Frontend may show estimates, but always request backend calculation
before confirmation.

## Calendar

Support:

-   day
-   week
-   month

Filter by:

-   branch
-   vehicle
-   driver
-   status

Calendar views must work inside the sidebar layout without overflow.
On mobile, prefer day view + filters drawer.

## Design Notes

-   Custom stepper / wizard chrome (not browser-default fieldsets)
-   Clear conflict / validation error presentation from API
-   Sticky action bar for create/save on smaller screens

## Acceptance

-   Staff can create and manage bookings
-   Conflict errors from backend are clearly displayed
-   No component exceeds 800 lines
-   Modern sidebar + custom UI throughout
-   Responsive and accessible wizard, list, detail, and calendar
