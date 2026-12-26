# Local Rides RBAC, Auth Reuse & Feature Flags (Phase 0.5)

Date: 20 Dec 2026
Status: **Phase 0.5 complete** - rides feature flag resolver/guard, rider bearer guard reuse alias, 6 `rides.*` admin permissions registered in the global catalogue + role seeds, tests green. No rides controllers exist yet; Phase 1 controllers must apply these guards/permissions. Phase 7/8 add the admin engagement console under existing `notifications.manage` (no new `rides.*` permission) and document engagement send flags (`ENGAGEMENT_PUSHES_ENABLED`, `ENGAGEMENT_SMS_FALLBACK_ENABLED`, default OFF; see `ENGAGEMENT-ROLLOUT-AND-QA.md`).

Sources of truth:

- Flags + guard: `car-rental-backend/src/rides/security/rides-feature-flags.ts` (`ride-feature-flags.spec.ts`)
- Rider auth reuse: `car-rental-backend/src/rides/security/ride-rider-auth.ts`
- RBAC matrix + permissions: `car-rental-backend/src/rides/security/ride-rbac.matrix.ts`, `src/rides/contracts/ride-domain.ts` (`RIDE_ADMIN_PERMISSIONS`)
- Global permission catalogue: `car-rental-backend/src/roles/dto/role.dto.ts` (`ALL_PERMISSIONS`)
- System role seeds: `car-rental-backend/src/roles/system-role-definitions.ts`
- Permission/role tests: `car-rental-backend/src/rides/security/ride-permissions.spec.ts`
- ADR: `docs/rides/adr/ADR-0007-feature-flags-and-rollout-gates.md`

---

## 1. Feature flags (default OFF everywhere)

| Env var | Resolver key | Controls |
|---|---|---|
| `RIDES_ENABLED` | `ridesEnabled` | Master rides surface (serviceability, quote, create, zones/ops) |
| `RIDES_CASH_MODE_ENABLED` | `cashMode` | Cash / personal-QR mode (still requires zone config + ADR-0006 settlement gate) |
| `RIDES_SPLIT_SETTLEMENT_ENABLED` | `splitSettlement` | Route split-settlement release (required by `route_split*` / cash gates) |
| `RIDES_PASS_ENABLED` | `pass` | Rs 99 WheelHouse Pass purchase/renewal |
| `RIDES_INSTANT_PAYOUT_ENABLED` | `instantPayout` | Optional same-day/instant payout options |
| `ENGAGEMENT_PUSHES_ENABLED` | n/a — engagement push config (`resolveEngagementPushConfig`) | Engagement scheduler + channel router (daily cap 2/user/IST day, quiet hours 22:00–07:00 IST, unified inbox, 2-skip/7-day auto-mute) (default OFF) |
| `ENGAGEMENT_SMS_FALLBACK_ENABLED` | n/a — SMS fallback policy | Critical-only SMS fallback after FCM failure; engagement/promo/discount/milestone hard-blocked; daily cap + monthly budget (default OFF) |

Parsing rules (`parseRideFlag` / `resolveRideFeatureFlags`):

- Truthy only for `1`, `true`, `yes`, `on` (case-insensitive, trimmed).
- Everything else (`0`, `false`, `no`, `off`, empty, invalid, missing) resolves to **false** (fail closed; never throws mid-request).
- Env is read at guard call time, so ops can turn a flag off/on without code changes.
- All five flags were already locked in `RIDES_FEATURE_FLAGS` (Phase 0); the resolver gives them runtime meaning. `RIDES_SETTLEMENT_MODE` (ADR-0006) remains a separate compliance gate implemented in Phase 4/5 readiness.

### Guard usage (Phase 1 controllers)

```ts
import { UseGuards } from '@nestjs/common';
import { RIDES_FEATURE_FLAGS } from '../../rides/contracts/ride-domain';
import { RequireRideFlag, RidesFeatureGuard } from '../../rides/security/rides-feature-flags';

@UseGuards(RidesFeatureGuard)
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@Controller('portal/rides')
export class RideCustomerController { ... }
```

- Method-level `@RequireRideFlag(...)` overrides class-level metadata (`Reflector.getAllAndOverride`).
- Routes without metadata are allowed by the guard (safe to share; e.g. public serviceability could use a different flag later).
- Disabled flag throws **503** with body `{ code: 'RIDES_DISABLED', flag, message }` (matches `docs/rides/ERROR-CATALOGUE.md`).
- Unknown flag names in metadata are denied (503), never treated as enabled.
- Gating hierarchy (all must pass): feature flag -> zone capability config (Phase 1) -> settlement/compliance gate (Phase 4/5) -> auth/permission guard.
- Rides is intentionally **not** in the tenant SaaS plan feature catalogue (`FEATURE_CATALOGUE`); it uses env flags + zone config (ADR-0007).

---

## 2. Auth namespace reuse

| Namespace | Auth mechanism | Phase 0.5 state |
|---|---|---|
| Public `/api/v1/public/rides/*` | none; share-link tracking requires ride-scoped signed expiring token | contract locked; tracking token service in Phase 2 |
| Customer `/api/v1/portal/rides/*`, `/api/v1/portal/pass*` | customer portal JWT pattern (same as marketplace customer portal: handler-level customer token validation; staff/rider tokens rejected) | reused by convention; Phase 1/7 controller implementation |
| Rider `/api/v1/rider/rides/*` | `riderBearer` via `RideRiderBearerGuard` alias -> existing `RiderBearerGuard` | alias delivered (`ride-rider-auth.ts`); only `kind/role = rider` tokens with `riderId` + `companyId` accepted; staff/customer tokens rejected; principal attached on `req.deliveryRider`; decorator alias `CurrentRideRider` |
| Admin `/api/v1/admin/rides/*` | staff JWT (`bearerAuth`) + `@RequirePermissions('rides.<area>.manage')` | permissions registered; controllers Phase 1 |
| Webhooks `/webhook/rides/*` | raw-body signature verification (Razorpay header or timestamped HMAC) | contract locked; verifier Phase 4 |

Rider identity is shared with the existing rider records (same riderId/companyId), so onboarding/KYC/documents/vehicles/location reuse the delivery rider stack. When Phase 2 extracts a shared mobility rider auth module, only `ride-rider-auth.ts` changes; rides controllers keep importing from it.

---

## 3. Admin permissions and default roles

Permissions registered in `ALL_PERMISSIONS` (exactly once each) and mapped to routes in `ride-rbac.matrix.ts`:

| Permission | Admin route area |
|---|---|
| `rides.zones.manage` | `/admin/rides/zones` list/create/get/update |
| `rides.ratecards.manage` | `/admin/rides/rate-cards` list/create/get/update |
| `rides.ops.manage` | `/admin/rides/live`, `/admin/rides/{id}`, `/{id}/reassign`, `/{id}/cancel` |
| `rides.compliance.manage` | `/admin/rides/riders/{riderId}/compliance` get/update, `/ledger-adjustments` |
| `rides.settlements.manage` | `/admin/rides/settlements`, `/exceptions`, `/reconcile`, `/admin/rides/pass/config` (Phase 7.3 read-only env-managed pass config) |
| `rides.disputes.manage` | `/admin/rides/disputes` list/resolve |
| `notifications.manage` (existing) | `/admin/engagement/templates` get/patch, `/admin/engagement/metrics` get (Phase 2/7; admin PWA route `/admin/rides/engagement`), `/admin/engagement/notifications/{health,deliveries,rollout}` get (Phase 6 observability/admin ops; tenant-scoped, platform superadmin may filter `companyId`) |

Default system role grants (role seeds updated; run role sync on existing tenants to apply):

| Role | Default rides grants |
|---|---|
| Admin | all 6 (wildcard via `ALL_PERMISSIONS`) |
| Dispatcher, Branch Manager, Fleet Manager | `rides.ops.manage` |
| Accountant, Finance Manager | `rides.settlements.manage` |
| Vendor Admin, Vendor Staff, Customer, Driver, Booking Agent, Sales Executive | none (custom roles may be granted any `rides.*` permission) |

Notes:

- Existing charter-ride permissions `rides.view` / `rides.manage` are unchanged and distinct from the new local-rides permissions (`rides.zones.manage`, etc.).
- Every `bearerAuth` route in `RIDE_ROUTES` must map to a known `RIDE_ADMIN_PERMISSIONS` entry; non-admin routes return `undefined`. Tests fail if an admin route is unmapped or a permission is missing from `ALL_PERMISSIONS`.
- Customer/rider ownership and cross-tenant denial remain locked in `RIDE_PRINCIPAL_MATRIX` (`crossTenantAccess: false` for every principal).
- Platform operators (`isPlatformSuperAdmin`) are handled by the existing staff guards; rides permissions do not bypass tenant scoping.

---

## 4. Verification (Phase 0.5)

- `npx jest --runInBand "src/rides" "src/roles" "feature-gate-coverage"` -> **10 suites / 72 tests passed**:
  - `ride-feature-flags.spec.ts`: strict parsing, default-off, per-flag independence, guard allow/deny 503 `RIDES_DISABLED`, method override, env read at call time, unknown-flag denial, rider guard alias identity.
  - `ride-permissions.spec.ts`: all 6 permissions in `ALL_PERMISSIONS` once, every admin route mapped/used, role default grants, restricted roles have no rides admin permission, 12 canonical roles intact with unique permission lists.
  - existing `system-role-sync.spec.ts`, `roles.service.spec.ts`, `feature-gate-coverage.spec.ts` stay green.
- `npx tsc --noEmit` -> exit 0; `npx eslint "src/rides/**/*.ts" "src/roles/**/*.ts" --quiet` -> exit 0.

Phase 4.5 adds no permissions or feature flags: the customer receipt route (`GET /api/v1/portal/rides/{id}/receipt`) uses the existing customer bearer + `RIDES_ENABLED` surface, and payment mode availability reads the existing `RIDES_CASH_MODE_ENABLED` / settlement/provider env state (never enables anything).

## 5. Phase 1 integration checklist

- [ ] Apply `@RequireRideFlag(...)` + `RidesFeatureGuard` to every rides controller (master flag on surface; pass flag on pass endpoints; cash/QR endpoints also check zone/ADR-0006 gates).
- [ ] Apply `@RequirePermissions('rides.<area>.manage')` on admin handlers per the matrix.
- [ ] Use `RideRiderBearerGuard` / `CurrentRideRider` on rider endpoints; customer controllers validate customer JWT with existing portal pattern.
- [ ] Re-run `role sync` on existing tenants so seeded roles pick up the new default rides grants.
- [ ] Add `RIDES_*` flags to `.env.example` when Phase 1 wiring lands (all default false).
