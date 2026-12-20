# Local Rides ADRs (Phase 0.2)

Decisions locked on 20 Dec 2026 for the local on-demand passenger rides program (Ola / Rapido / Uber style). These ADRs expand the Phase 0 decision record (`../PHASE0-DECISIONS.md`) and are tied to code constants + tests in `car-rental-backend/src/rides/contracts/*` and `src/rides/security/ride-rbac.matrix.ts`.

| ADR | Topic | Status | Code / detail |
|---|---|---|---|
| [ADR-0001](ADR-0001-local-ride-scope.md) | Local ride scope | Accepted | `ride-domain.ts`, `ride-route-manifest.ts` |
| [ADR-0002](ADR-0002-paise-money-convention.md) | Paise money convention | Accepted | `ride-money.rules.ts` |
| [ADR-0003](ADR-0003-commission-base.md) | Commission base, slabs and platform fee | Accepted by engineering; finance/CA sign-off OPEN | `ride-money.rules.ts`, `PAYMENTS-AND-ROUTE-COMPLIANCE.md` |
| [ADR-0004](ADR-0004-ride-state-machine.md) | Ride state machine | Accepted | `ride-domain.ts` |
| [ADR-0005](ADR-0005-payment-ledger-and-settlement-flow.md) | Payment modes, ledger and settlement flow | Accepted; execution wiring in Phases 3-5 | `ride-domain.ts`, `ride-money.rules.ts` |
| [ADR-0006](ADR-0006-razorpay-route-dependency.md) | Razorpay Route dependency and finance compliance gates | Accepted gate policy; external approvals OPEN | `PAYMENTS-AND-ROUTE-COMPLIANCE.md` |
| [ADR-0007](ADR-0007-feature-flags-and-rollout-gates.md) | Feature flags, auth namespaces and rollout gates | Accepted | `ride-domain.ts`, `ride-contract-headers.ts`, `ride-rbac.matrix.ts` |

Related documents:

- `../PHASE0-DECISIONS.md` - consolidated decision table D1-D20 and sign-off owners
- `../API-CONTRACTS.md` + `../openapi-rides.json` - 53-operation API contract
- `../PAYMENTS-AND-ROUTE-COMPLIANCE.md` - money flow, Route fee table, launch modes, finance/legal checklist
- `../PHASE0.1-BASELINE.md` - working tree snapshot and baseline test results

Verification: `npx jest --runInBand src/rides/contracts/ride-adr.spec.ts` checks every ADR exists, carries the required sections, and contains the locked statuses, ledger types, modes, flags and permissions exported by code. Changing a code constant without updating the ADRs fails the spec.

Convention for future ADRs: `ADR-00NN-short-title.md` with Status, Phase, Related, Context, Decision, Consequences, Alternatives considered. Superseded ADRs are never deleted; add a new ADR and cross-link.
