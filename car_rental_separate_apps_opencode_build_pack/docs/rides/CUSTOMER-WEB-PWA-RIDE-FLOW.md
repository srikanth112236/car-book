# Local Rides - Customer Web/PWA Ride Flow (Phase 7.1)

Date: 21 Dec 2026
Status: **Phase 7.1 complete** - customer web/PWA local ride booking and live-trip flow with real pincode/geo suggestions, server-priced category cards and all-in upfront estimates, idempotent confirm, searching/waves state, driver snapshot only after server assignment, live status/tracking, pickup OTP display, cancel with reason, payment choice/pay, post-ride rating, receipt and a public no-app share-link tracking page.

Sources:
- Route wiring: `car-rental-frontend/src/app/router.tsx` (`/customer/rides`, `/customer/rides/:rideId`, `/rides/track/:token`)
- Portal shell links: `src/app/layouts/CustomerLayout.tsx`, `src/features/customer-portal/pages/PortalDashboardPage.tsx`
- Public metadata: `src/features/public/layouts/PublicLayout.tsx`
- Feature module: `src/features/rides-customer/**`
- PWA shell: `public/manifest-customer.webmanifest`, `public/sw.js`, `scripts/generate-sw-manifest.mjs`
- Backend contract (reused, unchanged): `docs/rides/openapi-rides.json`, `docs/rides/API-CONTRACTS.md` (**83 routes / 72 paths / 103 schemas / 33 global error codes**)

---

## 1. Routes and access

| Route | Access | Purpose |
|---|---|---|
| `/customer/rides` | `PortalGuard` (customer session) | Booking desk: pickup/drop search, upfront category cards, confirm, recent rides |
| `/customer/rides/:rideId` | `PortalGuard` (customer session) | Live ride page: status/waves, driver snapshot, route map, OTP, cancel, payment, rating, receipts, share link |
| `/rides/track/:token` | Public (no app / no login) | Safe share-link tracking page using only the ride-scoped expiring token |

Discoverability:
- Customer sidebar adds **Local Rides**; dashboard quick action adds **Book Local Ride**.
- Customer PWA manifest remains `manifest-customer.webmanifest` (start URL `/customer/dashboard` unchanged) and now includes a **Book a local ride** shortcut to `/customer/rides`.
- The app-shell service worker precaches `manifest-customer.webmanifest` alongside the existing shell; authenticated API traffic remains network-only and is never cached.

## 2. Booking desk (`/customer/rides`)

- **Pickup/drop search** (`RideLocationInput`):
  - Typing 2+ characters queries the existing public pincode directory `GET /api/v1/public/marketplace/pincodes?q=...` and shows real pincode/city/state suggestions with an explicit **Approx. centroid** badge.
  - Selecting a suggestion (or entering a valid 6-digit PIN) calls `GET /api/v1/public/marketplace/geo/pincodes/{pin}` to resolve real centroid coordinates. Failures are shown inline; no coordinates are invented.
  - **Use my location** uses browser `navigator.geolocation` only after permission; it calls `GET /api/v1/public/marketplace/geo/pincodes/near` (5 km, then 25 km fallback) to attach the nearest PIN when available. Permission denial/unavailable/timeout errors are shown inline and focus returns to manual search.
  - Selected locations display source (`Pincode centroid` or `Browser geolocation`), coordinates and accuracy wording (`±X km` approximate area vs `Device GPS ±X m`).
  - Pickup/drop swap is available; editing either endpoint invalidates all current serviceability/quotes so a stale quote can never be confirmed.
- **Serviceability** (`POST /public/rides/serviceability?companyId=...`):
  - Uses the signed-in customer's `companyId` when available.
  - Shows serviceable route, distance source, zone and explicit **Approximate road distance & ETA** or **Road distance verified; ETA is still an estimate** labels.
  - Refusals (`PICKUP_OUTSIDE_ZONE`, `DROP_OUTSIDE_ZONE`, `DIFFERENT_ZONES`, `MAX_ROAD_KM_EXCEEDED`, `ROUTING_UNAVAILABLE`, `VEHICLE_CLASS_NOT_ENABLED`, provider/feature failures) show a clear error and state no fare/ride was created.
- **Category cards with all-in upfront estimates**:
  - For each enabled vehicle class (`BIKE|AUTO|CAB_MINI|CAB_PRIME|CAB_SUV`, canonical order), `POST /public/rides/quote?companyId=...` is called with the customer bearer when available so an active WheelHouse Pass platform-fee waiver can be applied server-side.
  - Each card shows the server's `totalChargePaise` as **All-in upfront**, explicit estimated/approximate ETA wording, distance, **Approximate route** and **Pass fee waived** badges where applicable.
  - Per-class quote failures (for example missing rate card) are isolated to that card; if no class is quotable the page explains why and does not fabricate a price.
- **Confirm panel**:
  - Shows server fare breakdown from integer paise fields (base, distance, time, optional night/waiting/pickup-compensation/extra-stop, subtotal, platform fee or waived fee, GST, pass-through, total), quote lock countdown/expired state, cancellation-policy snapshot and refresh-fare action.
  - Payment preference options come only from `quote.allowedPaymentModes`; copy explains online (confirmed only by verified gateway webhook), company UPI QR (trip-bound company QR) and cash (paid to driver).
  - Optional pickup/drop notes (<=200 chars each), mapped to `pickupNote`/`dropNote`.
  - Confirming sends `POST /portal/rides` with a contract-valid `Idempotency-Key` (reused across safe retries of the same quote, regenerated when the quote/class/payment choice changes), `quoteToken`, optional `paymentMode` and notes.
  - Expired/used quotes, pass entitlement changes and traceable API errors are mapped to honest messages; `formError` never hides a failed request.
  - Upfront disclaimer: conditional waiting and verified dead-mile pickup compensation are **not** included upfront; they can only be finalized later from GPS/geofence/routing evidence and appear as explicit fare line items.
- **Recent local rides**: `GET /portal/rides?limit=12` lists the customer's rides (status badge, class, pickup -> drop, server total, created time) linking to the live-trip page for tracking, OTP, payment, rating and receipt. Empty and error states are explicit.

## 3. Live trip page (`/customer/rides/:rideId`)

- **Server snapshot + polling**: `GET /portal/rides/{id}` is loaded on entry; while the ride is in an active status it auto-refreshes every 4 seconds (skipped while the tab is hidden) with a manual refresh action. Failed refreshes keep the last verified server snapshot and show a clearly labelled refresh error, never optimistic/fabricated status.
- **Searching/waves state**: `searching_driver` renders an animated wave/radial state with honest copy stating that waves show search is active and driver details appear only after a driver accepts. No wave number is invented (the customer read model does not expose internal dispatch waves).
- **No fake driver data**: driver name, vehicle class/model/number, photo and rating render only from `ride.driver` (server assignment snapshot). Before assignment (or when the server omits details) the page states that no driver details are available; there is no placeholder driver name, plate, rating or location.
- **Live map/tracking** (`RideRouteMap`):
  - Uses only server/user pickup and drop coordinates; draws a clearly labelled schematic straight-line preview (not a road route) and, when Google Maps is configured, a keyless directions embed/deep link.
  - ETA is always honest: `Approx. ETA ~N min (approximate estimate)` when `approximate:true`, `Estimated ETA ~N min` otherwise, or `ETA pending` / no-driver copy when no ETA exists.
  - No driver marker is fabricated; the ride read models do not expose live driver GPS, and the map says live GPS is shown only when server-provided.
- **Pickup OTP display**:
  - `POST /portal/rides` returns `pickupOtp` once. The page displays it only while the ride is in `searching_driver|driver_assigned|en_route_pickup|arrived_pickup`, and never on the public share page.
  - The transient OTP is kept in `sessionStorage` keyed by ride id only to survive reloads on the same tab; it is validated as 4-6 digits, is never written to localStorage/audit/logs, and is cleared as soon as the ride leaves the pending-pickup statuses.
  - If the OTP is unavailable on a new tab/device, the page explains that the server stores only a hash and does not fake or guess an OTP.
- **Status progress & timeline**: five-step progress (Requested, Driver assigned, Pickup OTP, On trip, Payment & complete) derived from status/timestamps; interrupted statuses are labelled as exceptions. Timeline entries use server timestamps only.
- **Cancel with reason** (`RideCancelPanel`):
  - Available only in `searching_driver|driver_assigned|en_route_pickup|arrived_pickup`.
  - Reason options (`changed_plan`, `driver_too_far`, `waiting_too_long`, `wrong_pickup`, `booked_by_mistake`, `other`) + optional note (<=500) are sent to `POST /portal/rides/{id}/cancel` with `Idempotency-Key`.
  - The success card displays the exact server `feePaise`, `refundDuePaise` and cancelling actor. No fee/refund is computed locally; no refund is claimed until recorded.
- **Payment choice/pay** (`RidePaymentPanel`):
  - Loads `GET /portal/rides/{id}/payment` when the ride is in the payment stage; while `payment_pending` it polls every 5 seconds. Displayed values are server facts: locked fare, amount due, amount paid, mode, stage, payment reference, status, personal-QR warning and guardrail policy copy.
  - Mode availability is rendered for all server-listed modes with disabled reasons (zone/provider/settlement/launch gates).
  - **Pay online** is enabled only when `canPayOnline` is true (ride `payment_pending`, not paid/refunded, online mode available). It calls `POST /portal/rides/{id}/payment/order` with `{ mode: 'online' }` and an `Idempotency-Key`.
    - Razorpay checkout (when the server returns a real `checkout` payload) opens through the existing `triggerRazorpayCheckout`; afterwards the page waits for verified webhook confirmation and refreshes.
    - Dev/no-op orders surface the server disclosure and remain **Payment pending**; this screen never marks a dev order paid.
  - Company UPI QR details render only when the server provides a trip-bound QR; copy warns to pay only the company QR and never a personal QR.
  - Failure guidance from verified-webhook failure snapshots is shown when present, including retry/change-mode flags; cash mode copy instructs paying the driver and waiting for driver confirmation after drop OTP.
- **Rating/review** (`RideRatingPanel`):
  - Available for `completed|closed`; one rating per ride. Existing rating renders as read-only summary (stars, timestamp, comment, tags).
  - New rating requires 1-5 stars, optional tags and comment (<=500). Submitted to `POST /portal/rides/{id}/rate` with `Idempotency-Key`; the server updates rider aggregate and audits without comment text.
- **Receipt** (`RideReceiptPanel`):
  - Loaded from `GET /portal/rides/{id}/receipt` once the ride is completed/closed/paid (or refund/dispute states), with retry on failure.
  - Shows deterministic receipt id, issued time, total/paid/due, itemised breakdown, payment facts, provider/dev disclosure, `tipPaise`/`tipPrompted`, personal-QR warning and optional refund snapshot. Print/save triggers browser print (navigation hidden by existing print CSS).
- **Share live trip link** (`POST /portal/rides/{id}/share-link` with `Idempotency-Key`):
  - Returns expiring `url`/`token`; the page shows the link, copy action, internal link `/rides/track/{token}` and expiry. Copy warns that the link exposes only status/driver snapshot/pickup-drop/ETA and never fare, OTP, phone, chat, SOS or rating.

## 4. Public no-app tracking page (`/rides/track/:token`)

- Uses only public tracking endpoints: `GET /public/rides/track/{token}`, SSE `/stream?lastSeq=0` when `EventSource` is available, and polling `/events?lastSeq=` + snapshot refresh every 5 seconds as fallback (also when the stream errors or is unsupported).
- Shows status, honest ETA/approximate label, server driver snapshot only after assignment, pickup/drop labels, schematic map, sanitized timeline and last-updated time. No fare, OTP, phone, chat, call, SOS or rating fields exist in this read model and none are rendered.
- Invalid/expired/revoked tokens show **Tracking link unavailable** with no fabricated data. The page sets `robots=noindex,nofollow` and is excluded from search metadata; `PublicLayout` gives it an explicit title/description.
- Handles offline state by stating the last verified snapshot is shown; reconnect resumes auto-refresh.

## 5. Honesty and privacy checks

- No fare, ETA, distance, cancellation fee, refund, driver, vehicle, rating or coordinate is fabricated client-side; all values come from server snapshots or browser permission-gated geolocation.
- Approximate route/ETA labels are explicit on cards, quote panel, live page and shared page.
- Conditional waiting/dead-mile pickup compensation is disclosed as not upfront and evidence-gated.
- Dev payment/test adapters never render as paid; paid status appears only after the server reports `status: 'paid'` from verified facts.
- Driver details and OTP never leak into the public share-link tracking page.
- All mutations use `Idempotency-Key`; mutations in the API client accept caller-provided keys generated per intent/quote and reused only for safe retries.

## 6. Verification

- Frontend unit tests (`npx vitest run src/features/rides-customer/lib/rides-customer-view.test.ts src/features/rides-customer/api/rides-customer.api.test.ts`): **2 files / 20 tests passed**; full frontend `npm test`: **60 files / 289 tests passed**.
  - Pure helpers: paise/status/class formatting, approximate ETA labels, server fare lines, cancellation policy copy, quote expiry/seconds, payment-mode availability gates, validation/payload builders, pincode/device location construction, session-storage OTP lifecycle, progress/timeline/share path/idempotency keys, error mapping.
  - API client: public pincode/centroid/nearby calls without auth, customer-company serviceability + customer-bearer quotes, all mutation paths/body/Idempotency-Key headers, 401 refresh-retry, fail-closed no-session behavior, error parsing, network errors and public tracking/SSE URLs.
- Frontend Playwright (`npx playwright test e2e/ui-rides-customer.spec.ts --project=desktop-chrome`): **3 passed** with mocked API + browser contexts:
  1. Full book flow: pincode suggestion/centroid labels -> serviceability -> 3 category quotes -> category/payment preference + note -> confirm with Idempotency-Key -> searching waves + transient OTP + no fake driver -> server-assigned driver refresh -> cancel with reason and server fee snapshot.
  2. Payment/rating/receipt: pending payment + unavailable mode reasons -> online order (dev disclosure, stays pending, not paid) -> verified paid/completed refresh -> rating + tags/comment -> deterministic receipt.
  3. Share link + fresh no-session browser context public tracking: live/approx ETA, server driver, map/timeline and no fare/OTP/payment/rating leakage.
- Frontend `npx tsc --noEmit`: clean. `npx eslint` on the new feature/modified wiring files: 0 errors (warnings only if any pre-existing project style flags).
- Frontend `npm run build`: succeeded (lazy-loaded customer/ride chunks: booking desk ~38.7 kB, live trip/detail ~52.5 kB, public tracking ~13.4 kB, shared view helpers ~29.8 kB; entry chunk `index-*.js` 527 kB / 550 kB budget OK). `npm run check:bundle`: entry/pdf/charts/markdown/react/motion/query chunks all within budget, **total JS 7045 kB / 6800 kB OVER** (the total budget was already failing at the start of P7.1 because of concurrent delivery work; P7.1 adds lazily loaded local-ride chunks and does not raise the budget).
- No backend contract, route manifest, DTO, schema or OpenAPI count changed in P7.1 (reuses existing locked rides APIs; `openapi-rides.json` stays **83 routes / 72 paths / 103 schemas**).

## 7. Open items / next

- P7.2 rider app rides mode, P7.3 admin/ops console and P7.4 offline action queue/reconnect/push deep links on rides (`docs/rides/OFFLINE-RECONNECT-AND-PUSH.md`) are complete; P7.5 accessibility/responsive/copy review and expanded Playwright matrix remain next chunks.
- P6.5 backend capabilities not in P7.1 scope (customer chat/call/SOS UI, passenger preferences UI) remain available for a later UI chunk; P7.1 only exposes the no-app share-link tracking endpoint needed by the share flow.
- Live Razorpay/webhook E2E with staging credentials and live driver GPS feed remain backend/deployment open items; the UI never fakes paid state or driver location while those are unavailable.
- Preferences application to matching/pricing, smooth-signal analytics/enforcement and external legal/DPDP sign-offs remain OPEN.
