# P0 non-external closure status — 20 Nov 2026

| # | P0 item | Status | Evidence | Remaining |
|---|---|---|---|---|
| 1 | Unified asset allocation ledger | Fixed | `asset_allocations` collection, unique source key, `AssetAllocationService`, backfill API, booking create/assign/cancel/complete integration, CaaS create/assign/swap/return integration, availability conflicts, Fleet Ops Allocations UI. | None code-side. |
| 2 | Entitlements on every premium endpoint | Fixed | Central plan/tenant resolver in `FeatureGuard`; premium gates added for online payments, deposits, AI dispatch, dispatch board, campaigns, API keys/webhooks and multi-branch writes. Added `useEntitlements`, `UpgradeNotice` and gated payment/AI UI states. | None code-side. |
| 3 | OpenAPI generated client + contract tests | Fixed | Route generator, `openapi.json` (444 paths), generated frontend `api-types.ts`, contract gate and Jest contract test. | None code-side. |
| 4 | HttpOnly/BFF auth | Fixed | HttpOnly access/refresh cookies, CSRF header validation, refresh-token rotation, browser storage contains **no access or refresh token**, reload restores via refresh cookie, socket falls back to the access cookie, logout clears cookies. | None code-side. |
| 5 | Outbox worker/replay/dead-letter | Fixed | Worker with claim/lock, retry/backoff, dead-letter after 8 attempts, signed webhook delivery, replay API, scheduler every 30s and Outbox UI. | None code-side. |
| 6 | Daily three-way reconciliation | Fixed | Daily scheduler writes `reconciliationruns`; API returns totals/exceptions; Reconciliation UI shows exceptions and saved runs. | None code-side. |
| 7 | Cross-product catalogue | Fixed | `catalogueitems` projection unifies SaaS plans, CaaS plans, public pricing, public CaaS, offers and promos; rebuild API, startup projection and SuperAdmin Catalogue UI. | Source systems remain independently writable by design; projection is the single read model. |

## Verification

- Backend build: green.
- Backend tests: **21 suites / 91 tests passed** (includes OpenAPI contract test).
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

## P0 truth

- Fixed code-side: **1, 2, 3, 4, 5, 6, 7**
- Partial: none
- Pending: none code-only

P0 is code-complete.

## Final pre-pilot re-audit — 22 Nov 2026

- Portal P0-01 to P0-05 re-audited and closed: legacy local-only driver/admin profile views removed, KYC uploads fail closed and never persist base64 media, compliance badges are server-derived, and remaining invented fallbacks were removed.
- Security residual gate passes: zero plaintext Aadhaar/PAN/bank fields and zero `platform_global` tenant documents.
- Asset-lock drill passes all five checks.
- Local pilot UAT passes 12/12 checks.
- Cross-tenant pen test reports 0 leaks.
- Reconciler now treats Ride Started/In Progress as `On Trip` even if the trip began before the scheduled slot, preserves intentional Off Duty/On Leave/Inactive states, and backfills missing vehicle slots for active bookings.
- Pilot reconciliation passes with 0 double bookings, 0 allocation/status/slot mismatches, 0 stuck assets and fresh cross-tenant evidence; healing is idempotent.
- Backend: 46 suites / 194 tests; frontend: 8 files / 26 tests; production builds green.
