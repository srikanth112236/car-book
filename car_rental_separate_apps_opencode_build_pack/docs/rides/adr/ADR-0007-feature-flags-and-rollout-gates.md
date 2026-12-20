# ADR-0007: Feature flags, auth and phased rollout gates

- Status: Accepted (locked 20 Dec 2026)
- Phase: 0.2
- Related: `docs/rides/PHASE0-DECISIONS.md` (D15-D17), `src/rides/contracts/ride-domain.ts`, `src/rides/contracts/ride-contract-headers.ts`, `src/rides/security/ride-rbac.matrix.ts`

## Context

Local rides will roll out by city tier and pincode cluster, never as a blanket switch. The platform needs a global kill switch, per-zone capability gates, payment/settlement compliance gates and strict auth namespaces so a pilot zone can be enabled without exposing unfinished money or admin surfaces elsewhere.

## Decision

### Feature flags (default OFF in production)

| Flag | Purpose |
|---|---|
| `RIDES_ENABLED` | Master rides surface (serviceability/quote/create/zones/ops) |
| `RIDES_CASH_MODE_ENABLED` | Enables cash/personal-QR mode (still gated by ADR-0006 rules and zone config) |
| `RIDES_SPLIT_SETTLEMENT_ENABLED` | Enables Route split transfer release; required for `route_split*` and cash |
| `RIDES_PASS_ENABLED` | Enables Rs 99 customer pass purchase |
| `RIDES_INSTANT_PAYOUT_ENABLED` | Enables optional instant/same-day payout options |

Settlement mode flag `RIDES_SETTLEMENT_MODE` (`disabled` default) is governed by ADR-0006.

### Second gate: zone capability config

Each `RideZone` carries `tier` (`tier_1|tier_2|tier_3`), pincodes/polygon, `enabledVehicleClasses`, `paymentMethods`, `serviceHours`, `supportCoverageWindow`, `fallbackDistanceAllowed`, `permitFlags`, `cancellationPolicy`, `commissionRuleRef`, `minimumSupply`, `active`. A request is allowed only when the master flag is on **and** the zone/class/mode is enabled **and** any settlement refs required by ADR-0006 are present.

Zone rollout order follows the strategy waves (anchor hubs -> Tier 2 + airport/highway corridors -> Tier 3 batches) and activates only after supply readiness thresholds (verified riders/vehicles per pincode, support coverage) are met. No code change per new zone.

### Auth namespaces and RBAC

| Namespace | Paths | Scheme |
|---|---|---|
| Public | `/api/v1/public/rides/*` | none; tracking uses ride-scoped signed expiring token |
| Customer | `/api/v1/portal/rides/*`, `/api/v1/portal/pass*` | `customerBearer` |
| Rider | `/api/v1/rider/rides/*` | `riderBearer` |
| Admin/ops | `/api/v1/admin/rides/*` | `bearerAuth` + proposed `rides.*` permissions |
| Webhooks | `/webhook/rides/*` | `webhookSignature` (raw body) |

Proposed admin permissions: `rides.zones.manage`, `rides.ratecards.manage`, `rides.ops.manage`, `rides.compliance.manage`, `rides.settlements.manage`, `rides.disputes.manage`. They are declared in the RBAC matrix and must be registered in the global permission catalogue together with role seeds in Phase 1 when the first admin controller lands. Cross-tenant/cross-customer/cross-rider access is denied; no rider/customer/staff token is interchangeable across namespaces.

## Consequences

- Every rides controller/route in Phase 1+ checks feature flag + zone capability; money paths also check ADR-0006 gates.
- Tests must prove flag-off regression: existing delivery/marketplace flows stay green and rides surfaces are hidden.
- Ops can disable a misbehaving zone by zone config or globally by `RIDES_ENABLED=false`.
- The rides vertical is independent of the tenant SaaS plan catalogue initially; no plan feature key is added in Phase 0.

## Alternatives considered

- **Env flag only**: rejected; cannot roll out per zone/tier or per city permit rules.
- **Zone config only**: rejected; no global emergency kill switch.
- **Reuse delivery feature flags/keys**: rejected; rides has separate money/compliance gates and lifecycle; shared flag would risk exposing one vertical when toggling the other.
