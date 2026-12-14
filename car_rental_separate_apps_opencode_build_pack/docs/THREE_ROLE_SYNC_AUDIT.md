# Three-Role Sync Audit — Tenant / Driver / Customer

**Scope:** static audit of the NestJS backend and React frontend in this repository.
**Date:** 2026-11-22
**Verdict:** functionally broad, but **not go-live safe**. The three roles do not currently share one authoritative state machine or one realtime delivery model. Multiple writers update the same business objects, and several role-specific reads are projections that hide or fabricate state.

> Paths are relative to `car_rental_separate_apps_opencode_build_pack/`.
> `BE:` = `car-rental-backend/src`, `FE:` = `car-rental-frontend/src`.

---

## 0. Security hardening applied (2026-11-22)

The following P0/P1/P2 items from the register below have been fixed in code and covered by tests:

1. `PATCH /bookings/:id/assign` now requires `drivers.assign`, rejects driver users, and requires `bookings.confirm` to override conflicts.
2. `POST /bookings/:id/contract/sign` now requires `bookings.edit` and rejects driver users.
3. Platform scope is derived from the platform workspace (`companyId = platform_global`) or `isPlatformSuperAdmin`, never from a tenant role label. Tenant roles named `SUPERADMIN` / `Support` / `Billing Manager` / `Sales Partner` are now coerced to `STAFF` for claims/display and denied platform handlers.
4. Tenant role creation/update rejects reserved platform names, unknown permissions, `*` from non-owners, and permissions the actor does not hold.
5. Users can no longer be created without a role; the role label fallback is `STAFF`; legacy wildcard is limited to the registered tenant owner.
6. `users.update` blocks self role changes by non-owners and cross-role escalation; role/branch changes bump `tokenVersion` and force socket reconnect.
7. All tenant `/saas/*` reads and mutations now require `settings.manage`.
8. Login rejects non-active accounts, honours `companyId`, and refuses to guess when one phone/email spans multiple workspaces.
9. Driver ↔ User and Customer ↔ User links are now explicit (`userId`/`driverId`/`customerId`) with lazy backfill; driver email/phone edits sync the login; customer resolution is deterministic and fails closed on duplicates.
10. Portal subscription payments are scoped to the caller; portal KYC sync is tenant-scoped; portal customer tokens cannot cross tenants.
11. Socket handshakes re-check `status` and `tokenVersion`; access changes disconnect the principal's sockets.
12. Staff creation UI now requires a role.
13. Client-supplied discount amounts are rejected. Bookings and quotes accept only a `discountCode`, which the server validates (active, date window, usage, per-customer, min spend, customer/vehicle/package applicability) and uses to compute the amount. The quote stores a `discountSnapshot` that the booking conversion carries forward.
14. Portal handover video now requires an owned `bookingId`; KYC upload is restricted to customers or KYC reviewers.

Remaining items in this document are still open.

---

## 0.6 Experience layer applied (2026-11-22)

- Added the tenant admin **Command Center** at `/admin/command-center`: live unassigned/at-risk/overdue/payment/document queues, reason + one action per row, filtering, bulk selection, daily digest, unified booking timeline drawer and reassignment impact preview.
- Added `GET /ops/command-center`, `/ops/digest`, `GET /bookings/:id/timeline`, `/assignment-options`, `/assignment-impact`.
- Added a driver focus dock: status, pickup countdown, navigate/call, earnings, and an audited SOS that creates a critical incident and pages operations.
- Added `GET /drivers/me/earnings`, `POST /drivers/me/sos`.
- Added customer trip premium panels: live ETA, transparent price breakdown, deposit/refund tracker, reschedule availability preview and cancellation policy preview.
- Added `GET /portal/bookings/:id/cancellation-preview`, `/reschedule-options`, `/money`, and ETA fields on tracking.
- Removed the prompt-based customer reschedule/cancel flow from the booking detail page.

---

## 0.5 Week 6–8 applied — pilot operations (2026-11-22)

- Added `provision-pilot.js` to top up one tenant to 10–20 vehicles, 5–10 drivers and 20–50 customers idempotently, with linked driver/customer logins and a pilot package.
- Added `PilotReconciliationService` + `/pilot/*` endpoints. Daily reconciliation compares bookings, allocations, vehicle status, driver status and availability slots, heals drift through the state reconciler, and stores a pass/fail report per tenant/day.
- Added realtime delivery telemetry: server events carry `at`, the frontend acks each event, and `/health/realtime` exposes p50/p95/p99 with a 2s pilot threshold.
- The pilot gate requires zero double-bookings, zero stuck assets older than 5 minutes, event p95 < 2s with >= 20 samples, and zero cross-tenant leaks with fresh pen-test evidence.
- Added `pilot-reconcile` to the maintenance registry/BullMQ parity set (16 jobs).
- Added `pilot-reconcile.js` for external cron/manual runs and `docs/WEEK6-8-PILOT-RUNBOOK.md` with the two-week cadence, UAT commands and sign-off checklist.

---

## 0.4 Week 5 applied — production readiness (2026-11-22)

- One maintenance-job registry now drives both the in-process scheduler and BullMQ. Startup compares registered schedulers to the registry, exposes `parity` on `/health/queue` and `/health/ready`, runs an in-process fallback for missing jobs, and fails boot in strict production mode.- `SCHEDULER_PARITY_STRICT`, `BULLMQ_REQUIRED` and `REQUIRE_REDIS` are documented in `docs/WEEK5-PRODUCTION-READINESS.md`.
- Added the 100-concurrent-booking k6 gate: creates a booking per VU on unique future slots, then cancels it through the state machine.
- Added the 1,000-socket Socket.IO load harness with connect-rate and p95 thresholds.
- Added `scripts/chaos-drill.js` for Redis-down, worker-down and duplicate-payment-retry drills, plus unit tests for queue degradation and scheduler parity.
- Added `scripts/pen-test-cross-tenant.js` for two-tenant read/mutation isolation with evidence output.
- Added `docs/WEEK5-PRODUCTION-READINESS.md` with pass criteria, evidence checklist and rollback.

---

## 0.3 Week 4 applied — handover + money + offers (2026-11-22)

- Customer handover evidence is now additive: it can never overwrite an approved/submitted staff handover, odometer, damage lines or signatures. Customer evidence is stored under `customerEvidence`/`customerInspectionId`.
- Driver return submission no longer self-approves. It lands as `submitted` and requires a second team member, matching the staff maker-checker rules.
- QR tokens are purpose-bound. `qrPassToken` is display-only; pickup verification accepts only `qrPickupToken`, return only `qrReturnToken`. Customer QR verification now persists `qrPickupVerifiedAt`/`qrReturnVerifiedAt` and emits `booking.handover_updated`.
- Damage claims now bill: approving a claim appends a `kind: 'damage'` line, increases `pricingSnapshot.total` and `paymentSummary.balance`, and stores `damageCharges`. Double-billing the same inspection is rejected. Linking an invoice no longer resets the claim to `proposed`.
- Completion gates now also require:
  - no proposed/approved-unbilled damage claim
  - deposit resolved (`released`/`forfeited`, not `held`)
- Deposit `hold`/`release`/`forfeit` now writes a `DepositTransaction` ledger row, in addition to the existing gateway hold path.
- Coupon redemption is atomic at payment time: the booking snapshot code is authoritative, usage limits are checked in the update predicate, and each booking can redeem a code once (`couponRedeemedAt`). Per-customer usage counts `Paid` + `Partially Refunded` payments.
- A full refund releases one coupon redemption; partial refunds keep it counted.
- GST invoice fix: tax-inclusive invoices now store the gross `subtotal` and discount separately instead of storing the already-discounted value. `taxableValue` and `damageTotal` are stored explicitly.
- Refund release remains wired to the Week 2 release matrix via `releaseAfterRefund`.

Behaviour changes:
- Drivers can no longer close a return by themselves; staff approval is required.
- Customer handover uploads cannot replace an approved handover.
- The general `qrPassToken` is no longer accepted for pickup/return verification.
- A held deposit blocks completion until released or forfeited.
- A proposed/unbilled damage claim blocks completion; approving it increases the amount due.

---

## 0.2 Week 3 applied — identity + realtime (2026-11-22)

- Login, refresh, workspace switch and `/auth/me` now resolve and persist the Driver/Customer profile link (`driverId`/`customerId`) and include `isDriver`/`isCustomer` in the user payload and JWT.
- Legacy rows are linked on first login without a migration.
- Socket rooms are principal-based: staff get `company:`/`branch:`, drivers get `driver:<driverId>`, customers get `customer:<customerId>`. Drivers and customers no longer join branch rooms.
- A normalised `customer-phone:<last10>` room remains only as a fallback for legacy events that carry a phone rather than a customer id.
- `EventsService` routes `driverId` → `driver:<id>`, `customerId` → `customer:<id>`, and falls back to the phone room.
- Booking, inspection, ride and payment events now carry `customerId`, `driverId` and `vehicleId` where available.
- In-app notifications resolve the driver's user id and target the customer by `customerId`, so both receive live notification records.
- The frontend now has exactly one Socket.IO client (`lib/socket.ts`). `RealtimeSocketProvider`, staff store, customer store, notification popover and customer hook all use it; `useRealtime` re-subscribes correctly when the socket is created or replaced.
- Handover events are bridged through `POST /realtime/handover`. The server validates that the actor is the booking's customer, assigned driver, or branch staff, then publishes `booking.handover_updated` to the right principal rooms. BroadcastChannel remains only as an instant same-browser optimisation.

---

## 0.1 Week 2 applied — state machine + release matrix (2026-11-22)

- New `BookingStateService` is the single writer for booking status. It adds `statusVersion` optimistic concurrency and a `409 Conflict` on stale writes.
- Every terminal state (`Completed`, `Cancelled`, `No Show`, `Refunded`) runs one release matrix: availability slots, booking allocations, driver idle check, derived vehicle status, `assetsReleasedAt`, and waitlist offer.
- Wired the state service into staff transitions, inspections (pickup/return approval), driver ride actions, finance auto-complete/refund, and customer cancel/reschedule.
- Completion now requires a **staff-approved** return handover plus a settled balance and no pending/failed payments.
- Reschedule now re-keys availability slots and the allocation ledger atomically, and supports same-time no-op reschedules.
- No-show sweep now covers `Pending`, `Confirmed`, `Driver Assigned`, `Driver Accepted`, `Driver Arrived` and still applies branch no-show penalties/deposit forfeiture.
- New abandoned-guest sweep cancels `Pending` public bookings with no payment after `GUEST_PAYMENT_TTL_MINUTES` (default 30) and releases the vehicle.
- `releaseAsset` accepts an optional `sourceId`; booking reassignment no longer frees another booking's allocation.
- New reconciler releases unreleased terminal bookings, backfills missing allocations, re-derives vehicle status, repairs driver status, and runs every 10 minutes.
- Scheduler parity fixed: BullMQ now registers outbox, renewal tasks, recurring materialization, incident SLA, audit-chain verification, approval reminders/digest, abandoned bookings and asset reconciliation in addition to the previous five jobs.

Behaviour changes to note:
- A booking cannot be completed without an approved return handover.
- A trip that never started must be started before normal completion; staff return approval for `Driver Arrived` is the only audited exception.
- `statusVersion` is now written by all paths; any external integration that calls `PATCH /bookings/:id/transition` still works, but stale clients receive `409`.

---

## 1. How the three roles actually connect

### 1.1 Identity — three IDs joined by string matching

| Principal | Auth record | Business record | Link |
|---|---|---|---|
| Tenant admin / staff | `users` | roles, branches | `roleIds` + `WorkspaceMembership` |
| Driver | `users` (role `DRIVER`) | `fleet/driver` | **e-mail match** (`BE:fleet/fleet.service.ts:1023-1031`, `BE:bookings/bookings.service.ts:1847-1854`) |
| Customer | `users` (role `CUSTOMER`) | `crm/customer` | **e-mail or last-10-digit phone heuristic** (`BE:portal/portal.service.ts:109-129`) |
| Guest customer | none | `crm/customer` | guest token only (`BE:portal/public-booking.service.ts:456-462`) |

Problems:

- `AuthUser` does not carry `phone` (`BE:common/decorators/current-user.decorator.ts:3-18`, guard builds it at `BE:common/guards/jwt-auth.guard.ts:200-216`), so the phone branch of `driverForUser()` is dead code.
- Driver and Customer schemas have **no `userId`/`driverId`/`customerId` foreign key** (`BE:fleet/schemas/driver.schema.ts`, `BE:crm/schemas/customer.schema.ts`, `BE:users/schemas/user.schema.ts`).
- Updating a driver's e-mail does not update the linked `User` (`BE:fleet/fleet.service.ts:1362-1375`), so the driver loses `/drivers/me`, duty, rides and history.
- Customer phone is not unique per tenant (`BE:crm/schemas/customer.schema.ts`), and `+91 98765 43210` / `9876543210` can both exist. `customerForUser()` uses an unanchored regex and `findOne` without ordering → wrong customer can be resolved.
- Login ignores the `companyId` argument and the target role (`BE:auth/auth.service.ts:221-249`). The same phone in two tenants resolves to whichever document Mongo returns first.
- `driverId`, `customerId`, `isDriver` are never put in the JWT or `/auth/me` (`BE:auth/auth.service.ts:124-136, 402-421`), although the frontend expects them (`FE:features/auth/hooks/useLogin.ts:10`, `FE:features/drivers/pages/DriverDutyPage.tsx:28`).

**Result:** identity sync is "best effort". Rename a driver or reformat a phone number and the three portals stop agreeing about who the person is.

### 1.2 Data ownership

- **Tenant admin/staff** can write bookings, quotes, fleet, drivers, offers, finance, settings. This is the only role with a complete picture.
- **Driver** writes own booking transitions, ride actions, duty status and return inspection.
- **Customer** reads through `customerForUser()` and writes cancel/reschedule, KYC/handover, payment reference, support, profile.

There is no shared command layer. Each portal writes the same Mongo documents through different services.

### 1.3 Realtime transport

One Socket.IO namespace `/realtime` (`BE:notifications/realtime.gateway.ts:43`). Rooms:

| Room | Who joins | Notes |
|---|---|---|
| `company:<id>` | only `allBranches === true` staff, **not driver/customer** (`:129-136`) | global staff stream |
| `branch:<id>` | **any** JWT with `branchIds`, including drivers and customers | branch-wide, not role-scoped |
| `user:<userId>` | every authenticated user | targeted delivery works |
| `customer:<phone>` | user whose JWT phone matches, or admin | raw phone string, no normalisation |
| `partner`, `support`, `superadmin` | platform roles | |

`EventsService.publish()` emits to company + branch + superadmin, and to customer **only if `payload.customerPhone` exists** (`BE:events/events.service.ts:63-88`). No event targets a driver room.

The outbox stores events but is consumed only for **tenant webhooks**, not for websocket/notification replay (`BE:common/outbox/outbox.service.ts:84-171`).

### 1.4 Frontend realtime has two competing clients

1. `RealtimeSocketProvider` — real Socket.IO client, connects on login and invalidates React Query keys (`FE:shared/providers/RealtimeSocketProvider.tsx:60-178`).
2. `lib/socket.ts` singleton + `useRealtime()` — a second Socket.IO client (`FE:lib/socket.ts:20-65`), also connected by `store.ts`, `NotificationsPopover` and the customer store.
3. `realtime-handover.ts` — a **browser `BroadcastChannel` + DOM event only** (`FE:shared/lib/realtime-handover.ts:28-78`). No server call.

Consequences:

- Duplicate sockets and duplicate "⚡ event" toasts.
- `useRealtime()` subscribes only if `socket.connected` is already true at mount and never re-subscribes on connect (`FE:lib/socket.ts:56-58`) → listeners can silently never attach.
- Handover "realtime" only works between tabs in the same browser profile. Admin on desktop and customer on phone never see each other until refresh.

---

## 2. Realtime delivery matrix (what actually arrives)

| Event | Global staff | Branch staff | Driver | Customer |
|---|---|---|---|---|
| `booking.created` | ✅ | ✅ if `branchId` | ⚠ only via shared branch room | ❌ |
| `booking.confirmed` / `booking.cancelled` / `booking.status_changed` | ✅ | ✅ | ⚠ shared branch room | ❌ |
| `driver.assigned` | ✅ | ✅ | ⚠ shared branch room, not targeted | ❌ |
| `driver.accepted` / `driver.arrived` / `ride.started` / `ride.completed` | ✅ | ✅ | ⚠ shared branch room | ❌ |
| `inspection.submitted` / `approved` / `rejected` | ✅ | ✅ | ⚠ shared branch room | ❌ |
| `payment.received` / `invoice.created` | ✅ | ✅ | ❌ | ❌ |
| `lead.created` / `lead.assigned` | ✅ | ✅ | n/a | n/a |
| `notification` | ✅ | — | ✅ only when `userId` set | ❌ when only `customerId` set |
| Handover KYC/QR/pickup/return UI events | ❌ | ❌ | ❌ | ❌ (BroadcastChannel only) |

Root causes:

- Customer events never include `customerPhone` in booking/ride/inspection payloads (`BE:bookings/bookings.service.ts:1674-1677, 2309-2327, 2524-2529`; `BE:inspections/inspections.service.ts:236-243, 353-360, 556-564`).
- Customer notifications are stored with `customerId`, but delivery emits only to `emitToCompany` and `emitToUser(userId)` (`BE:notifications/notifications.service.ts:211-224`). There is no `emitToCustomer(customerId)`.
- Driver events are not addressed to `user:<driverUserId>` or `driver:<driverId>`. Drivers receive the shared branch stream, which also leaks other drivers' and customers' data.
- `booking.handover_updated` is subscribed by the frontend (`FE:shared/providers/RealtimeSocketProvider.tsx:90`) but **never published by the backend**.

---

## 3. Domain-by-domain audit

### 3.1 Lead → quote → booking

**Works:** lead creation from public form, scoring, round-robin/specific assignment, quote conversion guarded by an atomic `status: Converted` flip (`BE:bookings/bookings.service.ts:1646-1657`), lead event stream.

**Gaps:**

- Lead assignment notifications are correctly targeted (`assignedUserId`), but quote events (`quote.sent`, `quote.accepted`) only reach the company room. A branch-restricted sales rep or the customer does not get them live.
- Converting a quote/lead to a booking writes `lead.status = 'Confirmed'` directly without a lead activity entry (`BE:bookings/bookings.service.ts:1658-1667`). The CRM timeline and the booking timeline disagree.
- Public lead → customer conversion upserts a `User` by phone/e-mail with `allBranches: true` and no uniqueness guard against a staff account (`BE:crm/crm.service.ts:625-642`). A staff e-mail collision can attach a portal invite/password reset to the staff account (`:720-745`).
- No SLA/escalation on unassigned or stale leads except the generic follow-up task.

### 3.2 Booking state machine

The transition table is defined once (`BE:bookings/schemas/booking.schema.ts:20-38`) and enforced in `bookings.transition()` (`BE:bookings/bookings.service.ts:2255`). But `Booking.status` has **no enum** (`:72`), and at least eight code paths write it directly:

| Writer | Location | Bypasses |
|---|---|---|
| `assignVehicleDriver` | `BE:bookings/bookings.service.ts:2472` | `canTransition` |
| `markOverdueNoShows` | `:2189` | transition gates |
| `inspections.applyApproved` | `BE:inspections/inspections.service.ts:532, 550-553` | completion gates, asset release |
| `fleet.rideAction` | `BE:fleet/fleet.service.ts:1575-1663` | `canTransition` on most steps |
| `finance.recordPayment` | `BE:finance/finance.service.ts:173-184` | completion gates |
| `finance.applyRefundLedger` | `:1141` | release logic |
| `portal.cancelCustomerBooking` | `BE:portal/portal.service.ts:1057` | availability/policy/release/events |
| `portal.rescheduleCustomerBooking` | `:1029` | availability check and slot re-key |

Additional defects:

- Completion gate accepts **any** `returnHandover.inspectionId`, including a customer-submitted one (`BE:bookings/bookings.service.ts:1791-1795`).
- `inspections.applyApproved` completes a booking without releasing vehicle, driver, allocation or slot (`BE:inspections/inspections.service.ts:550-555`).
- Customer submit rewrites an approved pickup handover to `submitted` with `damage: []` (`BE:inspections/inspections.service.ts:336-351`).
- No optimistic concurrency/version. Two staff devices doing pickup/return concurrently last-write-wins.
- No-show sweep only scans `Confirmed` and `Driver Assigned` (`BE:bookings/bookings.service.ts:2180-2183`); `Driver Accepted`, `Driver Arrived`, `Pending` are never swept.
- Abandoned guest booking: booking is `Pending` but the vehicle is set `Assigned` immediately (`:1610, 1621-1626`), and there is no expiry job. The vehicle is locked forever if the guest closes the tab.
- Reschedule changes `scheduledAt` only; old slot/allocation stay, new time is unreserved → double-booking is possible (`BE:portal/portal.service.ts:1029`).
- Customer cancel sets `Cancelled` only; no slot release, allocation release, vehicle/driver release, waitlist offer, cancellation policy, or event (`:1057-1075`).

### 3.3 Fleet / vehicle / driver

**Good:** availability slots with unique key and transaction, asset locks (`withBookingAssetLocks`), compliance gates (`assertVehicleDispatchable`, `assertDriverEligible`), allocation ledger.

**Gaps:**

- Vehicle status is written by four different code paths with blind `$set`: create (`:1621`), assign (`:2486`), release (`:2351`), ride action (`BE:fleet/fleet.service.ts:1612, 1634`), plus allocation-derived refresh (`BE:common/allocation/asset-allocation.service.ts:81-124`). An `On Trip` vehicle can regress to `Assigned` when a future booking is created.
- `releaseAsset()` releases **every** active allocation for that vehicle, not just the booking being changed (`BE:common/allocation/asset-allocation.service.ts:66-72`). Reassigning booking B can free vehicle V while booking A still uses it.
- Driver status `'On Trip'` is written by `rideAction` (`BE:fleet/fleet.service.ts:1611`) but is **not in the driver enum** (`BE:fleet/schemas/driver.schema.ts:51`), so a later full `save()` can fail validation.
- Driver `Reject` only resets the booking to `Confirmed`; the driver remains `Assigned` with `availability: false` and no event (`BE:fleet/fleet.service.ts:1591-1595`).
- `complete` releases vehicle and driver unconditionally, even if they are active on another booking (`:1633-1637`).
- Availability slots are never released on `Completed` (`BE:bookings/bookings.service.ts:2338-2343`), only on cancel/no-show/refund.
- Driver role holds `bookings.view` (`BE:roles/roles.service.ts:84-98`), which unlocks branch-wide `/contracts`, `/bookings/exceptions` and `/dispatch/board` with other customers' PII.
- Driver handover data is removed by `sanitizeBookingForUser` because the Driver role has no `inspection.view` (`BE:bookings/bookings.service.ts:1745-1747, 1828-1835`), so `DriverDutyPage` can never show the pickup odometer or checklist.

### 3.4 Offers / discounts

There are **four disconnected promotion systems**:

1. Tenant `Offer` (banner) — created/listed/status only; never applied to pricing (`BE:finance/finance.service.ts:1510-1538`).
2. Tenant `Discount` (coupon) — validated by an advisory `POST /discounts/validate`, which returns a number.
3. Platform `PlatformOffer` — never read by SaaS checkout.
4. `SaaSPromo` + `TenantCustomDiscount` — the only codes actually used, by subscription billing.

Critical issues:

- `CreateBookingDto.discount` is a plain number (`BE:bookings/dto/booking.dto.ts:85`), passed straight to pricing (`BE:bookings/bookings.service.ts:1367, 1383`). A caller can send a 100% discount; the only clamp is `min(discount, subtotal)` (`BE:bookings/pricing.service.ts:127`). Booking becomes free.
- Coupon usage limits, per-customer caps and date windows are never enforced in the real booking flow; `markCouponUsed` is a non-atomic `$inc` and only runs if the client sends a coupon code on payment (`BE:finance/finance.service.ts:1483-1493`).
- `discountSnapshot` stores only `{ discount: n }` with no code/source (`BE:bookings/bookings.service.ts:1604`) and is read nowhere.
- Rewards UI calls the real redeem API in a "preview" (`FE:features/bookings/components/sections/RewardsPaymentSections.tsx:23-37`), then the booking is created without the reward reduction, then points are redeemed again (`FE:features/bookings/pages/BookingCreatePage.tsx:254-267`).
- Admin "Pause" sends `status: 'paused'` but the allow-list is `active|inactive|expired` → 400 every time (`FE:features/finance/pages/OffersPage.tsx:86` vs `BE:finance/finance.service.ts:1534`).
- No expiry job, no audit, no event/cache invalidation on offer/discount change.
- Invoice GST math reduces taxable value twice on discounted tax-inclusive bookings (`BE:finance/finance.service.ts:1306-1317`).

### 3.5 Handover / QR / inspection

- Customer QR verification is **read-only** (`BE:portal/portal.service.ts:221-244`): no `qrPickupVerifiedAt`, no event, no state change.
- `qrPassToken` is an alias of `qrPickupToken` (`BE:bookings/bookings.service.ts:1581`) and both tokens are accepted for either purpose (`:2856-2861`, `BE:portal/portal.service.ts:224-229`).
- Staff pickup approval does not require QR, KYC, contract signature or deposit (`BE:inspections/inspections.service.ts:181-245, 364-419`).
- `submitDriverReturn` creates an already-`approved` inspection and applies it (`:268-284`) — driver self-approval bypasses maker-checker.
- Damage claims are recorded but never billed and never gate completion (`:159-169, 568-598`); `generateInvoice` uses only `pricingSnapshot` (`BE:finance/finance.service.ts:1287-1317`).
- Deposit lifecycle is manual: `setBookingDeposit` does not write a `DepositTransaction`, and return completion never releases or forfeits (`BE:bookings/bookings.service.ts:1039-1076`).
- KYC "Approve" button re-submits an inspection instead of verifying it, and KYC submissions fail the asset-class checklist once templates exist (`FE:features/bookings/pages/AdminHandoverPage.tsx:2459-2471`, `BE:inspections/inspections.service.ts:109-131`).
- Portal handover UI falls back to **fabricated** odometer/fuel values when the server has none (`FE:features/customer-portal/pages/PortalHandoverPage.tsx:333-361`).

### 3.6 Money

- `payment.received` and `invoice.created` are published, but customers never receive them (no phone in payload, no customerId notification).
- Final invoice is manual only; completion does not generate one (`BE:finance/finance.service.ts:1240`).
- Refund path sets `Refunded` but does not release vehicle/driver/allocation/slot and does not restore coupon counters correctly (`:1141, 1177-1184`).
- Portal payment submission is an order awaiting finance verification (good), but it emits no event and creates no staff notification (`BE:portal/portal.service.ts:961-1010`).
- `POST /portal/subscriptions/submit-payment` trusts a client `subscriptionId` without ownership check (`:495-501`).
- `POST /portal/profile` KYC sync updates bookings across **all tenants** for that phone because the filter lacks `companyId` (`:1182-1221`).

### 3.7 Notifications and scheduled work

- Notification records are created for booking/ride events without `customerId` (`BE:notifications/notifications.service.ts:67-99`), so the customer feed cannot see them.
- Customer-targeted records (`customerId` only) are never emitted over the socket (`:221-224`).
- `notification-delivery` is durable via BullMQ and has recovery, good.
- **Production scheduler gap:** when BullMQ is enabled, the in-process scheduler is disabled (`BE:common/scheduler/scheduler.service.ts:55-58`), but BullMQ registers only 5 of the 13 jobs (`BE:common/queue/queue.service.ts:106-129`). Missing: `outbox.process`, renewal tasks, recurring materialization, incident SLA, audit-chain verification, approval reminders/digest. Webhook outbox and recurring bookings silently stop in production.
- No abandoned-guest cleanup, no offer-expiry, no asset reconciliation job.

### 3.8 Security / RBAC (only the parts that break sync)

- `PATCH /bookings/:id/assign` has no permission decorator (`BE:bookings/bookings.controller.ts:146-149`); any authenticated tenant identity, including a customer, can reassign vehicles/drivers and `force` past conflicts.
- `POST /bookings/:id/contract/sign` has no permission decorator (`:272-276`).
- Role names are unvalidated (`BE:roles/dto/role.dto.ts:4-14`) and `normalizeRole()` maps `"SUPERADMIN"`, `"Billing Manager"`, `"Support"`, `"Partner"` to platform roles (`BE:common/auth/roles.ts:25-49`). A tenant can create a role named `SUPERADMIN` and reach platform APIs.
- Creating a user with no `roleIds` yields `role: TENANT_ADMIN` and wildcard `*` (`BE:users/users.service.ts:23-31, 54-64`; `BE:auth/auth.service.ts:104-107`).
- `/saas/*` billing mutations have no role/permission check (`BE:saas-billing/saas-tenant-billing.controller.ts:24-156`).
- Users with `users.manage` can assign themselves the Admin role; `roles.manage` can grant `*`.
- Socket handshake does not re-check `user.status` or `tokenVersion`, and rooms never move on role/branch change (`BE:notifications/realtime.gateway.ts:91-116`).

---

## 4. Severity register

### P0 — block go-live

1. Any authenticated role can reassign company fleet (`PATCH /bookings/:id/assign`).
2. Tenant role-name → platform-role escalation and role-less user → wildcard admin.
3. Client-supplied discount accepted at booking/quote creation; 100% free rentals; coupon limits unenforced.
4. Customer handover submit overwrites approved evidence; completion gate accepts any `inspectionId`.
5. Return completion via inspections/finance/ride leaves vehicle, driver, allocation and slot booked.
6. Customer cancel/reschedule bypass release and availability re-key → double bookings.
7. Abandoned guest booking permanently locks a vehicle.
8. Real customer/driver realtime is broken by room design; handover "realtime" is same-browser only.
9. Production BullMQ path silently drops outbox/renewal/recurring/incident/audit/approval jobs.
10. Portal `submitPayment` IDOR and cross-tenant KYC update.
11. `releaseAsset` frees another booking's allocation.

### P1 — fix before pilot

12. Driver/customer identity is joined by mutable e-mail/phone; no `driverId`/`customerId` in JWT; driver e-mail update breaks login.
13. Driver assigned events are not targeted; drivers receive a shared branch stream with other customers' PII.
14. Driver UI double-writes ride + booking, producing false errors and stuck local "Completed".
15. Driver handover is redacted from the driver (missing `inspection.view`); start odometer is always null.
16. Driver `Reject` leaves driver `Assigned`; `On Trip` is outside the schema enum.
17. `/saas/*` open to any tenant identity; contract sign unguarded; `payments.view` authorizes financial writes.
18. Login ignores tenant scope → same phone across tenants resolves arbitrarily.
19. Offers are decorative; admin Pause is broken; no expiry or audit.
20. Rewards double-deduct and do not reduce price.
21. Invoice/discount GST math double-counts discount.
22. Driver return self-approval; damage never billed; deposit never released/forfeited.
23. Refund does not release assets or restore coupon counters safely.
24. No optimistic locking on bookings/handover.
25. Customer portal fabricated odometer/fuel fallback.

### P2 — harden before scale

26. No event for QR scan, portal payment submission, reschedule, cancel.
27. Outbox not consumed for WS/notification replay; in-memory dedupe per instance.
28. Two frontend socket clients; `useRealtime` subscription race; duplicate toasts.
29. Branch fencing missing on offers/discounts; `/catalogue?companyId=` cross-tenant read; `/drivers/eligible?branchId=` unscoped.
30. Sockets not revalidated on role/status change; access-token claims stale up to TTL.
31. Notification type fallback maps unknown events to "offer".
32. No asset/status reconciliation job; no abandoned-booking sweep; no offer expiry.
33. `notificationType`/deep links generic; no read receipts across devices.

### P3 — polish

34. `discountSnapshot` dead field; offer export reads `validUntil` instead of `validTo`.
35. `getBroadcastOffers` seeds fake rows on GET; support tickets self-seed.
36. `driver.handover` permission exists but is not used.
37. Inconsistent `user.role` display labels (`Driver` vs `DRIVER`).

---

## 5. Target architecture — make sync structural, not accidental

### 5.1 One writer per state machine

Create a `BookingStateService` with a single `transition(bookingId, command, actor, expectedVersion)` API. Every path (admin, driver, inspection, finance, portal) calls it. Delete direct `booking.status = ...` writes.

- Enforce status enum + `version` field; reject stale writes with `409 Conflict`.
- Each command declares allowed actor roles and required gates.
- Side effects (slots, allocations, vehicle, driver, invoice, deposit, reward) run inside the same transaction or a post-commit outbox handler.

### 5.2 Transactional outbox as the only event source

```
DB write + outbox row (same transaction)
        ↓
outbox worker (idempotent)
        ↓
websocket fan-out + in-app notifications + webhooks + analytics
```

Event envelope:

```json
{
  "eventId": "uuid",
  "type": "booking.status_changed",
  "version": 1,
  "companyId": "...",
  "branchId": "...",
  "aggregate": { "type": "booking", "id": "..." },
  "actor": { "role": "DRIVER", "id": "...", "driverId": "..." },
  "audience": {
    "roles": ["TENANT_ADMIN", "STAFF"],
    "userIds": [],
    "driverIds": ["..."],
    "customerIds": ["..."]
  },
  "occurredAt": "...",
  "correlationId": "...",
  "payload": {}
}
```

The gateway resolves rooms from `audience`, never from a raw phone in the payload.

### 5.3 Principal-based rooms

| Room | Joined by |
|---|---|
| `tenant:<companyId>:staff` | all staff, role-filtered on the client |
| `tenant:<companyId>:branch:<branchId>:staff` | branch staff |
| `driver:<driverId>` | the driver's user account only |
| `customer:<customerId>` | the customer's user account only |
| `user:<userId>` | targeted personal notifications |

Server joins these from verified DB identity on connect, and re-evaluates on role/branch change (or force-disconnect + re-auth).

### 5.4 Hard identity links

- `User.driverId`, `User.customerId`, `Driver.userId`, `Customer.userId`.
- Unique indexes: `(companyId, phone)` on Customer with normalised E.164; `(companyId, email)` on both.
- Backfill script + migration; write both sides in one transaction.
- Put `driverId`/`customerId` in the JWT and `/auth/me`; refresh on change.
- Customer login must require `companyId` (tenant slug) or resolve a workspace chooser instead of picking arbitrary.

### 5.5 Asset ledger with derived status

- One allocation per `(companyId, bookingId, assetType, assetId)`.
- Release by `sourceId` only, never by asset.
- Derive vehicle/driver status from active allocations with priority `On Trip > Assigned > Reserved > Available > Maintenance > Inactive`.
- Run a reconciler every 60s that compares derived vs stored status and logs/fixes drift.
- Add `statusVersion` to Vehicle/Driver to detect concurrent overwrite.

### 5.6 Handover as a controlled workflow

- `pickup` and `return` each have explicit states: `pending → evidence_submitted → verified → completed`.
- Customer submission is evidence only; it can never overwrite `verified`.
- Completion gate: `return.status == verified` + contract signed + payment settled + damage claim resolved/waived + deposit disposition recorded.
- QR tokens purpose-bound and single-use; QR verification emits an event.
- Driver return requires staff verification unless a tenant flag explicitly allows auto-approve; if allowed, audit it.

### 5.7 Pricing/offers engine

- Single `PricingService` computes subtotal → discount → tax → total.
- Booking accepts `couponCode`, never a discount amount.
- Coupon validation + redemption is atomic (`findOneAndUpdate` with `usedCount < usageLimit` and date predicate).
- Persist `discountSnapshot: { code, type, value, computedAmount, source, redeemedBy }`.
- Offer/discount CRUD emits `offer.updated`/`discount.updated` and writes audit entries.
- Expiry scheduler flips status; no reliance on read-time filters alone.

### 5.8 Notifications

- Create one record per audience (staff/driver/customer) with `userId` or `customerId`.
- Emit to the matching principal room.
- Customer feed reads by `customerId` (plus `userId`) and is pushed live.
- Add `readAt` and cross-device read sync.

### 5.9 Offline and idempotency

- Every mutation from any role carries `Idempotency-Key`.
- Offline queue for driver and customer, not just staff handover.
- On reconnect, client sends `sinceVersion`; server returns diff or authoritative snapshot.
- Conflict UI shows "someone else changed this" instead of silently overwriting.

---

## 6. Go-live plan

### Week 0–1 — security stop-the-bleed

- Guard `PATCH /bookings/:id/assign` and `contract/sign`.
- Normalize/validate role names; forbid platform role names for tenant roles; require `roleIds` on user create.
- Guard `/saas/*` with tenant-admin permission.
- Fix portal ownership: `submitPayment`, KYC sync `companyId`, handover video.
- Reject client discount at booking/quote; require coupon code + server validation.
- Require `companyId` on customer login; normalise phones.

### Week 2 — state machine + release matrix

- Introduce `BookingStateService` and version field; route all eight writers through it.
- Implement the release matrix for every terminal path (cancel, no-show, refund, completed, inspection completion, customer cancel, guest expiry).
- Add abandoned-guest sweep and expand no-show sweep to all active statuses.
- Fix `releaseAsset` to release by booking.
- Add reconciler job.

### Week 3 — identity + realtime

- Add `driverId`/`customerId` links and JWT claims; backfill.
- Principal-based rooms; targeted driver/customer events; audience envelope.
- One frontend socket client; remove `BroadcastChannel` handover or bridge it through a server event.
- Customer notification records with `customerId`; live feed.

### Week 4 — handover + money + offers

- Handover states, maker-checker, QR purpose binding, damage billing, deposit ledger.
- Completion gates unified.
- Coupon engine + usage ledger + snapshot + expiry job.
- Invoice GST math fix; refund release path.
- Rewards redemption applied to price once.

### Week 5 — production readiness

- Add all missing BullMQ schedulers (outbox, renewal, recurring, incident SLA, audit chain, approvals) and a startup assertion that scheduler parity holds.
- Load test: 100 concurrent bookings, 50 drivers, 1k sockets.
- Chaos: Redis down, worker down, duplicate webhook, duplicate client retry.
- Cross-tenant penetration test on every portal route.

### Week 6–8 — pilot

- 1 tenant, 10–20 vehicles, 5–10 drivers, 20–50 customers.
- Daily reconciliation report: bookings vs allocations vs vehicle status vs slots.
- Success metrics: zero double-bookings, zero stuck assets > 5 min, p95 event delivery < 2s, zero cross-tenant leaks, 100% completion gate pass.

---

## 7. Role experience recommendations

### Tenant admin / ops

- One **command center**: live board (unassigned, at risk, overdue return, payment pending, document expiring).
- Every row shows **why** it is blocked and the one action to unblock it.
- Reassignment with impact preview (conflicts, cost, driver hours) instead of raw force.
- Unified timeline per booking: lead → quote → booking → driver → inspection → invoice → refund, with actor and timestamp.
- Daily "what changed while you were away" digest.
- Bulk actions and saved views; mobile-friendly dispatch.

### Driver

- One duty screen: offer with countdown, accept/reject, navigate, call customer, OTP/QR, start/end, upload fuel/damage, earnings.
- Offline-first; queue actions with idempotency.
- Show only the driver's own booking; never other customers' PII.
- Document expiry and payout visibility.
- SOS/incident button that creates a real ticket and notifies ops.
- Clear state labels that match the server, with no local-only "Completed".

### Customer

- Live status and ETA, not a 30-second poll.
- Transparent price breakdown before payment; coupon shown as a line item.
- Self-serve reschedule/cancel with policy preview and immediate availability check.
- Digital handover: QR, photos, odometer, fuel, damage evidence both sides.
- Deposit/refund tracker with expected date.
- WhatsApp/SMS + in-app + push, not e-mail-only.
- Saved drivers/vehicles, preferences, loyalty, referrals.

---

## 8. Competitor benchmark (patterns to target)

| Benchmark pattern | Where you stand |
|---|---|
| Self-drive + chauffeur, doorstep delivery (Zoomcar, Revv) | Booking types exist; doorstep/delivery workflow not enforced end-to-end |
| Trip photos + check-in/out + damage waiver (Turo, Getaround) | Photo capture exists; damage waiver/billing and immutable evidence missing |
| Driver acceptance timeout + reassignment (Uber/Ola) | Driver accept exists; no timeout/escalation or targeted offer |
| Live ETA + telematics (Samsara, Fleetio) | Telematics schemas exist; not visibly wired into live trip UX |
| Compliance/maintenance gating (Fleetio) | Strong: compliance gates and renewal tasks exist |
| Subscription/rental plans (Revv, Zoomcar) | Present, but promo/offer systems are disconnected |
| Customer wallet/refunds (Uber) | Deposit and refund records exist; lifecycle and ledger are incomplete |
| Audit-grade admin (Shopify/Stripe) | Audit log exists; offer/discount and some booking paths skip it |

**Biggest experience gaps vs competitors:** no live ETA, no damage waiver product, no driver offer timeout, no customer identity verification/selfie, no WhatsApp-first notifications, no offline driver app, no dynamic pricing, no waitlist UX, no unified "trip timeline" shared across all three roles.

---

## 9. Definition of done (acceptance tests)

1. Customer books on phone → admin board updates < 2s → driver receives targeted offer → accept → customer sees status, all without refresh.
2. Two admins assign the same vehicle at the same time → one succeeds, one gets `409` with conflict details; no double allocation.
3. Driver completes trip → booking `Completed`, vehicle `Available`, driver `Available`, slot/allocation released, invoice generated, deposit disposition recorded.
4. Customer cancels → assets released < 2s, waitlist offered, cancellation policy applied, finance notified.
5. Coupon 20% → server computes discount, usage increments atomically, refund restores counters correctly, invoice GST correct.
6. Role changed from admin to driver → JWT claims, socket rooms and route access update within one refresh; no stale access.
7. Redis unavailable → API serves, events fall back, no lost booking state; when Redis returns, outbox drains.
8. Every portal route rejects cross-customer and cross-tenant IDs with `403/404`.
9. Guest abandons checkout → booking and vehicle released within 30 minutes.
10. Driver on another device sees exactly the same handover state as admin and customer (no fabricated values).

---

## 10. What is already good

- Multi-tenant scoping is taken seriously in most services; audit log, field encryption, MFA, throttling and structured exception filter exist.
- Availability slots, asset locks, transaction retries and compliance gates are solid foundations.
- Outbox + BullMQ + idempotency keys show the right instincts; they are just not applied consistently.
- The booking transition table, when used, is correct.
- Role/permission model is well structured; the failures are enforcement gaps, not a missing model.
- Frontend has good shell, guards, offline staff handover queue and typed API generation.

The fastest path to a great product is not more features. It is making these foundations the *only* path, then polishing the three role experiences on top.

---

## 11. Competitor gap closure

The three gaps tracked against Zoomcar/Revv, Turo/Getaround and subscription-led products are implemented and covered by tests. See `docs/COMPETITOR-GAP-CLOSURE.md` for the contract:

- doorstep delivery/collection with server-priced fees, OTP verification, driver OTP redaction and state-machine gates;
- damage waiver tiers with coverage applied during claim approval, plus a hash-chained evidence manifest for every handover;
- subscription promos validated against the existing discount engine, applied to the first cycle and counted per tenant/customer.
