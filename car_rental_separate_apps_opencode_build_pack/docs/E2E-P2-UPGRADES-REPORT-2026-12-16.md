# P2 Product Upgrades & Coverage Expansion — Implementation Report (2026-12-16)

Environment: local Windows build, MongoDB `car-rental` (`comp_demo_seed01`), API `http://localhost:4100/api/v1`, frontend preview `http://localhost:5174`.

## 1. Result summary

| Gate | Result |
|---|---|
| Backend build (`nest build`) | Green |
| Frontend build (`tsc --noEmit && vite build`) | Green |
| Backend unit suite | **95 suites / 449 tests passed** |
| Frontend unit suite | **15 files / 53 tests passed** |
| Expanded mobile/PWA suite (`test:e2e:mobile`) | **16/16 passed** on `mobile-chrome` |
| Final full desktop Playwright run | **99 specs / 231 tests — 231 passed, 0 failed, 0 flaky, 21.1 min** |
| Audit chain verification after final cleanup | **exit 0** — demo 28,436 entries valid; `platform_global` 2,088 entries valid |
| Cleanup dry-run after final run | **0 artifacts in every category** (including audit locks) |
| Demo DB after cleanup | 21 customers, 8 drivers, 4 branches, 34 vehicles, 24 leads, 10 active roles, 0 legacy flags, 0 API keys |

Evidence:

- `docs/E2E-P2-BACKEND-UNIT-LOG-2026-12-16.txt`
- `docs/E2E-P2-UPGRADES-FOCUSED-LOG-2026-12-16.txt`
- `docs/E2E-P2-MOBILE-LOG-2026-12-16.txt`
- `docs/E2E-P2-FULL-LOG-2026-12-16.txt`
- `docs/E2E-P2-FULL-SUMMARY-2026-12-16.md`

---

## 2. Live entitlement invalidation (product upgrade)

### 2.1 Backend push pipeline

- `tenant-cache.ts`
  - Added `onTenantCacheInvalidated()` listener registry.
  - Split `applyTenantCacheInvalidation()` (clears both `tenantCache` and `entitlementsCache`, notifies in-process listeners, does not republish) from `invalidateTenantCache()` (applies locally then publishes to Redis).
  - Fixed cross-replica Redis invalidation: subscriber now calls `applyTenantCacheInvalidation()` so every replica clears both caches and pushes socket events locally, without an invalidation loop.
- `RealtimeGateway`
  - Joins all tenant staff (including restricted branch staff) to `tenant:<companyId>`.
  - Listens for cache invalidations and emits `entitlements:changed` to the affected tenant room, or all tenant rooms for global plan changes.
  - Cleans up listener registration in `onModuleDestroy`.
- New invalidation call sites:
  - `BranchConfigService.update()` (covers branch feature overrides).
  - `SaasPlanAdminService.updatePlan()` / `applyRecommendedMatrix()`.
  - `SuperadminService.updateFeatureMatrix()`.
  - Existing tenant override/plan/status call sites continue to use `invalidateTenantCache()`.

### 2.2 Frontend live refresh

- `entitlements-cache.ts`
  - Added lightweight revision store (`subscribeEntitlementRevision`, `getEntitlementRevision`, `notifyEntitlementsChanged`).
  - Live invalidation clears cached maps, increments revision, and notifies all mounted consumers.
- `entitlements.ts`
  - `useEntitlements()` subscribes via `useSyncExternalStore`; revision is part of the view key so stale permissions disappear immediately while the latest map is fetched.
- `RealtimeSocketProvider`
  - Handles `entitlements:changed`, filters by current company, notifies entitlement consumers and invalidates React Query caches.

### 2.3 Tests

- Backend unit:
  - `tenant-cache.spec.ts` verifies listener notification, unsubscribe, and cross-replica local application.
- E2E `e2e/p2-upgrades.spec.ts`:
  - Opens `/admin/dispatch` as owner in HSR, changes the branch `dispatchDriverDuty` override from the API while the browser stays open, and verifies the gate appears live without reload; restoring the override restores Dispatch live.
  - Verifies external API keys obey live tenant `apiWebhooks` entitlement (`403` when disabled, `200` when restored).

---

## 3. Multi-replica-safe audit appends (hardening upgrade)

- New `src/common/audit/audit-lock.ts`:
  - Mongo lease mutex collection `audit_write_locks` keyed by unique `companyId`.
  - 15s lease, 20s wait budget, 25ms retry, duplicate-key race retry, owner-checked release.
  - Falls back to the existing in-process queue path when no Mongo connection is available (unit tests).
- `AuditLogService.writeEntry()` now wraps the previous-hash lookup, insert, stored-form hash and hash write inside `withAuditCompanyLock()`.
- Cleanup script also removes lock rows for throwaway test tenants.
- New `audit-lock.spec.ts` (2 tests): concurrent acquisitions serialize and release; no-connection fallback executes work.
- Existing `audit-log.spec.ts` and `tenant-cache.spec.ts` remain green.
- After the final full run, `node scripts/verify-audit-chain.js` exits **0**.

---

## 4. Coverage expansion

### 4.1 Mobile / PWA suite now scripted

Added frontend scripts:

- `test:e2e:desktop` → `playwright test --project=desktop-chrome`
- `test:e2e:mobile` → `playwright test e2e/pwa.spec.ts e2e/customer-pwa.spec.ts e2e/driver-pwa.spec.ts e2e/responsive.spec.ts e2e/mobile-hardening.spec.ts e2e/ui-mobile-phase10.spec.ts --project=mobile-chrome`

Expanded `mobile-hardening.spec.ts` route coverage:

- Customer: `/customer/rewards`, `/customer/profile`
- Admin: `/admin/entitlements`, `/admin/audit-logs`, `/admin/integrations`
- Driver: `/driver/profile`, `/driver/notifications`

Result: **6 specs / 16 tests all passed on mobile-chrome** (~1.2 min), covering PWA offline shells, install manifests, responsive public pages, mobile layout/controls and the expanded route set.

### 4.2 Desktop coverage

- New `e2e/p2-upgrades.spec.ts` adds 2 tests (live entitlement push, API-key feature gating), bringing the full desktop suite to **99 spec files / 231 tests**.
- Final full suite: **231 passed, 0 failed, 0 skipped, 0 flaky**.

---

## 5. Changed files

Backend:

- `src/common/audit/audit-lock.ts` (new) + `audit-lock.spec.ts` (new)
- `src/common/audit/audit-log.service.ts`
- `src/common/security/tenant-cache.ts` + `tenant-cache.spec.ts`
- `src/redis/redis.service.ts`
- `src/notifications/realtime.gateway.ts`
- `src/settings/branch-config.service.ts`
- `src/saas-billing/saas-plan-admin.service.ts`
- `src/superadmin/superadmin.service.ts`
- `scripts/cleanup-demo-test-artifacts.js`

Frontend:

- `src/app/entitlements-cache.ts` + `entitlements-cache.test.ts`
- `src/app/entitlements.ts`
- `src/shared/providers/RealtimeSocketProvider.tsx`
- `e2e/p2-upgrades.spec.ts` (new)
- `e2e/mobile-hardening.spec.ts`
- `package.json`

Docs/evidence:

- This report and P2 logs/summary listed in section 1.

---

## 6. Remaining caveats

- Distributed audit lock falls back to local queue if the Mongo lock collection/index is unavailable; multi-replica deployments should alert if lock acquisition errors occur.
- Plan matrix changes broadcast entitlement invalidation to all tenant rooms (rare admin operation); tenant/branch changes are scoped to one company.
- Mobile coverage is a targeted project suite (PWA, responsive, mobile hardening, mobile layout) rather than running all 231 desktop tests under mobile viewport.
- Release promotion/tagging/protected-main CI/rollback drill remain release-ops work.
