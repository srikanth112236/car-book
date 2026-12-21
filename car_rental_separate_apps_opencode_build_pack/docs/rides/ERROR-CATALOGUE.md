# Local Rides Error Code Catalogue (Phase 0.3)

Source of truth: `car-rental-backend/src/rides/contracts/ride-domain.ts` (`RIDE_ERROR_CODES`). Error envelope is `RideApiError`: `{ statusCode, code, message, correlationId?, details? }`.

All codes follow `^RIDES?_[A-Z0-9_]+$` and are verified by `ride-dto-validation.spec.ts` and `ride-contracts.spec.ts`; adding/removing a code without updating this catalogue fails the build.

Phase 5.1 added one error code: `RIDE_LINKED_ACCOUNT_INVALID` (400) for invalid bank/UPI linked-account details; payout provider failures/timeouts/misconfiguration surface as `RIDE_PAYOUT_PROVIDER_UNAVAILABLE` (503) with no state change.

| Code | HTTP | Message | Typical trigger |
|---|---|---|---|
| `RIDES_DISABLED` | 503 | Local rides are disabled for this zone/tenant | `RIDES_ENABLED` off or zone disabled |
| `RIDE_ZONE_NOT_SERVICEABLE` | 422 | Pickup or drop is outside active ride zones | Outside zone polygon/pincode |
| `RIDE_VEHICLE_CLASS_NOT_ENABLED` | 422 | Vehicle class is not enabled in this zone | Zone capability config |
| `RIDE_PAYMENT_MODE_NOT_ALLOWED` | 422 | Payment mode is not allowed in this zone | Zone paymentMethods / cash gate |
| `RIDE_QUOTE_INVALID` | 400 | Quote token is invalid | Bad HMAC/tamper/malformed |
| `RIDE_QUOTE_EXPIRED` | 409 | Quote token has expired; request a new quote | TTL (default 300s, max 600s) elapsed |
| `RIDE_QUOTE_ALREADY_USED` | 409 | Quote token has already been used | Replay create with same token |
| `RIDE_OFFER_EXPIRED` | 409 | Ride offer has expired | Offer TTL elapsed |
| `RIDE_OFFER_ALREADY_TAKEN` | 409 | Ride offer was already accepted by another driver | Concurrent accept loser |
| `RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE` | 409 | Driver already has an active ride | One-active-ride invariant |
| `RIDE_VEHICLE_ALREADY_ASSIGNED` | 409 | Vehicle already has an active ride | One-active-ride-per-vehicle invariant |
| `RIDE_INVALID_TRANSITION` | 409 | Invalid ride state transition | State machine rejection |
| `RIDE_NOT_FOUND` | 404 | Ride not found | Unknown or out-of-tenant ride |
| `RIDE_FORBIDDEN` | 403 | Not allowed to access this ride | Wrong customer/rider/tenant |
| `RIDE_RIDER_NOT_ELIGIBLE` | 422 | Driver is not eligible for this ride class/zone | Eligibility gate |
| `RIDE_ONLINE_ONLY_POLICY` | 422 | Driver is on ONLINE_ONLY policy; cash mode is blocked | Rolling online share < 40% or override |
| `RIDE_CASH_DUES_CAP_EXCEEDED` | 422 | Cash mode would exceed the driver dues hard cap | Projected dues > hard cap |
| `RIDE_ROUTING_UNAVAILABLE` | 503 | Routing provider unavailable; fail closed in production | No routing provider/error |
| `RIDE_RATE_CARD_NOT_CONFIGURED` | 503 | No active rate card is configured for this zone/vehicle class | Quote resolution found no active rate card |
| `RIDE_PAYMENT_PROVIDER_UNAVAILABLE` | 503 | Payment provider unavailable; no payment state changed | Gateway down/timeout |
| `RIDE_PAYMENT_AMOUNT_MISMATCH` | 422 | Payment amount does not match the locked ride charge | Webhook amount/currency/order mismatch |
| `RIDE_PAYMENT_ALREADY_PAID` | 409 | Ride payment is already captured | Duplicate/conflicting capture |
| `RIDE_SETTLEMENT_NOT_CONFIGURED` | 503 | Split settlement provider is not configured/approved | `route_split` mode without refs/keys |
| `RIDE_PAYOUT_PROVIDER_UNAVAILABLE` | 503 | Payout provider unavailable; no payout state changed | Payout/Route linked-account provider failure/misconfiguration/timeout; payout readiness gate blocked |
| `RIDE_LINKED_ACCOUNT_INVALID` | 400 | Linked account details are invalid | Invalid method, missing/extra bank or UPI fields, bad account/IFSC/UPI format |
| `RIDE_REFUND_NOT_ALLOWED` | 422 | Refund is not allowed for this ride state/policy | Disallowed refund/dispute path |
| `RIDE_PASS_NOT_ACTIVE` | 422 | WheelHouse Pass is not active | Entitlement check |
| `RIDE_PASS_ALREADY_ACTIVE` | 409 | WheelHouse Pass is already active | Duplicate subscribe |
| `RIDE_WAITING_NOT_VERIFIED` | 422 | Waiting charge requires verified geofence arrival | Waiting charge without arrival proof |
| `RIDE_RATE_LIMITED` | 429 | Too many requests | Rate limiter |
| `RIDE_PROVIDER_NOT_CONFIGURED` | 503 | Required provider is not configured | Missing provider credentials/config |
| `RIDE_WEBHOOK_SIGNATURE_INVALID` | 400 | Webhook signature is missing or invalid | Bad/missing HMAC signature or stale timestamp |
| `RIDE_WEBHOOK_PAYLOAD_INVALID` | 400 | Webhook payload is invalid | Non-JSON or non-object webhook body |

## Status mapping

| HTTP | Codes |
|---|---|
| 400 | `RIDE_QUOTE_INVALID`, `RIDE_LINKED_ACCOUNT_INVALID`, `RIDE_WEBHOOK_SIGNATURE_INVALID`, `RIDE_WEBHOOK_PAYLOAD_INVALID` |
| 403 | `RIDE_FORBIDDEN` |
| 404 | `RIDE_NOT_FOUND` |
| 409 | `RIDE_QUOTE_EXPIRED`, `RIDE_QUOTE_ALREADY_USED`, `RIDE_OFFER_EXPIRED`, `RIDE_OFFER_ALREADY_TAKEN`, `RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE`, `RIDE_VEHICLE_ALREADY_ASSIGNED`, `RIDE_INVALID_TRANSITION`, `RIDE_PAYMENT_ALREADY_PAID`, `RIDE_PASS_ALREADY_ACTIVE` |
| 422 | `RIDE_ZONE_NOT_SERVICEABLE`, `RIDE_VEHICLE_CLASS_NOT_ENABLED`, `RIDE_PAYMENT_MODE_NOT_ALLOWED`, `RIDE_RIDER_NOT_ELIGIBLE`, `RIDE_ONLINE_ONLY_POLICY`, `RIDE_CASH_DUES_CAP_EXCEEDED`, `RIDE_PAYMENT_AMOUNT_MISMATCH`, `RIDE_REFUND_NOT_ALLOWED`, `RIDE_PASS_NOT_ACTIVE`, `RIDE_WAITING_NOT_VERIFIED` |
| 429 | `RIDE_RATE_LIMITED` |
| 503 | `RIDES_DISABLED`, `RIDE_ROUTING_UNAVAILABLE`, `RIDE_RATE_CARD_NOT_CONFIGURED`, `RIDE_PAYMENT_PROVIDER_UNAVAILABLE`, `RIDE_SETTLEMENT_NOT_CONFIGURED`, `RIDE_PAYOUT_PROVIDER_UNAVAILABLE`, `RIDE_PROVIDER_NOT_CONFIGURED` |

Phase 6.2 adds no global error code. Local `reasonCode` values used with existing codes: `RIDE_PASS_NOT_ACTIVE` 422 carries `PASS_LIMIT_REACHED` / `RIDE_PASS_NOT_ACTIVE` when a pass-waived quote's fee-waiver quota/expiry changed before ride creation (and `PASS_FEATURE_DISABLED` from the create rule when `RIDES_PASS_ENABLED` is off); `RIDE_FORBIDDEN` 403 carries `PASS_QUOTE_CUSTOMER_MISMATCH` when a pass-waived quote is redeemed by another customer; rental coupon hooks on non-rides booking/finance endpoints surface `BadRequestException` messages containing `RIDE_PASS_NOT_ACTIVE`, `PASS_LIMIT_REACHED` or `PASS_COUPON_MIN_BOOKING_NOT_MET`.

Phase 6.3 adds no global error code. Driver penalty/appeal routes use existing codes with local `reasonCode`: `RIDE_NOT_FOUND` 404 -> `PENALTY_NOT_FOUND`; `RIDE_FORBIDDEN` 403 wrong rider/tenant; `RIDE_INVALID_TRANSITION` 409 -> `PENALTY_APPEAL_ALREADY_FILED`, `PENALTY_APPEAL_ALREADY_RESOLVED`, `PENALTY_APPEAL_WINDOW_EXPIRED`, `PENALTY_NOT_APPEALABLE`, `PENALTY_NOT_APPEALED`; input validation remains `BadRequestException` 400.

Phase 6.4 adds no global error code (still 33). Waiting/dead-mile evidence never throws unverified-charge errors on trip finalization; instead it records explicit non-charge evidence reasons (`ARRIVAL_NOT_VERIFIED`, `WAITING_EVIDENCE_INVALID`, `PICKUP_COORDINATES_MISSING`, `BASELINE_LOCATION_MISSING`, `LOCATION_SPOOFED`, `LOCATION_STALE`, `LOCATION_CAPTURED_AT_MISSING`, `LOCATION_ACCURACY_TOO_LOW`, `PICKUP_ROUTING_PROVIDER_UNAVAILABLE`, `PICKUP_ROUTE_UNAVAILABLE`, `PICKUP_ROUTE_INVALID`, `PICKUP_ROUTE_APPROXIMATE_NOT_ALLOWED`, `PICKUP_DISTANCE_EXCEEDS_LIMIT`) and zero charge; `POST /rider/rides/{id}/pickup-verify` without verified pickup arrival keeps the existing `422 RIDE_WAITING_NOT_VERIFIED`; dispute evidence snapshot open validation errors remain `BadRequestException` 400.

Phase 6.5 adds no global error code (still 33). Safety/chat/call/rating/preferences/smooth-signal routes use existing codes with local reason codes: `RIDE_INVALID_TRANSITION` 409 -> `RIDE_CHAT_CLOSED`, `RIDE_CALL_CLOSED`, `SOS_REQUIRES_ACTIVE_RIDE`, `SOS_ALREADY_RESOLVED`, `SOS_INVALID_TRANSITION`, `SOS_CHANGED`, `RIDE_RATING_REQUIRES_COMPLETED_RIDE`, `RIDE_ALREADY_RATED`, `RIDE_SIGNAL_NOT_ACCEPTED`; `RIDE_NOT_FOUND` 404 -> `SOS_EVENT_NOT_FOUND`; `RIDE_PROVIDER_NOT_CONFIGURED` 503 used for masked-call provider failures with local reasons `RIDE_MASKED_CALL_PROVIDER_DISABLED`, `DEV_ADAPTER_DISABLED_IN_PRODUCTION`, `LIVE_ADAPTER_NOT_IMPLEMENTED`, `UNSUPPORTED_PROVIDER:*`, `INVALID_PROVIDER_RESPONSE`. Invalid chat/call/purpose/SOS/preferences/rating/signal input remains `BadRequestException` 400 (local validation codes such as `CHAT_TEXT_REQUIRED`, `CHAT_TEXT_TOO_LONG`, `CHAT_QUICK_REPLY_TOO_LONG`, `CHAT_MESSAGE_INVALID`, `CALL_SESSION_INVALID`).
