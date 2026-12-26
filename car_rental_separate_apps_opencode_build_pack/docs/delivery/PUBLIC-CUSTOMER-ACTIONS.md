# Public Customer Booking Actions: Cancel, Proof Verify & Rate (Chunk 6.8)

Date: 20 Dec 2026 (Phase 2 login-to-book update: 21 Dec 2026)
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Sections 4.6/6/11.1; remaining public customer manifest routes after Track 6/Chunk 8

Status: **Phase 2 update:** creating a new delivery booking now requires a verified logged-in customer (`POST /portal/marketplace/delivery/book`); guest booking route retired. The token-scoped cancel/proof-verify/rate actions below remain unchanged and continue to work from tracking links on existing bookings (see `CUSTOMER-LOGIN-BOOKING.md`).

Status (original): **IMPLEMENTED (backend routes + tests + customer tracking UI wiring)**. Three previously documented later-scope public customer routes are now implemented; rider chat GET/POST and call-session were the remaining documented gaps and are now **also implemented** (20 Dec 2026, see `docs/delivery/RIDER-MASKED-CHAT-CALL.md`). Customer tracking cancel/dispute/rate buttons are now **wired to the real APIs** via `DeliveryTrackingActions` (inline forms, tracking token + Idempotency-Key, verified read-model refresh; 20 Dec 2026).

## 1. Implemented routes

Added `DeliveryPublicActionsController` + `DeliveryPublicActionsService` in `car-rental-backend/src/delivery/booking/`, with `DeliveryBookingModule` importing tracking, OTP, dispatch, realtime and model dependencies:

| Method | Path | Success | Idempotency | Auth |
|---|---|---|---|---|
| POST | `/api/v1/public/marketplace/delivery/bookings/:id/cancel` | 200 `DeliveryBookingResponseDto` (+ additive `cancellation` snapshot) | `Idempotency-Key` required | public + job-scoped tracking token (`?token=`) |
| POST | `/api/v1/public/marketplace/delivery/bookings/:id/proof/verify` | 200 `DeliveryProofVerifyResultDto` | `Idempotency-Key` required | public + job-scoped tracking token (`?token=`) |
| POST | `/api/v1/public/marketplace/delivery/bookings/:id/rate` | 201 `DeliveryActionAckDto` | `Idempotency-Key` required | public + job-scoped tracking token (`?token=`) |

All three use `DeliveryContractHeadersInterceptor`, `DeliveryIdempotencyInterceptor`, auth throttle 30/min, and `@Public()` (no staff permission, no rider guard). OpenAPI/manifest contracts already declared these routes; counts stay **123 routes / 107 paths / 150 schemas** and manifest **39 collections / 114 indexes / 153 ops** (no new collection/index/op; additive `deliveryjobs` fields only).

### Authorization

- Missing `?token=` -> `400 TRACKING_TOKEN_REQUIRED`.
- Invalid/expired/revoked/rotated tracking token -> `400 TRACKING_TOKEN_INVALID` (delegated to `DeliveryTrackingService.authorize`, which verifies HMAC signature, stored token hash, revocation and expiry).
- Route `:id` must equal the token's job `jobId` (or `jobNumber`), otherwise `400 TRACKING_TOKEN_INVALID` — a token for one job/tenant cannot act on another booking.
- Raw tracking tokens are never stored or audited; cancel response echoes the caller's own token/tracking URL for convenience only.

### Cancel booking (`DeliveryCancelDto`)

- Validates `reason` in `changed_plan | wrong_address | no_longer_needed | found_other | other`; optional `note` <= 500 chars.
- Allowed stages/statuses: `booked`/`searching_rider`/`no_rider_found` -> `before_assign`; `rider_assigned`/`en_route_pickup`/`arrived_pickup` -> `after_assign_before_pickup`; `picked_up`/`in_transit`/`arrived_drop`/RTO/disputed -> `after_pickup` (rejected). Terminal/already-cancelled -> `409 JOB_ALREADY_CANCELLED` or `JOB_NOT_CANCELLABLE`.
- Uses provisional D9 `calculateCancellationFee(job.pricingSnapshot, stage)`: policy `not_allowed` or `after_pickup` -> `409 CANCELLATION_NOT_ALLOWED`; otherwise persists additive `deliveryjobs.cancellation` snapshot: `cancelledAt`, `cancelledBy:'customer'`, `reason`, optional `note`, `stage`, `totalAmount`, `cancellationFee`, `feeBreakdown`, `refundableAmount`, `paymentStatus`, `refundExecution:'not_executed'` and explicit disclosure that no payment refund was executed by this endpoint.
- Transitions job atomically through `DeliveryJobStateMachineService.transitionJob` (`from` current status -> `cancelled_by_customer`, actor customer) writing timeline/event/outbox; patch includes cancellation snapshot and cancels the job's assignment snapshot (lease secrets stripped) when an assignment exists.
- Cleanup best effort: cancels open offers via `WaveDispatchService.cancelOpenOffersForJob`; marks active `deliveryassignments` row `cancelled`/`isActive:false`/`endedAt`; releases `rideravailability` (`BUSY` -> `IDLE`/`PAUSED`/`OFFLINE` per accepting/paused state, unsets active job/assignment) when the job was the rider's active job.
- Publishes best-effort `job:state_changed` realtime event (`prevState`, `nextState:'cancelled_by_customer'`, status, reason, seq, version) and audit `delivery.job.cancelled_by_customer` (no note/PII in audit).
- Response includes booking fields + additive `cancellation` snapshot; refund/payment provider settlement is not triggered (explicitly honest).

### Proof verify (`DeliveryProofVerifyDto`)

- Validates `stage` `pickup|drop`, OTP 4-6 digits, optional `photoIds` (<=8 refs, 1-300 chars), optional `signatureId` (<=300), optional `geo` bounds.
- Requires job status `arrived_pickup` (pickup) / `arrived_drop` (drop); already-consumed stage OTP -> `409 <STAGE>_OTP_ALREADY_USED`; wrong status -> `409 INVALID_JOB_STATUS`.
- Calls new `HandoverOtpService.verifyWithoutConsume`: same TTL/attempt-lockout/audit rules as `verifyAndConsume` (wrong OTP increments attempts, 401/429 behavior, audit `delivery.proof.otp_failed` without OTP) but **does not consume or clear the OTP hash**; successful check audits `delivery.proof.otp_preverified` (no OTP, no photo refs/geo values) and returns `{ verified:true, consumed:false, verifiedAt }`. The authoritative rider pickup/deliver verification still consumes the OTP exactly once.
- Route service additionally audits `delivery.proof.customer_otp_verified` with counts/booleans only (`photoCount`, `hasSignature`, `hasGeo`) and returns `{ verified:true, stage, jobStatus, message }`; status/proof rows are unchanged. This is a customer-side OTP check, not a proof capture or job transition endpoint.
- Note: successful checks do not reset attempts; repeated checks with fresh idempotency keys remain allowed while the OTP is unconsumed and valid (same OTP holder is the customer who received it). Idempotency replays return the stored response.

### Rate booking (`DeliveryRateDto`)

- Validates integer `rating` 1-5, optional `comment` <= 1000, optional `tags` <= 10 unique entries (1-40 chars).
- Requires job status `delivered` or `closed` (`409 JOB_NOT_RATEABLE` otherwise); already-rated job (`rating` present) -> `409 JOB_ALREADY_RATED`.
- Atomically sets additive `deliveryjobs` fields `rating`, `ratedAt`, optional `ratingComment`/`ratingTags` with conditional filter `{ companyId, jobId, status in [delivered,closed], rating: {$exists:false} }`; concurrent race returns `JOB_ALREADY_RATED`/`JOB_NOT_RATEABLE`.
- Updates assigned rider aggregate `riders.rating`/`ratingCount` (weighted running average rounded to 2 decimals) best-effort; failure is logged without corrupting the persisted job rating.
- Audits `delivery.job.rated` with rating/flags/counts only (comment text not copied into audit); returns `DeliveryActionAckDto { ok:true, id:jobId, status, message:'Rating submitted' }`.

## 2. Schema / contract / env changes

- Additive fields only on `deliveryjobs` (no index/collection/migration op): `cancellation` (object), `rating` (1-5), `ratedAt`, `ratingComment`, `ratingTags`.
- `DeliveryJobStateMachineService` patch allow-list adds `cancellation`.
- No new env vars or routes beyond the already-declared manifest routes; OpenAPI stays **123 routes / 107 paths / 150 schemas**; manifest stays **39 collections / 114 indexes / 153 ops** (rollback OK).
- No new collections/modules: `DeliveryBookingModule` imports `DeliveryTrackingModule`, `DeliveryOtpModule`, `DeliveryDispatchModule`, `DeliveryRealtimeModule` and Mongoose features for job/assignment/availability/rider.

## 3. Security inventory update

- `delivery-rbac-idor.spec.ts` now reflects `DeliveryPublicActionsController` and removes `bookings/:id/cancel`, `bookings/:id/proof/verify`, `bookings/:id/rate` from `KNOWN_UNIMPLEMENTED_ROUTES`: **120 implemented manifest routes / 3 documented later-scope gaps** at Chunk 6.8; following the 20 Dec 2026 masked chat/call gap closure it audits **123/123 implemented manifest routes / 0 gaps** (`KNOWN_UNIMPLEMENTED_ROUTES` empty). Auth metadata check asserts the three new routes are `@Public()` with no staff permissions/rider guard.

## 4. Verification

- New `delivery-public-actions.spec.ts`: **1 suite / 9 tests passed** (cancel before/after assign snapshots + cleanup/lease stripping + realtime/audit; reject disallowed/terminal; token/payload validation; proof verify non-consuming + audit context; proof verify status/used/validation/OTP error propagation; rate aggregate update + audit without comment; rate rejections/validation; controller metadata).
- `handover-otp.spec.ts` adds **1 test** for `verifyWithoutConsume` (success does not consume/clear hash, wrong attempt increments, authoritative consume still works once, replay conflict).
- Full delivery Jest `npx jest --runInBand delivery`: **61 suites / 613 tests passed** (was 60/603; +1 suite / +10 tests including the new OTP check).
- Targeted `delivery-public-actions` + `handover-otp` + `delivery-rbac-idor`: **3 suites / 22 tests passed**.
- Backend `npx tsc --noEmit` / `npm run build`: exit 0; `npm run openapi:delivery:check`: exit 0 (**123 routes / 107 paths / 150 schemas**, lint 84 required routes OK, frontend types regenerated unchanged); `node scripts/delivery-migrations.js rollback-check`: OK (**39 collections / 114 indexes / 153 ops**).
- Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, **12/12 checks**; backend ESLint 0 errors / 9808 warnings, frontend ESLint 0 errors / 2506 warnings. Frontend unchanged (baseline 50 files / 237 tests; delivery Playwright 24/24 from Track 8.5).

## 5. Remaining known gaps / follow-ups

- Rider masked chat GET/POST and call-session `POST /api/v1/rider/jobs/:id/call-session` were the remaining unimplemented later-scope manifest routes at Chunk 6.8; **now implemented (20 Dec 2026)** with rider UI (`RiderCommunicationPanel`), backend tests, security-suite gap removal (123/123), OpenAPI check and real browser E2E — see `docs/delivery/RIDER-MASKED-CHAT-CALL.md`. Public tracking-page masked call/chat buttons remain disabled placeholders because a customer-side contact-session/chat route is not in the manifest yet.
- Customer tracking page action wiring **completed 20 Dec 2026**: `DeliveryTrackingActions` component on `/delivery/track/:token` provides inline cancel/dispute/rate forms with reason chips, validation, optional note/comment/tags/evidence refs, Idempotency-Key per opened form, token-scoped API calls, success/error `delivery-tracking-action-note[data-tone]`, and refresh of the verified tracking read model (`rating`, `ratedAt`, `cancellation`, `dispute` additive tracking fields). Buttons gate by status (cancel only before pickup, dispute after pickup/delivery, rate once after delivered/closed). Real-browser E2E covers UI cancel with real backend (`delivery-realtime-booking.spec.ts`), UI rate + dispute with real backend (`delivery-realtime-flow.spec.ts`), and mocked rate validation/submit (`ui-delivery-tracking-stepper.spec.ts`).
- Rider availability release on cancellation duplicates the lightweight release logic rather than calling `RiderJobFlowService`'s private helper; future refactor can extract a shared availability-release helper. Live telephony/masked call provider remains external.
