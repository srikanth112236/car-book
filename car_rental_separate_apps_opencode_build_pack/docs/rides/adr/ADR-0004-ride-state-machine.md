# ADR-0004: Ride state machine

- Status: Accepted (locked 20 Dec 2026)
- Phase: 0.2
- Related: `docs/rides/PHASE0-DECISIONS.md` (D7), `src/rides/contracts/ride-domain.ts`, `src/rides/contracts/ride-contracts.spec.ts`

## Context

Local rides need deterministic lifecycle states shared by customer, rider, admin, dispatch, payments and settlement. Delivery's state machine has delivery-specific states (`picked_up`, `in_transit`, `delivered`, `rto_*`) that do not fit passenger ride-hailing, while local rides need clear handover (`arrived_pickup` -> OTP -> `in_progress`), drop OTP and a `payment_pending` stage before completion.

Zero double-booking and ledger correctness depend on knowing exactly which statuses hold a driver/vehicle and which release them.

## Decision

Locked 16 statuses and transition table in `src/rides/contracts/ride-domain.ts`:

```
scheduled             -> searching_driver | cancelled_by_customer | expired
searching_driver -> driver_assigned | no_driver_found | cancelled_by_customer | expired

driver_assigned  -> en_route_pickup | cancelled_by_customer | cancelled_by_driver
en_route_pickup  -> arrived_pickup | cancelled_by_customer | cancelled_by_driver
arrived_pickup   -> in_progress | no_show_customer | cancelled_by_customer | cancelled_by_driver
in_progress      -> arrived_drop
arrived_drop     -> payment_pending
payment_pending  -> completed | disputed | closed
completed        -> closed | disputed
disputed         -> completed | refunded | closed
refunded         -> closed
cancelled_by_customer -> refunded | closed
cancelled_by_driver   -> searching_driver | cancelled_by_customer | closed
no_driver_found       -> searching_driver | cancelled_by_customer | expired | closed
no_show_customer      -> disputed | closed
expired               -> closed
closed                -> (terminal)
```

Rules:

1. `closed` is the only terminal status.
2. **Active assignment statuses** (driver + vehicle occupied; enforce at most one active ride per driver and per vehicle): `driver_assigned`, `en_route_pickup`, `arrived_pickup`, `in_progress`, `arrived_drop`, `payment_pending`.
3. **Assignment-releasing statuses**: `completed`, `cancelled_by_customer`, `cancelled_by_driver`, `no_driver_found`, `no_show_customer`, `expired`, `closed`.
4. Happy path always passes through `payment_pending` after drop OTP verification, then `completed` once payment mode is resolved (cash confirmed or online/QR captured); payment retries do not fork the ride status.
5. Money corrections for completed/refunded/disputed rides use reversing ledger entries, never backward ride transitions.
6. Offer acceptance is atomic (Redis lock + conditional DB update + unique partial indexes) and must fail cleanly with 409 on races.

## Consequences

- Controllers/services must call pure transition validation; no ad-hoc status writes.
- DB schemas need partial unique indexes over active statuses for active assignment tables (Phase 1/2).
- Every transition emits an event + audit record; tests assert full graph reachability from `searching_driver`, only `closed` terminal, and active/releasing set consistency.
- API DTO status enum and docs are generated/checked against these constants.

## Alternatives considered

- **Reuse delivery job state machine**: rejected; delivery-specific states and money/pickup semantics differ, and coupling would slow both verticals.
- **Allow `in_progress -> cancelled` or backward transitions**: rejected; money/assignment invariants and dispute audit become ambiguous; disputes/refunds are forward-only with reversing entries.
- **Complete directly from `arrived_drop`**: rejected; explicit `payment_pending` is required to handle cash confirmation, QR TTL and webhook waits without losing the drop handover.
