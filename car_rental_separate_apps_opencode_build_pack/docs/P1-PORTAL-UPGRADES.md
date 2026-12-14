# P1 customer & driver portal upgrades — implementation status

This pass implements the ten P1 portal items from `docs/CUSTOMER-DRIVER-PORTAL-AUDIT.md` without reintroducing demo data. Server-owned values remain the source of truth; unavailable data is shown as unavailable.

## Delivered

### 7. Customer instant booking + real checkout
- New `/customer/book` page loads live availability from `GET /public/booking/availability`.
- Customer uses their saved profile name, mobile and email; the server finds or creates the tenant-scoped customer record.
- Booking creation still goes through the server pricing/coupon path. The client never sends a price.
- Razorpay order creation and signature verification use the existing public booking endpoints.
- The quote request remains available for custom trips that are not standard packages.
- Coupon codes are accepted by `POST /public/booking` and validated by `BookingsService` against the tenant's `Discount` records.

### 8. Live trip map + public share link
- `GET /portal/bookings/:bookingId/share` issues a signed, read-only guest tracking token (7 days).
- The link points at `/book/track/:bookingId?token=...`; it does not require customer login and does not expose staff data.
- Customer trip detail and the public tracking page render an OpenStreetMap embed for the latest telematics position, plus the existing Google Maps fallback link.
- The trip detail page has a **Share live trip** action using the native share sheet or clipboard.

### 9. Invoice/receipt wallet
- `GET /portal/receipts` returns the customer's invoices, payment receipts, refunds and related booking references.
- The invoice page now has **Tax invoices** and **Payment receipts** tabs.
- Invoice and receipt modals can generate a PDF via the existing `downloadElementAsPdf` helper.
- `POST /portal/bookings/:id/payment/order` and `POST /portal/bookings/:id/payment/verify` enable real Razorpay checkout for an outstanding trip balance.
- Manual payment-reference submission remains as a separate, clearly labelled fallback.

### 10. Real loyalty, offers and reviews
- `CustomerReview` and `OfferClaim` collections are registered in the portal module.
- `POST /portal/reviews/:bookingId` only accepts completed, owned trips; it upserts the review and recalculates the assigned driver's rating.
- `GET /portal/reviews` returns the customer's published reviews.
- `POST /portal/offers/:offerId/claim` persists the claim and reserves the offer code when the offer carries one.
- `GET /portal/offers/claims` returns the customer's claims.
- `POST /portal/rewards/redeem` previews the configured points-to-value rule, deducts points through `RewardsService`, and reduces the booking discount/total/balance in the same operation.
- The rewards page now redeems against a real outstanding trip balance instead of local-only voucher previews.

### 11. Customer damage-dispute UI
- `DamageDisputePanel` lists the return inspection's damage claim and exposes `POST /portal/inspections/:id/dispute`.
- It shows claim amount, waiver absorbed, customer payable and dispute status from the server.

### 12. Driver roster / break / vehicle readiness
- `PATCH /drivers/me/status` remains the persisted break/duty switch.
- `GET /drivers/me/readiness` returns the driver's published shift fields, active trip, assigned vehicle, odometer, fuel type, vehicle documents and compliance dates.
- Driver availability now renders real vehicle/readiness data and explicitly says when no roster or vehicle has been published.

### 13. Driver dispatch accept/decline queue
- Acknowledge remains server-confirmed.
- Decline opens an accessible reason dialog and rejects the active ride through `POST /rides/:id/action`; the backend returns the trip to dispatch and releases the driver.
- If no ride record exists, the UI blocks the action and asks the driver to contact dispatch rather than mutating the booking blindly.

### 14. Driver offline trip flow
- Start/arrive/progress/complete actions that fail because of connectivity are queued in tenant/user-scoped local storage with an explicit “saved offline” message.
- Return-inspection + completion pairs are queued together.
- `OfflineSyncBridge` retries queued driver actions on reconnect, alongside the existing handover queue.
- Queued actions are visible in the duty console with a retry warning; they are never presented as already synced.

### 15. Notification preference centre
- Customer profile now saves email, SMS, WhatsApp, push, transactional and marketing preferences.
- `NotificationsService` enforces channel and marketing preferences for customer-targeted notifications; safety/support messages remain exempt from the transactional opt-out.
- Preferences are still stored in the tenant-scoped customer record.

### 16. Accessibility / design system pass
- Shared modal now locks background scroll, traps focus, handles Escape and restores focus on close.
- Customer portal has a skip-to-content link and a named main landmark.
- Shared small buttons meet the 44px touch-target baseline.
- Rating stars have accessible names and pressed state.
- Existing `prefers-reduced-motion` and focus-visible rules remain in the global stylesheet.

## Runtime verification completed

Local runtime verification was run against the seeded `comp_demo_seed01` tenant with MongoDB and the local API:

- Customer login → track → dashboard.
- Instant booking availability returns real vehicles and packages; package filter now works for legacy packages without `assetClass`.
- Booking detail loads live telematics and renders the OpenStreetMap embed.
- Share link returns a signed token; the public tracking route loads without customer login and renders the map.
- Invoice/receipt wallet loads invoices, payments and refunds; receipt modal and PDF action render.
- Rewards page loads the real aggregate ledger; redemption updates points, discount, tax, total and balance.
- Offer claim persists; only verified `Discount` codes are exposed as usable coupons.
- Review submission persists and appears in the review list.
- Damage claim panel loads a return inspection claim; dispute submission persists and shows “Dispute under review”.
- Driver login → readiness, safety, earnings, break (`Off Duty`) and resume (`Available`) all return 200.
- Notification preference update persists; a marketing email to a customer with `emailNotify=false` is suppressed rather than reported delivered.
- Razorpay balance-order creation returned a real test order.
- Lighthouse accessibility baseline on the customer trip page improved after darker tokens/badges, semantic list fix and target-size fix.

## Driver critical hardening

The driver critical audit was implemented and verified:

- **Canonical driver status adapter**: driver action labels (`Assigned`, `Accepted`, `Arrived`, `In Progress`, `Completed`) are now derived from the backend state machine, so Accept/Arrived/Start buttons remain available after refresh.
- **Realtime assignment**: driver duty and dispatch pages listen to `notification`, `driver.assigned`, `driver.accepted`, `driver.arrived`, `ride.started`, `ride.completed` and `booking.status_changed`, with a 30-second polling fallback.
- **Server payroll ledger**: `driverpayrolls` stores monthly payroll per driver. Drivers read `/drivers/me/payroll`; admins generate and approve/paid via `/drivers/payroll` and `/drivers/payroll/:id`. The old local-storage payroll roster was removed.
- **SOS safety**: SOS now works without an active trip/vehicle, is queued offline, creates a critical incident and fans out an idempotent control-room notification to tenant admins/ops instead of notifying the driver.
- **Offline conflict protection**: queued actions carry an idempotency key, check the current ride state, stop automatic retry on permanent conflicts, and show a separate failed-action warning. Offline accept/decline is supported.
- **Fatigue protection**: short Off Duty → Available toggles no longer reset `dutyStartedAt`; only an 8-hour rest starts a new duty session. Trip start is blocked when the driver reaches `maxDutyHours`. Going off duty with an active trip is blocked.
- **Driver identity hardening**: explicit `userId`/`driverId` wins; staff/customer phone/email is no longer used to infer a driver. Driver creation blocks duplicate email/phone, login URL uses `WEB_URL`, and driver deletion/sync only targets the linked DRIVER account.
- **Driver shell**: `/driver` now uses a dedicated responsive `DriverShell` with a bottom navigation on mobile instead of the admin sidebar.
- **Driver payroll UI**: server-backed admin payroll page with month generation, bonus/deduction edits, approval, paid status and driver earnings history.
- **Driver form**: admin can set `maxDutyHours` per driver.

Verification: backend build, 46 suites / 194 tests passed; frontend typecheck/build and 21 tests passed. Runtime checks: driver payroll returns real base/trip/allowance/net values, SOS works without an active trip, fatigue clock survives a short break, payroll generation and approval work.

## Driver high-priority hardening

- **Server-scoped driver queues**: `/bookings?scope=active|driver_open|history&sort=scheduledAt` is used by duty, dispatch and history screens; history now has server pagination.
- **Duty focus**: duty shows active assignments only, ordered by scheduled time. The focus dock receives the full ISO pickup timestamp.
- **Vehicle readiness outside an active trip**: readiness falls back to the driver's default/recent vehicle and reports `assignmentSource`.
- **Driver feedback**: `/drivers/me/feedback` returns the driver rating and recent published reviews; trip history displays the driver-level rating and feedback.
- **Contact policy**: `/drivers/me/contact/:bookingId` supports tenant-configured contact masking/relay (`bookingRules.driverContactMasking`, `driverRelayPhone`) and the driver UI has Call and WhatsApp actions.
- **Roster and requests**: `/drivers/me/roster` returns the next 7 days; drivers can request leave or shift swap via `/drivers/me/shift-requests`; admins review via `/drivers/shift-requests` and the Driver 360 Roster tab. Approving a swap writes per-date roster overrides for both drivers, and rejecting it removes them.
- **Better field forms**: allowance claims and incident reports now use proper modals instead of `window.prompt`.
- **Audit coverage**: driver create/update/status/self-profile, shift requests and document review now write audit rows.
- **Document approval**: driver document changes set `documentReviewStatus=pending`; admins approve/reject from the driver Documents tab.
- **Credential URL**: driver creation returns a `WEB_URL`-based login URL, not a hard-coded localhost URL.

Verification: backend build, 46 suites / 194 tests passed; frontend typecheck/build and 8 files / 26 tests passed. Runtime checks: 7-day roster, leave request + admin approval, masked contact relay, recent-assignment readiness fallback, rating feedback, and document approval all worked.

## Driver medium/small hardening

- **Status terminology and availability**: driver duty uses `Off Duty` consistently; backend `availability` is derived from status, and eligible/available driver queries now trust `status` instead of a stale flag.
- **Driver self-service profile**: `/driver/profile` is a dedicated dossier page backed by `GET/PATCH /drivers/me`, readiness and feedback, with contact, emergency, licence and compliance fields.
- **Pickup passcode privacy**: the duty start-trip dialog masks the customer passcode until the driver explicitly reveals it.
- **Navigation**: the focus dock now offers separate pickup and drop navigation links.
- **Incident history**: the duty console lists recent vehicle incidents, not only live safety alerts.
- **Support contact**: drivers get call/email control-room actions from the duty console.
- **Admin preview safety**: driver-only write actions are read-only for admin preview users, and `/drivers/me/readiness` is not called in preview mode.
- **Accepted-trip release and no-show**: drivers can release an accepted/arrived trip with a required reason (`Reject`) or record a customer no-show after arrival (`NoShow`); the backend returns the trip to dispatch, releases the driver and preserves an audit trail.
- **Feedback disputes**: `POST /drivers/me/feedback/:id/dispute` records a reason and audit row; trip history exposes a dispute dialog.
- **Driver analytics**: `GET /drivers/me/analytics` returns 90-day acceptance, on-time and completion rates; trip history shows completion/acceptance/on-time values.
- **Driver 360 timeline**: `GET /drivers/:id/timeline` combines bookings, rides, allowances, incidents, reviews and audit changes in the admin Driver 360 tab.
- **PWA install**: the dedicated driver shell exposes the browser install prompt and a notification bell.
- **Quiet driver session**: driver sessions skip branch/entitlement bootstrap calls that they cannot access, removing 403 console noise.

Verification: backend build and 46 suites / 194 tests passed; frontend typecheck/build and 8 files / 26 tests passed. Runtime checks: driver login, self-profile, trip history analytics, 360 timeline, feedback-dispute route, public company contact and driver browser pages (duty/profile/trips) loaded without application console errors.

## Not included in this batch

- Live driver chat, translated language packs and a dark/light theme toggle are product features rather than defect fixes and remain P2.
- Automatic reassignment after an acceptance timeout still needs a dispatch policy decision; declined/unaccepted work can be returned to the dispatch queue manually or by the existing no-show sweep.

## Known caveats

- Browser/UAT on seeded tenant should be re-run after final deployment because local QA accounts were removed.
- The accessibility score is a baseline, not a full screen-reader or manual keyboard audit.
- Offer claims without a matching active `Discount` are recorded as reservations; they do not fabricate a coupon code.
- Legacy booking snapshots may use `taxes` instead of `tax`; redemption now handles both and keeps tax/total consistent.
- Driver offline retry is implemented and build-verified, but a real weak-network device test is still required.
