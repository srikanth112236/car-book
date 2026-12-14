# Customer & Driver Portal Audit — November 2026

> **P0 implementation status:** the portal truth pass is recorded in `docs/P0-PORTAL-TRUTH-CLOSURE.md`. **P1 implementation status:** the instant booking, live map/share, receipt wallet, loyalty/offers/reviews, damage-dispute, driver readiness/offline queue, notification-preference and accessibility upgrades are recorded in `docs/P1-PORTAL-UPGRADES.md`. **P2 implementation status:** saved drivers/preferred vehicles, rebook, masked trip chat, evidence timeline, driver route plan, PWA manifests/offline status and customer/driver analytics are recorded in `docs/P2-PORTAL-DIFFERENTIATION.md`. The findings below remain the audit baseline.


## Executive summary

The security and state-machine foundations are in good shape: portal auth is guarded, booking writes are server-authoritative, contracts are server-confirmed, handover evidence is persisted, privacy export/support tickets exist, and driver SOS is real.

The problem is the **experience layer is still a mix of production UI and demo/fake fallbacks**. In several places the portals present invented vehicles, fares, driver credentials, KYC status, payroll, trip history, GST details and UPI handles as if they were real. There are also several actions that show a success toast even when the server call failed or nothing was persisted.

That combination is the main blocker to a premium, pilot-ready customer and driver portal.

### Verdict

| Area | Customer portal | Driver portal |
|---|---|---|
| Security / access control | Good | Good |
| Booking state integrity | Good | Good |
| Data truth | **Poor** — demo fallbacks and false status badges | **Poor** — fake vehicle, roster, trips and payroll |
| Money / billing truth | **At risk** — annual CaaS discount not applied, hardcoded GST/UPI | **At risk** — fake payroll and batta |
| Core task completion | Partial — quote request, not instant booking | Partial — dispatch/trip flow, but brittle |
| Premium UX | Medium — good components, inconsistent execution | Medium — strong duty screen, fake supporting data |
| Accessibility | Weak | Weak |
| Mobile usability | Medium | Medium |
| Maintainability | Low in large pages (2,000+ lines) | Low in duty page (1,000+ lines) |

**Bottom line:** keep the backend foundations; rebuild the portal truth layer and the top customer/driver journeys before adding more visual polish.

---

## Audit scope

Reviewed:

- Customer routes under `/customer/*` in `src/app/router.tsx`
- Driver routes under `/driver/*` in `src/app/router.tsx`
- Customer portal pages, components, hooks, store and API
- Driver pages, components, API and hooks
- Driver payroll page
- Portal backend endpoints and services
- Shared UI patterns used by both portals

This was a static code audit. Browser E2E, real-device testing, screen-reader testing and staging load tests were not run as part of this pass.

---

## What is already good

Keep these:

- `PortalGuard` blocks unauthenticated customer access and handles load errors.
- Customer login uses password auth, temporary-password change and HttpOnly refresh flow.
- Booking status changes are server-authoritative; customer handover evidence cannot force a status transition.
- Contract e-sign requires server confirmation; local cache is only a cache.
- Privacy export, correction/erasure requests and support tickets exist.
- Driver SOS creates a real incident and captures GPS.
- Driver safety alerts and document-expiry data exist in the backend.
- Handover evidence and hash-chain verification exist.
- Server-side cancellation and reschedule previews exist.
- Premium components `CustomerTripPremium`, `DriverFocusDock`, `DoorstepPanel` and `EvidenceChainCard` are a good base.
- Responsive layout, status badges and design tokens are consistent enough to extend.

---

# P0 — fix before pilot

## P0-01 — Production UI shows invented/demo data as real

This is the single biggest issue. The fallbacks are not labelled as demo data.

### Customer portal

| What is shown | Where | Why it matters |
|---|---|---|
| `VIP Customer`, `DPDP Verified`, `256-bit SSL`, `WebSocket Live Sync` | `PortalDashboardPage.tsx` lines 52, 120–131 | Claims certification/live state that the frontend does not verify |
| `✓ KYC Verified` on every active ride card | `PortalWidgets.tsx` lines 31–34 | Makes unverified customers look verified |
| `ON DUTY`, `Verified Commercial LMV`, `State Police PCC Cleared` for unassigned drivers | `PortalBookingDetailPage.tsx` lines 255–311 | Presents unverified/absent driver credentials as verified |
| `KYC Verification: ✓ Verified & Approved` unconditionally | `PortalHandoverPage.tsx` line 700 | Directly misrepresents KYC state |
| Fabricated pickup odometer `12450`, fuel `80`, "pristine condition" | `PortalHandoverPage.tsx` lines 344–345 | Invents a staff inspection record |
| Fabricated return odometer `12680`, fuel `75`, "no new damages" | `PortalHandoverPage.tsx` lines 356–362 | Invents a return inspection record |
| `Gold Member` in header | `CustomerLayout.tsx` line 255 | Tier is invented in the layout |
| `Ref User` fallback name | `CustomerLayout.tsx` line 51, `PortalMorePages.tsx` line 316 | Demo identity can appear in production |
| `WheelHouse Ops Car Rentals` and GSTIN `07AAAAA0000A1Z5` | `PortalMoneyPages.tsx` lines 353–354 | Wrong tenant and fake tax identity on invoices |
| Hardcoded UPI `wheelhouse@upi` | `CustomerSubscriptionPage.tsx` line 873 | Collects money to a hardcoded handle |
| Hardcoded quote vehicle catalogue and fallback prices | `PortalQuotePage.tsx` lines 24–81, 172 | Shows invented fares when packages are missing |

### Driver portal

| What is shown | Where | Why it matters |
|---|---|---|
| Fake weekly roster, Morning Shift A | `DriverAvailabilityPage.tsx` lines 22–30, 136 | Roster is not from the backend |
| Fake vehicle `Toyota Innova Crysta`, plate `TS-09-EX-1008`, fuel 85%, Fastag ₹1,450, odometer 45,200 | `DriverAvailabilityPage.tsx` lines 145–153, 245–281 | Driver sees invented vehicle readiness |
| `TS-09-EX-1001` fallback plate | `DriverDispatchPage.tsx` line 197, `DriverBookingsPage.tsx` line 435 | Invents a fleet vehicle |
| Three fake historical trips with names, phones, fares, ratings and feedback | `DriverTripsHistoryPage.tsx` lines 59–122 | Invents a driver's work history |
| Fake trip values on real trips: rating 5, batta ₹300, fare ₹2,400, toll ₹100, parking ₹50, distance 28+ km | `DriverTripsHistoryPage.tsx` lines 127–132 | Distorts driver earnings and performance |
| Fake salary structure and `September 2026`, status `Paid` | `DriverPayrollPage.tsx` lines 158, 353, 489, 637 | Presents invented payroll as paid |
| `Aarav Sharma`, `Pooja Reddy`, `Vikram Mehta` demo customers | `DriverTripsHistoryPage.tsx` lines 65, 85, 105 | Fake customer PII |

**Required fix:** remove every invented fallback from production rendering. If data is missing, show an explicit empty/unknown state. If demo mode is needed, gate it behind a build flag and label it visibly.

---

## P0-02 — Actions report success when the server call failed or nothing persisted

| Action | Evidence | Current behaviour |
|---|---|---|
| Customer handover confirm | `PortalHandoverPage.tsx` lines 423–435 | `catch` still shows "Pickup verified / Return submitted" |
| Customer KYC save | `PortalHandoverPage.tsx` lines 633–657 | Both server calls use `.catch(console.warn)` and then show a success toast |
| Customer address add/remove | `PortalMorePages.tsx` lines 759–777 | `persistData()` is not awaited; success toast is unconditional |
| Driver dispatch acknowledge | `DriverDispatchPage.tsx` lines 103–120 | API failure is caught and ignored; toast still says "Admin notified" |
| Driver break / roster update | `DriverAvailabilityPage.tsx` lines 47–65, 179–188 | Only local state changes; toast says dispatch notified |
| Rewards voucher redemption | `PortalRewardsPages.tsx` lines 40–47 | Local `useState` only; says code copied but never copies or deducts points |
| Offer claim | `PortalMorePages.tsx` lines 39–41 | No code is applied; just navigates and claims "Offer claimed" |
| Review submit | `PortalMorePages.tsx` lines 101–109 | Local state only; says "submitted to dispatch" |

**Required fix:** make every action either persisted and verified, or explicitly blocked with an error. Remove `catch {}` around writes. No success toast until the server confirms.

---

## P0-03 — Pricing, billing and invoice truth are inconsistent

### Annual CaaS discount is displayed but not applied

`CustomerSubscriptionPage.tsx` shows a 15% annual discount at lines 612, 636, 697, 1236, 1260, but `caasSubscribe` is called with `planId`, `durationMonths` and `promoCode` only (lines 236–245). The backend `subscribeCustomer` does not receive or apply an annual billing cycle. The customer can see a discounted monthly price that the server will not charge.

### Portal payments are manual references, but the UI says "Pay Now"

`PortalPaymentsPage` submits a payment reference for finance verification. It does not create a Razorpay order or collect money. Copy such as "Ready for instant settlement" and "Pay Balance" overstates what happens. Either add real gateway checkout or label the flow "Submit payment reference for verification".

### Invoice is not tenant-safe

`PortalMoneyPages.tsx` hardcodes the service provider and GSTIN and always labels tax as "GST Tax (18%)". It also reads `item.description`, while backend line items use `label`, so real invoice descriptions can render blank. `window.print()` prints the whole page, not the invoice.

### Quote fallback prices are hardcoded

If admin packages are missing, `PortalQuotePage.tsx` falls back to a hardcoded vehicle catalogue with hardcoded base prices. That is a pricing promise the server never agreed to.

**Required fix:** one server-owned pricing/invoice model. The UI should show server values only. Annual billing and promo must be computed server-side. Invoice PDFs must use tenant settings and real GST breakdown.

---

## P0-04 — KYC and compliance status are not derived from the server

Unconditional badges described in P0-01 are not just visual. They create a compliance and trust risk:

- Customer sees "KYC verified" before verification.
- Customer sees driver "PCC cleared" and "Commercial LMV verified" even when no driver is assigned.
- Customer handover hub shows "Verified & Approved" regardless of actual status.
- Driver availability shows insurance/PUC/fitness claims that are not loaded from compliance records.

**Required fix:** every badge must have a server-derived state and an explicit `pending / verified / expired / not available` variant. Never render a positive compliance badge from a fallback.

---

## P0-05 — Sensitive KYC media is cached in the browser and not purged on customer logout

`PortalHandoverPage.tsx` saves full KYC images to IndexedDB and `localStorage` (lines 285–303, 606–625). `PortalMorePages.tsx` also writes KYC/address/GST data to `localStorage` (lines 650–710).

The shared helper `clearAllHandoverMedia()` exists in `handover-db.ts`, and staff logout calls it from `app/store.ts`. Customer logout does **not** call it; `portal/store.ts` only removes selected `localStorage` prefixes.

Risks:

- KYC images remain on a shared or borrowed device after customer logout.
- A second customer on the same browser may see stale profile/KYC data if keys collide or `default` fallback is used.
- Full image data is stored in `localStorage`, which is not an appropriate secure store.

**Required fix:** never persist full KYC images in `localStorage`. Use server uploads plus short-lived object URLs. Call `clearAllHandoverMedia()` on every logout. Namespace keys by tenant and user, and remove `default` fallbacks.

---

# P1 — customer portal gaps

## Booking and trip experience

1. **No instant self-serve booking in the portal.** "Book New Trip" opens a quote request, not live availability and checkout. Public booking has a better flow; the customer portal should either link to it or implement the same flow.
2. **Share link is broken.** `PortalBookingDetailPage.tsx` lines 67–70 copies the authenticated URL. A family member cannot open it because `PortalGuard` redirects to login. There is no public trip-share token/route.
3. **Live tracking is coordinates, not a map.** The detail page shows lat/lng and a Google Maps link; no embedded map, route, ETA trail or last-seen freshness indicator.
4. **Status stepper is incomplete.** `getStepIndex` handles only a subset of statuses. `Pending`, `Driver Arrived`, `No Show`, `Refunded` and cancellation are not represented cleanly.
5. **Duplicate trip panels.** `CustomerTripPremium` already renders live trip, price and deposit; `PortalBookingDetailPage` repeats live tracking, deposit and payment in separate cards.
6. **Handover and e-sign banners are always shown.** Completed/cancelled bookings still show "Open & Sign Agreement" and "Open Handover Center".
7. **No customer damage-dispute UI.** Backend has `POST /portal/inspections/:id/dispute`, but no page calls `portalApi.disputeInspectionDamage`.
8. **No invoice download/open route from trip detail.** The invoice summary is display-only; the actual PDF/print modal lives on a separate page.
9. **No saved-address autocomplete in quote/booking.** Profile stores addresses, but quote pickup/drop are plain text inputs.
10. **No customer-driver chat.** Only `tel:` and WhatsApp links, with no masked call/chat and no audit trail.

## Money and documents

1. No real online checkout for booking balance; only manual reference submission.
2. No payment receipt list from the `payments` collection; the page derives "payments" from booking summaries.
3. No invoice PDF; print prints the full page.
4. Invoice uses hardcoded tenant/GST data and hardcoded 18% label.
5. No visible refund timeline/ledger outside the trip premium deposit card.
6. Subscription payment instructions hardcode `wheelhouse@upi`.
7. Annual CaaS discount is display-only.
8. Saved payment methods store labels/last4/UPI only; no gateway tokenisation, no default method, no verification.

## Loyalty, offers and reviews

1. Voucher redemption is local state only; points are not deducted and codes are not issued server-side.
2. "Copied to clipboard" is shown without copying.
3. Offer claim does not apply a coupon code or reserve an offer.
4. Reviews are local state only; no rating aggregation, moderation or driver score update.
5. Referral share uses hardcoded fallback code and hardcoded “WheelHouse” copy; no unique share URL.

## Profile and preferences

1. Hardcoded demo defaults: `Ref User`, `5555555555`, `user@example.com`, `Acme Technologies Pvt Ltd`, fake GSTIN and fake addresses.
2. Profile combines customer/driver/admin views and demo role tabs in a customer route.
3. Address add/remove can show success without server persistence.
4. Notification toggles are stored but channel enforcement is not visible end-to-end.
5. No “download my data” status refresh/poll; export is a one-off JSON.
6. No account deletion flow, only erasure request.

## Customer navigation and layout

1. 17 sidebar items vs 5 mobile bottom items; payments/support/invoices/handover are hard to discover on mobile.
2. Header claims `Live Socket Sync` even when the socket is disconnected.
3. `Gold Member` is hardcoded into the header.
4. Active trip count includes `No Show`, `Refunded` and `Lost` because the filter only excludes `Completed`/`Cancelled`.
5. No global search, no notification unread badge on the nav, no breadcrumbs.
6. `Ref User` fallback name in the shell.

---

# P1 — driver portal gaps

## Duty and availability

1. Weekly roster is local state only; toggles do not persist.
2. Break state is local only; the toast says dispatch is notified but no API call is made.
3. Shift preference is local only.
4. Assigned vehicle, fuel, Fastag, odometer, service due and compliance are hardcoded demo values.
5. `claimAllowance` uses `window.prompt`; incident reporting uses three sequential `window.prompt` calls and always sends type `breakdown`.
6. No shift clock-in/clock-out history, fatigue/rest reminder, or weekly hours cap.

## Dispatch and booking queue

1. Dispatch queue fetches `/bookings?limit=50` and filters client-side; no pagination or server-side driver queue.
2. `handleAcknowledge` swallows API failure and still says “Admin Dispatch Board notified”.
3. No decline-with-reason flow; no re-offer or escalation.
4. Countdown is computed once per render; no live ticking without another render.
5. `LIVE RADAR` is not backed by a real dispatch event contract; it uses handover events and polling.
6. Fallback plate `TS-09-EX-1001` is fake.
7. Driver bookings/history pages each fetch the same `/bookings?limit=100` and apply different local filters; duplication and drift risk.

## Trip execution

1. Start/end trip flow is good in principle, but ending a trip calls return inspection and completion separately; partial failure can leave a trip half-recorded.
2. No offline queue for start/end/return actions; a weak network produces a toast and loses the action.
3. Return inspection sends checklist and odometer but no photos/video in the end-trip payload.
4. No embedded navigation or turn-by-turn; only a Google Maps search link.
5. No customer contact masking; raw customer phone is exposed in dispatch/duty cards.
6. No live vehicle telemetry in the driver console; no fuel/range update after trip.
7. `statusOverrides` is local optimism and can diverge from server state until refetch.

## Earnings and payroll

1. `DriverPayrollPage` seeds local records with hardcoded base salary, HRA, chauffeur allowance, bonus, PF, ESI and status `Paid`.
2. `September 2026` is hardcoded in multiple places.
3. Driver focus dock labels “Today/Month” but shows allowance totals only; base trip earnings are not shown.
4. Trip history invents batta, fare, toll, parking, distance and rating when fields are missing.
5. No downloadable payout statement or per-trip earnings breakdown from the server.

## Safety

1. SOS is real and good; keep it.
2. Incident reporting is prompt-based, not a structured form with evidence.
3. No dispatch acknowledgement/ETA on SOS screen.
4. No panic button on the trip screen itself; SOS lives in the focus dock.
5. No share-live-trip with emergency contact.

---

# Shared UI/UX and accessibility gaps

## Visual consistency

- Mixed design eras: premium dark cards beside older slate/emoji cards.
- Heavy emoji use for navigation, status and actions.
- Duplicated live-trip/deposit/payment sections on one page.
- 10–11px text used for important metadata.
- Large pages: `PortalMorePages.tsx` 2,208 lines, `PortalHandoverPage.tsx` 1,414 lines, `DriverDutyPage.tsx` 1,090 lines.

## Interaction quality

- `window.prompt` for allowance and incident input.
- `window.confirm` for payment-method removal and subscription return.
- `window.print` for invoice and trip history.
- Custom modals without focus trap, Escape handling, scroll lock or focus return:
  - customer SOS
  - payment modal
  - invoice modal
  - review modal
  - driver password modal
- Several clickable `div` elements instead of buttons (notification items, rating stars without labels).
- No skeleton/error states on several profile/support/payment pages.
- No optimistic rollback guidance when a server write fails.
- No pagination or virtualisation on long lists.

## Accessibility

- Small tap targets and 10px labels.
- Emoji-only actions without accessible names.
- Custom star rating buttons lack `aria-label`/`aria-pressed`.
- Custom modals lack `role="dialog"`/`aria-modal` in several places.
- No skip-to-content link.
- Color and motion are used heavily; `prefers-reduced-motion` is not consistently respected.
- No screen-reader audit evidence.

## Premium experience gaps

- No embedded map for live trip or driver navigation.
- No one-tap rebook or saved-driver shortcut.
- No push-notification permission flow in the portal shell.
- No saved address picker at checkout.
- No invoice/receipt wallet.
- No driver/customer chat.
- No trip photo timeline for the customer.
- No contextual next-best action after a trip.
- No skeleton-to-content transitions or meaningful motion system.

---

# Recommended premium product direction

## Customer portal: “Trip Command Center”

1. **Home**: next trip hero, live map, driver card, countdown, QR pass, balance, one primary action.
2. **Book**: live availability, saved addresses, vehicle comparison, transparent server price, coupon, payment.
3. **Trip**: map + ETA, driver chat/call, timeline, documents, invoice, SOS, share link.
4. **Money**: payment methods, receipts, invoices, refunds, deposit ledger.
5. **Loyalty**: wallet, real redemption, referral link, personalised offers.
6. **Profile**: KYC status, channel preferences, saved addresses, saved drivers, privacy.

## Driver portal: “Shift Command Center”

1. **Shift**: clock in/out, break, roster, hours, fatigue reminders.
2. **Queue**: accept/decline, countdown, route, customer contact, vehicle readiness.
3. **Trip**: navigate, start OTP, odometer/fuel/damage capture, offline retry, SOS.
4. **Earnings**: per-trip pay, batta, incentives, payout statement.
5. **Vehicle**: real fuel, Fastag, service, documents, report issue.
6. **Safety**: SOS, incident form with evidence, dispatch acknowledgement, emergency share.

## Shared design system upgrades

- One `StatusBadge` model driven by server status.
- One accessible `Modal`/`Drawer`/`ConfirmDialog` pattern.
- One `EmptyState`, `ErrorState`, `Skeleton`, `InlineError` pattern per page.
- One server-truth badge component: `Verified / Pending / Expired / Not available`.
- One money component: server total, tax breakdown, invoice link.
- One “action result” contract: success only after server confirmation.
- One map component for customer tracking and driver navigation.
- One accessibility baseline: 44px targets, 12px minimum metadata, labels, focus states, reduced motion.

---

# Prioritized implementation backlog

## P0 — truth and safety (1–2 weeks)

1. **PORTAL-01 — Remove demo/fake fallbacks**
   - Customer: `PortalDashboardPage.tsx`, `PortalWidgets.tsx`, `PortalBookingDetailPage.tsx`, `PortalHandoverPage.tsx`, `PortalMoneyPages.tsx`, `PortalQuotePage.tsx`, `CustomerSubscriptionPage.tsx`, `CustomerLayout.tsx`
   - Driver: `DriverAvailabilityPage.tsx`, `DriverBookingsPage.tsx`, `DriverDispatchPage.tsx`, `DriverTripsHistoryPage.tsx`, `DriverPayrollPage.tsx`
   - Outcome: no invented data in production. Missing data becomes explicit empty/unknown state.

2. **PORTAL-02 — Remove false success**
   - `PortalHandoverPage.tsx`, `PortalMorePages.tsx`, `DriverDispatchPage.tsx`, `DriverAvailabilityPage.tsx`
   - Outcome: no success toast until the server confirms; failed writes surface a retry action.

3. **PORTAL-03 — Server-owned pricing and billing**
   - `CustomerSubscriptionPage.tsx`, `PortalMoneyPages.tsx`, `PortalQuotePage.tsx`
   - Backend: `portal.service.ts`, `subscriptions.service.ts`, `finance.service.ts`
   - Outcome: annual CaaS, GST, provider identity, invoice lines and quote prices all come from the server.

4. **PORTAL-04 — KYC/compliance badge truth**
   - `PortalBookingDetailPage.tsx`, `PortalHandoverPage.tsx`, `PortalWidgets.tsx`, `PortalDashboardPage.tsx`
   - Outcome: no `Verified` without server evidence; pending/expired/not-available states exist.

5. **PORTAL-05 — PII lifecycle**
   - `PortalHandoverPage.tsx`, `PortalMorePages.tsx`, `portal/store.ts`, `shared/lib/handover-db.ts`
   - Outcome: no full KYC images in `localStorage`; `clearAllHandoverMedia()` on every logout; tenant/user-namespaced keys.

6. **PORTAL-06 — Real driver earnings/history/payroll**
   - `DriverTripsHistoryPage.tsx`, `DriverPayrollPage.tsx`, `DriverFocusDock.tsx`
   - Backend: `fleet.service.ts`, payroll/allowance endpoints
   - Outcome: no invented fares, batta, salary or `Paid` status.

## P1 — core journeys (2–4 weeks)

7. **Customer instant booking + checkout**
   - `PortalQuotePage.tsx` or new booking flow; reuse public booking/finance order APIs.
8. **Live trip map + share link**
   - `PortalBookingDetailPage.tsx`, `CustomerTripPremium.tsx`, portal tracking API; public share token.
9. **Invoice/receipt wallet**
   - `PortalMoneyPages.tsx`; server invoice PDF endpoint and real GST breakdown.
10. **Loyalty/offers/reviews backend**
    - `PortalRewardsPages.tsx`, `PortalMorePages.tsx`; reward redemption, offer claim, review endpoints.
11. **Customer damage dispute UI**
    - `PortalHandoverPage.tsx` or booking detail; use existing `portalApi.disputeInspectionDamage`.
12. **Driver availability/roster backend**
    - `DriverAvailabilityPage.tsx`; persist breaks, shifts, roster, vehicle readiness.
13. **Driver dispatch accept/decline + queue**
    - `DriverDispatchPage.tsx`, `DriverBookingsPage.tsx`; server-confirmed actions.
14. **Driver offline trip flow**
    - `DriverDutyPage.tsx`, `DriverFocusDock.tsx`, offline queue.
15. **Notification preference centre**
    - `PortalMorePages.tsx`, notifications service; enforce email/SMS/WhatsApp/push.
16. **Accessible design-system pass**
    - shared `Modal`, `ConfirmDanger`, `Button`, `Badge`, `Input`, `Select`.

## P2 — premium differentiation (4–8 weeks)

17. Saved drivers and preferred vehicles.
18. One-tap rebook.
19. Customer-driver chat with masked contact.
20. Trip photo timeline and evidence viewer.
21. Driver navigation and route optimisation.
22. Fatigue/shift safety and hours cap.
23. Loyalty tiers, referrals and personalised offers.
24. Customer and driver PWA offline experiences.
25. Analytics and funnels for both portals.

---

# Acceptance criteria for “premium and easy to use”

- Zero demo names, fake vehicles, fake fares, fake GST numbers or fake payroll in production builds.
- Every positive status badge is backed by a server field and has pending/expired/unknown variants.
- Every write action either persists or shows a blocking error with retry; no `catch {}` success paths.
- Customer can complete a real booking and payment inside the portal.
- Customer can open a live map, share a read-only trip link, download an invoice and dispute a damage claim.
- Driver can clock in, take a break, accept/decline a trip, navigate, start/end with evidence, and see real earnings.
- Driver pay equals backend pay; no client-side salary defaults.
- KYC media is not stored in `localStorage`; all portal caches are purged on logout.
- All primary actions are keyboard reachable, have labels, and meet 44px touch targets.
- Customer and driver pages work on a 360px-wide screen without horizontal scroll.
- Empty, loading, error and offline states exist on every data page.

---

# Appendix — route inventory

Customer routes:

`/customer`, `/customer/login`, `/customer/quote`, `/customer/dashboard`, `/customer/subscriptions`, `/customer/contracts`, `/customer/esign/:bookingId`, `/customer/bookings`, `/customer/bookings/:id`, `/customer/bookings/:id/handover`, `/customer/handover`, `/customer/payments`, `/customer/invoices`, `/customer/rewards`, `/customer/referrals`, `/customer/offers`, `/customer/reviews`, `/customer/profile`, `/customer/support`, `/customer/privacy`, `/customer/payment-methods`.

Driver routes:

`/driver/duty`, `/driver/dashboard`, `/driver/bookings`, `/driver/dispatch`, `/driver/availability`, `/driver/trips`, `/driver/payroll`, `/driver/profile`, `/driver/notifications`.

Large pages to split before adding more features:

- `PortalMorePages.tsx` — 2,208 lines
- `PortalHandoverPage.tsx` — 1,414 lines
- `CustomerSubscriptionPage.tsx` — 1,235 lines
- `DriverDutyPage.tsx` — 1,090 lines
- `DriverForm.tsx` — 709 lines
