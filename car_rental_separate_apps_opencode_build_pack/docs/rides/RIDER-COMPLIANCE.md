# Local Rides - Rider Compliance State (Phase 3.4)

Date: 20 Dec 2026
Status: **Phase 3.4 complete** - rolling online ratio with configurable window + hysteresis, payment policy `FULL` / `ONLINE_ONLY`, soft/hard negative dues caps by class, audited slab/abuse override (`15% + ONLINE_ONLY`), compliance cooldown, and integration into the dispatch eligibility gate at both offer and accept time.

## 1. Pure rules (`src/rides/compliance/rider-compliance.rules.ts`)

- **Payment policy labels:** canonical labels are `FULL` and `ONLINE_ONLY`; persisted/API values keep the locked Phase 0 spellings `standard` (FULL) and `online_only` (ONLINE_ONLY). `normalizeRidePaymentPolicy`, `ridePaymentPolicyLabel`, `resolveEffectiveRidePaymentPolicy` accept either spelling.
- **Effective policy:** `isOnlineOnlyPolicy` returns true when policy is ONLINE_ONLY, `onlineOnlyOverride=true`, or `slabOverrideRateBps` is set (slab/abuse lock keeps `15% + ONLINE_ONLY`).
- **Rolling online window config (env, locked defaults, safe clamps):**
  - defaults `RIDE_ONLINE_POLICY`: window 10 rides, min sample 10, entry threshold 40%, recovery hysteresis 45%.
  - env overrides `RIDE_ONLINE_POLICY_WINDOW_RIDES` (1..100), `RIDE_ONLINE_POLICY_MIN_SAMPLE_RIDES` (0..window), `RIDE_ONLINE_POLICY_MIN_ONLINE_SHARE_PCT` (0..100), `RIDE_ONLINE_POLICY_RECOVERY_HYSTERESIS_PCT` (>= entry threshold, max 100).
  - `evaluateRideRollingOnlinePolicy({ recentPaymentModes (newest-first), currentlyOnlineOnly, env/config })` slices the newest `windowRides` valid modes, counts `online` + `company_qr` as online (cash excluded), does not enforce before min sample, enters `online_only` below 40%, and recovers to `standard`/FULL only at >= 45%.
- **Dues caps by class:** locked `BIKE/AUTO` soft 10,000 / hard 15,000 paise and `CAB_*` soft 25,000 / hard 35,000 paise; `resolveRideDuesCaps` validates optional per-rider caps override and falls back safely on malformed/soft>hard data.
- **Slab override helpers:** `normalizeSlabOverrideRateBps` (integer 0..10000), `assertValidSlabOverrideRateBps`, `resolveCommissionRateBps`, `RIDE_ABUSE_OVERRIDE_RATE_BPS = 1500`.
- **Shared compliance gate:** `evaluateRideCompliancePolicy({ vehicleClass, paymentMode, compliance, now })` returns allowed, effective policy/label, caps, dues, cooldown state, warnings and blockers with the locked codes:
  - `COMPLIANCE_BLOCKED` (`blocked=true`),
  - `DUES_HARD_CAP_EXCEEDED` (dues >= hard cap) / soft-cap warning at/above soft cap,
  - `ONLINE_ONLY_CASH_BLOCKED` (effective ONLINE_ONLY + cash ride),
  - `COOLDOWN_ACTIVE` (`cooldownUntil > now`).

## 2. Schema (`rider_compliance_states`, manifest-synced indexes)

`RiderComplianceState` (`src/rides/compliance/schemas/rider-compliance-state.schema.ts`) now persists:
- `paymentPolicy` (effective `standard`/`online_only`), `rollingPaymentPolicy` (underlying 40% rule result), `onlineSharePct`, `rollingWindowRides`, `recentPaymentModes[]`, `policyReason`, `policyEvaluatedAt`;
- materialized ledger balances `payablePaise`, `duesPaise`, `signedBalancePaise` (owned by `MobilityLedgerService`);
- `duesCaps`, `slabOverrideRateBps`, `onlineOnlyOverride`, `overrideAppliedAt/By`, `overrideClearedAt`, `overrideReason`;
- compliance cooldown `cooldownUntil`, `cooldownStartedAt`, `cooldownReason`;
- `blocked`, `blockReason`, `reason`, `updatedBy`, `version`.

## 3. Service (`RideComplianceService`, `RideComplianceModule`)

- `getState(companyId, riderId, session?)` is a non-creating lookup used by financial completion/preview; `getSlabOverrideRateBps` exposes the override for commission calculation.
- `recomputeAfterCompletion({ companyId, riderId, now?, env?, session? })`:
  - ensures a state row (upsert `$setOnInsert`, never overwrites balances/overrides);
  - reads the newest `windowRides` immutable `ride_financials` rows sorted by `completedAt desc`;
  - evaluates the rolling rule (hysteresis uses prior `rollingPaymentPolicy`, not admin overrides), stores `onlineSharePct`, `rollingWindowRides`, `recentPaymentModes`, `rollingPaymentPolicy`, `policyReason`, `policyEvaluatedAt`;
  - stores effective `paymentPolicy = ONLINE_ONLY` while an override/slab-abuse lock is active (rolling result still tracked so `clearOverrides` restores the true rolling policy);
  - audits `rides.compliance.online_policy_recalculated`.
- Admin read/update (permission `rides.compliance.manage`, `RIDES_ENABLED`, idempotency on PATCH, staff JWT):
  - `GET /api/v1/admin/rides/riders/:riderId/compliance` -> `RiderComplianceDto` (`riderId`, effective `paymentPolicy`, `paymentPolicyLabel` `FULL|ONLINE_ONLY`, `rollingPaymentPolicy`, `onlineSharePct`, `rollingWindowRides`, `payablePaise`, `duesPaise`, `slabOverrideRateBps?`, `onlineOnlyOverride`, `duesCaps?`, `reason?`, `updatedAt?`, `cooldownUntil?`, `cooldownActive`, `cooldownReason?`). Unknown rider -> 404 `RIDER_NOT_FOUND`.
  - `PATCH /api/v1/admin/rides/riders/:riderId/compliance` (`RiderComplianceUpdateDto`: `slabOverrideRateBps?`, `onlineOnlyOverride?`, `clearOverrides?`, `duesCaps?` (`{softPaise?, hardPaise?}` non-negative safe integer paise, soft<=hard), `clearDuesCaps?`, `cooldownUntil?`, `clearCooldown?`, required `reason` 5..500) ->
    - `slabOverrideRateBps` locks the commission rate and automatically keeps `onlineOnlyOverride=true` unless explicitly cleared (rejecting `onlineOnlyOverride:false` while slab override is set);
    - `onlineOnlyOverride:true` forces ONLINE_ONLY; `false` returns to rolling policy when no slab override;
    - `clearOverrides:true` removes both overrides and restores effective policy to `rollingPaymentPolicy`;
    - `duesCaps` replaces the per-rider dues cap override (Phase 7.3; validated object with only `softPaise`/`hardPaise`, at least one key, non-negative safe integers, `softPaise <= hardPaise`; optional partial cap merges with vehicle-class defaults in `resolveRideDuesCaps`); `clearDuesCaps:true` removes the override and restores class defaults (cannot combine with `duesCaps`); audit before/after include `duesCaps`/`clearedDuesCaps`;
    - `cooldownUntil`/`clearCooldown` set/clear the compliance cooldown window;
    - invalid/conflicting combinations -> 400; every update audits `rides.compliance.updated` with before/after and reason.
- Wiring: `RideComplianceAdminController`; `RideComplianceModule` registers `RiderComplianceState`, `RideFinancial`, `Rider` schemas, controller, service; imported in `app.module.ts` and `RideFinanceModule`.

## 4. Integration

- **Completion (`RideFinancialService`):**
  - `recordRideCompletion` loads compliance state, applies `slabOverrideRateBps` (canonical abuse override 1500 = 15%) to `buildRideFinancialSnapshot`; the immutable financial row locks `rateBps`, `slabOverrideApplied:true`, `slabOverrideRateBps` (even on later slab positions), recomputes commission/net, audits the override fields, and calls `recomputeAfterCompletion` after the financial row is created.
  - `previewFinancialForRide` also applies the compliance slab override so cash eligibility/amount previews match completion.
  - `RideFinancial` schema adds `slabOverrideApplied` and `slabOverrideRateBps`.
- **Offer time (`RideDispatchService` + `ride-eligibility.ts`):** candidate compliance includes `paymentPolicy`, `rollingPaymentPolicy`, `onlineOnlyOverride`, `slabOverrideRateBps`, `onlineSharePct`, `rollingWindowRides`, `duesPaise`, `blocked`, `cooldownUntil/Reason`, `caps`; the full eligibility gate delegates to `evaluateRideCompliancePolicy`, so ONLINE_ONLY overrides/abuse lock block cash offers, active cooldown excludes offers, and hard caps exclude drivers. `RideOfferSnapshot` accepts `commissionRateOverrideBps` (`slabPreview.rateBps`, `slabOverrideApplied`, label `override_1500bps`) and the dispatch service passes each candidate's override.
- **Accept time (`RideAcceptService`):** after loading the ride inside the accept transaction, re-evaluates the shared compliance gate on current compliance state; blocked offers fail closed with 422 `RIDE_RIDER_NOT_ELIGIBLE` (`reasonCodes`, `paymentPolicyLabel`) before any assignment/offer/availability/ride mutation. Existing callers/tests without a compliance model default to standard/zero dues.
- **Payment selection (`RidePaymentService` / `ride-payment.rules.ts`):** cash eligibility uses the effective OVERRIDE-aware policy (`isOnlineOnlyPolicy`) and accepts `FULL`/`ONLINE_ONLY` aliases; slab abuse override blocks cash regardless of stored base policy.

## 5. Tests (Phase 3.4)

- `src/rides/compliance/rider-compliance.rules.spec.ts` (5 tests): policy normalization/effective overrides, env config clamps, rolling window/min-sample/40% entry/45% recovery/company QR/config overrides/invalid modes, class caps + overrides, shared gate blockers (blocked, hard cap, ONLINE_ONLY, cooldown) and soft warning.
- `src/rides/compliance/ride-compliance.service.spec.ts` (7 tests): Phase 7.3 dues cap override set/partial/clear + validation/audit + shared gate soft warning/hard-cap block; plus earlier coverage: rolling 7 cash + 3 online -> 30% ONLINE_ONLY -> 40% hysteresis hold -> 50% recovery; configured 5-ride window + override preserved during recompute; admin default reads/404/403/400; audited abuse override (1500 + ONLINE_ONLY) -> clearOverrides -> manual override -> full; cooldown set/expired read/clear + invalid combinations rejected; completion locks ride #11 to 15% override (vs 12% base) and full completion-driven policy transitions recover at 50%.
- `src/rides/compliance/rider-compliance.gates.spec.ts` (4 tests): eligibility gate FULL/ONLINE_ONLY/override/slab lock/cooldown/caps; upfront offer snapshot override; accept-time blocks (ONLINE_ONLY cash, override cash, slab-abuse cash, cooldown, hard cap) with zero side effects; accepts FULL cash / ONLINE_ONLY online / company QR.
- `src/rides/dispatch/ride-dispatch.service.spec.ts` (new test): offer-time override cash exclusion, slab-override offer preview (`override_1500bps`) and cooldown exclusion.
- `ride-controllers.wiring.spec.ts`: admin compliance controller path/permission/flag/methods + module wiring.

## 6. Verification (Phase 3.4)

- `npx jest --runInBand "src/rides"` -> **50 suites / 274 tests passed**.
- `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build` -> green.
- External finance/CA/legal/Route/DPDP sign-offs remain OPEN; no live money/provider enabled.

## 7. Next (Phase 3.5)

Cancellation/pickup/waiting charge rules with evidence snapshots; refunds/reversals flow; no customer fee when driver not moved 3+ min or moving away.
