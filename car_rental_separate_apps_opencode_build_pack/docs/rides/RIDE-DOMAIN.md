# Local Rides - Ride Domain Schema + State Machine (Phase 2.2)

Date: 20 Dec 2026
Status: **Phase 2.2 complete** - Mongoose schemas for `rides`, `ride_offers`, `ride_assignments` (matching the locked Phase 0.4 index manifest) plus the pure ride/offer/assignment state machine and audit/realtime event builders.

## 1. Schemas (collection + indexes match `rides-index-manifest.ts`)

| Schema | Collection | Key indexes / invariants |
|---|---|---|
| `Ride` (`src/rides/rides/schemas/ride.schema.ts`) | `rides` | unique `rideId`; `(companyId, status, createdAt)`; `(companyId, customerId, createdAt)`; `(zoneId, status)`; **`('assignment.riderId', status)`**; `(companyId, createdAt)`. Status enum = locked `RIDE_STATUSES`, default `searching_driver`; payment status enum = `RIDE_PAYMENT_STATUSES`; `version` optimistic lock + `eventSequence` realtime counter; immutable fare/rate-card snapshots, pickup/drop, assignment snapshot, dispatch metadata, OTP hashes/verified timestamps/attempts, arrival/trip/waiting/tracking, cancellation/dispute/rating, `timeline`, realtime `events` and lifecycle timestamps (`assignedAt`, `arrivedPickupAt`, `startedAt`, `arrivedDropAt`, `paymentPendingAt`, `completedAt`, `closedAt`, `cancelledAt`, `expiredAt`, `disputedAt`, `refundedAt`). |
| `RideOffer` (`src/rides/dispatch/schemas/ride-offer.schema.ts`) | `ride_offers` | unique `offerId`; `(rideId, status)`; `(riderId, status)`; `(expiresAt)`. Status enum = `sent / accepted / declined / expired / cancelled`; wave, score/breakdown, sent/responded/accepted/declined/expired/cancelled timestamps, decline/cancel reasons, upfront `offerSnapshot`, `version`. |
| `RideAssignment` (`src/rides/dispatch/schemas/ride-assignment.schema.ts`) | `ride_assignments` | unique `assignmentId`; **unique partial `rideId` / `riderId` / `vehicleId` where `{ isActive: true }`**; `(rideId, createdAt)`; `(riderId, createdAt)`. `vehicleId` required; lease fields (`leaseToken`, `leaseIssuedAt`, `leaseExpiresAt`, `leaseRevokedAt`, `leaseRevokeReason`); assignment timestamps; `version`. Pre-validate hook forces `isActive` to exactly `RIDE_ACTIVE_ASSIGNMENT_STATUSES` membership. |

Index-sync test (`src/rides/zones/rides-schema-index-sync.spec.ts`) now asserts all three schemas against the manifest (names, keys, unique flags, partial filters) alongside zone/rate-card/quote/idempotency schemas. Manifest itself is unchanged (14 collections locked).

## 2. Ride state machine (`src/rides/rides/ride-state.ts`)

The transition graph remains locked in `contracts/ride-domain.ts` (16 statuses; `closed` is the only terminal status). The Phase 2.2 module derives one `RideTransitionRule` per legal edge (`RIDE_TRANSITION_RULES` / `getRideTransitionRule`) and exposes a pure planner:

```ts
const result = planRideTransition({
  ride,                 // current ride snapshot (never mutated)
  to: 'arrived_pickup',
  actor: { type: 'driver', id: 'rider_1' }, // or string; required
  expectedVersion: 3,   // optional optimistic lock
  reasonCode, reason, note,
  patch,                // extra non-state fields (status/events/timeline/version forbidden)
  evidence,             // OTP guard evidence
  now, correlationId,
});
// -> { ride, transition, event, audit, effects }
```

Rules derived per edge:

- **Dispatch/assignment:** `searching_driver -> driver_assigned` activates the assignment snapshot (`status`, `isActive=true`, `acceptedAt`); leaving any active-assignment status (`driver_assigned`, `en_route_pickup`, `arrived_pickup`, `in_progress`, `arrived_drop`, `payment_pending`) to a non-active status sets the snapshot status, `isActive=false` and `endedAt` (`effects.assignmentReleased`). Note `closed` from `completed` keeps the released `completed` snapshot status.
- **OTP guards:** `arrived_pickup -> in_progress` requires verified pickup OTP evidence (`pickupOtpVerified: true` or valid `pickupOtpVerifiedAt`); `arrived_drop -> payment_pending` requires verified drop OTP evidence (`dropOtpVerified: true` or valid `dropOtpVerifiedAt`). Missing evidence rejects with 409 `RIDE_INVALID_TRANSITION` + `reasonCode: PICKUP_OTP_NOT_VERIFIED | DROP_OTP_NOT_VERIFIED`.
- **Reason required:** `cancelled_by_customer`, `cancelled_by_driver`, `no_show_customer`, `disputed`, `refunded` reject without `reasonCode` or `reason` (400).
- **Timestamps:** target statuses write `assignedAt`, `arrivedPickupAt`, `startedAt`, `arrivedDropAt`, `paymentPendingAt`, `completedAt`, `closedAt`, `cancelledAt` (customer/driver/no-show), `expiredAt`, `disputedAt`, `refundedAt`. Dispatch retry edges (`cancelled_by_driver -> searching_driver`, `no_driver_found -> searching_driver`) write no timestamp.
- **Offer side effect flag:** `driver_assigned`, `cancelled_*`, `no_driver_found`, `no_show_customer`, `expired` report `effects.cancelsOpenOffers=true` so Phase 2.3 cancels sibling/open offers.
- **Events:** every legal transition appends a `ride.state_changed` realtime envelope (`seq` monotonic from `eventSequence`/last event, `rideId`, `data.from/to/status/category/reasonCode/reason/note/correlationId`, `sentAt`) to `rides.events` and a timeline entry (`status`, `at`, `actor`, reason fields); version increments by 1. Illegal edges or version conflicts reject with 409 `RIDE_INVALID_TRANSITION` (`reasonCode: VERSION_CONFLICT` for optimistic lock mismatch).
- **Audit:** every transition produces a `RideAuditEvent` (`action: rides.ride.transition`, `entity: rides.ride`, `entityId`, `before{status,version}`, `after{status,version,timestamp}`, `metadata{from,to,category,actor,eventSeq,reason...}`) ready to pass to `AuditLogService.write`.
- **Creation:** `buildRideCreationArtifacts` produces initial status `searching_driver`, `ride.created` event seq 1, timeline entry and `rides.ride.create` audit (ride status never starts at `requested/quoted/confirmed`; those remain quote/create API states).
- **Actors:** `normalizeRideActor` requires actor on transitions/create (string or `{type/role,id?}`), trimmed and deterministic.

## 3. Offer + assignment state helpers

- `src/rides/dispatch/ride-offer-state.ts`: `RIDE_OFFER_STATUSES`, `RIDE_OFFER_TRANSITIONS` (`sent -> accepted | declined | expired | cancelled`, all others terminal), `isOpen/isTerminal/isValid/allowed`, `assertValidRideOfferTransition` mapping conflicts to locked codes (`RIDE_OFFER_EXPIRED`, `RIDE_OFFER_ALREADY_TAKEN`, `RIDE_INVALID_TRANSITION`), `RIDE_OFFER_EVENT_TYPES` (`ride.offer.*`), `RIDE_OFFER_AUDIT_ACTIONS`, canonical `RIDE_OFFER_DECLINE_REASONS`.
- `src/rides/dispatch/ride-assignment-state.ts`: active statuses are exactly `RIDE_ACTIVE_ASSIGNMENT_STATUSES`; ended statuses = releasing statuses + `reassigned`; `isActiveRideAssignmentStatus`, `isAssignmentHoldingRideStatus`, `deriveRideAssignmentStatus(rideStatus, { reassigned? })`.

## 4. Tests (Phase 2.2)

- `src/rides/rides/ride-state.spec.ts`:
  - rule table derived with zero drift from locked `RIDE_TRANSITIONS` (edge counts/duplicates);
  - exhaustive 16x16 matrix: every legal edge returns event+audit+effects and leaves input untouched; every illegal edge throws 409 `RIDE_INVALID_TRANSITION`;
  - happy path through OTP guards with monotonic seq 1..9, timeline growth, assignment sync/release, terminal `closed`;
  - OTP guard failures, required reasons, version conflict, actor normalization, forbidden patch keys, unknown statuses;
  - `ride.created` artifacts;
  - mongoose document validation (defaults, required fields, enum).
- `src/rides/dispatch/ride-offer-state.spec.ts`: exhaustive 5x5 offer transitions + conflict codes, assignment active/ended alignment, assignment schema pre-validate `isActive` hook + required fields/status enum.
- `src/rides/zones/rides-schema-index-sync.spec.ts`: three new schemas verified against the manifest.

## 5. Verification (Phase 2.2)

- `npx jest --runInBand "src/rides"` -> all rides suites green (see roadmap status line).
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0; `npm run build` -> exit 0.

## 6. Next (Phase 2.3)

Idempotent create-ride API (validates + consumes quote token, writes `Ride` + initial dispatch), cancel rules v1, wave dispatch offers to eligible drivers via `rideEligibilityGate`, and atomic accept using the three-layer lock (shared `AcceptLockService` + conditional DB update + unique partial `ride_assignments` indexes) with clean 409s.
