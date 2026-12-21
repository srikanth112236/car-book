# Local Rides - Rider App Rides Mode (Phase 7.2)

Date: 21 Dec 2026

Status: **Phase 7.2 complete** - rider app passenger-rides shift flow: online / break (pause) / offline, full-screen ride offers with countdown and upfront earnings preview, navigation handoff, geofence arrival, pickup/drop OTP, waiting timer, end ride, end-of-ride payment selector with dues/cap/online-ratio warnings, company UPI QR screen with verified-payment voice chime, cash confirmation, dues repayment links, and a rides earnings panel with slab progress, 40% online-share indicator, balance/dues and ride ledger.

This is a frontend-only phase. All `/rider/rides/*` and `/rider/availability/*` routes already existed; no backend route, DTO, schema, manifest or OpenAPI change was made (contract stays **83 routes / 72 paths / 103 schemas / 33 global error codes**; manifest **24 collections / 98 indexes / 122 migration ops**).

## 1. Entry points

- `/rider/ride` -> `RiderRideModePage` (existing lazy route in `src/app/router.tsx`).
- `/rider/earnings` -> existing `RiderEarningsPage` now embeds the new `RiderRidesEarningsPanel` above the delivery earnings sections.
- `/rider` home -> `RiderHomePage` adds a "Local rides mode" call-to-action card (`rider-home-local-rides-link`) above the delivery job flow.
- `RiderRideModePage` header links to `/rider/earnings`; the earnings panel links back to `/rider/ride` and `/rider/support`.

Concurrent delivery/rider work in `RiderAppShell`, `rider-app-view`, `rider-app.api`, `RiderJobFlowPage`, etc. was not modified or staged.

## 2. API client additions (`src/features/rider/api/rider-rides.api.ts`)

Uses the existing rider-namespace bearer token and `/api/v1/rider/rides/*` endpoints; every mutation sends a caller-provided `Idempotency-Key`.

| Method | Backend route | Notes |
|---|---|---|
| `selectPaymentMode` | `POST /rider/rides/{id}/payment-mode` | `online` / `company_qr` / `cash`; server enforces ONLINE_ONLY, zone allow-list, settlement gates and dues caps |
| `createPaymentQr` | `POST /rider/rides/{id}/payment-qr` | create/replay, `{regenerate:true, action:'regenerate'}` or `{expire:true, action:'expire'}` |
| `confirmCashCollected` | `POST /rider/rides/{id}/cash-collected` | optional `{note}` only; no client amount fields; immediate dues ledger postings server-side |
| `getFinanceSummary` | `GET /rider/rides/finance/summary` | balance/dues, today earnings/rides/commission, slab progress, online share/policy, caps, instant payout defaults |
| `listLedger` | `GET /rider/rides/ledger?page=&limit=` | append-only signed paise entries newest-first |
| existing methods | offers/accept/decline/active/arrival/verify/cancel | unchanged paths, now used by the full flow |

`RiderRideModePage` also reuses the existing rider workspace endpoints `GET /rider/me` and `POST /rider/availability/online|offline|pause` via `riderAppApi` / `riderAvailabilityApi`.

## 3. Pure helpers (`src/features/rider/lib/rider-rides-view.ts`)

All deterministic and unit-tested (`rider-rides-view.test.ts`):

- Offer countdown/expiry: `offerRemainingSeconds`, `formatRideCountdown`, `isRideOfferExpired`, `offerCountdownLabel`, `activeRideOffers`. Invalid/missing expiry fails closed as expired.
- Navigation: `rideNavigationStageForStatus`, `buildRideNavigationHandoff`. Uses only server pickup/drop coordinates (preferred) or server address label (labelled map search); never invents coordinates. No coordinates/label -> `url:null` with explicit unavailable copy.
- Waiting timer: `buildRideWaitingDisplay`. Reads server `waiting` snapshot (`status`, `running`, `arrivalVerified`, `timerStartedAt`/`arrivedAt`, `graceEndsAt`, `freeMinutes`, `perMinutePaise`, `billableMinutes`, `billablePaise`). While `arrived_pickup` with verified arrival, the clock ticks locally from the server arrival timestamp; billable amounts remain the server snapshot (finalized at pickup OTP). Unverified arrival shows an explicit unverified label and zero running state.
- Payment warnings: `resolveRiderDuesCaps`, `buildRiderPaymentWarnings`.
  - Effective policy `online_only` (including overrides/slab locks) -> danger warning and cash blocked client-side.
  - Current dues vs vehicle-class soft/hard caps from `duesCaps` (honours server `override`, fails safe to defaults/unavailable); at/above soft -> warn, at/above hard -> danger and cash blocked client-side.
  - Rolling online share vs configured minimum (default 40%, hysteresis default 45%) with sample-size honesty (`rollingWindowRides`, `minSampleRides`, `windowRides`, `enforced`): incomplete sample -> informational only; active sample below minimum -> warning.
  - These are advisory; the server remains authoritative and returns exact 4xx errors on selection/cash confirmation.
- Slabs/online share: `buildRiderSlabProgress` (today earnings/rides/commission, server slab list with current marker, effective rate, next-slab remaining/recovery and labels), `buildRiderOnlineShareView` (pct/min/recovery/window/sample/enforced/policy/status copy).
- Payment gating/chime: `isRidePaymentPaid`, `canSelectRiderPaymentMode`, `canEndRide`, `rideLockedFarePaise`, `shouldPlayRiderPaymentChime`. The QR chime returns true only once when the server transitions to `status:'paid'` for `company_qr` (or `qrStatus:'paid'`); pending/online/cash and repeated paid responses never trigger it.

## 4. Rider ride-mode page (`src/features/rider/pages/RiderRideModePage.tsx`)

- **Shift toggle**: status from `/rider/me` + availability responses. Go online (requires device geolocation or explicit non-production `VITE_RIDES_DEV_*` provider; no fabricated GPS), "Take a break" (`POST /rider/availability/pause`, `reason:'rider_break'`), resume offers -> online, go offline. Explicit break note: pausing stops new ride offers without ending the shift, with no streak-loss penalty in v1. Go-online checklist blockers are listed from `/rider/me` `blockingReasons`; server errors surface verbatim.
- **Full-screen ride offer**: fixed full-viewport dialog showing server offer values only: countdown `m:ss left` (ticks each second; expiry disables accept/decline and shows Dismiss & refresh), upfront pickup km (labelled approx), drop area, road km + estimated duration, payment mode, fare subtotal, pickup compensation (if any), slab preview (if present), and net earnings preview in paise. Accept/decline require `Idempotency-Key`; expired offers are rejected client-side and by the server; offers reload after actions and every 4s while not in `payment_pending`.
- **Active ride**: status, pickup/drop labels, distance, locked fare, payment mode, approximate label, transparent line items (marked `(verified)`/`(unverified)` when flagged), dev coordinate preview, and action cards.
- **Navigation handoff**: link/button to external Google Maps directions for pickup (`driver_assigned`/`en_route_pickup`/`arrived_pickup`) or drop (`in_progress`/`arrived_drop`), with server-provided destination details and honest unavailable state.
- **Geofence arrival**: `arrived-pickup` / `arrived-drop` send device lat/lng/accuracy/capturedAt; server verifies geofence (<=100m) and rejects with the server message if outside/stale/unavailable. No local distance trust.
- **Waiting timer**: displayed from server waiting facts while at pickup and after pickup verification; live clock + grace countdown + free grace/per-minute/server snapshot note.
- **OTP + end ride**: 4-6 digit OTP validation; `pickup-verify` starts the ride and stops the waiting meter; `end ride` card has arrive-at-drop then `drop-verify` with drop OTP, moving the ride to `payment_pending` and opening payment collection.
- **Cancel**: allowed statuses only; reason required; idempotent; displays server fee/refund snapshot amounts.
- **Active polling**: refreshes ride/offers every 4s; skips while `payment_pending` because the payment panel owns its polling; keeps the payment snapshot mounted if the active-ride endpoint returns 404 while payment is pending/completed.

## 5. Payment panel (`src/features/rider/components/RiderRidePaymentPanel.tsx`)

- Locked fare/amount due from server payment/ride snapshot; personal-QR warning shown when supplied; no tip prompts or client amounts.
- Mode selector (three server-backed modes): Online payment, Company UPI QR, Cash. Warnings, dues/caps/policy/online-share cards come from `GET /rider/rides/finance/summary`; cash option is disabled when the summary shows ONLINE_ONLY or dues at/above hard cap (with reason). If the summary fails to load, an informational warning states server enforcement still applies.
- **Online**: `POST payment-mode {mode:'online'}`; shows a pending wait card and polls until server reports paid. Dev/test orders stay pending; the screen never marks paid locally.
- **Company UPI QR**: `POST payment-mode {mode:'company_qr'}` then `POST payment-qr {}`; dedicated QR screen shows `qrStatus`, amount, expiry countdown, trip-bound `qrPayload`/`upiUri`, QR id/provider, dev/live disclosure, and voice-chime status. Supports `Regenerate QR` and `Choose another mode` (best-effort provider-side expire first). Expired QR stops polling and prompts regeneration. `paid` is shown only from server status.
- **Polling fallback**: the rider API exposes no `GET` payment status route (`RidePaymentService.getRiderPaymentStatus`/`chimePending` is not controller-wired). While a pending online/QR mode is active, the panel polls the idempotent `POST /rider/rides/{id}/payment-mode` replay with a fresh `Idempotency-Key` at `pollIntervalMs`/`pollAfterMs` (clamped 500..10000ms, default 2000ms). Pending responses are replay-safe; completion responses return `status:'paid'`. Terminal 4xx checks stop polling; network errors retry with an inline status-check note.
- **Voice chime**: `playRiderPaymentChime` (`src/features/rider/lib/rider-voice-chime.ts`) synthesizes a two-tone tone via Web Audio and speaks "Payment received" via `speechSynthesis` when available. Triggered exactly once by `shouldPlayRiderPaymentChime` when the server reports paid company QR; failures are swallowed and the paid state still renders. Cash never chimes.
- **Cash**: explicit confirmation panel with exact locked amount, optional note (<=300 chars), warnings, and "I received cash - complete ride" -> `POST cash-collected` with note only (no amount fields). Server rejections (ONLINE_ONLY, cap, cash flag/settlement gate, missing drop OTP) show exact errors with no local paid state.
- **Dues repayment link**: `Dues repayment & ledger` links to `/rider/earnings`; paid state also links to `/rider/support`. Copy is honest: no in-app repayment gateway exists in v1; outstanding dues are auto-offset from future online/QR payouts and ledger credits; manual repayment is via support.

## 6. Earnings panel (`src/features/rider/components/RiderRidesEarningsPanel.tsx`)

Embedded in `/rider/earnings` and backed by `GET /rider/rides/finance/summary` + `GET /rider/rides/ledger?page=1&limit=20`:

- Today: earnings (`todayEarningsPaise`), completed rides (`todayRideCount`), commission (`todayCommissionPaise`), balance/payable and dues.
- Today's commission slabs: server slab list with current marker, effective slab number/range/rate, next slab label, rides remaining/progress label, progress bar.
- Rolling 40% indicator: bar with threshold marker at `minOnlineSharePct` (default 40%), current `onlineSharePct`, recovery/hysteresis, window/sample (`rollingWindowRides`/`minSampleRides`), enforced state, effective policy (`FULL`/`ONLINE_ONLY`), and status copy.
- Warnings from the same server summary (online-only, soft/hard caps, online share), dues caps by class (honours override), and honest dues repayment help link.
- Recent ride ledger entries: signed paise amounts, type labels, description/ride/reference, balance after, timestamp; explicit empty/error states. No fabricated earnings; loading/error/refresh states handled.

## 7. Tests

- Unit (`src/features/rider/lib/rider-rides-view.test.ts`): 12 tests - existing skeleton helpers plus countdown/expiry, navigation handoff, waiting display, payment warnings/caps/online ratio/override, slab progress/online-share view, payment/end-ride gating, chime gating.
- Unit (`src/features/rider/lib/rider-voice-chime.test.ts`): 4 tests - speech+audio synthesis, speech-only fallback when audio blocked, failures swallowed, no window.
- E2E (`e2e/ui-rides-rider.spec.ts`): 3 mocked-API Playwright tests (mobile viewport, geolocation granted, chime spies):
  1. online -> full-screen offer preview/countdown -> accept -> navigation pickup/drop handoff -> geofence arrive pickup -> waiting timer ticks -> OTP validation/verify -> arrive/verify drop -> payment warnings -> company QR screen -> pending polls silent -> server paid -> chime once + paid UI -> earnings slabs/40% indicator/balance/dues/ledger.
  2. ONLINE_ONLY + dues hard cap warnings and disabled cash -> online mode stays pending without fake paid/chime -> change mode -> go online / break pause (explicit no-streak-loss note) / resume / offline.
  3. soft-cap + incomplete online-share sample warnings -> cash panel exact amount -> explicit confirmation sends note only (`Idempotency-Key`, no amount fields) -> paid state with no chime.

## 8. Verification

- `npx vitest run src/features/rider/lib/rider-rides-view.test.ts src/features/rider/lib/rider-voice-chime.test.ts` -> **2 files / 16 tests passed**.
- Full frontend `npm test` -> see roadmap P7.2 status for final counts.
- `npx playwright test e2e/ui-rides-rider.spec.ts --project=mobile-chrome` -> **3 tests passed**.
- `npx tsc --noEmit` clean; ESLint on new/modified files 0 errors; `npm run build` green (see roadmap for bundle budget note, already over from concurrent delivery work).

## 9. OPEN

- Real Razorpay/gateway UPI QR provider and live paid webhook staging E2E; dev/test QR remains simulated and never marks paid by itself.
- No rider GET payment status endpoint: current polling uses idempotent `payment-mode` replay; wiring `getRiderPaymentStatus` (`chimePending`) as a read-only route would need a backend contract/manifest update in a later chunk.
- Real device GPS/geofence quality/attestation; background/native GPS; server-side ride push dispatch/native push and P8.3 Redis cluster WS fan-out remain OPEN. P7.4 offline action queue/reconnect/push deep links are complete (`docs/rides/OFFLINE-RECONNECT-AND-PUSH.md`); P8.1 Redis GEO/H3 presence hot path + cached eligibility projection is complete (`docs/rides/REDIS-PRESENCE-AND-ELIGIBILITY-CACHE.md`).
- Admin/ops console (P7.3) and accessibility/responsive/copy matrix (P7.5, `docs/rides/ACCESSIBILITY-RESPONSIVE-AND-COPY.md`) are complete; customer chat/call/SOS/preferences UI, live carrier masked-call adapter and automated ops paging/runbook remain OPEN.
- External finance/CA/GST/TDS, escrow/refund policy, Razorpay Route eligibility, permit/insurance/DPDP/legal sign-offs; cash mode and accelerated payouts stay off by default.
