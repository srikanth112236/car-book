# ADR-0001: Local ride scope

- Status: Accepted (locked 20 Dec 2026)
- Phase: 0.2
- Related: `docs/rides/PHASE0-DECISIONS.md` (D1-D20), `src/rides/contracts/ride-domain.ts`, `src/rides/contracts/ride-route-manifest.ts`

## Context

WheelHouse already has rentals, marketplace one-way intercity seat rides (`marketplace/rides`), and a hyperlocal delivery vertical (`delivery`) with reusable rider, dispatch, realtime, ledger and provider patterns. The strategy asks for local Ola/Rapido/Uber-style passenger ride-hailing across Tier 1/2/3 zones without rewriting the core domain model per town.

`marketplace/rides` is scheduled intercity one-way listings, not on-demand intra-city ride-hailing. Cloning the ~240-file delivery vertical would duplicate dispatch, ledger, realtime and provider code, creating divergent locking and money behaviour.

## Decision

1. Build **local, on-demand, intra-city passenger rides only** under a new `rides` domain.
2. Launch vehicle classes: `BIKE`, `AUTO`, `CAB_MINI`, `CAB_PRIME`, `CAB_SUV`. `TEMPO_LOCAL` is reserved and disabled by zone config until ops enables it.
3. Phase 1 ride shape is single pickup pin -> single drop pin, all-in upfront locked fare; multi-stop, surge and native apps are deferred.
4. Reuse existing delivery-proven primitives (outbox, idempotency, audit, realtime, notification transports, provider fail-closed validation, rider KYC/identity pattern, H3/geo utilities) and extract generic dispatch primitives rather than copying them.
5. Do **not** extend `marketplace/rides` for local ride-hailing.
6. Out of scope for this program: self-drive/chauffeur rentals, outstation one-way marketplace rides, hyperlocal delivery changes, bus/truck/trailer/JCB/crane/equipment, org/multi-city accounts, partner API, native app (PWA first), multi-currency.

## Consequences

- New backend modules live under `car-rental-backend/src/rides/**` with contracts first (Phase 0), schemas/zones/pricing (Phase 1), dispatch/lifecycle (Phase 2), finance/payments/settlement (Phases 3-5), pass/safety (Phase 6), UI (Phase 7), scale/launch (Phase 8).
- Shared dispatch extraction in Phase 2 must keep delivery regression suites green.
- Zone capability config (`RideZone`) gates classes, payment modes, permits and supply readiness per pincode/city tier.
- Scope expansion needs a new ADR.

## Alternatives considered

- **Extend `marketplace/rides`**: rejected; listing/booking semantics differ from live dispatch, OTP trip flow and per-ride payment/settlement.
- **Clone delivery module for rides**: rejected; duplicates locking, ledger and realtime code paths.
- **Launch all 10 asset classes immediately**: rejected; local passenger demand and compliance (permits, seating, luggage) differ; deferred.
