# Single Feature Catalogue + SuperAdmin Tenant Entitlements Editor (2026-12-16)

## What changed

### Single feature catalogue (backend source of truth)
- New `car-rental-backend/src/saas-billing/feature-catalogue.ts` is now the only definition of:
  - all 17 plan features (`SUBSCRIPTION_FEATURES` with key, label, description, category — now includes `rewards` and `referrals`)
  - all 9 usage limits (`SUBSCRIPTION_LIMITS` with key, label, hint, unlimited flag, tenant `overrideKey`, and `usageKey`)
  - recommended limits/features per standard plan code (`RECOMMENDED`)
  - helpers for canonical limit override keys and override resolution
- `saas-plan-admin.service.ts`, `superadmin.service.ts` and `quota.service.ts` derive feature columns, plan validation, feature matrix writes and quota override keys from this file.
- `feature-gate-coverage.spec.ts` validates every `@RequireFeature` decorator against the catalogue set.
- The tenant `/saas/entitlements` response now returns `catalogue` (`features`, `limits`), `limits` (effective, plan + tenant override), `planLimits` (base plan), `planFeatures` (base matrix), `overrides`, and `usage`.
- `PATCH /superadmin/tenants/:id/entitlements` now validates feature/limit keys, accepts either plan column keys (`maxVehicles`) or canonical override keys (`vehicles`), stores canonical keys, and clears legacy aliases when a value is set or reset to `null`.
- Frontend `feature-labels.ts` no longer duplicates labels: labels/catalogue are registered from the API payload; `featureLabel` falls back to humanising the key until hydration.
- `TenantEntitlementsPage.tsx` renders features/limits from the API catalogue and maps usage via each limit's `usageKey` (previously usage always displayed 0 because plan keys did not match snapshot resource keys).

### SuperAdmin Tenant 360 entitlements editor
- `SuperadminTenant360Page.tsx` now loads both `/superadmin/tenants/:id/360` and `/superadmin/tenants/:id/entitlements`.
- Added editable **Plan & entitlements** card:
  - Feature gates table: plan default, effective state, source (plan vs tenant override), and per-feature select (`Inherit plan`, `Force On`, `Force Off`).
  - Usage limits table: plan limit, effective limit, live usage and per-limit numeric override input (blank = inherit).
  - Save button sends all overrides to `PATCH /superadmin/tenants/:id/entitlements`, shows toast, refreshes data; cache invalidation pushes live `entitlements:changed` to the tenant.
  - Button to open the plan catalogue (`/superadmin/plans`).

## Adding a new feature (one place for metadata)
1. Add the `{ key, label, description, category }` entry to `SUBSCRIPTION_FEATURES` in `feature-catalogue.ts` (and optionally include it in `RECOMMENDED` tiers).
2. Enforce it server-side with `@RequireFeature('key')` on the controller (or `QuotaService.resolveFeature`).
3. Gate the UI route/component with `feature="key"` / `useEntitlements().feature('key')`.
4. Toggle it in SuperAdmin → Plans → Matrix, or per tenant in Tenant 360 → Plan & entitlements. No label or column edits are needed elsewhere.

For a new usage limit: add it to `SUBSCRIPTION_LIMITS` with `overrideKey`/`usageKey`; add the field to `saas-plan.schema.ts`; extend `QuotaService` (`QuotaResource`, `planLimit`, `currentCount`, `snapshot`) and call `assertCanAdd` on create paths.

## Verification (2026-12-16)
- Backend build (`nest build`) green.
- Backend unit: **96 suites / 456 tests passed** (`FEATURE-CATALOGUE-BACKEND-UNIT-LOG-2026-12-16.txt`).
- Frontend unit: **15 files / 53 tests passed**; production build green.
- E2E targeted (`api-entitlements`, `api-superadmin`, `ui-superadmin`): **9/9 passed** (`FEATURE-CATALOGUE-ENTITLEMENTS-E2E-LOG-2026-12-16.txt`).
- E2E regressions (`admin-sidebar-regressions` incl. new plan/usage page check): **5/5 passed** (`FEATURE-CATALOGUE-REGRESSION-LOG-2026-12-16.txt`).
- E2E complete superadmin crawl: **1/1 passed** (`FEATURE-CATALOGUE-SUPERADMIN-UI-LOG-2026-12-16.txt`).
- Mobile/PWA suite: **16/16 passed** (`FEATURE-CATALOGUE-MOBILE-LOG-2026-12-16.txt`).
- Cleanup dry-run: zero artifacts. Demo tenant restored clean: `featureOverrides {rewards:true, referrals:true}`, no limit overrides, branch overrides cleared, 21 customers / 8 drivers / 34 vehicles / 24 leads / 0 API keys.
