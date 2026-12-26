# Customer Tracking Page + Live Status Stepper (Chunk 4.6)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Track 4 Chunk 4.6
Status: **DONE**

## Delivered

- **Map + marker interpolation** (reused/kept from Chunk 4.4): verified route polyline/markers with approximate-route label and rAF-eased rider marker between server positions.
- **Live status stepper**: canonical 8-stage journey (`Booked` → `Rider assigned` → `En route pickup` → `At pickup` → `Picked up` → `In transit` → `At drop` → `Delivered`) driven by verified status + timeline; exception statuses (cancel/RTO/dispute/failed/no-rider) are shown explicitly and never fake progress.
- **ETA**: displays server `etaSec` when present (`Under 1 min` / `N min` / `H hr M min`), updates from sequenced `job:state_changed` `etaSec`, shows honest `ETA pending`/`Not available`/`Delivered` otherwise.
- **Full status timeline**: existing verified timeline retained; stepper marks stages done from timeline evidence even if intermediate events were skipped.
- Rider-side masked chat GET/POST and call-session routes (implemented 20 Dec 2026; see `RIDER-MASKED-CHAT-CALL.md`) are not yet wired to the public tracking page: the tracking link shows only `phoneMasked` and keeps call/chat buttons disabled with an honest note until a customer contact-session/chat route is scoped/built. Acting as the assigned rider, `RiderCommunicationPanel` on the active job now uses the masked endpoints (no raw phone returned in chat/call responses/UI panel).
- **Proof view**: safe handover proof summary from job proof/arrival data — OTP verified, geofence arrival verified (+ distance), photo count, signature captured, capture time; pending/unrecorded states shown honestly, no raw photo URLs, raw OTP, server geo or provider identifiers.
- **Receipt view**: delivered/closed jobs expose verified receipt (`jobNumber`, `total`, `currency`, `paymentMode`, `paymentStatus`, `deliveredAt`, `paymentDisclosure`). When a realtime `delivered` transition arrives, the page refreshes `GET /track/{token}` once to load the server-side receipt/proof before rendering.
- **Cancel/dispute/rate actions**: wired to the real public booking-action APIs (20 Dec 2026) — inline cancel form (reason + optional note), dispute form (reason + description + optional evidence refs), rating form (1–5 + optional tags/comment); each POST carries the tracking token in `?token=` and an `Idempotency-Key`; after success the verified tracking read model refreshes and the page shows cancellation snapshot / dispute summary / rated state with server-verified status changes. Buttons are disabled when the current status is not eligible (cancel before pickup; dispute after pickup/delivery; rate once after delivered/closed).
- **Reconnect fallback**: existing WebSocket → SSE → adaptive polling fallback with resume cursor and sequence gating continues to drive rider movement, status, ETA and terminal refresh. On a truncated resume the page performs one coalesced verified-snapshot refresh instead of leaving stale UI.
- **Fully live tracking (20 Dec 2026)**: realtime envelopes carry a compact safe tracking patch (rider snapshot, proof, receipt, rating/cancellation/dispute) so the assigned-rider card, proof and receipt update without reloading; a slower snapshot refresh can never regress state already applied live.

## Backend changes

- `src/delivery/contracts/delivery.dto.ts`
  - New `DeliveryTrackProofStageDto`: `{ stage, status: 'verified'|'pending', otpVerified, photoCount?, hasSignature?, capturedAt?, arrivalVerified?, arrivalDistanceM? }`.
  - New `DeliveryTrackReceiptDto`: `{ jobNumber, total, currency, paymentMode, paymentStatus, deliveredAt?, paymentDisclosure? }`.
  - `DeliveryTrackResponseDto` gets additive optional `proofOfPickup?`, `proofOfDrop?`, `receipt?`.
  - DTO names added to `DELIVERY_PUBLIC_DTO_NAMES`; OpenAPI schema count **113 → 115** (routes unchanged 88 / 76 paths; manifest unchanged 30 collections / 80 indexes / 110 ops).
- `src/delivery/tracking/delivery-tracking.service.ts`
  - `buildTrackProofStage`: projects only allowlisted proof fields from `job.proofOfPickup`/`job.proofOfDrop` + `job.arrival.pickup|drop`; stage emitted only when proof or arrival evidence exists.
  - Receipt built only when `total` exists and job is delivered/closed or timeline has `delivered`; reads `job.payment` `mode/status/currency/disclosure` only, never provider order IDs or raw contact data.
  - Existing response fields (including `etaSec`, map geometry, masked rider) unchanged; jobs without proof/receipt data return the same shape as before.
- Tests: `delivery-tracking.spec.ts` new proof/receipt projection test (including leak assertions); `delivery-contracts.spec.ts` parity green.

## Frontend changes

- `src/features/public/lib/delivery-tracking-view.ts`
  - `buildDeliveryStatusStepper(status, timeline)` → step states (`done|current|upcoming`), `currentKey`, `exception`, `completed`; `DELIVERY_STATUS_STEPS`; `isDeliveryExceptionStatus`; `isDeliveryTerminalStatus`.
  - `formatDeliveryEta(etaSec)` with honest null for missing/invalid values.
- `src/features/public/components/delivery/DeliveryStatusStepper.tsx`
  - Accessible `<ol aria-label="Delivery progress">` with per-step testids (`delivery-step-*`, `data-step`, `data-state`, `aria-current="step"`), root `data-testid="delivery-status-stepper"` (`data-status`, `data-exception`, `data-completed`), exception note.
- `src/features/public/types/delivery.ts`
  - Added `DeliveryTrackingProofStage`, `DeliveryTrackingReceipt`, and optional fields on `DeliveryTrackingResult`.
- `src/features/public/pages/DeliveryTrackingPage.tsx`
  - Status card ETA chip (`delivery-tracking-eta`, `data-eta-sec`), event-driven `etaSec`/status updates, terminal read-model refresh once on delivered/closed.
  - Renders stepper, proof card (`delivery-tracking-proof`, `delivery-proof-pickup|drop`, `data-status`), receipt card (`delivery-tracking-receipt`, `data-payment-status`, `delivery-receipt-total`, `delivery-receipt-payment-status`, `delivery-receipt-delivered-at`), masked contact card (`delivery-masked-contact`, `delivery-masked-phone`, disabled `delivery-masked-call|chat`), wired actions panel (`delivery-tracking-actions`, `delivery-action-cancel|dispute|rate`, forms `delivery-action-form-cancel|dispute|rate`, `delivery-action-confirm`, `delivery-tracking-action-note[data-tone]`, summaries `delivery-cancellation-summary`, `delivery-dispute-summary`, `delivery-tracking-rating`).
  - Existing push status card, map and timeline preserved.
- `src/features/public/pages/DeliveryBookingPage.tsx`
  - Tracking lookup note now points users to the tracking link for live map, ETA, stepper, proof and receipt.
- Tests:
  - `src/features/public/lib/delivery-tracking-view.test.ts` (5 tests): stepper progress per status, delivered/closed completion, exception cancel/RTO timeline-only progress, unknown status, ETA formatting.
  - `e2e/ui-delivery-tracking-stepper.spec.ts`: Playwright mocks WebSocket/SSE failure → polling fallback; initial in-transit state (ETA 10 min, stepper current, pickup proof verified, masked contact only, no receipt); poll delivers rider movement + `arrived_drop` with revised ETA 2 min and marker moves; next poll delivers `delivered`, page refreshes tracking read model and shows receipt ₹139.24 paid/prepaid/disclosure + verified drop proof + completed stepper; rate action is disabled for invalid/missing choice with client error, then sends `POST /rate?token=TOKEN` + Idempotency-Key + rating/tags/comment, shows success note and verified `Rated 5/5` state.

## Verification

- Backend `npx jest --runInBand delivery-tracking delivery-contracts` -> **2 suites / 18 tests passed**.
- Full delivery `npx jest --runInBand delivery` -> **29 suites / 324 tests passed**.
- Backend build: `npm run build` exit 0.
- Contract: `npm run openapi:delivery:check` exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK, frontend delivery types regenerated.
- Frontend: `npx vitest run` -> **41 files / 190 tests passed**; `npx tsc --noEmit` exit 0.
- Playwright desktop-chrome: `ui-delivery-tracking-stepper.spec.ts` **1 passed** + `ui-delivery-tracking-fallback.spec.ts` **3 passed** (reconnect fallback/map/error unchanged).
- Static quality gate: **3/3 green** (run after docs/changes).

## Honest limits / next chunks

- Proof view consumes the existing job proof/arrival snapshot; the full proof-of-delivery upload/signature pipeline (photo uploads, hashes, GPS watermark, signed URLs) arrives in Track 6.2.
- Cancel/dispute/rate are now wired to real backend endpoints (20 Dec 2026) — see above; payment refund execution is still not performed by cancel (snapshot/disclosure only), and full proof upload remains rider-side/API-level.
- Public tracking-link masked call/chat buttons stay disabled for now (customer-side contact-session route not in manifest). Rider-side masked chat/call endpoints + active-job UI are implemented (`RIDER-MASKED-CHAT-CALL.md`).
- ETA is displayed only from server-supplied `etaSec` (read model/event); no client-invented ETA.
- Customer device push remains deferred (no customer device token store yet); Web Push/staff PWA infrastructure is unchanged.
