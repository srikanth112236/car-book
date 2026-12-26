
# Local Rides - Combined Ride + Parcel (P2.2)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED (dev adapters; live staging lane E2E remains open).**

## Model

One captain handles a passenger ride and a parcel delivery sequentially:

1. Passenger pickup (ride pickup OTP) - `ride_pickup`
2. Parcel pickup (delivery pickup OTP + photo proof) - `parcel_pickup`
3. Passenger drop + ride payment (ride drop OTP -> payment -> ride completed) - `ride_drop`
4. Parcel delivery (delivery drop OTP + proof) - `parcel_delivery`

Combined completion requires **both legs verified** (`rides.status === completed` AND `deliveryjobs.status === delivered`). All ride rules (rewards v3 instant discounts, Pass waiver, cancellation/settlement, commission slabs) and delivery rules (parcel quote pricing, OTP/proof, RTO, payout) remain unchanged on their own legs.

## Backend delivered

- **Flag/config**: `RIDES_COMBINED_PARCEL_ENABLED` (default OFF `.env.example`, local dev true); `RIDE_COMBINED_MAX_PARCEL_WEIGHT_KG=35`. All mutation/quote routes fail closed 503 `RIDES_DISABLED` when off.
- **Matching/dispatch eligibility**: combined requires a passenger car with boot capacity - `CAB_ECONOMY` 10 kg, `CAB_MINI` 12 kg, `CAB_PRIME` 20 kg, `CAB_SUV` 35 kg (`CAB_SUV` etc map to delivery vehicle class `3W`); bikes/scooters/autos fail 422 `RIDE_COMBINED_VEHICLE_NOT_ELIGIBLE`; overweight parcels fail 422 `RIDE_COMBINED_PARCEL_TOO_HEAVY`; cold-chain rejected; prohibited-item attestation required. Ride dispatch re-checks capacity and, when eligible, embeds a `combined` summary in the ride offer snapshot: both legs, parcel category/weight/description, sequential steps, combined payout preview (`ride net + parcel payout preview`) and `ride_plus_parcel` kind.
- **Quotes/pricing**: `POST /portal/rides/combined/quote` bundles the existing `RideQuotesService` (with customer pass/discount entitlement) and `DeliveryQuoteService` (prepaid parcel quote). Combined pricing rule `additive_locked_legs`: no surcharge or hidden fee; `combinedTotalPaise = ridePayablePaise + parcelTotalPaise`. Breakdown exposes fare before discount, instant ride discount, ride payable, parcel total and server-driven disclosure. Pincode required for parcel pickup/drop.
- **Create/link**: `POST /portal/rides/combined` (idempotent) verifies both quote tokens (tenant match + eligibility + breakdown), creates the ride with dispatch deferred (`skipDispatch`), books the parcel job with wave dispatch deferred (`skipAutoDispatch`), transitions parcel `booked -> searching_rider`, links both documents (`rides.combinedId/combined`, `deliveryjobs.combinedId/combined`), persists `combined_bookings` (unique `combinedId`, one per `(companyId, rideId)` and per `(companyId, jobId)`), then starts the normal ride wave dispatch so offers carry the combined snapshot. If parcel booking fails after ride creation the ride is cancelled best-effort.
- **Captain binding**: `RideAcceptService` calls `CombinedAssignmentService.onRideAccepted` (idempotent, replays retry binding). It creates one active `delivery_assignments` record + lease for the SAME rider and transitions the parcel job `searching_rider -> rider_assigned` with the assignment snapshot, without touching the ride availability or delivery wave offers. The parcel job then appears in the captain's normal `/rider/jobs/active` flow with its own OTP/proof and payout.
- **Sequential guards**:
  - parcel pickup OTP/proof requires ride pickup verified (`COMBINED_SEQUENCE_CONFLICT` `COMBINED_RIDE_PICKUP_REQUIRED`);
  - ride drop OTP requires parcel pickup verified (`COMBINED_PARCEL_PICKUP_REQUIRED`) via `RideTripService` hook;
  - parcel delivery OTP/proof requires ride completed or cancelled-after-pickup (`COMBINED_RIDE_DROP_REQUIRED`);
  - parcel pickup completion is recorded on the combined timeline (`parcelPickedUpAt`).
- **Status/policy**: `GET /portal/rides/:id/combined` (booking customer) derives status from both leg state machines, syncing `combined_bookings.status/rideStatus/parcelStatus/timeline`: `searching_captain | assigned | in_progress | ride_completed_waiting_parcel | parcel_only_in_progress | completed | partially_completed | cancelled`; returns step checklist (completed/active/pending), sequence, policy, fare breakdown, per-leg statuses, reissued parcel tracking token/url (hash-only stored) and disclosure.
  - **Partial failure/cancel policy** (`RIDE_COMBINED_POLICY`): ride cancelled/failed before pickup + parcel not picked => parcel cancelled with it (`cancelled`); ride cancelled after parcel pickup => parcel continues standalone at parcel fare (`parcel_only_in_progress`); parcel cancelled/failed before pickup + ride continues => ride standalone; ride completed + parcel failed/RTO/cancelled => `partially_completed` (ride fare kept, delivery RTO/failure policy applies); parcel delivered + ride cancelled/failed => `partially_completed`; completion only when both verified.
  - `POST /portal/rides/:id/combined/cancel` (idempotent): pre-pickup only - cancels parcel (`cancelled_by_customer` + releases delivery assignment) then rides via standard customer cancellation; once either leg started returns 409 `RIDE_COMBINED_ALREADY_STARTED` with `PARTIAL_FAILURE_POLICY_APPLIES` and policy details.
- **Collections/routes/DTOs**: new `combined_bookings` (5 indexes; manifest + schema sync specs); additive `rides.combinedId/combined`, `deliveryjobs.combinedId/combined`; additive `RideDto.combined`, `RideOfferDto.combined` and `RiderJobDetailDto.combined`. 4 new routes (`POST /portal/rides/combined/quote`, `POST /portal/rides/combined`, `GET /portal/rides/{id}/combined`, `POST /portal/rides/{id}/combined/cancel`) -> rides contract **116 routes / 103 paths / 155 schemas**, main OpenAPI **1,099 paths**.
- **Audits**: `rides.combined.quoted`, `rides.combined.created`, `rides.combined.parcel_assigned`, `rides.combined.cancelled` (plus existing ride/delivery audits for each leg).

## Apps delivered

- **Customer app**: `Ride + send parcel together` entry on the confirm screen (car classes only; other classes explain requirement), new `/ride/combined` screen: parcel pickup/drop pincode, weight/category/description, receiver contact, combined quote with exact breakdown (fare before discount, instant discount, ride payable, parcel total, additive combined total), terms, booking, then live combined tracking: sequential step checklist with completed/active/pending, per-leg statuses, combined fare, ride/parcel tracking links and pre-pickup cancel (partial-policy 409 shown honestly). Confirm flow rejects non-car classes with a notice.
- **Captain app**: combined offer card on both the full offer screen and global overlay (parcel summary, sequential OTP/proof steps, combined payout preview); active ride screen shows combined sequential-stops banner with a `Parcel Job` button; `delivery-job` screen shows combined guidance + sequence enforcement messages and correctly treats `rider_assigned/en_route_pickup/arrived_pickup` as pickup stage. Captain payout remains the sum of normal ride and parcel payouts.

## Tests

- `ride-combined.rules.spec.ts` (5 tests): capacity/vehicle eligibility + cold-chain/weight/attestation error matrix, config clamps, additive breakdown, status derivation (both legs, partial failures, standalone parcel), sequential step ordering, offer snapshot combined payout preview.
- `ride-combined.service.spec.ts` (4 tests): bundled quote + breakdown + eligibility/flag-off, create linking + deferred dispatch + combined offer snapshot + derive `ride_completed_waiting_parcel -> completed` + non-owner 403, partial-failure statuses + pre-pickup cancel/replay + started 409 policy, captain binding (idempotent assignment/lease/job transition) + pickup/drop/delivery sequence guards + job summary.
- Full backend targeted suites (`src/rides`, `src/delivery/rewards`, `src/push`, `src/portal`): **179 suites / 980 tests** green; tsc/build/lint clean; OpenAPI rides regenerated (**116/103/155**) + main contract OK (**1,099 paths**); delivery contract lint/check green.

## Remaining open items

- Live staging E2E with real ride acceptance, geofence bypass and parcel arrival/proof cameras (dev harness covers service logic + signed hooks).
- Combined refunds across partially failed legs follow each leg's existing cancellation/refund/RTO flows; a dedicated cross-leg settlement report is not part of v1.
