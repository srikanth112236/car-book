# P1 Correctness, UX & Test Reliability — Implementation Report (2026-12-16)

Environment: Windows local build, MongoDB `car-rental` (`comp_demo_seed01`), API `http://localhost:4100/api/v1`, frontend preview `http://localhost:5174`.

## 1. Result summary

| Gate | Result |
|---|---|
| Backend build (`nest build`) | Green |
| Frontend build (`tsc --noEmit && vite build`) | Green |
| Backend unit suite | **94 suites / 445 tests passed** |
| Frontend unit suite | **15 files / 52 tests passed** |
| Focused lifecycle / auth / P0 / P1 / finance E2E | Green |
| Final full desktop Playwright run | **98 specs / 229 tests — 229 passed, 0 failed, 0 flaky, 18.4 min** |
| Audit chain verification after final cleanup | **exit 0** — `comp_demo_seed01` valid (27,605 entries), `platform_global` valid (2,029 entries) |
| Cleanup dry-run after final run | **0 remaining artifacts in every category** |
| Demo DB after cleanup | 21 customers, 8 drivers, 4 branches, 34 vehicles, 24 leads, 10 active canonical roles, 0 legacy flags, 0 test API keys |

Evidence:

- `docs/E2E-P1-HARDENING-BACKEND-UNIT-LOG-2026-12-16.txt`
- `docs/E2E-P1-HARDENING-FOCUSED-LOG-2026-12-16.txt`
- `docs/E2E-P1-AUDIT-RELIABILITY-LOG-2026-12-16.txt`
- `docs/E2E-P1-HARDENING-DEBUG-LOG-2026-12-16.txt`
- `docs/E2E-P1-HARDENING-FULL-LOG-2026-12-16.txt`
- `docs/E2E-P1-HARDENING-FULL-SUMMARY-2026-12-16.md`

---

## 2. Correctness fixes

### 2.1 External API-key routes failed without a browser login cookie

**Observed:** Raw `GET /api/v1/external/v1/me` with a valid `x-api-key` returned `401 Missing bearer token`. The old rotation test only passed because it called `loginAs()` first and the shared API request context still carried the access-token cookie from login. The global `JwtAuthGuard` ran before the controller-level `ApiKeyGuard` and rejected key-only clients.

**Fix:**

- Added `@AllowApiKey()` metadata and registered `ApiKeyGuard` globally **before** `JwtAuthGuard`.
- `ApiKeyGuard` only acts on annotated routes, authenticates `x-api-key`, attaches the synthetic `API_CLIENT` user before lifecycle/MFA/entitlement guards run, and is idempotent when the controller-level guard runs again.
- `JwtAuthGuard` accepts the already-authenticated `req.user.isApiKey` identity and does not demand a JWT/cookie.
- `ExternalController` is annotated with `@AllowApiKey()`.

**Regression tests:**

- New `src/common/guards/api-key.guard.spec.ts` (4 tests): non-annotated route passthrough, key-only authentication, missing/invalid key `401`, controller-level idempotency.
- `e2e/api-api-key-rotation.spec.ts` now uses a separate cookie-less Playwright API context: invalid key `401`, old/new keys `200` only while active/grace, revocation of both yields `401`. Repeated 10/10 with retries disabled.

### 2.2 Audit chain forked during concurrent writes

**Observed during the full run:** `ui-phase9.spec.ts` waited for “Integrity verified” and failed on both attempts. `POST /audit-logs/verify` reported `valid: false`, `reason: 'chain-link'` at `6b224b40bf776e1d6cbee799`. Several concurrent audit writes had linked to the same previous hash, and another group formed a parallel chain.

**Root cause:** The audit write queue was an instance property (`private readonly writeQueues`). Separate service instances/injection paths wrote concurrently, each reading a stale `previousHash` and forking the append-only chain.

**Fix (`src/common/audit/audit-log.service.ts`):**

- Moved the per-company write queue to module scope (`auditWriteQueues`) so every service instance in the API process shares one serialization queue.
- Added a regression test in `src/common/audit/audit-log.spec.ts`: two service instances write concurrently; the resulting chain must have contiguous `previousHash` links.

**Repair & verification:**

- Ran `node scripts/repair-audit-chain.js --apply` to rebuild 220 demo rows, 18 `platform_global` rows and throwaway test-tenant rows while preserving original hashes in `legacyHash`/`legacyPreviousHash`.
- After the final full run and cleanup, `node scripts/verify-audit-chain.js` exits **0**; demo and platform chains are valid.
- Cleanup now removes retained/redacted audit rows belonging to throwaway isolation test tenants (`comp_isolation-*`, `comp_p6-isolation-*`, `comp_n2-isolation-*`) so redacted test tenants do not make the global verify command fail.

### 2.3 Schema-write discipline extended to core money and approval records

- Added `strict: 'throw'` to:
  - `PaymentSchema`
  - `InvoiceSchema`
  - `RefundRequestSchema`
  - `CreditNoteSchema`
  - `ExpenseSchema`
  - `DepositTransactionSchema`
  - `InspectionSchema`
  - `ApprovalRequestSchema`
- New `src/core-schema-discipline.spec.ts` (8 tests) asserts each schema rejects undeclared fields via `doc.set(...)` instead of silently stripping them.
- Existing core lifecycle, refund flow and finance/inspection specs pass against the strict schemas.

---

## 3. UX fixes

### 3.1 Entitlements cache was never cleared and could show stale branch data

**Fix:**

- Extracted cache primitives into `src/app/entitlements-cache.ts` (avoids store/entitlements circular imports) and added unit tests.
- `clearEntitlementCache()` now runs in `clearAllSessions()` and at the start of `setSession()` (login, workspace switch, logout/expiry).
- `useEntitlements()` now tracks the cache key alongside data, reads the target branch cache synchronously on branch switch, and never exposes the previous branch's entitlement map for a render while loading.
- Returning to the previously cached branch is immediate; a cache miss shows loading instead of stale permissions.

### 3.2 Active branch was lost after reload

**Defect found by the new branch-switch test:** The server-saved branch (`HSR Hub`) was discarded back to `all` on full reload because `syncWithServerUser()` called `setBranch(serverBranch)` before the branch list had loaded; validation fell back to the first/default option.

**Fix (`src/app/branch-store.ts`):**

- Keep the server branch in a pending slot until `fetchBranches()` receives the real list and resolves the matching hub.
- Update the in-memory auth user when a branch is selected so later syncs agree.
- Added E2E coverage: owner saves HSR, reloads `/admin/dispatch`, sees the plan gate immediately; switches back to `all` and dispatch renders; the test restores the original active branch and overrides.

### 3.3 Platform SuperAdmin no longer lands in empty tenant admin shell

- `AdminPortalGuard` redirects `isPlatformSuperAdmin` users from `/admin/*` to `/superadmin/dashboard` instead of rendering tenant screens with empty data and tenant navigation.
- New `e2e/p1-hardening.spec.ts` verifies `/admin/dashboard` redirects to `/superadmin/dashboard` and renders the platform control center.

### 3.4 Order-dependent entitlement test cleanup

- `e2e/api-entitlements.spec.ts` previously assumed the tenant owner's saved active branch matched the branch override. It now reads the original active branch, explicitly PATCHes `/users/me/active-branch` for the no-header assertion, and restores both the branch override and original active branch in `finally`.

---

## 4. Test reliability fixes

### 4.1 Cached access tokens outlived their 15-minute JWT expiry

- `e2e/helpers.ts` `loginAs()` now decodes JWT `exp` and re-authenticates when the cached token is within 60 seconds of expiry (or malformed).
- This removes the late-suite `401` flakiness previously seen in `ui-public.spec.ts`, `ui-notification-preferences.spec.ts` and `ui-contract-lifecycle.spec.ts`.

### 4.2 Rotation test no longer passes via cookie leakage

- Rotation test uses an isolated cookie-less API context; it also wraps key creation/rotation in `try/finally` so failed assertions clean up both keys.

### 4.3 Cleanup expanded

`scripts/cleanup-demo-test-artifacts.js` now also removes:

- Temporary tenant API keys named `E2E Rotation ...` (cleaned 194 historical stale keys left by earlier runs).
- Audit rows for throwaway isolation test companies and stale test tenants (cleaned 334 rows).
- Dry-run after final run reports `{ ...all categories: 0 }`.
- Two manual probe keys created during P1 verification were also removed directly; demo API-key count is 0.

---

## 5. Final full-suite details

- **98 specs / 229 unique tests**
- **229 passed, 0 failed, 0 skipped, 0 flaky**
- Wall time **18.4 minutes**
- New P1 tests in the final run:
  - `e2e/api-api-key-rotation.spec.ts` — cookie-less key auth, grace window, revocation (**passed, 176ms**)
  - `e2e/p1-hardening.spec.ts` — 2 tests, both passed (~3.3s / 4.0s)
- Previously failing `ui-phase9.spec.ts` audit verification now passes inside the full run (4/4 tests in that spec, including audit page verification).
- Cleanup after final run removed 8 customers, 6 drivers, 1 branch, 20 vehicles, 15 leads, 1 test tenant/staff/role, 5 templates, 2 test API keys, 14 bookings, 8 payments, 4 invoices, 6 inspections, 1 refund, 1 credit note. Follow-up cleanup removed 334 test audit rows; final dry-run all zero.

---

## 6. Changed files

Backend:

- `src/common/guards/api-key.guard.ts` + `api-key.guard.spec.ts` (new)
- `src/common/guards/jwt-auth.guard.ts`
- `src/external/external.controller.ts`
- `src/app.module.ts`
- `src/common/audit/audit-log.service.ts`
- `src/common/audit/audit-log.spec.ts`
- `src/core-schema-discipline.spec.ts` (new)
- `src/common/approvals/approval-request.schema.ts`
- `src/finance/schemas/{payment,invoice,refund-request,credit-note,expense,deposit-transaction}.schema.ts`
- `src/inspections/schemas/inspection.schema.ts`
- `scripts/cleanup-demo-test-artifacts.js`

Frontend:

- `src/app/entitlements-cache.ts` (new)
- `src/app/entitlements-cache.test.ts` (new)
- `src/app/entitlements.ts`
- `src/app/store.ts`
- `src/app/branch-store.ts`
- `src/features/auth/components/AdminPortalGuard.tsx`
- `e2e/helpers.ts`
- `e2e/api-api-key-rotation.spec.ts`
- `e2e/api-entitlements.spec.ts`
- `e2e/p1-hardening.spec.ts` (new)

Docs/evidence:

- This report and the P1 logs/summary listed in section 1.

---

## 7. Remaining caveats

- The audit append queue is process-local. Multiple API replicas still need a Mongo-backed named lock or transactional sequence to prevent cross-process chain forks.
- SuperAdmin tenant deletion intentionally retains and redacts audit rows; for real tenant deletion that makes historical hashes unverifiable by design. Cleanup removes this artifact only for throwaway test tenants.
- Strict `'throw'` coverage now includes Booking plus core money/approval schemas, not every schema in the codebase.
- Entitlement cache invalidates on session change/login/workspace switch and branch switches; an out-of-band platform plan/override change while a user stays signed in is still picked up on next session refresh/page reload rather than pushed live.
