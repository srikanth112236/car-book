# Backend Phase 04 --- Quotes, Pricing and Bookings

## Booking Types

-   one-way
-   round-trip
-   local package
-   hourly
-   outstation
-   airport transfer
-   manual/custom

## Quote

Support: - quote number - customer - lead - trip - vehicle category -
package - line items - subtotal - discount - reward redemption - tax -
total - validity - status

## Pricing Service

Pricing must happen on the server.

Support: - base fare - included KM - extra KM - included hours - extra
hours - driver charge - toll - parking - airport fee - night charge -
custom charges - tax

## Packages

Configurable: - package name - vehicle category - hours - KM - base
price - extra KM - extra hour - driver allowance - active period

## Booking

Fields: - bookingNumber - customerId - leadId - quoteId - companyId -
branchId - trip details - vehicleId - driverId - packageId - pricing
snapshot - discount snapshot - reward snapshot - payment summary -
status - cancellation - notes

## State Machine

``` text
Draft
Pending
Confirmed
Driver Assigned
Driver Accepted
Driver Arrived
Ride Started
Ride In Progress
Completed
```

Other:

``` text
Cancelled
No Show
Refunded
```

## Availability

Before confirmation check: - vehicle conflict - driver conflict -
maintenance - blocked vehicle - date/time overlap - branch

Re-check at final confirmation.

## Acceptance

No double-booking. Server owns totals. Invalid state transitions
rejected.
