# P2 customer & driver differentiation — implementation status

This pass implements portal items 17–25 from `docs/CUSTOMER-DRIVER-PORTAL-AUDIT.md`.

## Delivered

### 17. Saved drivers and preferred vehicles
- `GET /portal/p2/saved-options` returns only drivers/vehicles from the signed-in customer's own trip history.
- `POST /portal/p2/preferences` validates IDs against that history and stores `savedDriverIds` / `preferredVehicleIds` on the customer record.
- Customer profile **Travel Preferences** now has save/remove controls for past drivers and vehicles.
- Booking page preselects a preferred available vehicle and still lets the customer override it.

### 18. One-tap rebook
- Completed trip detail has **One-tap rebook**.
- It opens `/customer/book?rebook=<bookingId>` with the previous trip, vehicle, package, pickup/drop, duration and driver mode prefilled.
- The customer confirms date, live server price and payment; no client-side price is trusted.
- Rebooked pickups are moved forward one week when the original date is in the past.

### 19. Customer–driver chat with masked contact
- `bookingmessages` persistence with `companyId`, `bookingId`, sender role/id/name, message and read markers.
- Customer: `GET/POST /portal/bookings/:bookingId/messages`.
- Driver: `GET/POST /drivers/me/bookings/:bookingId/messages`.
- Both endpoints enforce booking ownership and rate-limit writes.
- UI panels show masked phone numbers only; no full phone number is exposed in chat.
- Messages publish a `booking.message` realtime event; both chat panels invalidate on that event and keep a 12-second polling fallback.

### 20. Trip photo and evidence timeline
- Customer trip detail now shows a read-only timeline of pickup/return handover and inspection records.
- Media URLs are resolved through the existing signed/media helper; no local KYC image is re-exposed.

### 21. Driver navigation and route plan

Driver portal shell consistency and tenant/customer sync are documented in `docs/DRIVER-PORTAL-CONSISTENCY.md`.
- Driver duty page renders a time-ordered route plan for active trips.
- **Open multi-stop route** builds a Google Maps driving URL with pickup stops and final dropoff.
- Existing single-trip pickup/drop navigation remains available in the focus dock.

### 22. Fatigue and shift safety
- Already delivered in the driver critical pass: 8-hour rest resets duty clock, short breaks do not reset it, max-duty block and active-trip off-duty guard remain enforced.

### 23. Loyalty tiers, referrals and personalised offers
- Already delivered: server reward ledger, referral codes, offer claims and customer-specific offer eligibility remain in the portal.

### 24. Customer and driver PWA experiences
- Separate install manifests:
  - `/manifest-customer.webmanifest` → `/customer/dashboard`
  - `/manifest-driver.webmanifest` → `/driver/duty`
- Customer shell now has an install prompt and online/offline status banner.
- Driver shell retains its install prompt; existing service worker caches the app shell and leaves API/private media network-only.
- Driver offline queue and customer handover inspection queue remain active.

### 25. Analytics and funnels
- `GET /portal/analytics` returns completed trips, active trips, spend, outstanding balance, reward points, average rating, repeat status, monthly spend, service mix and a personal booking→completed→reviewed→rebooked funnel.
- Customer dashboard renders the analytics panel.
- Driver `/drivers/me/analytics` remains available for acceptance, on-time and completion rates.

## Verification

- Backend build: green.
- Backend tests: **46 suites / 194 tests passed**.
- Frontend typecheck/build: green.
- Frontend tests: **8 files / 26 tests passed**.
- Runtime API checks:
  - saved options/preferences persisted and validated;
  - customer analytics returned real counts;
  - customer and driver both read/sent the same booking chat;
  - masked phone values were returned.
- Runtime browser checks:
  - customer dashboard analytics rendered;
  - Travel Preferences saved-driver/vehicle panel rendered;
  - completed trip showed chat, evidence timeline, rebook and rebook-prefill;
  - driver duty showed route plan and passenger chat without application errors;
  - customer manifest switched to `/manifest-customer.webmanifest`.
- Pilot reconciliation remains green after the P2 schema/module changes.

## Remaining

See `docs/REMAINING-CAVEATS.md` for the consolidated non-critical caveat list.

- Push delivery and traffic/geocoding-aware route optimisation are provider-dependent; chat has realtime event invalidation plus polling, and navigation uses the existing Google Maps multi-stop route.
- P2 release-management item M9 (clean tree, tag, protected-main deploy, rollback evidence) is a human/release action, not a product-code gap.
