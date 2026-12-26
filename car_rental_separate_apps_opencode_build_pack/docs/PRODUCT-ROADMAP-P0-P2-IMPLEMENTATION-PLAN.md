# WheelHouse Product Roadmap — P0 / P1 / P2 Implementation Plan

Date: 23 Dec 2026  
Scope: Backend (`car-rental-backend`), Captain app (`car-rental-captain`), Customer app (`car-rental-mobile`), Web/PWA (`car-rental-frontend`), shared design system (`wheelhouse-shared`).

This plan assumes the v3 rewards system (400/1,300 thresholds, instant customer discounts, free-day credits, Pass ₹99, rewards alerts) is live and all money/eligibility remains server-authoritative.

---

## 0. Architecture & delivery guardrails

1. **Server is the single source of truth** for fares, discounts, commissions, payouts, pass state, referrals, split amounts and schedules. Clients only render server snapshots.
2. **Additive APIs only** for v1: new optional DTO fields, new endpoints, never rename/remove existing fields. Every money/state mutation requires `Idempotency-Key`.
3. **Feature flags per capability** (e.g. `RIDES_INSTANT_PAYOUT_ENABLED`, `RIDES_REFERRALS_ENABLED`, `RIDES_SCHEDULED_ENABLED`, `RIDES_SPLIT_FARE_ENABLED`, `RIDES_PARCEL_COMBINED_ENABLED`). Default off in production; enable per tenant/pilot.
4. **Realtime = hints only**: socket events invalidate TanStack Query keys; REST snapshot is authoritative. No optimistic money state.
5. **Offline queue** for captain/customer actions: persisted queue, idempotency keys, retry on reconnect, explicit `pending/synced/failed` UI states.
6. **Push notifications** use `reward_notification_logs`-style dedupe keys and deep links; notification preferences respected.
7. **Design system first**: tokens + reusable components in `wheelhouse-shared` and per-app UI kits; no one-off colors/spacing in new screens.
8. **Accessibility**: 44–48px touch targets, labels, contrast AA, reduced-motion support, large-text safe layouts.
9. **Observability**: every new flow emits metrics + structured logs + audit entries; feature flags surfaced in admin health.
10. **Rollout**: shadow/read-only → pilot tenant → staged percentage → full. Rollback via flag off; migrations additive and idempotent.

---

## P0 — Next 2–4 weeks (Foundation + high-impact polish)

**Goal:** Make first-session experience feel fast, transparent and trustworthy for both captains and customers; unify visual language and prepare dark mode.

### P0.0 Design system, tokens & dark-mode foundation (Week 1)

**Shared (`wheelhouse-shared/theme`)**
- Extend tokens:
  - semantic colors: success/warning/danger/info/neutral/brand; dark surface tokens; gold accent
  - typography roles: display, hero number, section title, body, meta, mono
  - spacing 4/8 grid, radii, elevation (light/dark), motion durations, z-index
- Add `getThemeColors(mode)` + `isDarkMode(mode)` (already started) and `ThemeProvider` contract:
  - light/dark/system preference stored per device
  - `useTheme()` returns palette + semantic tokens + elevation
- Create shared component specs (implementation can live in each app UI kit with shared API):
  - `Button` (primary/secondary/ghost/danger, loading, disabled)
  - `Card` (default/elevated/dark/status-tinted)
  - `StatusBanner` (success/warning/danger/info)
  - `MetricTile` (label/value/sub/trend)
  - `ProgressBar` (with labels + accessibility values)
  - `Chip` (filter/status/selectable)
  - `ListRow` (icon/title/subtitle/right/divider)
  - `BottomSheet` pattern (map screens)
  - `EmptyState`, `ErrorState`, `Skeleton`
  - `NumberText` (tabular numerals)
- Dark mode foundation: wrap root layouts with theme provider; migrate screen backgrounds/cards/text in batches; keep map styles light first, add dark map style later.

**Acceptance**
- New tokens exported by both mobile apps.
- No hard-coded new colors in P0 screens; contrast checks pass.
- Dark-mode toggle works on a pilot screen (captain profile or settings) with persisted preference.
- `npx tsc --noEmit`, lint, tests green in shared/captain/mobile/frontend.

---

### P0.1 Captain Home redesign (Week 1–2)

**Backend**
- Extend `GET /api/v1/rider/rides/finance/summary` with additive fields:
  - `todayGrossFarePaise`, `todayCommissionPaise`, `todayNetEarningsPaise`, `todayTrips`, `todayOnlineSeconds?`
- Ensure `GET /api/v1/rider/rewards` `commission` snapshot includes:
  - `todayCount`, `rateBps`, `nextTripNumber`, `ridesToNextSlab`, `nextSlabRateBps`, `freeDayActive`, `freeDayCreditsAvailable`
- Add `GET /api/v1/rider/me` onboarding summary:
  ```json
  "onboarding": {
    "profileComplete": true,
    "vehicleComplete": true,
    "documentsComplete": false,
    "kycComplete": false,
    "completedSteps": 2,
    "totalSteps": 4,
    "blockers": ["insurance_missing"]
  }
  ```
- Audit events: `rider.availability.changed` (online/pause/offline) with source.

**Captain app (`src/app/(tabs)/home.tsx`)**
- Top status chip: quick online/break toggle, clear state color + accessible label.
- Earnings hero card:
  - Today net earnings large; gross/commission breakdown expandable or one-line.
  - Trips today + current slab % + next slab hint (`3 more trips to 12%`).
  - Free-day chip: active today / use credit / earn credits; opens free-day wallet.
- Onboarding checklist card when incomplete:
  - 4 steps Profile / Vehicle / Docs / KYC with done/pending chips and tap routes.
  - Blockers summarized; disappears when complete (or collapses).
- Quick actions: keep 2-column grid, order by daily use: Ride Offers, Demand Map, Scheduled, Job History, Rewards, Inbox, Vehicles, KYC, Support.
- Pull-to-refresh + realtime invalidation via `useRewardsSync('captain')`.
- Offline state: last verified snapshot timestamp + retry.

**Design**
- One primary dark hero (earnings/commission), white cards for actions, amber/green only for status.
- Hero numbers tabular; 48px minimum action heights.

**Acceptance**
- Completing a trip updates earnings/slab via realtime within 2s.
- Online toggle requires location permission and surfaces clear error if denied.
- Onboarding checklist step routes work and reflect server status after refresh.

---

### P0.2 Captain Offer screen (Week 2)

**Backend**
- Ensure offer payload includes server-computed:
  - `grossFarePaise`, `commissionBps`, `commissionPaise`, `netEarningsPaise`
  - `pickupDistanceKm`, `tripDistanceKm`, `estimatedDurationMin`
  - `slabPreview: { rideNumberToday, rateBps, commissionPaise, baseRateBps, freeDayActive, overrideReason, slabLabel }`
  - `expiresAt` (server clock), `rideType`, `rentalSnapshot?`
- Do not let clients compute net earnings/commission.
- Add offer metrics: `rides_offer_shown`, `rides_offer_accepted`, `rides_offer_declined`, `rides_offer_expired`, latency.

**Captain app (`src/app/offer.tsx`)**
- Net earning first: big “YOU EARN ₹X”, subtitle “after commission”; gross fare/commission shown in compact breakdown.
- Slab impact line: “Trip #11 → 12% commission” / “Free day active → 0%”.
- Route card: pickup distance + drop/trip km + ETA.
- Countdown: progress bar + seconds ring; expired state disables accept.
- Accept/Decline:
  - accept = primary full-width 56px, haptic success + navigate active ride
  - decline = secondary 52px, light haptic; no accidental double taps
- Sound/vibration/announcement on new offer; respect silent/voice prefs (P1).
- Error states: offer already taken/expired → refetch and show calm message.

**Acceptance**
- Offer screen renders correct net payout and slab preview for ride #10/#11/#16/free day.
- Accept is idempotent; double tap does not create duplicate accept.
- Expired offer cannot be accepted; UI explains why.

---

### P0.3 Captain onboarding checklist, doc camera UX, language selector (Week 2–3)

**Backend**
- `GET /api/v1/rider/me` onboarding summary (above).
- `GET /api/v1/rider/documents` returns per-doc status + rejection reason + required flag.
- Upload endpoint validation: file type/size, doc type, expiry future date; return clear error codes.
- Optional: store `preferredLanguage` on rider profile via `PATCH /api/v1/rider/me/preferences` (additive); default from device.

**Captain app**
- `OnboardingStepper`: 4-step progress, step pills clickable, clear back behavior.
- `profile-setup.tsx`:
  - language selector chips (English/Hindi/Telugu/Kannada/Tamil), persisted (SecureStore) and synced when backend preference exists
  - field-level validation + helper text; SOS contact required.
- `documents.tsx`:
  - photo tips card
  - camera capture with crop (`allowsEditing`), preview, retake
  - per-doc status chips (Missing/Pending/Approved/Rejected) + rejection reason
  - auto-advance to next missing required doc
  - clear CTA: “Upload DL, RC, Insurance & Selfie to continue”
- `kyc.tsx`: status explanation + retry/support CTA; dev skip only in dev builds.
- Home checklist mirrors onboarding state.

**Acceptance**
- New captain can complete profile → vehicle → docs → KYC without dead ends.
- Rejected doc shows reason and allows re-upload.
- Language choice persists across app restart and is reflected in profile preference.

---

### P0.4 Customer home + quote + saved places (Week 3)

**Backend**
- `POST /api/v1/public/rides/quote` already returns net payable + discount fields; verify all fields:
  - `fare.totalChargePaise` (gross), `discountAppliedPaise`, `discountRuleLabel`, `discountMonthly*`, `payableTotalPaise`, `savingsLines[]`
- Optional additive: quote response `passAvailable: boolean`, `passPricePaise`, `passMonthlyCapRides` so Pass hint is server-driven.
- Saved places P0 can stay device-local (`SecureStore`); P1 adds server sync endpoint `GET/PUT /api/v1/portal/places`.

**Customer app (`src/app/(tabs)/home.tsx`, `src/app/ride/confirm.tsx`, `src/app/places/saved.tsx`)**
- Home:
  - pickup pill + “Where to?” search
  - Ride / Parcel / Pin Map / Saved quick chips
  - Saved places row (Home/Work/favourites) loaded from storage; tap opens saved places for P0 (P1 one-tap geocoded booking)
  - Pass promo card with exact value copy
  - Savings card with instant discount progress and next eligible ride
  - Active ride resume banner
- Quote/confirm:
  - category cards show net payable first; “₹X discount” pill; pass fee waived pill
  - best pick/compare strip remains
  - selected quote footer: discount strip, Pass value hint when no discount, fare-before-discount → discount → you pay line
  - payment mode selector online/cash; CTA shows net price
- Saved places screen: add/delete places; P0 local persistence; validate address/label.

**Acceptance**
- Quote with No Pass ride #1/#3/#5 and Pass every ride displays correct net fare and discount line.
- No Pass ride #2/#4 shows no discount and Pass hint.
- Saved places persist across restart and appear on home.

---

### P0.5 Customer tracking polish + safety card + payment breakdown (Week 3–4)

**Backend**
- Ensure `GET /api/v1/portal/rides/{id}` returns discount fields (`discountAppliedPaise`, `discountRuleLabel`, `savingsLines`) and `lockedFarePaise` gross + net due in payment.
- Share link: `POST /api/v1/portal/rides/{id}/share-link` returns expiring signed tracking URL; public tracking page exists.
- Payment status: additive `fareBeforeDiscountPaise`, `discountAppliedPaise`, `totalPayablePaise`, `taxPaise?`, `platformFeePaise?` if not already available; otherwise render from `savingsLines` + amounts.
- SOS: existing `/portal/rides/{id}/sos`; ensure audit + push to ops.

**Customer app (`src/app/ride/active.tsx`, `payment/[rideId].tsx`, `receipt/[rideId].tsx`)**
- Active ride:
  - map-first with collapsible bottom sheet; status headline + ETA
  - driver card: name, rating, vehicle, plate, masked call/chat
  - OTP pill prominent when needed
  - progress bar + timeline
  - safety card: “Share live trip” (calls share-link API and shares URL), “Emergency SOS”
  - fare trigger shows net payable + discount line; expanded details includes discount row
  - cancel action only when allowed; clear policy modal
- Payment:
  - total to pay hero; breakdown: trip fare before discount, ride discount (label), taxes/fees if available, extra fees ₹0, total
  - payment methods: online/UPI QR, cash; verified webhook status
  - discount note after payment
- Receipt:
  - total after discount, discount line, GST/tax, payment ref, download/share (P1 PDF/statement)
- Tracking polish: smoother map fit, reconnect banner, offline last-verified banner, reduced-motion friendly animations.

**Acceptance**
- Share live trip creates a working expiring link; SOS routes correctly.
- Payment and receipt totals match server net amounts; discount line matches server label.
- Active ride resumes from notification/deep link and shows live status updates.

---

### P0.6 Cross-app sync, flags, telemetry & QA (Week 4)

**Sync**
- Ensure query invalidation maps include: `milestone.*`, `commission.*`, `savings.discount_applied`, `ride.*`, `offer.*`, `job.*`.
- Push deep links:
  - captain rewards/free-day → milestones/wallet
  - customer rewards/discount → rewards/savings
  - ride status/payment → active/payment
- Foreground push refresh in PWA (`RiderRewardsPanel`, customer portal savings) and mobile.
- Offline queue states visible on captain actions (accept/arrive/complete) and customer saved actions.

**Backend/flags**
- Add `.env.example` flags for P0 features (mostly already live; document).
- OpenAPI regeneration + contract tests + frontend generated types after any DTO change.

**QA matrix**
- Devices: small Android (720p), large Android, iPhone; dark/light; slow 3G; offline→online; push tap cold/warm start; multi-tenant isolation.
- Tests: unit for helpers, component tests where present, backend specs for additive DTOs/endpoints, contract lint, load smoke.

---

## P1 — 1–2 months (Growth + retention)

### P1.1 Instant payout + earnings statement

**Backend**
- Collections: `rider_payout_requests` (id, riderId, companyId, amountPaise, feePaise, status `requested|processing|paid|failed|cancelled`, providerRef, idempotencyKey, requestedAt, settledAt), `rider_payout_schedules` (daily/weekly config per rider/company), optionally extend existing payout ledger.
- Endpoints:
  - `GET /api/v1/rider/rides/finance/statement?from&to&format=json|csv`
  - `GET /api/v1/rider/rides/finance/payouts`
  - `POST /api/v1/rider/rides/finance/payouts/instant` (Idempotency-Key; limits/fees/KYC checks)
  - `POST /api/v1/rider/rides/finance/payouts/schedule` (daily/weekly toggle)
- Rules: eligible balance = settled net earnings − pending payouts; min/max limits; fee bps; KYC/bank verified; anti-fraud velocity; provider idempotency; webhook settlement updates.
- Reconciliation job: pending payouts stale > X min → provider status check; mismatch alerts.
- Audit: `rider.payout.requested|processing|paid|failed|schedule_changed`.

**Captain app**
- Earnings screen tabs: Today / Week / Month / Statement.
- Breakdown: gross fare, commission, bonuses, free-day saved, adjustments, penalties, net; slab savings vs 15% flat.
- Instant payout card: available balance, fee, “Withdraw now”, schedule toggle; pending/paid history.
- Statement export/share; ledger rows with plain labels.
- Realtime invalidate `captain-finance-summary`, payouts, rewards.

**Acceptance**
- Requesting payout twice with same key returns same payout; provider failure releases/reconciles; statement totals reconcile to ledger.

### P1.2 Referral + joining bonus (captains & customers)

**Backend**
- Collections: `referral_codes` (ownerType, ownerId, code, active), `referral_events` (code, refereeType, refereeId, status `pending|qualified|rewarded|rejected`, qualificationRule, deviceFingerprintHash, phoneHash, createdAt, qualifiedAt, rewardedAt).
- Rules: captain qualifies after N trips in first X days; customer qualifies after first completed paid ride; cap per referrer/month; block self/device/phone duplicates; reward via existing incentive/credit ledger or wallet.
- Endpoints:
  - `GET /api/v1/rider/referrals` / `GET /api/v1/portal/referrals`
  - `POST /api/v1/rider/referrals/apply` / `POST /api/v1/portal/referrals/apply`
  - `POST /api/v1/rider/referrals/share` optional.
- Deep links: `wheelhouse://invite?code=...`, `wheelhouse-captain://invite?code=...`.

**Captain app**
- Referral card on home/profile: code, share sheet, invited count, qualified/rewarded status, joining bonus progress.
- Onboarding referral code field (optional) with validation.

**Customer app**
- Referral page/card: code, share, pending/completed, reward credits.
- Apply code on signup/onboarding; show status after first ride.

**Acceptance**
- Duplicate device/phone blocked; qualified event creates exactly one reward; deep link opens correct screen.

### P1.3 Scheduled rides, multi-stop, heatmap/shift planner

**Backend**
- Scheduled rides: verify/extend `scheduledAt` flow; scheduler job promotes scheduled rides to dispatch at lead time; cancellation policy; reminders (push at T-30/T-10); no dispatch too early.
- Multi-stop: already `stops[]` in quote/ride; validate max 3 stops, per-stop fare/distance, OTP/timeline display, cancellation/policy handling.
- Heatmap: aggregate coarse H3/zone demand + projected earnings bands; privacy k-anonymity threshold; cache 2–5 min; no rider-level data.
- Shift planner: `GET /rider/shift/suggestions` based on historical zone/time earnings; optional `PUT /rider/shift/plan` local/server.

**Captain app**
- Home “Scheduled” and “Demand Map” links wired to real data.
- Shift planner screen: choose online window, zone hints, expected demand windows; reminders.
- Scheduled ride details in job history.

**Customer app**
- Home “Schedule” entry; date/time picker; quote with scheduled flag; reminder notifications.
- Multi-stop add/remove in booking flow (max 3), fare updates from server, stop order shown in tracking.
- Heatmap not customer-facing.

**Acceptance**
- Scheduled ride dispatches at configured time, not earlier; reminders deduped.
- Multi-stop quote totals match server; stop edits invalidate old quote token.

### P1.4 Voice alerts + notification preferences

**Backend**
- Notification preference schema per user: categories (`offers`, `rewards`, `payouts`, `rides`, `marketing`) × channels (push/in-app), quiet hours; `GET/PATCH /api/v1/rider/notification-preferences`, `/portal/notification-preferences`.
- Push sender respects preferences + quiet hours (except safety/SOS/ride critical).
- Notification log/dedupe extended to all categories.

**Captain app**
- Local voice alerts (expo-speech): new offer, slab change, free-day expiry, payout credited; toggle + language-aware strings; respect silent mode.
- Preferences screen: categories, quiet hours, voice on/off.
- In-app banner for nudges + expiry.

**Customer app**
- Preferences screen: ride updates, payment, rewards/discounts, offers.
- Critical ride/payment pushes always on.

**Acceptance**
- Muted category produces no push but still appears in inbox; quiet hours suppress non-critical; voice speaks once per offer, not on repeated polls.

### P1.5 Pass trial + UPI autopay

**Backend**
- Trial: `customer_pass_trials` eligibility per customer (one lifetime), trial days (e.g., 7), trial price (₹1 or ₹0 configurable), auto-convert or expire; idempotent subscribe.
- Autopay: payment mandate/subscription order via provider, webhook activation/renewal/cancel/revoke, retry policy, failure grace, cancel at period end; ledger/receipt entries.
- Endpoints: extend `/portal/pass/subscribe` with `plan: trial|monthly`, `/portal/pass/autopay` status/start/cancel.
- Disclosure copy server-driven.

**Customer app**
- Pass screen: trial eligibility banner, exact discount math, savings since joining, remaining caps, autopay toggle/status, cancel auto-renew.
- Home Pass card shows trial/active state.

**Acceptance**
- Trial can be claimed once; autopay mandate activates only on verified webhook; cancel keeps benefits to period end; no silent charges.

---

## P2 — 3–6 months (Differentiation & moat)

### P2.1 Split fare
- Backend: `ride_split_invites` (rideId, inviterId, inviteePhoneHash, sharePaise, status), split payment intents; partial capture/refund rules; ledger allocation; invite expiry; notifications.
- Customer app: split ride entry on quote/confirm, invite contacts, per-person share summary, payment status.
- Captain app: show split indicator only; payout unchanged (platform settles).
- Acceptance: total collected equals fare; failed invitee share handled per policy; reversal/refund proportional.

### P2.2 Ride + parcel combined
- Backend: matching/dispatch supports combined trip eligibility (rider capacity/vehicle), parcel quote + ride quote bundling, stop sequencing, separate OTP/proof, pricing rules, cancellation handling.
- Captain app: combined offer card with ride + parcel summary, sequential stops, proof/OTP flows.
- Customer app: “Ride + send parcel” flow, combined fare breakdown, tracking.
- Acceptance: combined job completes only when both legs verified; partial failure/cancel policy defined.

### P2.3 Captain advances / earnings-linked credit
- Backend: partner/lender integration boundary, `rider_advances` (offer, acceptance, repayment schedule, outstanding, status), repayment via payout deduction or UPI mandate; KYC/consent; compliance disclosures.
- Captain app: eligible amount, transparent fee/repayment schedule, accept/repay history.
- Acceptance: no advance without explicit consent; repayment reconciles with ledger; provider sandbox tests.

### P2.4 Support SLA & ticketing
- Backend: support tickets (`category`, `rideId?`, `priority`, `status`, `slaDueAt`, `assignee`), first-response/resolution events, chat attachments, escalation; metrics by tenant/category.
- Captain/Customer apps: support center, ticket timeline, attachments, SLA status, call/chat.
- Admin/PWA: queue with SLA badges and assignment.
- Acceptance: ticket lifecycle audited; SLA timers pause on customer response per policy; attachments scanned/size-limited.

### P2.5 Loyalty streaks & tier perks
- Backend: streak rules (customer consecutive weeks/months with rides; captain streaks already exist), tier definitions, perks (priority support, Pass discounts, free cancellations, milestone badges), idempotent grants via rewards engine.
- Customer app: streak card, tier progress, perks.
- Captain app: streak/tier badges + perks.
- Acceptance: streak reset rules deterministic in IST; grants deduped; no retroactive double grants.

---

## Cross-cutting workstreams (all phases)

### A. Design system & UI quality
- Screen templates:
  - **Map + bottom sheet** (customer home, active ride, captain home/offer)
  - **Detail** (ride/receipt/earnings/statement)
  - **List** (history, payouts, referrals, tickets)
  - **Form** (onboarding, saved places, preferences)
- Visual rules: one hero metric per screen, max 2 accent colors, 4/8 spacing, 12/16 radius, 44px touch targets, tabular numbers, consistent status pills.
- Dark mode: migrate screen backgrounds/cards/inputs/text using semantic tokens; map style dark variant; test contrast.
- Empty/loading/error states for every network surface; no fake data.
- Localization: all new copy in i18n keys; English + Hindi first, then Telugu/Kannada/Tamil; date/number INR formatting.

### B. Backend & contract workflow
- Every DTO change: update `ride.dto.ts`/`rewards.dto.ts` + manifest + OpenAPI + generated frontend types + tests.
- Idempotency on all mutations; audit logs; metrics; rate limits; tenant isolation tests.
- Additive Mongo fields/collections only; indexes in manifest; migration scripts idempotent; preflight snapshots for new collections.
- Background jobs: BullMQ in prod with in-process fallback in dev; retries/backoff/DLQ; reconciliation jobs.

### C. Realtime & offline sync
- Socket namespaces `/rides`; event envelope `{event, seq, data, asOf}`; clients invalidate query keys.
- Query key map:
  - captain: `captain-me`, `captain-finance-summary`, `captain-rewards`, `captain-rewards/free-days`, `captain-offers`, `captain-inbox`, `captain-payouts`
  - customer: `customer-rewards`, `customer-rewards/discounts`, `customer-active-ride`, `ride-snapshot`, `ride-payment`, `portal-pass`, `portal-referrals`
- Offline: queue mutations with idempotency keys; show pending/synced/failed; never optimistic money; refresh on foreground/reconnect/pull.
- Push: dedupe keys; deep links validated same-origin/app-scheme; preferences + quiet hours; critical safety bypass.

### D. Analytics / metrics / alerts
- Metrics: offer funnel, time-to-accept, online time, trip completion, payout latency/failure, referral qualification fraud blocks, scheduled dispatch lag, pass trial→paid conversion, autopay failure rate, support SLA breach, split success rate.
- Alerts: payout failures, webhook lag, dispatch lag, notification dedupe anomalies, rewards % threshold (already), support SLA.
- No PII in metrics/logs; hashed phone/device for fraud.

### E. Security / privacy / compliance
- Tenant isolation tests for every new endpoint.
- Referral/advance KYC & consent records; DPDP data minimization; retention rules.
- Payment webhooks raw-body signature verification; replay protection.
- File upload scanning/type/size limits; signed URLs; no public media cache.

---

## Delivery cadence

| Window | Focus | Exit gate |
|---|---|---|
| Week 1 | P0.0 tokens/dark foundation + P0.1 captain home | Design tokens in both apps; captain home realtime verified |
| Week 2 | P0.2 offer + P0.3 onboarding/docs/language | Offer payout/slab verified; onboarding end-to-end passes |
| Week 3 | P0.4 customer home/quote/saved places | Quote net/discount/Pass hint verified |
| Week 4 | P0.5 tracking/safety/payment + P0.6 QA | Share/SOS/payment/receipt verified; regression green |
| Weeks 5–6 | P1.1 instant payout + statement | Payout idempotency/reconciliation + statement totals |
| Weeks 5–7 | P1.2 referrals | Anti-fraud + single reward per qualified event |
| Weeks 7–9 | P1.3 scheduled/multi-stop/heatmap | Scheduler timing + multi-stop quote validation |
| Weeks 8–10 | P1.4 voice/prefs + P1.5 pass trial/autopay | Quiet hours/prefs + webhook-only activation |
| Months 3–4 | P2.1 split + P2.2 combined | Money reconciliation + partial failure policies |
| Months 4–5 | P2.3 advances + P2.4 support | Consent/ledger + SLA audit |
| Months 5–6 | P2.5 loyalty | Deterministic streaks + deduped grants |

---

## Global definition of done (every phase)

- Backend: `npx tsc --noEmit`, `npm run build`, targeted Jest suites, OpenAPI contract/delivery checks, lint 0 errors.
- Captain app: `npx tsc --noEmit`, `npm test`, `npx expo lint`.
- Customer app: `npx tsc --noEmit`, `npm test`, `npx expo lint`.
- Frontend/PWA: `npx tsc --noEmit`, `npx vitest run`, `npm run lint`, `npm run build`.
- Feature flag documented in `.env.example`; admin visibility/rollout control where relevant.
- No regressions in rewards v3 rules (400/1,300, discounts, free-day credits, Pass, alerts).
- Manual E2E checklist for both captain and customer happy paths + failure paths (offline, expired quote/offer, payment failure, cancellation/refund).
