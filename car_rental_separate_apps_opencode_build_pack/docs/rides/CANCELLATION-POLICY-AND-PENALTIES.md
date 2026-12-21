# Local Rides - Cancellation Policy Engine, Customer Fee Matrix & Driver Penalties/Appeals (Phase 6.3)

Date: 21 Dec 2026
Status: **COMPLETE (zone policy v2, free windows + driver-not-moved/moving-away/wrong-way GPS evidence, customer fee matrix by stage/vehicle class, driver penalty policy for post-accept cancel and driver no-show with bank-style append-only ledger debit, cooldown and rider appeal + admin uphold/waive workflow; tests + docs).** External finance/legal/DPDP sign-offs on penalty amounts/deductions remain **OPEN**; zone driver penalty defaults are 0 (disabled) until ops/finance records approved policy values.

## 1. Zone cancellation policy v2 (`src/rides/zones/ride-zone.rules.ts`, `src/rides/rides/ride-cancel.rules.ts`)

`RideZone.cancellationPolicy` (normalized on zone create/update and copied into each new quote/ride cancellation-policy snapshot; unknown keys/invalid values rejected with 400):

| Field | Default | Notes |
|---|---|---|
| `freeWindowMinutes` | 3 | Free customer cancel window after assignment (0..240 int) |
| `freeIfDriverNotMovedMinutes` | 3 | GPS stationary waiver threshold pre-arrival (0..240 int) |
| `customerFeePaise` | 0 | Legacy fallback; derives fee matrix when matrix omitted |
| `driverPenaltyPaise` | 0 | Legacy driver compensation paid on charged customer cancel (not the new driver penalty) |
| `noShowFeePaise` | 0 | Legacy fallback for arrived-pickup no-show fee; falls back to `customerFeePaise` when 0 |
| `wrongWayWaiverEnabled` | true | Enables `DRIVER_WRONG_WAY` waiver on wrong-way GPS evidence |
| `wrongWayHeadingThresholdDegrees` | 120 | Heading-vs-bearing threshold (60..180 int, default 120deg) |
| `wrongWayMinSpeedKmh` | 5 | Minimum server speed for wrong-way evidence (0..200) |
| `customerFeeMatrix` | `{ afterAssignBeforeArrivalPaise, arrivedPickupNoShowPaise, perVehicleClass: {} }` | Stage/vehicle-class fee matrix; omitted fields derive from legacy `customerFeePaise`/`noShowFeePaise` |
| `driverPenaltyPolicy` | `{ postAcceptCancelPenaltyPaise: 0, postAcceptCancelCooldownMinutes: 0, noShowPenaltyPaise: 0, noShowCooldownMinutes: 0, appealWindowHours: 48, exemptReasonCodes: [] }` | Driver penalty policy; zero amounts = no penalty row/ledger debit |

`customerFeeMatrix` validation: allowed keys `afterAssignBeforeArrivalPaise`, `arrivedPickupNoShowPaise`, `perVehicleClass`; each per-class key must be a locked vehicle class (`BIKE`/`AUTO`/`CAB_MINI`/`CAB_PRIME`/`CAB_SUV`), fields non-negative integer paise. Legacy zone snapshots normalize safely (lenient fallback in the ride snapshot normalizer). `normalizeRideZoneCancellationPolicy` preserves legacy fields in the returned snapshot while resolving matrix values for evaluation.

## 2. Evidence & waiver rules (`src/rides/rides/ride-cancel.rules.ts`, `ride-charge-evidence.rules.ts`)

- **Free windows**: no fee before assignment (`NO_DRIVER_ASSIGNED`) or within `freeWindowMinutes` of `assignedAt` (`FREE_WINDOW`).
- **Driver movement evidence**: pre-arrival only; derived from assignment baseline (`ride.assignment.startLocation` / `pickupDistanceM`) + fresh non-mock server `rideravailability` location (`buildRideDriverMovementEvidence`), or explicit ops/test evidence. Stale/spoofed/missing evidence never waives.
  - `movingAway` (`MOVING_AWAY`, >= tolerance farther from pickup) -> waiver `DRIVER_MOVING_AWAY`;
  - stationary for `freeIfDriverNotMovedMinutes` (`DRIVER_NOT_MOVED`);
  - **wrong-way GPS evidence** (`wrongWay`, new): availability heading (`headingDegrees`/`heading`/`bearingDegrees`/`bearing`) vs bearing to pickup (`bearingDegreesBetween`, normalized 0..360, circular delta `headingDeltaDegrees`), requiring speed >= `wrongWayMinSpeedKmh` when speed is reported (otherwise requires `movingAway`) and heading delta >= `wrongWayHeadingThresholdDegrees`; explicit evidence may pass `wrongWay:true` or heading/bearing/speed. Waiver reason `DRIVER_WRONG_WAY` (takes precedence over moving-away/not-moved when present; waived only when `wrongWayWaiverEnabled` and pre-arrival; evidence snapshot records heading/bearing/delta/speed/threshold/enabled flags).
- **Arrived pickup**: pre-arrival movement/wrong-way waivers do not apply; no-show/pickup fee uses the arrived-pickup matrix stage plus verified waiting charge (geofence-verified arrival evidence only; zero waiting otherwise).
- **Outcome**: customer charge capped at locked total charge; `refundDuePaise = max(0, amountPaidPaise - feePaise)`; `driverCompensationPaise = policy.driverPenaltyPaise` when not waived. Ops cancel with `reasonCode: 'driver_no_show'` forces the driver outcome (`cancelled_by_driver`), full paid refund, `DRIVER_NO_SHOW` waiver and no customer fee. All other ops/system cancels keep the customer outcome when allowed, else driver outcome.

## 3. Customer fee matrix resolution

`resolveRideCancellationCustomerFee(policy, { stage, vehicleClass })` (pure, exported):
- stage `after_assign_before_arrival` -> per-class override `perVehicleClass[class].afterAssignBeforeArrivalPaise` if configured else matrix base `afterAssignBeforeArrivalPaise`;
- stage `arrived_pickup_no_show` -> per-class `arrivedPickupNoShowPaise` else matrix base `arrivedPickupNoShowPaise`;
- source `vehicle_class` vs `matrix`; vehicle class normalized uppercase, missing class uses matrix base.
- Evaluation adds `appliedCustomerFee` (`stage`, `vehicleClass`, `feePaise`, `source`) to the result and `evidence` snapshot/persisted `ride.cancellation.evidence`.

## 4. Driver penalty policy + appeal (`src/rides/penalties/**`)

### Triggers
- **Post-accept cancel** (`type: post_accept_cancel`): driver `POST /rider/rides/{id}/cancel` from `driver_assigned`/`en_route_pickup`/`arrived_pickup`; amount `postAcceptCancelPenaltyPaise`, cooldown `postAcceptCancelCooldownMinutes`; reason codes in `exemptReasonCodes` (case-insensitive) create no penalty.
- **Driver no-show** (`type: no_show`): ops `POST /admin/rides/{id}/cancel` with `reasonCode: 'driver_no_show'` in a post-accept status; amount `noShowPenaltyPaise`, cooldown `noShowCooldownMinutes`. Customer outcome is forced to driver outcome: full refund, no customer fee, `DRIVER_NO_SHOW` waiver.
- Zero configured amount / pre-accept status / exempt reason -> no penalty row and no ledger entry (honest not-configured behavior).

### Persistence/economics (new collection `ride_penalties`, 4 indexes)
- Schema `RidePenalty` (`ride_penalties`): `penaltyId` deterministic `rpen_<24hex>`, `penaltyKey` deterministic `rpk_<32hex>` unique per `(companyId, rideId, type)` (idempotent apply), `companyId`, `riderId`, `rideId`, `type`, `status`, `amountPaise` (positive; ledger debit is negative), `currency`, `reasonCode?`, `rideStatus?`, `evidenceRefs[]`, `policySnapshot`, `cooldownMinutes`, `cooldownUntil?`, `ledgerEntryId`, `reversalEntryId?`, `appealDeadlineAt` (`createdAt + appealWindowHours`, 1..168 clamp default 48), appeal fields (`appealReason`, `appealEvidenceRefs[]`, `appealSubmittedAt`, `appealDecision`, `appealResolvedAt`, `appealResolvedBy`, `appealResolutionNote`, `upheldAt?`, `waivedAt?`), `createdBy`, `version`, timestamps.
- Indexes: unique `penaltyId`; unique `penaltyKey`; `(companyId, riderId, status, createdAt)`; `(companyId, status, createdAt)`. Manifest now **22 collections / 94 indexes / 116 migration ops** (rollback ops included by manifest generator).
- Apply (`RidePenaltyService.applyForRideEvent`): appends `penalty` ledger debit via `MobilityLedgerService.postEntry` (`amountPaise: -amount`, `referenceType: 'penalty'`, `referenceId: penaltyId`, `rideId`) idempotent; sets compliance state cooldown (`cooldownUntil`/`cooldownReason: 'driver_penalty:<penaltyId>'`, keeps later existing cooldown) so dispatch/accept eligibility blocks during cooldown; audits `rides.penalty.applied`. Replays return the existing penalty without a second debit/row. Penalty failure never blocks/rolls back the recorded cancellation; `RideCancelService` records `cancellation.driverPenalty`, result `driverPenalty` and audit `driverPenalty` when created/replayed.
- Appeal state machine: `applied -> appealed -> upheld | waived` (no other transitions; one appeal; never edits original ledger debit — waiver posts an append-only `reversal` credit and stores `reversalEntryId`).
  - Rider: `GET /rider/rides/penalties` (own only; status/type filters, page/limit; malicious `riderId` query ignored) and `POST /rider/rides/penalties/{id}/appeal` (Idempotency-Key; reason 10..500, optional evidenceRefs <=10 strings <=200; only `applied` within `appealDeadlineAt`; 404 `RIDE_NOT_FOUND` `PENALTY_NOT_FOUND`, 403 `RIDE_FORBIDDEN` wrong rider, 409 `RIDE_INVALID_TRANSITION` with `PENALTY_APPEAL_ALREADY_FILED` / `PENALTY_APPEAL_ALREADY_RESOLVED` / `PENALTY_APPEAL_WINDOW_EXPIRED`; audit `rides.penalty.appealed`).
  - Admin: `GET /admin/rides/penalties` (tenant scoped; filters status/type/riderId/rideId; page/limit) and `POST /admin/rides/penalties/{id}/resolve` (Idempotency-Key; `decision: uphold|waive`, `note` 5..500; only `appealed`; 409 `PENALTY_NOT_APPEALED` / `PENALTY_APPEAL_ALREADY_RESOLVED`; uphold keeps debit and audit; waive reverses the penalty debit via `MobilityLedgerService.reverseEntry`, stores `reversalEntryId`, releases the compliance cooldown only when its reason belongs to this penalty, audit `rides.penalty.resolved` with `decision`/`reversalEntryId`/`cooldownReleased`). Both endpoints `rides.compliance.manage` + `RIDES_ENABLED`.
- DTOs: `RidePenaltyDto`, `RidePenaltyListQueryDto`, `RidePenaltyAppealDto`, `RidePenaltyResolveDto` (rider-ride.dto.ts). `RideCancellationResultDto` additive `driverPenalty?`.

## 5. Contract / manifest state

- Routes added (4): rider list/appeal + admin list/resolve. Contract now **70 operations / 62 paths / 86 schemas / 33 global error codes** (no new global code; local `PENALTY_*` reason codes with existing `RIDE_NOT_FOUND`/`RIDE_INVALID_TRANSITION`/`RIDE_FORBIDDEN`); `docs/rides/openapi-rides.json` regenerated.
- Manifest **22 collections / 94 indexes / 116 migration ops**; schema-index sync and migration manifest specs updated.
- Wiring: `RidePenaltiesModule` registered in `AppModule` before `RideLifecycleModule` (literal `/admin/rides/penalties` resolves before `/admin/rides/{id}`); `RideLifecycleModule` imports `RidePenaltiesModule`; `RideCancelService` optional 11th constructor arg `penalties?: RidePenaltyService`. RBAC matrix maps `/penalties` admin routes to `rides.compliance.manage`.

## 6. Tests

- `src/rides/zones/ride-zone.rules.spec.ts`: Phase 6.3 matrix/wrong-way/driver-penalty normalization + invalid field/class/key rejection (plus legacy derivation test).
- `src/rides/rides/ride-cancel.rules.spec.ts`: fee matrix per stage/vehicle class + legacy fallback, wrong-way waiver + disabled policy + arrival ignores wrong-way, ops `driver_no_show` forced driver outcome/full refund/`DRIVER_NO_SHOW`.
- `src/rides/rides/ride-charge-evidence.rules.spec.ts`: heading normalization/bearing/delta helpers, server-derived wrong-way (speed threshold, aligned heading, strict threshold, disabled), explicit wrong-way evidence.
- `src/rides/rides/ride-cancel-charges.service.spec.ts`: server-derived wrong-way heading waiver end-to-end (threshold config from ride policy snapshot).
- `src/rides/penalties/ride-penalty.rules.spec.ts` (2 tests): policy evaluation (post-accept/no-show, status/exempt/not-configured), deterministic ids/keys, evidence validation, appeal deadline clamp.
- `src/rides/penalties/ride-penalty.service.spec.ts` (3 tests): apply idempotency + ledger debit + cooldown; tenant/rider-scoped listing + appeal state machine/window/ownership/validation; uphold vs waive reversal credit + cooldown release + duplicate/cross-tenant conflicts.
- `src/rides/penalties/ride-penalty-cancel.spec.ts` (2 tests): driver cancel creates post-accept penalty + cooldown; exemption/unconfigured/customer cancel create none; ops `driver_no_show` creates no-show penalty, full customer refund, `cancelled_by_driver` + assignment release.
- Wiring/DTO/schema/contract specs updated; backend rides **91 suites / 534 tests** green; `tsc --noEmit`, ESLint, `npm run build` green.

## 7. Open items

- Real GPS/telematics heading/speed quality and device attestation remain provider-dependent; missing/stale/spoofed evidence never waives and no heading is fabricated.
- Driver penalty amounts/cooldowns/deduction legality need explicit ops/finance/legal sign-off per zone; defaults are 0 (disabled).
- No automatic background no-show detection: ops confirms driver no-show via admin cancel `reasonCode: driver_no_show` (future safety/timer work can call `RidePenaltyService.applyForRideEvent`).
- External finance/CA/GST/TDS/DPDP and aggregator/legal sign-offs remain OPEN.
