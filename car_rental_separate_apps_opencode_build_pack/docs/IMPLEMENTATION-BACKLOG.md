# Prioritized implementation backlog

This is the PR-sized split for the current uncommitted work. It is ordered by risk, starting with the Week 0 security blockers. Each item is intended to be independently reviewable and testable.

## Review branches

- `review/sec-01-02` — isolated SEC-01 + SEC-02 review branch based on `c33247f`.
  - `d1961ed` — `fix(bookings): block driver reassignment and staff contract signing`
  - `b842f5d` — `fix(auth): prevent tenant role-name privilege escalation`
  - Worktree: `C:\Users\USER\AppData\Local\Temp\opencode\review-sec-01-02`
  - Not pushed.

## Status legend

- **Done** — implemented in this branch; use the PR as the review/regression unit.
- **Verify** — implemented but needs staging or seeded-data execution.
- **Next** — not implemented yet.
- **Blocked** — waiting on credentials, a second tenant, or a staging endpoint.

## Priority legend

- **P0** — security, tenant isolation, money correctness.
- **P1** — booking lifecycle, handover, realtime integrity.
- **P2** — scale, pilot operations, premium UX.

## PR rules

- One concern per PR; avoid mixing security fixes with UI work.
- Include the listed tests or explain why they cannot run.
- No client-authoritative money, role, tenant, or status values.
- Every new endpoint needs a tenant-scope assertion and a permission decorator.
- Every schema change needs a migration/backfill note if existing rows are affected.
- Every new realtime event needs a payload contract and a customer/driver target check.

---

# Week 0 — security blockers (P0)

## SEC-01 — Guard driver assignment and staff contract signing

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/bookings.controller.ts`
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/bookings/bookings-authorization.spec.ts`

**Scope**
- Drivers must not reassign vehicles/drivers.
- Drivers must not sign the staff contract.
- Permission decorators match service-level checks.

**Acceptance**
- Driver receives `403` for assignment and staff contract signing.
- Non-driver with `bookings.edit` can still sign the staff contract.
- Tests assert controller permission metadata and service guards.

## SEC-02 — Remove role-name privilege escalation

**Status:** Done

**Files**
- `car-rental-backend/src/auth/auth.service.ts`
- `car-rental-backend/src/roles/roles.service.ts`
- `car-rental-backend/src/common/auth/roles.ts`
- `car-rental-backend/src/common/auth/roles.spec.ts`

**Scope**
- Platform identity derives from `companyId = platform_global` or `isSuperAdmin`, never from a role label like `SUPER_ADMIN`.
- Tenant staff cannot create a platform identity by naming a role.

**Acceptance**
- A tenant user with a role named `SUPER_ADMIN` gets no platform privileges.
- Platform claims are only issued to platform identities.
- Tests cover tenant role-name collision and platform identity.

## SEC-03 — Require roles on user creation

**Status:** Done

**Files**
- `car-rental-backend/src/users/users.service.ts`
- `car-rental-backend/src/users/users.service.spec.ts`
- `car-rental-backend/src/users/dto/user.dto.ts` (or the current user create DTO)

**Scope**
- User creation must include at least one valid role.
- Unknown or cross-tenant roles are rejected.

**Acceptance**
- Missing roles return `400`.
- Cross-tenant role IDs return `400/403`.
- Tests cover both cases.

## SEC-04 — Guard `/saas` and platform routes

**Status:** Done

**Files**
- `car-rental-backend/src/common/guards/superadmin.guard.ts`
- `car-rental-backend/src/common/guards/superadmin.guard.spec.ts`
- `car-rental-backend/src/saas-billing/saas-tenant-billing.controller.ts`

**Scope**
- `/saas/*` routes require platform identity, not tenant admin.
- Tenant admins cannot read or mutate another tenant's SaaS billing.

**Acceptance**
- Tenant admin gets `403` on platform-only endpoints.
- Superadmin can access the same endpoints.
- Tests cover both identities.

## SEC-05 — Portal ownership and IDOR fixes

**Status:** Done

**Files**
- `car-rental-backend/src/portal/portal.controller.ts`
- `car-rental-backend/src/portal/portal.service.ts`
- `car-rental-backend/src/portal/public-booking.service.ts`

**Scope**
- Every portal booking/invoice/payment/handover lookup is scoped to the authenticated customer and tenant.
- Cross-customer and cross-tenant IDs return `403/404`, never another customer's data.

**Acceptance**
- A customer cannot read another customer's booking, receipt, handover or refund.
- Guest tokens are bound to the booking ID and tenant.
- Tests cover cross-customer and cross-tenant access.

## SEC-06 — Reject client-authoritative discounts

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/bookings/bookings-discount.spec.ts`

**Scope**
- Client sends only `discountCode`; amount is always server-computed.
- Client-supplied `discount`, `total`, `tax` and `taxRate` are ignored or rejected.

**Acceptance**
- A forged `discount` in the payload does not change the server total.
- Unknown/expired/over-limit codes do not reduce the total.
- Tests cover forged discount and server coupon application.

## SEC-07 — Redact doorstep OTPs from driver payloads

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/bookings/bookings-evidence.spec.ts`
- `car-rental-frontend/src/features/bookings/components/DoorstepPanel.tsx`

**Scope**
- Driver responses must never include `delivery.otp` or `delivery.collectionOtp`.
- Staff/customer responses retain OTPs where needed.
- Wrong OTP attempts are rate-limited.

**Acceptance**
- Driver `GET /bookings/:id`, `GET /bookings`, transition and delivery responses have no OTP fields.
- Staff and customer payloads include the OTPs.
- Five wrong attempts lock OTP checks for 15 minutes.
- Tests cover redaction and lockout.

## SEC-08 — Serialize evidence-chain appends

**Status:** Done

**Files**
- `car-rental-backend/src/inspections/inspections.service.ts`
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/bookings/bookings-evidence.spec.ts`

**Scope**
- Evidence-chain appends must not fork under concurrent submissions.
- Each entry stores `payloadDigest`, `prevHash`, `hash` and inspection reference.

**Acceptance**
- Concurrent appends produce one continuous chain.
- Tampering with a digest makes `GET /bookings/:id/evidence-chain` return `valid: false`.
- Tests cover valid and tampered chains.

---

# Week 1 — tenancy and booking boundaries (P0/P1)

## TEN-01 — Branch-scope assertions on booking resources

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/common/utils/scope.util.ts`

**Acceptance**
- Branch-limited staff cannot read or mutate another branch's booking, vehicle, driver or customer.
- All-branch staff and platform identities behave as intended.

## TEN-02 — Availability slots and asset locks

**Status:** Done

**Files**
- `car-rental-backend/src/common/utils/availability-slot.util.ts`
- `car-rental-backend/src/common/utils/asset-lock.util.ts`
- `car-rental-backend/src/bookings/bookings.service.ts`

**Acceptance**
- Overlapping active bookings for the same vehicle/driver are rejected.
- Reservation records are released on failure and terminal transitions.
- Tests cover same-slot races.

## TEN-03 — Booking-number collision handling

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/common/utils/counter.service.ts`
- `car-rental-frontend/src/features/bookings/pages/BookingCreatePage.tsx`

**Acceptance**
- Duplicate counter values do not surface as a failed booking.
- Server retries and client retries once on a stale counter.
- Tests cover duplicate booking numbers.

## TEN-04 — Portal money and preview endpoints

**Status:** Done

**Files**
- `car-rental-backend/src/portal/portal.controller.ts`
- `car-rental-backend/src/portal/portal.service.ts`
- `car-rental-frontend/src/features/customer-portal/components/CustomerTripPremium.tsx`

**Acceptance**
- Cancellation/reschedule previews are tenant- and customer-scoped.
- Previews never mutate; confirms re-check the server.

## TEN-05 — Cross-tenant pen-test harness

**Status:** Done — execute in staging

**Files**
- `car-rental-backend/scripts/pen-test-cross-tenant.js`
- `docs/WEEK5-PRODUCTION-READINESS.md`

**Acceptance**
- Script exercises booking, portal, invoice, handover and SaaS routes with a second tenant token.
- Any `200` with foreign data fails the run.
- Evidence is written under `backups/pen-cross-tenant-*.json`.

---

# Week 2 — booking state, assets and schedulers (P0/P1)

## ST-01 — Single booking writer

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/booking-state.service.ts`
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/bookings/booking-state.module.ts`
- `car-rental-backend/src/bookings/booking-state.service.spec.ts`

**Acceptance**
- All status writes go through `BookingStateService`.
- Invalid transitions fail before persistence.
- Tests cover valid/invalid transitions.

## ST-02 — Optimistic `statusVersion`

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/booking-state.service.ts`
- `car-rental-backend/src/bookings/schemas/booking.schema.ts`

**Acceptance**
- A stale writer receives `409`, not a silent overwrite.
- Status and version update atomically.

## ST-03 — Release matrix on every terminal path

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/booking-state.service.ts`

**Acceptance**
- `Completed`, `Cancelled`, `No Show` and `Refunded` release vehicle, driver, slots, locks and waitlist state.
- `assetsReleasedAt` is idempotent.

## ST-04 — Abandoned guest sweep

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/booking-state.service.ts`
- `car-rental-backend/src/common/scheduler/maintenance-jobs.ts`

**Acceptance**
- Unpaid guest bookings are cancelled after the configured TTL.
- A paid payment prevents the sweep.
- Tests cover both cases.

## ST-05 — Expanded no-show handling

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/booking-state.service.ts`

**Acceptance**
- No-show covers `Driver Accepted` and `Driver Arrived`, not only `Confirmed`.
- Assets are released and a no-show event is emitted.

## ST-06 — Reconciler for terminal bookings

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/booking-state.service.ts`
- `car-rental-backend/src/common/scheduler/maintenance-jobs.ts`

**Acceptance**
- Terminal bookings missing `assetsReleasedAt` are repaired.
- Reconciler is idempotent and reports counts.

## ST-07 — Scheduler registry and startup parity

**Status:** Done

**Files**
- `car-rental-backend/src/common/scheduler/maintenance-jobs.ts`
- `car-rental-backend/src/common/scheduler/maintenance-jobs.spec.ts`
- `car-rental-backend/src/main.ts`

**Acceptance**
- Every registered job has a scheduler entry and vice versa.
- `SCHEDULER_PARITY_STRICT` fails startup on drift.
- Tests cover the registry.

---

# Week 3 — realtime identity (P1)

## RT-01 — Driver and customer identity links

**Status:** Done

**Files**
- `car-rental-backend/src/fleet/schemas/driver.schema.ts`
- `car-rental-backend/src/crm/schemas/customer.schema.ts`
- `car-rental-backend/src/auth/auth-principal-links.spec.ts`

**Acceptance**
- Driver/customer users resolve to their domain record.
- Principal links are tenant-scoped.

## RT-02 — JWT claims for principal links

**Status:** Done

**Files**
- `car-rental-backend/src/auth/auth.service.ts`
- `car-rental-backend/src/common/guards/jwt-auth.guard.ts`

**Acceptance**
- Claims include driver/customer IDs when linked.
- Claims never grant cross-tenant access.

## RT-03 — Principal rooms

**Status**: Done

**Files**
- `car-rental-backend/src/notifications/realtime.gateway.ts`
- `car-rental-backend/src/notifications/realtime.controller.ts`

**Acceptance**
- Customer room is keyed by customer ID; driver room by driver ID.
- A principal cannot join another principal's room.

## RT-04 — Targeted booking events

**Status:** Done

**Files**
- `car-rental-backend/src/events/events.service.ts`
- `car-rental-backend/src/bookings/booking-state.service.ts`

**Acceptance**
- Booking events target company, branch, driver and customer rooms.
- Payloads omit secrets and OTPs.

## RT-05 — One frontend socket client

**Status:** Done

**Files**
- `car-rental-frontend/src/lib/socket.ts`
- `car-rental-frontend/src/shared/providers/RealtimeSocketProvider.tsx`
- `car-rental-frontend/src/shared/lib/realtime-handover.ts`

**Acceptance**
- One Socket.IO connection per tab.
- BroadcastChannel is only a same-browser optimisation.
- Reconnect does not duplicate listeners.

## RT-06 — Server-authoritative handover bridge

**Status:** Done

**Files**
- `car-rental-backend/src/notifications/realtime.controller.ts`
- `car-rental-frontend/src/shared/lib/realtime-handover.ts`

**Acceptance**
- Handover events are persisted through the server, not only local BroadcastChannel.
- Reconnecting clients resync from the server.

---

# Week 4 — handover, money and new competitor gaps (P0/P1)

## HO-01 — Handover state machine

**Status:** Done

**Files**
- `car-rental-backend/src/inspections/inspections.service.ts`
- `car-rental-backend/src/bookings/booking-state.service.ts`

**Acceptance**
- Pickup and return have explicit submitted/approved states.
- Completion requires an approved return.
- Invalid transitions fail with `400`.

## HO-02 — Maker-checker for driver returns

**Status:** Done

**Files**
- `car-rental-backend/src/inspections/inspections.service.ts`
- `car-rental-backend/src/common/approvals/approvals.service.ts`

**Acceptance**
- A driver-submitted return needs a different staff approver.
- Self-approval is blocked unless an override reason is recorded.

## HO-03 — Purpose-bound QR tokens

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-frontend/src/shared/lib/qr-tokens.ts`

**Acceptance**
- Pickup and return tokens are purpose-bound.
- `qrPassToken` is display-only and rejected by verification.

## HO-04 — Damage billing

**Status:** Done

**Files**
- `car-rental-backend/src/inspections/inspections.service.ts`
- `car-rental-backend/src/finance/finance.service.ts`
- `car-rental-backend/src/inspections/inspections-money.spec.ts`

**Acceptance**
- Approved damage adds a non-taxable line to booking total/balance.
- Duplicate billing is rejected.
- Tests cover full/partial/no waiver.

## HO-05 — Deposit ledger

**Status:** Done

**Files**
- `car-rental-backend/src/finance/finance.service.ts`
- `car-rental-backend/src/finance/schemas/deposit-transaction.schema.ts`
- `car-rental-backend/src/bookings/bookings-deposit.spec.ts`

**Acceptance**
- Hold, release, forfeit and deduction are ledgered.
- Booking completion blocks while a deposit is still held.

## HO-06 — Unified completion gates

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/booking-state.service.ts`

**Acceptance**
- Return approval, deposit resolution, damage resolution, payment settlement and doorstep collection are enforced.
- Every gate is covered by a test.

## FN-01 — Atomic coupon redemption

**Status:** Done

**Files**
- `car-rental-backend/src/finance/finance.service.ts`
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/bookings/bookings-discount.spec.ts`

**Acceptance**
- A coupon cannot be redeemed past its limit under concurrency.
- Client cannot submit a discount amount.

## FN-02 — GST invoice correctness

**Status:** Done

**Files**
- `car-rental-backend/src/finance/finance.service.ts`
- `car-rental-backend/src/finance/finance-week4.spec.ts`

**Acceptance**
- Gross subtotal is not double-discounted on tax-inclusive invoices.
- Damage lines are non-taxable.
- Invoice total, tax and line items reconcile.

## FN-03 — Refund releases assets and coupons

**Status:** Done

**Files**
- `car-rental-backend/src/finance/finance.service.ts`
- `car-rental-backend/src/bookings/booking-state.service.ts`

**Acceptance**
- Refund path releases vehicle/driver/slots.
- Coupon usage is restored according to policy.

## DG-01 — Doorstep data model and server-priced fee

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/schemas/booking.schema.ts`
- `car-rental-backend/src/bookings/dto/booking.dto.ts`
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/settings/schemas/company-settings.schema.ts`
- `car-rental-backend/src/settings/settings.service.ts`

**Acceptance**
- Fee comes from `CompanySettings.doorstepFee` with a ₹499 fallback.
- Package mobilisation means no extra doorstep fee.
- Fee is added to subtotal, tax and total consistently.
- Client cannot set the fee.

## DG-02 — Doorstep OTP state machine

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/bookings/booking-state.service.ts`
- `car-rental-backend/src/portal/public-booking.service.ts`

**Acceptance**
- `Ride Started` requires delivered.
- `Completed` requires collected.
- Delivery/collection OTPs are server-generated.
- Driver payloads redact OTPs.
- Concurrent status changes return `409`.

## DG-03 — Doorstep UI for all roles

**Status:** Done

**Files**
- `car-rental-frontend/src/features/bookings/components/DoorstepPanel.tsx`
- `car-rental-frontend/src/features/bookings/pages/BookingCreatePage.tsx`
- `car-rental-frontend/src/features/bookings/pages/BookingDetailPage.tsx`
- `car-rental-frontend/src/features/bookings/pages/AdminHandoverPage.tsx`
- `car-rental-frontend/src/features/drivers/pages/DriverDutyPage.tsx`
- `car-rental-frontend/src/features/customer-portal/components/CustomerTripPremium.tsx`
- `car-rental-frontend/src/features/public/pages/PublicBookingPage.tsx`
- `car-rental-frontend/src/features/public/pages/PublicTrackingPage.tsx`

**Acceptance**
- Admin can create and manage doorstep bookings.
- Driver can progress the active trip without seeing OTPs.
- Customer/public pages show status and the customer-held OTPs.

## EV-01 — Evidence chain

**Status:** Done

**Files**
- `car-rental-backend/src/inspections/inspections.service.ts`
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/bookings/schemas/booking.schema.ts`
- `car-rental-frontend/src/features/bookings/components/EvidenceChainCard.tsx`

**Acceptance**
- Every inspection submission/approval appends one chained entry.
- Appends are serialized across replicas.
- `GET /bookings/:id/evidence-chain` verifies links and digests.
- Admin sees chain state.

## EV-02 — Damage waiver tiers and coverage

**Status:** Done

**Files**
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/inspections/inspections.service.ts`
- `car-rental-backend/src/inspections/inspections-money.spec.ts`
- `car-rental-frontend/src/features/bookings/pages/BookingCreatePage.tsx`
- `car-rental-frontend/src/features/public/pages/PublicBookingPage.tsx`

**Acceptance**
- Waiver fee is server-computed and taxable.
- Coverage is cumulative and capped by `coverageLimit`.
- Fully covered claims become `waived` and do not increase the total.
- Partial claims bill only the excess.

## SUB-01 — Subscription promo validation and application

**Status:** Done

**Files**
- `car-rental-backend/src/subscriptions/subscriptions.service.ts`
- `car-rental-backend/src/subscriptions/subscriptions.controller.ts`
- `car-rental-backend/src/subscriptions/subscriptions.module.ts`
- `car-rental-backend/src/subscriptions/schemas/customer-subscription.schema.ts`
- `car-rental-backend/src/subscriptions/subscriptions-promo.spec.ts`
- `car-rental-backend/src/portal/portal.controller.ts`
- `car-rental-backend/src/portal/portal.service.ts`

**Acceptance**
- Generic tenant coupons apply to the first subscription cycle.
- Expired, exhausted, restricted and per-customer-limited codes are rejected.
- Usage increments only after the initial payment is written.
- Promo does not change future monthly cycles.

## SUB-02 — Subscription promo UI

**Status:** Done

**Files**
- `car-rental-frontend/src/features/customer-portal/CustomerSubscriptionPage.tsx`
- `car-rental-frontend/src/features/customer-portal/api/portal.api.ts`
- `car-rental-frontend/src/features/finance/pages/DiscountsPage.tsx`

**Acceptance**
- Customer can enter, validate and see the first-cycle discount.
- Invalid codes show the server reason.
- Discounts page explains subscription eligibility.

---

# Week 5 — scale and resilience (P1/P2)

## SC-01 — 100 concurrent bookings

**Status:** Done — execute in staging

**Files**
- `car-rental-backend/scripts/k6-10x.js`
- `car-rental-backend/scripts/k6-same-slot.js`
- `docs/WEEK5-PRODUCTION-READINESS.md`

**Acceptance**
- No double-booking for the same vehicle/driver.
- No lost reservation or counter failure.
- Results archived as evidence.

## SC-02 — 1,000 sockets

**Status:** Done — execute in staging

**Files**
- `car-rental-frontend/scripts/` socket load harness
- `car-rental-backend/src/common/metrics/realtime-metrics.service.ts`

**Acceptance**
- Authenticated sockets stay under the target p95.
- Targeted events reach only the intended principal rooms.
- No cross-tenant event leakage.

## SC-03 — Chaos drill

**Status:** Done — execute in staging

**Files**
- `car-rental-backend/scripts/chaos-drill.js`
- `car-rental-backend/src/common/queue/queue-chaos.spec.ts`
- `docs/WEEK5-PRODUCTION-READINESS.md`

**Acceptance**
- Redis loss does not lose booking state.
- Outbox drains after recovery.
- Pilot gate consumes the evidence.

## SC-04 — Cross-tenant pen test

**Status:** Done — execute in staging

**Files**
- `car-rental-backend/scripts/pen-test-cross-tenant.js`
- `car-rental-backend/src/pilot/pilot-reconciliation.service.ts`

**Acceptance**
- No foreign `200` responses.
- Evidence is fresh; stale evidence fails the pilot gate.

## SC-05 — Realtime p95 telemetry

**Status:** Done

**Files**
- `car-rental-backend/src/common/metrics/realtime-metrics.service.ts`
- `car-rental-backend/src/health/health.controller.ts`
- `car-rental-backend/src/pilot/pilot-reconciliation.service.ts`

**Acceptance**
- p95 event delivery is measurable.
- Pilot report fails if p95 exceeds `REALTIME_P95_MS`.

---

# Week 6–8 — pilot (P2)

## PIL-01 — Provision one pilot tenant

**Status:** Done — execute

**Files**
- `car-rental-backend/scripts/provision-pilot.js`
- `docs/WEEK6-8-PILOT-RUNBOOK.md`

**Acceptance**
- One tenant, 10–20 vehicles, 5–10 drivers, 20–50 customers.
- Roles, branches, packages and settings are seeded.

## PIL-02 — Daily reconciliation

**Status:** Done — execute

**Files**
- `car-rental-backend/scripts/pilot-reconcile.js`
- `car-rental-backend/src/pilot/pilot-reconciliation.service.ts`
- `car-rental-backend/src/common/scheduler/maintenance-jobs.ts`

**Acceptance**
- Daily report covers double-bookings, stuck assets, open payments and tenant leaks.
- `pilot-reconcile` is in the scheduler registry.

## PIL-03 — Pilot acceptance gate

**Status:** Done

**Files**
- `car-rental-backend/src/pilot/pilot-reconciliation.service.ts`
- `docs/WEEK6-8-PILOT-RUNBOOK.md`

**Acceptance**
- Gate fails on stale/missing pen-test evidence.
- Gate fails on realtime p95 above threshold.
- Success criteria: zero double-bookings, zero assets stuck >5 min, p95 <2s, zero cross-tenant leaks.

## PIL-04 — Pilot runbook and UAT

**Status:** Done — execute

**Files**
- `car-rental-backend/scripts/pilot-uat.js`
- `car-rental-frontend/src/features/pilot-uat/`
- `docs/WEEK6-8-PILOT-RUNBOOK.md`

**Acceptance**
- UAT steps cover all three roles.
- Sign-off evidence is stored and linked from the report.

---

# Premium UX (P2)

## UX-01 — Operations command centre

**Status:** Done

**Files**
- `car-rental-frontend/src/features/operations/pages/CommandCenterPage.tsx`
- `car-rental-backend/src/operations/ops-command.service.ts`

**Acceptance**
- Live fleet/booking health, exceptions and digest.
- Actions open the booking timeline or impact preview.

## UX-02 — Booking timeline drawer

**Status:** Done

**Files**
- `car-rental-frontend/src/features/operations/components/BookingTimelineDrawer.tsx`
- `car-rental-backend/src/bookings/bookings.service.ts` (`bookingTimeline`)

**Acceptance**
- Timeline covers booking, inspection, payment, invoice and refund events.
- No fabricated values; server is authoritative.

## UX-03 — Assignment impact preview

**Status:** Done

**Files**
- `car-rental-frontend/src/features/operations/components/AssignmentImpactModal.tsx`
- `car-rental-backend/src/bookings/bookings.service.ts`

**Acceptance**
- Preview shows availability conflicts and 7-day load.
- Confirm re-checks the server before assigning.

## UX-04 — Driver focus dock, SOS and earnings

**Status:** Done

**Files**
- `car-rental-frontend/src/features/drivers/components/DriverFocusDock.tsx`
- `car-rental-frontend/src/features/drivers/pages/DriverDutyPage.tsx`
- `car-rental-backend/src/fleet/fleet.service.ts`

**Acceptance**
- Countdown, trip actions, earnings and SOS are wired to server endpoints.
- Doorstep panel appears for the active doorstep trip.

## UX-05 — Customer trip premium panels

**Status:** Done

**Files**
- `car-rental-frontend/src/features/customer-portal/components/CustomerTripPremium.tsx`
- `car-rental-backend/src/portal/portal.service.ts`

**Acceptance**
- ETA/status, price breakdown, deposit/refund, reschedule preview and cancel preview.
- Waiver, doorstep status and customer OTPs are visible.

---

# Week 5 UI follow-up (P1)

## UI-W5-01 — KYC approval must approve the existing inspection

**Status:** Done

**Files**
- `car-rental-frontend/src/features/bookings/pages/AdminHandoverPage.tsx`
- `car-rental-frontend/src/features/bookings/api/bookings.api.ts`

**Scope**
- “Approve documents” calls `POST /inspections/:id/approve`.
- It only submits a new KYC inspection when no inspection has been submitted yet, and the button is labelled “Submit documents for approval” in that case.
- The maker-checker reason modal also covers KYC self-approval.

**Acceptance**
- A submitted KYC record with `inspectionId` uses the inspection approve endpoint.
- The action does not create a duplicate KYC inspection.
- The button changes to “KYC verified” after approval.

## UI-W5-02 — Damage claim open → approve → invoice

**Status:** Done

**Files**
- `car-rental-frontend/src/features/bookings/components/DamageClaimPanel.tsx`
- `car-rental-frontend/src/features/bookings/pages/AdminHandoverPage.tsx`
- `car-rental-frontend/src/features/bookings/pages/BookingDetailPage.tsx`
- `car-rental-frontend/src/features/bookings/api/bookings.api.ts`

**Scope**
- Show the return inspection claim state, amount, waiver absorption and customer payable.
- “Open damage claim” posts to `/inspections/:id/damage-claim`.
- “Approve claim” posts to `/inspections/:id/damage-claim/approve`; same-person approval is blocked in the UI and explained.
- “Create invoice & link” generates the booking invoice and then posts `/inspections/:id/damage-claim/invoice`.
- Fully waived claims show that no invoice is needed.
- Invoice links out to the invoice detail page.

**Acceptance**
- Staff can see the full claim lifecycle on the handover and booking detail pages.
- Opening a claim does not change the booking total.
- Approval adds only the customer-payable amount.
- Invoice creation and linking are idempotent and permission-gated.

---

# Remaining actionable backlog (Next)

## NEXT-01 — Channel preference centre

**Status:** Next

**Files**
- `car-rental-frontend/src/features/customer-portal/pages/PortalMorePages.tsx`
- `car-rental-backend/src/portal/portal.service.ts`
- `car-rental-backend/src/notifications/notifications.service.ts`

**Scope**
- Email/SMS/WhatsApp/push toggles per customer.
- Preferences respected by every outbound channel.
- Transactional messages remain mandatory.

## NEXT-02 — Saved-driver shortcuts

**Status:** Next

**Files**
- `car-rental-frontend/src/features/bookings/pages/BookingCreatePage.tsx`
- `car-rental-backend/src/bookings/bookings.service.ts`
- `car-rental-backend/src/crm/schemas/customer.schema.ts`

**Scope**
- Save preferred driver/vehicle pairs.
- Server re-checks availability and compliance on use.

## NEXT-03 — API/UAT tests for new endpoints

**Status:** Next

**Files**
- `car-rental-backend/test/` or `car-rental-backend/src/**/*.e2e-spec.ts`
- New coverage for `/bookings/:id/delivery/*`, `/bookings/:id/evidence-chain`, `/subscriptions/validate-promo`.

**Scope**
- Happy path, tenant isolation, permission, validation and idempotency.
- Use a disposable test tenant.

## NEXT-04 — Seeded browser E2E

**Status:** Next

**Files**
- `car-rental-frontend/e2e/`
- `car-rental-frontend/playwright.config.ts`

**Scope**
- Admin: create doorstep + waiver booking, deliver, start, return, collect, complete.
- Driver: active doorstep panel with customer OTP.
- Customer: waiver/doorstep visibility and promo subscription.
- Public: guest doorstep booking and tracking.

## NEXT-05 — Execute production evidence

**Status:** Blocked — staging endpoint / second tenant needed

**Files**
- `car-rental-backend/scripts/pilot-reconcile.js`
- `car-rental-backend/scripts/pen-test-cross-tenant.js`
- `car-rental-backend/scripts/chaos-drill.js`
- `car-rental-backend/scripts/k6-10x.js`
- `car-rental-backend/scripts/k6-soak.js`

**Scope**
- Run load, chaos, pen-test and pilot reconciliation against staging.
- Attach evidence to the pilot gate.

---

# Suggested first review sequence

If the current branch is being split into PRs, open them in this order:

1. **SEC-01 + SEC-02** — assignment/contract guards and role escalation.
2. **SEC-03 + SEC-04** — required roles and `/saas` identity.
3. **SEC-05 + SEC-06** — portal IDOR and server-authoritative discounts.
4. **ST-01 + ST-02 + ST-03** — state machine, versioning and release.
5. **ST-04 + ST-05 + ST-06 + ST-07** — sweeps, no-show, reconciler and scheduler parity.
6. **RT-01 through RT-06** — identity, rooms, targeted events and one socket.
7. **HO-01 through HO-06 + FN-01 through FN-03** — handover, deposit, damage, GST and refunds.
8. **DG-01 through DG-03** — doorstep.
9. **EV-01 + EV-02** — evidence chain and waiver.
10. **SUB-01 + SUB-02** — subscription promos.
11. **UX-01 through UX-05** — premium UI.
12. **SC-01 through SC-05 + PIL-01 through PIL-04** — operational evidence.

# Definition of done

- `npm run build` passes in backend and frontend.
- `npm test` passes in backend and frontend.
- New code has tenant-scope, permission and money tests where relevant.
- No secrets or OTPs in logs, events or driver payloads.
- New endpoints are documented in `docs/` and, if applicable, `openapi.json`.
- Rollback path is known for schema/index changes.
