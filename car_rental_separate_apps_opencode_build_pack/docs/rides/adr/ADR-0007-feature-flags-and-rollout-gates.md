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
| `RIDES_PASS_ENABLED` | Enables Rs 99 customer pass purchase and the one-time Pass trial (P1.5) |
| `RIDES_PASS_AUTOPAY_ENABLED` | Enables UPI autopay mandate start/cancel for the monthly Pass; activation/charges only via verified webhooks (P1.5) |
| `RIDES_INSTANT_PAYOUT_ENABLED` | Enables optional instant/same-day payout options |
| `RIDES_REFERRALS_ENABLED` | Enables referral codes, joining bonuses and referral rewards (P1.2) |
| `RIDES_SCHEDULED_ENABLED` | Enables scheduled-ride booking, promotion dispatch and reminders (P1.3) |
| `RIDES_SPLIT_FARE_ENABLED` | Enables split-fare invite plans, split share payment orders and split webhook finalization (P2.1) |
| `RIDES_COMBINED_PARCEL_ENABLED` | Enables combined Ride + Parcel bookings (single captain, sequential stops, combined fare breakdown) (P2.2) |
| `RIDES_RIDER_ADVANCES_ENABLED` | Enables captain earnings-linked advances (offer/consent/disbursement, installment schedule, payout-deduction/UPI-mandate repayment) (P2.3) |
| `RIDES_SUPPORT_SLA_ENABLED` | Enables support SLA & ticketing (customer/captain support centers, admin queue/assignment/escalation, SLA pause/resume policy, attachments scan/size limits, metrics) (P2.4) |
| `RIDES_LOYALTY_STREAKS_ENABLED` | Enables loyalty streak/tier/perks snapshots and deduped badge grants (IST weekly/monthly customer streaks, captain daily streaks, tier perks, milestone badges) (P2.5) |
| `ENGAGEMENT_PUSHES_ENABLED` | Enables engagement push scheduler + channel router (IST commute/habit pushes, daily cap 2, quiet hours 22:00–07:00 IST, template interpolation, unified inbox + realtime hints, 2-skip/7-day auto-mute) (Phase 3, default OFF) |
| `ENGAGEMENT_SMS_FALLBACK_ENABLED` | Enables critical-only SMS fallback after FCM token missing/failure; promo/milestone/discount/engagement templates are hard-blocked from SMS; daily cap + monthly budget guard (Phase 3, default OFF) |

Settlement mode flag `RIDES_SETTLEMENT_MODE` (`disabled` default) is governed by ADR-0006.

Engagement optional knobs (Phase 3/8; see `docs/rides/ENGAGEMENT-ROLLOUT-AND-QA.md` §3): `ENGAGEMENT_DAILY_PUSH_CAP` (optional, clamped max 2), `ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS=60000`, `ENGAGEMENT_SCHEDULER_WINDOW_MINUTES=5`, `ENGAGEMENT_SMS_DAILY_CAP=2`, `ENGAGEMENT_SMS_MONTHLY_BUDGET_CAP_PAISE=50000`, `ENGAGEMENT_SMS_COST_PAISE=25`. Rollout order and rollback: disable `ENGAGEMENT_PUSHES_ENABLED` (stops scheduler/router while preserving inbox/feedback/preferences), disable `ENGAGEMENT_SMS_FALLBACK_ENABLED`, or disable a template per tenant in `/admin/rides/engagement`.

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

Proposed admin permissions: `rides.zones.manage`, `rides.ratecards.manage`, `rides.ops.manage`, `rides.compliance.manage`, `rides.settlements.manage`, `rides.disputes.manage`, `rides.support.manage`. They are declared in the RBAC matrix and must be registered in the global permission catalogue together with role seeds in Phase 1 when the first admin controller lands. Cross-tenant/cross-customer/cross-rider access is denied; no rider/customer/staff token is interchangeable across namespaces.

## Consequences

- Every rides controller/route in Phase 1+ checks feature flag + zone capability; money paths also check ADR-0006 gates.
- Tests must prove flag-off regression: existing delivery/marketplace flows stay green and rides surfaces are hidden.
- Ops can disable a misbehaving zone by zone config or globally by `RIDES_ENABLED=false`.
- The rides vertical is independent of the tenant SaaS plan catalogue initially; no plan feature key is added in Phase 0.

## Alternatives considered

- **Env flag only**: rejected; cannot roll out per zone/tier or per city permit rules.
- **Zone config only**: rejected; no global emergency kill switch.
- **Reuse delivery feature flags/keys**: rejected; rides has separate money/compliance gates and lifecycle; shared flag would risk exposing one vertical when toggling the other.
