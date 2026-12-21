# Local Rides Accessibility, Responsive and Copy Review

Date: 21 Dec 2026
Status: **Phase 7.5 complete** (frontend-only; no backend, route manifest, DTO, schema or OpenAPI change). Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**. External gates listed under OPEN remain open.

## Scope

Reviewed the customer web/PWA ride flow (`/customer/rides`, `/customer/rides/:rideId`, `/rides/track/:token`) and the rider local rides UI (`/rider/ride`, `/rider/earnings` rides panel), plus the copy shown on those surfaces. Shared app-shell chrome (customer portal header / rider shell header) is owned by concurrent delivery/frontend work and is out of scope; the automated overflow and touch audit is scoped to the rides `<main>` surface.

## Changes

### Focus and keyboard

- Added shared `src/shared/lib/use-focus-trap.ts` (`useFocusTrap`, `getFocusableElements`): moves focus into an active modal on mount, wraps `Tab` / `Shift+Tab` inside the dialog, handles `Escape` via a stable callback ref, locks background body scroll, and restores focus to the invoking element when connected on close.
- Rider full-screen offer dialog (`RiderRideModePage`): wired to `useFocusTrap`; `role="dialog"`, `aria-modal="true"`, `aria-labelledby="rider-offer-title"` and `aria-describedby="rider-offer-hint"`; the countdown is `role="timer"` with a state-aware `aria-label`; `Escape` dismisses current offers with an honest notice and refocuses safely; no accept/decline request is sent on dismissal.
- Customer cancel-with-reason form (`RideCancelPanel`): opening moves focus to the first reason radio; closing, successful cancellation and offline-queue handoff restore focus to the "Cancel ride" trigger (requestAnimationFrame with timeout fallback).
- Removed a nested `<main>` from `CustomerRideDetailPage` so the customer shell supplies exactly one main landmark.

### Landmarks, names, headings and live status

- Rider page section labels ("Shift & offers", "Active ride") are real `h2` headings; the earnings page now renders one page-level `h1` ("Earnings & ledger") before the rides earnings panel, and the old section heading is an `h2` ("Earnings overview") so heading order is coherent.
- Live regions: rider availability status, loading state and active ride status; customer payment status badge; customer payment order notice is already `role="status"`; public tracking transport and offline/refresh notices; offline queue banner (`role="status"`, `aria-live="polite"`).
- All interactive controls and form fields on the audited surfaces have accessible names, and all images keep `alt` text.

### Touch targets and responsive overflow

- Upgraded sub-44px buttons, links and inputs on the rides surfaces to the 44px touch goal (`min-h-11`, `min-w-11`, or `min-h-12` where already primary): partner search clear button, route-map open link, customer cancel/payment/receipt controls, rider offer actions/decline reason, shift buttons, OTP inputs, arrival/verification/cancel actions, payment mode selector actions, earnings links/buttons and penalty appeal form.
- Long ledger/location text now wraps (`break-words`, `max-w-52` on cancel reason) instead of truncating mid-identifier; the earnings appeal textarea/input meet the touch height.
- Motion: animated loaders/spinners/pulse indicators use `motion-reduce:animate-none` in addition to the existing global `prefers-reduced-motion: reduce` CSS override; the Playwright guard confirms computed animation duration collapses under reduced motion.

### Copy review

- Replaced the hard-coded "Online share (40% rule)" / "Online payment share (40% rule)" headlines with "Online share (server policy)" / "Online payment share (server policy)". The threshold shown is always the server value (`onlineShare.minPct`, default 40% noted explicitly beside the server value) and enforced/sample state continues to come only from the finance summary.
- Receipt tip line reads "Tip recorded ... (tip prompt shown: yes/no)" instead of implying a fixed prompt; ledger empty state says completed rides credit net earnings; search/booking copy says "No invented driver details" and "No fare is invented ... checked live by the server when you are online."
- Public tracking token errors and privacy copy refer to "the person who shared the link" rather than assuming a rider is present.
- No urgency, countdown-pressure or add-tip dark patterns are introduced. Existing honest disclosures remain: dev adapters never mark paid or charge real money, no driver/ETA/position is fabricated, and fees/refunds only come from server snapshots.

## Automated checks

- New `e2e/helpers/rides-a11y.ts`:
  - `auditRidesPage(page, label)`: asserts exactly one visible `main`, one visible `h1`, no `img:not([alt])`, no unnamed buttons or links, no unlabeled fields, no duplicate ids, no horizontal overflow of the rides main surface, every visible button/input/select/textarea/`role="option"` at least 24px (WCAG 2.5.8 AA floor) and at least 44px touch goal (links only require AA floor), and includes offender diagnostics in failure messages.
  - `expectHonestRidesCopy(page, label)`: guards against dark-pattern phrases and hard-coded "40% rule" copy.
  - `expectReducedMotion(page, label)`: asserts visible `animate-pulse` / `animate-ping` / `animate-spin` elements collapse to no/≤0.02s animation under `prefers-reduced-motion: reduce`.
- `e2e/ui-rides-customer.spec.ts` (7 passed):
  - Existing journeys retained (updated receipt assertion to "Tip recorded:").
  - **New P7.5 booking desk**: mocked clock passes the 5 minute quote lock -> "Quote expired" alert, confirm disabled; audits at 390 / 768 / 1440 with touch-target and copy checks.
  - **New P7.5 ride detail**: single main/h1 audit at mobile and desktop; mocked `context.setOffline` / offline+online events show and clear the status banner while the last verified ride snapshot stays; cancel form focuses the first reason and restores focus to the trigger on close; reduced-motion check on the active-ride pulse.
  - **New P7.5 public tracking**: single main/h1, mobile/tablet/desktop audits, reduced-motion check, plus expired-token honest error state.
- `e2e/ui-rides-rider.spec.ts` (5 passed):
  - Existing full offer -> pickup/drop -> payment/chime -> earnings, ONLINE_ONLY/hard-cap and cash journeys retained.
  - **New P7.5 offer dialog**: mocked clock + geolocation seed; offer dialog labelled/described, focus stays inside across 12 Tab presses and Shift+Tab, mobile audit/copy, mocked clock expires the offer (accept button gone, no accept/decline captured), Escape dismisses with notice.
  - **New P7.5 active ride/payment/earnings**: audits at 390 / 768 / 1440; mocked offline/online events show shell + page banners while verified status stays; payment-pending selector audit and online-wait reduced-motion check; earnings page one `h1` first, server-policy copy (no "40% rule"), mobile/desktop audit.
- `e2e/ui-rides-resilience.spec.ts` (3) and `e2e/ui-rides-admin.spec.ts` (3) remain green alongside the above; the four rides specs total **18 passed** on `desktop-chrome` (built preview server).

## Verification

- Frontend unit: `npm test` -> **68 files / 328 tests passed**.
- `npx tsc --noEmit` clean; ESLint on all changed/added rides and e2e files: **0 errors** (warnings only, pre-existing `any` style warnings).
- `npm run build` green: entry `index-*.js` **530 kB / 550 kB OK**; `npm run check:bundle`: total JS **7224 kB / 6800 kB OVER** on the already-red concurrent-delivery baseline (budget not raised; every other chunk within budget).
- Playwright: `npx playwright test e2e/ui-rides-customer.spec.ts e2e/ui-rides-rider.spec.ts e2e/ui-rides-resilience.spec.ts e2e/ui-rides-admin.spec.ts --project=desktop-chrome` -> **18 passed**.

## OPEN / not claimed

- Real Razorpay/UPI QR provider and live webhook/Route staging E2E, real device GPS/geofence attestation, server-side ride push dispatch/native push, Redis cluster `/rides` fan-out (P8.3), live masked-call carrier adapter, and external finance/CA/GST/TDS/escrow/legal/insurance/DPDP sign-offs remain OPEN.
- Admin/ops console pages (`/admin/rides/*`) were not re-audited in this chunk; they keep their existing P7.3 Playwright coverage. Shared customer/rider app-shell chrome is outside the rides main-surface audit.
- No automated screenshot/Lighthouse score gate was added; the Playwright audits cover programmatic landmarks, names, touch sizes, overflow, reduced motion and copy guards.
