# Delivery Customer UI (Chunk 2.9)

Date: 19 Dec 2026 (Phase 2 login-to-book update: 21 Dec 2026)
Status: **Track 2 / Chunk 2.9 complete — updated by Phase 2:** `/delivery` now shows a customer sign-in gate until a verified customer session is restored; booking requires the authenticated `POST /portal/marketplace/delivery/book` route (see `CUSTOMER-LOGIN-BOOKING.md`). New `/customer/register`, `/customer/login?redirect=`, `/verify-email?next=`, and `/customer/deliveries` (My delivery bookings) routes were added. The delivery form/quote/confirmation/tracking behaviour below still applies after login.

Sources of truth:
- Page: `car-rental-frontend/src/features/public/pages/DeliveryBookingPage.tsx` (route `/delivery`, `/t/:slug/delivery`)
- Tracking landing: `car-rental-frontend/src/features/public/pages/DeliveryTrackingPage.tsx` (route `/delivery/track/:token`)
- Components: `src/features/public/components/delivery/DeliveryBookingForm.tsx`, `DeliveryQuotePanel.tsx`, `DeliveryBookingCard.tsx`
- API client: `src/features/public/api/deliveryApi.ts`
- Types: `src/features/public/types/delivery.ts`
- Pure helpers + tests: `src/features/public/lib/delivery-booking.ts`, `delivery-booking.test.ts`
- Router/meta: `src/app/router.tsx`, `src/features/public/layouts/PublicLayout.tsx`
- Marketplace shell link: `src/features/public/components/marketplace/DeliverySearchPanel.tsx` (`Open delivery desk` CTA, prefills PIN/weight/itemType)
- E2E: `e2e/ui-delivery-booking.spec.ts`

---

## 1. Routes and wiring

| Route | Page | Notes |
|---|---|---|
| `/delivery` | `DeliveryBookingPage` | Customer delivery desk; requires a verified customer sign-in session (shows `delivery-booking-auth-gate` otherwise); accepts optional query prefill `pickupPincode`, `dropPincode`, `weightKg`, `itemType`; `?tab=track` scrolls to legacy lookup. |
| `/customer/register` | `CustomerRegisterPage` | Self-serve customer signup (email verification required before login); separate from workspace `/register`. |
| `/customer/deliveries` | `PortalDeliveriesPage` (PortalGuard) | Signed-in customer's own delivery bookings with status/total and tracking link when valid. |
| `/t/:slug/delivery` | `DeliveryBookingPage` | Tenant storefront variant using the storefront in `PublicLayout`. |
| `/delivery/track/:token` | `DeliveryTrackingPage` | Verified customer tracking page (Chunks 4.2/4.4/4.5/4.6): status, ETA, live route map with interpolated rider marker, 8-stage status stepper, handover proof, receipt, masked contact, push status, cancel/dispute/rate hooks, WS→SSE→polling fallback. |

- `PublicLayout` adds `/delivery` metadata + `/delivery/*` title/description fallback.
- The existing marketplace local-delivery shell (`DeliverySearchPanel`) preserves its heading + URL state contract, replaces the “booking not live yet” placeholder with a **Live · open delivery desk** badge/note, and adds an `Open delivery desk` link that forwards pickup/drop PINS, weight and parcel type in the query string.
- `MarketplacePage.tsx` was not modified (stays 2317 raw lines ≤ 2357 limit); no native `<select>` or date inputs were added anywhere; new page/control files follow the no-native-date/no-select convention (slot uses two toggle buttons + `<input type="time">`).

## 2. Customer flow

1. **Route & parcel form** (`DeliveryBookingForm`):
   - Pickup and drop cards: 6-digit PIN (required, starts 1-9), locality/area, address line (optional).
   - Parcel: category pills (documents, small/medium/large parcel, food-safe, fragile, cold-chain, other), weight kg + quick presets, length/width/height cm, optional declared value, description, fragile/cold-chain/loading-helper toggles, mandatory prohibited-item attestation with provisional-D8 hint.
   - Slot: `Send now` or `Schedule pickup` + `<input type="time">` ("Next occurrence in IST (+05:30)"), converted to an IST ISO `pickupSlotAt` by `buildPickupSlotAt`.
   - Submit: `Check serviceability & get quote`.
2. **Validation** (`validateDeliveryForm`): client-side mirror of backend DTO rules (PINs, weight 0.01–2000 kg, dimensions 1–500 cm, declared value ≤ ₹10,00,000, attestation, scheduled time, contact name 2–120, 10-digit mobile starting 6-9, optional email, terms acceptance, notes ≤120). Field errors use `role="alert"`, `aria-invalid`, `aria-describedby`, a `Fix N fields to continue` badge, and block network calls.
3. **Serviceability result** (`DeliveryQuotePanel`): calls `POST /public/marketplace/delivery/serviceability`. Shows checking skeleton (`data-testid="delivery-serviceability-skeleton"`); on success shows `Serviceable`, road distance km, estimated minutes, eligible class count, approximate-distance badge when `approximate`, distance source (`haversine-dev` labelled), address confidence, prohibited-check state. Refusals show a role=alert card (`data-testid="delivery-serviceability-error"`) with mapped reason messages (`OUTSIDE_SERVICE_RADIUS` → 40 km cap, zone/route/prohibited/no-eligible-class) and explicitly state no quote/payment was started.
4. **Vehicle class cards**: eligible classes from serviceability (`data-testid="vehicle-class-2W|3W|…"`), `aria-pressed` selected state, label/blurb via `DELIVERY_VEHICLE_CLASS_META`; tapping a card refetches `POST /public/marketplace/delivery/quote` for that class (stale responses discarded via request sequence).
5. **Transparent quote** (`data-testid="delivery-quote"`): line items (base, distance formula label, slabs, fees, GST), subtotal, GST %, total, 5-minute lock expiry (`Locked until HH:mm IST`), cancellation schedule rendered from the snapshot (`none`/`flat`/`percent_base`/`not_allowed` + provisional D9 note), declared-value insurance box showing `Not active — no coverage claimed` and disclosure, approximate-distance source note. Quote skeleton (`delivery-quote-skeleton`), quote error alert (`delivery-quote-error`) with Retry quote.
   - Any route/parcel/slot edit invalidates serviceability/quote/selected class/idempotency key so a stale snapshot can never be booked.
6. **Confirm & book**: contact name/phone/email, notes, terms checkbox; errors inline; `Prepaid only` note (D7). `Confirm & book delivery` generates a contract-valid `Idempotency-Key` (kept across retries of the same quote, regenerated only when a fresh quote is fetched) and calls `POST /public/marketplace/delivery/book`. While in flight a blocking overlay (`data-testid="delivery-booking-overlay"`, role=status) + disabled buttons prevent double submit (ref guard too). Errors (`data-testid="delivery-booking-error"`) map backend codes/messages honestly:
   - `IDEMPOTENCY_IN_PROGRESS` → “still processing … safe to retry” (Retry booking reuses same key);
   - `IDEMPOTENCY_KEY_REUSED` / expired/used quote → prompt Refresh quote (loads a fresh quote + new idempotency key);
   - `PROVIDER_NOT_CONFIGURED` / 503 → no booking created, no money charged;
   - 429 throttle, 400 validation, 404 lookup, network unreachable.
7. **Confirmation** (`DeliveryBookingCard`):
   - jobNumber (booking reference), jobId, status pill, prepaid total, created time IST;
   - payment disclosure banner from `paymentDisclosure`/`payment.disclosure` with `Dev no-op — no real charge` badge when `devMode && !live` (or live/webhook wording when applicable) and provider intent/order refs — never shows fake paid status;
   - pickup/drop OTP-required flags (OTP values never shown);
   - quote ref/status + lookup phone;
   - tracking link anchor (`data-testid="delivery-tracking-link"`, `href=trackingUrl`), copy button, `Open tracking page` internal link, token summary;
   - `Check status / track booking` runs `POST /bookings/lookup` with reference+phone and renders `delivery-lookup-result`; `Book another delivery` resets flow.
8. **Lookup / track card** (`#delivery-track`): always available in the sidebar — booking reference (jobNumber or jobId, 4-40) + phone (10-digit) → `POST /public/marketplace/delivery/bookings/lookup`; 404 (same for wrong pair) shows clear `delivery-lookup-error`; result card shows status/total/payment disclosure/tracking link. `?tab=track` scrolls here.
9. **Tracking page** (`/delivery/track/:token`): verified server read model + realtime/fallback updates; shows ETA, live map, status stepper, timeline, proof, receipt, masked contact and wired cancel/dispute/rate actions with inline forms, token scoping, Idempotency-Key, success/error states and verified read-model refresh; invalid/expired links show an error with no fabricated data (details in `docs/delivery/TRACKING-PAGE-STEPPER.md`).

## 3. API client (`deliveryApi.ts`)

- `deliveryApi.checkServiceability(body)`, `.getQuote(body)`, `.book(body, idempotencyKey)` (sets `Idempotency-Key` header), `.lookupBooking(body)` against `${apiUrl}/public/marketplace/delivery/*`.
- `DeliveryApiError { status, code, reasonCode, payload }`; parses backend `message` array/string and code/reason; network failures → status 0 friendly message; includes optional `x-api-key` when configured.
- No changes to existing `publicApi`/`api-client` behavior.

## 4. Verification

| Check | Result |
|---|---|
| Frontend `vitest run src/features/public/lib/delivery-booking.test.ts` | **6 passed** (validation matrix, payload builders, IST slot math incl. rollover/leap day boundary, formatting/cancellation labels, idempotency key pattern, error mapping) |
| Frontend `npm test` | **37 files / 170 tests passed** |
| Frontend `npx tsc --noEmit` | exit 0 |
| Frontend build (via Playwright webServer `npm run build`) | exit 0 |
| Playwright `e2e/ui-delivery-booking.spec.ts --project=desktop-chrome` | **8 passed** (desktop + mobile viewport) |
| Playwright regression `e2e/ui-marketplace-geo-radius.spec.ts` | **3 passed** (delivery shell heading/URL contract intact) |
| `quality-gate.mjs static` | 3/3 gates green |

E2E coverage in `ui-delivery-booking.spec.ts`:
1. **Happy path**: serviceability request payload exact, approximate label/source, 2W default + switch to 3W (₹191.16) and back to 2W (₹139.24), line items/GST/cancellation/insurance/expiry rendering, contact+terms validation before booking, exact book payload + Idempotency-Key pattern, confirmation disclosure + tracking link href, lookup from confirmation card, book-another reset, tracking landing page + `?tab=track` navigation.
2. **Validation**: empty submit → 7 field errors + zero API calls; invalid PIN/weight/dimensions/declared value messages; scheduled slot missing time blocks submit; quote loaded then contact/terms missing → booking-error + inline errors + zero book requests.
3. **Serviceability refusal / schedule / quote retry**: `Schedule pickup` sends `pickupSlotAt` ending `T18:30:00+05:30`; `OUTSIDE_SERVICE_RADIUS` shows 40 km message + no vehicle cards/quote; editing a PIN invalidates error; quote `PRICING_RULE_UNAVAILABLE` shows quote error + `Retry quote` then renders breakdown.
4. **Concurrency failure**: first book returns `409 IDEMPOTENCY_IN_PROGRESS` → safe-retry message, no confirmation; retry shows blocking overlay + disabled confirm button while delayed request runs; second request carries the **same** Idempotency-Key and identical body; success shows one confirmation card.
5. **Expired/used quote error**: `409 Quote token has already been used` → Refresh quote fetches a new quote and uses a **new** Idempotency-Key + new quoteToken on retry.
6. **Lookup**: wrong phone → 404 message + no result; correct reference + phone → latest status card (`searching_rider`) with tracking link; invalid input stays client-side with no request.
7. **Marketplace shell integration**: `/marketplace?mode=delivery&…` CTA visible with Live badge; click navigates to `/delivery?...`, prefills PINs, weight and Fragile category.
8. **Mobile viewport (390×844)**: no horizontal overflow at form, quote + vehicle cards, and confirmation; controls/tracking link visible; touch target height ≥32 px.

Constraints check: `MarketplacePage.tsx` raw line count unchanged (2317 ≤ 2357); no native `<select>`/date inputs introduced; existing accessible labels/contracts in marketplace components preserved; only new files plus router/meta/shell CTA edits.

## 5. Follow-ups
- Track 4 delivered the tracking read model, realtime/fallback client, map, push/notification abstraction and tracking page/stepper.
- Track 6 delivered the backend cancel/dispute/rate action APIs; the customer tracking UI wiring landed 20 Dec 2026 (live forms, token scoping, Idempotency-Key, verified refresh). Full proof upload/signature pipeline exists in the backend; customer-side public proof upload / contact-session chat-call routes remain future work (masked rider chat/call is implemented).
