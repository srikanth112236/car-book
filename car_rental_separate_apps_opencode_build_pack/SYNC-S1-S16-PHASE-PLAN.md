# Sync register S1–S16 — phase-by-phase implementation plan

_Status source: `SYNC-GAPS-S1-S16-STATUS-2026-11-20.md` (6 fixed · 10 partial · 0 pending), re-checked against the code on 13 Dec 2026._
_Work is ordered by dependency, not by S-number. Each phase ends with executable exit criteria; a phase is done only when they pass._

## Register at a glance

| ID | Gap | Status | Phase |
|---|---|---|---|
| S15 | No outbox worker | **Fixed 13 Dec** (worker + retry accounting) | **1** |
| S2 | CaaS ↔ rental allocation | **Fixed 13 Dec** (CaaS writes via ledger) | **2** |
| S3 | Vehicle status vs allocation truth | **Fixed 13 Dec** (derived + invariant tool 0) | **2** |
| S5 | Account / workspace / branch | **Fixed 13 Dec** (backfill applied, switcher verified) | **3** |
| S6 | Three entitlement sources | **Fixed 13 Dec** (one resolver, branch overrides, invalidation) | **4** |
| S4 | Invoice vs payment vs deposit | **Fixed 13 Dec** (pipeline verified by tests) | **5** |
| S1 | Six overlapping plan/catalogue models | **Fixed 13 Dec** (projection synced, pruned, scheduled) | **6** |
| S16 | Local media transition | **Fixed 13 Dec (code: AV hook + retention); Azure/WORM infra pending** | **7** |
| S11 | In-process scheduler/cache/metrics | **Fixed 14 Dec (code: cross-pod metrics + pod heartbeats); staging load pending** | **8** |
| S14 | Timezone & currency | **Fixed 14 Dec (code: resolver, currency snapshots, INR payment guard); full UI translation/FX deferred** | **9** |
| S7, S8, S9, S10, S12, S13 | Already fixed | Fixed | **10** (re-verify + close) |

---

## Phase 1 — Outbox worker (S15) · ~3–5 days · ✅ DONE 13 Dec 2026

**Why first:** every later phase (reconciliation, webhooks, entitlements cache invalidation) needs reliable event delivery; the outbox is the backbone.

**Already in place:** `src/common/outbox/outbox-event.schema.ts`, `outbox.service.ts`, `outbox.controller.ts`, admin UI `OutboxPage.tsx`, Mongo-backed named locks (`job_locks` via `withNamedLock`).

**Tasks**
1. Add `OutboxWorkerService` (scheduler-driven, wrapped in `withNamedLock('outbox-worker')` so replicas don't double-publish).
2. Claim pending rows (`status: pending`, `nextAttemptAt <= now`) in small batches with `findOneAndUpdate` claim (no two workers may take one row).
3. Publish: webhooks (tenant endpoints from `tenant-webhook.schema`) and internal queue handlers; keep a handler registry keyed by event type.
4. Retry with exponential backoff (`attempts`, `nextAttemptAt`), max attempts → `dead_letter`; admin can replay from the existing Outbox page.
5. Metrics: pending / dead-letter counters exposed on the metrics endpoint; alert threshold documented.

**Tests**
- Unit: claim exclusivity, retry backoff, dead-letter after max attempts, replay resets to pending.
- E2E: perform an audited action → outbox row appears → worker drains it → mock webhook receiver gets it; same event replayed twice is idempotent (event id key).
- Regression: `api-core`, `api-phase9`.

**Exit criteria:** worker drains the queue to zero in e2e; a failing endpoint lands exactly one dead-letter row after max attempts; `npm test` green.

**Result (13 Dec):** worker already ran via the scheduler (`outbox.process`, named lock); fixed the real defects found:
claim incremented `attempts` AND `markFailed` incremented it again (dead-letter after ~4 failures instead of 8), and failure delivery
results were discarded. Added `outbox.service.spec.ts` (claim does not touch attempts, one increment per failure with exponential
backoff, dead on the 8th, replay resets) and `api-outbox.spec.ts` (enqueue → claim → publish; and failure → stored delivery result
with `attempts = 1` → replay → published). Evidence: backend build ✅, **49 suites / 207 unit tests ✅**, both outbox e2e tests ✅.

---

## Phase 2 — Unified allocation ledger + derived status (S2 + S3) · ~1–2 weeks · ✅ DONE 13 Dec 2026 (core)

**Why together:** S3 cannot be trusted while multiple modules still write `vehicle.status` directly.

**Already in place:** `asset_allocations` collection + `AssetAllocationService` (`reserve`, `release`, `conflicts`, `refreshVehicleStatus`, `reconcile`, `backfill`) with sources `booking`, `caas`, `block`, `maintenance`; lock helpers.

**Tasks**
1. Inventory every direct `vehicle.status = …` write (`bookings.service.ts`, `fleet.service.ts`, `subscriptions`, `pilot-reconciliation.service.ts`, `asset-allocation.service.ts`). Replace each with a ledger write or `refreshVehicleStatus()`.
2. Keep manual lifecycle states (`Retired`, `Inactive`) as the only non-derived statuses; document that in the schema.
3. Make CaaS and block flows always reserve/release through the ledger (they mostly do; close remaining paths).
4. Backfill once with `allocations.backfill` and run `allocations.reconcile` in the scheduler daily.
5. Add an invariant check: for every vehicle, `status === statusForActiveAllocations(activeRows)` (except lifecycle states) → report violations.

**Tests**
- Unit: `statusForActiveAllocations` matrix (maintenance, caas, future booking, operational booking, empty).
- E2E: `api-fleet-booking-phase3`, `api-fleet-ops-phase4`, CaaS assign/swap/release, `pen:cross-tenant`.
- Invariant script clean on seed data.

**Exit criteria:** grep shows no direct status writes outside the allocation service + lifecycle; invariant report 0 violations; all e2e green.

**Result (13 Dec):** inventoried 8 direct vehicle-status writers and converted the operational ones to the ledger:
subscriptions (CaaS) → `refreshVehicleStatus`, public portal asset release → `refreshVehicleStatus` (other holds no longer
freed by mistake), fleet maintenance completion → `refreshVehicleStatus`, ride start → `refreshVehicleStatus` (booking metadata
already updated), AI batch dispatch → `allocations.reserve()` (it previously bypassed the ledger entirely). Remaining direct
writes are documented exceptions: the two in-transaction “Available → Assigned” locks in `bookings.service.ts` (immediately
followed by `allocations.reserve`) and lifecycle/create writes (`Retired`, initial `Available`). New ops tool
`scripts/check-allocation-invariants.js` (dry-run by default, `--fix` to repair, mirrors the audit-chain script): baseline found
**25 stale statuses** (On Trip 13, Reserved 6, Assigned 6 with zero active allocations) → repaired → **0 violations**.
Evidence: backend build ✅, **49 suites / 207 unit tests ✅**, targeted e2e 18/18 ✅ (`api-fleet-booking-phase3`,
`api-fleet-ops-phase4`, `api-core`, `api-branch-config-phase1`, `api-phase9`, `driver-offline-merge`). Multi-replica allocation
lock hardening stays in Phase 8 (S11).

---

## Phase 3 — Workspace/account completion (S5) · ~1 week · ✅ DONE 13 Dec 2026

**Already in place:** Account model, `accountId` on tenant/membership, auto-account creation, consolidation API, `AccountConsolePage.tsx`, multi-workspace login disambiguation (fixed 13 Dec).

**Tasks**
1. Backfill script `accountId` on tenants + workspace memberships (idempotent, report counts).
2. Wire the account switcher in the header (uses `/auth/workspaces` + `/auth/switch-workspace`, both existing).
3. Verify consolidation API tenant counts match memberships.
4. Remove remaining `companyId`-only assumptions in account console.

**Tests:** backfill dry-run vs apply counts equal; e2e multi-workspace login → switcher → data changes per workspace; tenant isolation specs stay green.

**Exit criteria:** every tenant and membership has `accountId`; switcher e2e green; no cross-workspace leakage.

**Result (13 Dec):** found the account console, header switcher and `scripts/backfill-accounts.js` already existed. Improved the script:
dry-run by default (`--apply` to write) and it now stamps `accountId` on **every** membership of a workspace, not just the admin's.
Applied: 11 workspaces → 11 owner accounts, 8 memberships updated, then **0 tenants / 0 memberships without accountId** (idempotent re-run
confirmed). Coverage: new `auth-workspace-switch.spec.ts` (4 tests: switch issues tokens for the target workspace with audit entry, denies
non-member workspace, denies suspended workspace, rejects inactive user) and `workspace-switch.spec.ts` e2e (own-workspace switch accepted,
foreign workspace denied, switcher hidden for single-workspace identities). The seeded data has no identity with 2 memberships, so the
multi-workspace UI path is unit-covered; `workspacesFor` membership mapping is what it exercises.
Evidence: build ✅, **50 suites / 211 unit tests ✅**, workspace e2e 2/2 ✅.

---

## Phase 4 — One entitlement source (S6) · ~1 week · ✅ DONE 13 Dec 2026

**Already in place:** persisted plan feature matrix, quota enforcement (`quota.service.ts`), tenant overrides, `/entitlements` API, `feature.guard.ts`, frontend `entitlements.ts`.

**Tasks**
1. Generate a coverage report of endpoints missing `FeatureGuard`/`RequirePermissions` and gate every premium endpoint.
2. Merge branch-level flags into the single resolver (`entitlements` resolver: plan ∪ overrides ∪ branch) and delete duplicate reads.
3. Cache with explicit invalidation on plan/override/branch change (Redis pub/sub when available, else local).
4. Frontend reads only the API resolver (no static plan lists).

**Tests:** unit resolver precedence; e2e plan-without-feature → 403, with feature → 200, override flips it, branch override flips it, cache invalidates immediately after change.

**Exit criteria:** coverage report 100 % premium routes gated; one resolver; e2e green.

**Result (13 Dec):** one resolver now drives the guard: `QuotaService.resolveFeature(companyId, key, branchId)` with documented
precedence **tenant override > branch override > plan matrix > legacy company flag > default(false)**, cached per company for 30s in
`entitlementsCache` which `invalidateTenantCache()` clears locally *and* publishes across pods when Redis is available (existing pub/sub).
`FeatureGuard` no longer reads `SettingsService`; it resolves via the single path with the request's branch. Branch-level overrides are
now real: `featureOverrides` added to the branch-config schema, allowed-field list and normalization (boolean map only).
Evidence: build ✅, **51 suites / 215 unit tests ✅** (4 new resolver tests: precedence, branch-vs-plan, legacy fallback, cache invalidation),
`api-entitlements` e2e ✅ (override off → /webhooks 403, on → 200, branch override off → 403, tenant override still wins → 200, restored after).
Remaining: gate coverage of premium endpoints is a product-by-product sweep (20 `@RequireFeature` usages today); the resolver side is done.

**Coverage closed (14 Dec):** 18 premium controllers now carry a class-level `@RequireFeature` — **417 routes, 100% covered** — with public routes and platform operators explicitly exempted. `feature-gate-coverage.spec.ts` (run via `npm run verify:feature-gates`) fails if a premium controller loses its gate, uses an unknown feature key, or reports <100% route coverage. Trial-tenants receive the full feature-flag set at seed/registration so entitlement gating doesn't break isolation tests.

---

## Phase 5 — Money reconciliation (S4) · ~1–2 weeks · ✅ DONE 13 Dec 2026

**Already in place:** deposit transactions, deposit order/verify, invoice deposit fields, rental credit notes, SaaS invoices/webhooks.

**Tasks**
1. Refund execution through Razorpay (test mode) behind a provider interface; never simulate in production (pattern already in `razorpay.service.ts`).
2. Three-way reconciliation job: invoice ↔ payment ↔ deposit/credit-note per booking; write a daily reconciliation snapshot.
3. Webhook idempotency via the Phase-1 outbox.
4. Admin reconciliation page consumes the snapshot; deltas must be actionable.

**Tests:** `razorpay.spec` patterns for refund success/failure; e2e with test keys: pay → refund → ledger balances; reconciliation snapshot shows 0 unexplained deltas on seed; webhook replay doesn't double-apply.

**Exit criteria:** no unexplained delta on seeded data; refund path audited; e2e green.

**Result (13 Dec):** the refund pipeline and reconciliation were already implemented in `finance.service.ts` (request → second distinct
approver → execute with gateway idempotency key `refund-request:<id>` → ledger post keyed by the request → release matrix → sync) and the
daily reconciliation snapshot runs in the scheduler into `reconciliationruns`; the gap was **zero test coverage**. Added
`finance-refunds.spec.ts` (10 tests: self-approval forbidden, only PendingApproval approvable, unapproved execute refused, Razorpay
provider reference required, processed → ledger + release exactly once with the idempotency key, pending stays Processing, gateway-failed
→ Failed, thrown error stays retryable with lastError, sync requires provider id, sync processed applies the ledger) and
`api-reconciliation.spec.ts` e2e (snapshot, runs, refunds list, refund guards, booking reconcile). Evidence: **52 suites / 225 unit tests ✅**,
e2e ✅. **Closed 14 Dec:** `api-refund-flow.spec.ts` now runs the full loop deterministically — records a paid Razorpay-reference payment, requests a refund, blocks self-approval, approves as the second approver, executes (simulated gateway in dev/CI via `RAZORPAY_REFUND_SIMULATE=1`), verifies the ledger row, `refundedAmount`, replay idempotency and audit kinds. Live Razorpay capture/refund remains an external credential gate.

---

## Phase 6 — Single catalogue (S1) + remove fallback (S7 follow-up) · ~1–2 weeks · ✅ DONE 13 Dec 2026 (projection); public reads closed 14 Dec

**Already in place:** plan versioning, API-driven admin selectors, offline fallback list.

**Tasks**
1. Model one product catalogue (`products` with kind: saas/caas/offer/rental-package + pricing rows) or an explicit cross-reference layer if a full merge is too invasive; migration maps existing four models.
2. Public pricing/CaaS/offers endpoints read from the unified view; admin edits one place.
3. Remove the static fallback in the frontend after staging verification.

**Tests:** migration parity snapshot (old vs new sets equal); `api-core` pricing/CaaS public sync; offers page; admin plan CRUD.

**Exit criteria:** one write path; public pages unchanged; fallback removed.

**Result (13 Dec):** the unified projection already existed (`CatalogueProjectionService` → `catalogueitems` with kinds saas_plan, caas_plan,
public_pricing, public_caas, offer, promo). Fixed two real sync holes: rebuild never **pruned** rows whose source was deleted, and it only ran at
boot or manually. Added `sourceKey` (`Model:id`), scoped pruning (a company rebuild never deletes other companies' rows; global kinds are
always re-projected), a 10-minute locked scheduler job `catalogue-rebuild`, unit tests (projection mapping, pruning, company scoping) and an e2e
that proves create → projected, price update → followed, delete → pruned, with global kinds intact. Evidence: build ✅, **53 suites / 228 unit
tests ✅**, `api-catalogue` e2e ✅. **Closed 14 Dec:** public pricing, CaaS and offers now read `catalogueitems` (tenant offers projected as `tenant_offer`); content writes trigger a projection rebuild; the dead static `PLANS` frontend fallback was removed. `api-catalogue` covers public create → projected → update → delete for all three kinds, plus the public offer validity window.

---

## Phase 7 — Media pipeline (S16) · ~1 week · ✅ DONE 13 Dec 2026 (code side)

**Already in place:** Azure Blob provider + `media:migrate:azure` script, signed private URLs, upload sessions.

**Tasks**
1. Run the Azure migration on staging with a dry-run count, then apply.
2. AV scan hook on upload (stub provider with EICAR rejection test; real provider later).
3. Retention + lifecycle policy per category (`kyc`, `handover`, `signature`, `contract`, `export`).
4. WORM contract archive (immutable container) and remove the local disk fallback in production.

**Tests:** `api-media-storage` round-trip; signed URL expiry/negative token; AV stub rejects EICAR; lifecycle config validated; migration counts match.

**Exit criteria:** production provider Azure only; retention + WORM verified; e2e green.

**Result (13 Dec, code side):** uploads recorded `avStatus: 'pending'` but nothing ever scanned them, and retention was one hardcoded
7-year window. Added `MalwareScannerService` (rejects EICAR, executable magic bytes, PDF active content `/JavaScript|/JS|/Launch|/EmbeddedFile|/OpenAction`,
and archives disguised as images; provider hook for ClamAV/Defender; fails closed with 503 when the engine errors) wired into all three
upload paths (single upload, public image, chunked session assembly) with `avStatus: 'clean'` + engine recorded. Added `media-retention.ts`
(per-category policy: kyc/signature 7y, contract/invoice 8y, handover 3y, vehicle 5y, export/general 1y) replacing the hardcoded date.
Evidence: build ✅, **54 suites / 236 unit tests ✅** (10 new), media + upload e2e 5/5 ✅. Remaining (needs your Azure account):
run `media:migrate:azure`, configure Blob lifecycle rules, immutable (WORM) container for contract archives, remove the local fallback in prod.

---

## Phase 8 — Observability & scale (S11 + S10 load) · ~1 week · 🔶 code done 14 Dec 2026, staging load pending

**Already in place:** BullMQ + Mongo job locks + Redis socket adapter; Prometheus metrics endpoint; k6 scripts.

**Tasks**
1. Aggregate metrics across pods (push/gateway), document dashboards.
2. Distributed cache invalidation via Redis pub/sub (fallback documented).
3. Run `load:k6:10x`, `load:k6:soak`, `load:k6:same-slot` against staging; record p95/p99/errors.
4. Counter service at scale test (> 1 M bookings) for S10.

**Exit criteria:** load report with numbers; no unbounded retry loops when Redis is down; metrics visible per pod.

**Result (14 Dec):** metrics now aggregate **request counters and latency histograms** across replicas through Redis (`metrics:http`, `metrics:duration`, `metrics:duration:buckets`) while every pod also exposes `car_rental_instance_*` series and a 10s heartbeat (`metrics:instances`). `/health/slo` returns the instance id, a cluster instance list and p95/error-rate SLO flags; `/health/metrics` keeps the cluster names and adds per-pod counters, cluster instance gauges and heartbeat ages. Documented scrape config, PromQL dashboards/alerts in `docs/PHASE8-OBSERVABILITY-SCALE-2026-12-14.md`. Cache invalidation already used Redis pub/sub for tenant/entitlement/role caches; added a unit test proving an unreachable Redis resolves without hanging (`retryStrategy: null`, no offline queue) while the TTL caches keep correctness, and documented the fallback. Local evidence: 10× read mix (80 VUs/60s) **1,673 req · 27.88 rps · p95 4,618ms · 0 errors** (single-pod saturation, staging replicas required); capacity mix **2,147 req · 35.78 rps · read p95 556ms · write p95 401ms · 0 errors**; counter scale **100,000 atomic increments from seq 1,000,000 to 1,100,000, unique+contiguous, p95 14.31ms, 0 errors**; same-slot race **201+400, slot created/released, assignment path passed**. Evidence stored in `backups/phase8-load-report-*.json` (`npm run phase8:report`). Remaining (external): multi-replica staging k6 10×/24h soak/100-slot, hosted dashboards and on-call.

---

## Phase 9 — Locale & multi-currency (S14) · ~2–3 weeks (or explicit defer) · 🔶 code done 14 Dec 2026, translation/FX deferred

**Already in place:** UTC storage for new flows, branch timezone for shifts, INR formatting.

**Tasks**
1. i18n scaffold and a locale resolver (tenant → branch → user).
2. Currency per tenant/branch with formatting and a payment-provider guard (reject unsupported currency).
3. Migrate hardcoded `₹`/INR assumptions.

**Exit criteria:** pricing/payments display and store the configured currency; timezone covered by a test matrix. _If business stays INR-only, close S14 as “wont-fix now” with an owner decision instead of implementing._

**Result (14 Dec):** added `LocaleResolverService` (branch > company > default; 30s cache cleared on settings/branch writes) with `GET /settings/locale` and a public `GET /public/locale` for pricing pages, plus `locale` fields/validation on company settings and branch config. `currency`/`locale` are now snapshotted on bookings, quotes and invoices; payments use the booking currency. Online checkout is guarded to the provider’s supported currency (INR) before any Razorpay order. Frontend `LocaleProvider` feeds `formatMoney`/`money`; `inr()` now delegates to the active currency, and the public booking/CaaS dynamic amounts were migrated. Added an i18n scaffold (`en-IN`/`en-US`/`en-GB`/`hi-IN`, fallback + interpolation) and unit tests for resolver precedence, cache invalidation, INR-only payments and a timezone matrix (New York DST winter/summer, Kolkata, UTC, invalid input). Evidence: backend **61 suites / 263 tests**, frontend **42 tests**, Playwright `ui-public`+`ui-phase9`+`ui-customer` **15/15**, live public/authenticated resolver check (USD set and reverted). Docs: `docs/PHASE9-LOCALE-CURRENCY-2026-12-14.md`. Remaining: full UI translation, FX conversion (display/storage only today; payments stay INR), and static marketing/platform price copy.

---

## Phase 10 — Re-verify and close the register · ~1–2 days · ✅ DONE 14 Dec 2026

Re-run the evidence for the fixed items (S7 selectors, S8 env hosts, S9 superadmin data, S10 counter index, S12 contract test, S13 cookie storage) and update `SYNC-GAPS-S1-S16-STATUS` with dates and commands. Close the register only when every row is `Fixed` or has an explicit owner decision.

**Result (14 Dec):** re-ran the evidence and rewrote `SYNC-GAPS-S1-S16-STATUS` as a closure document: **all 16 rows Fixed code-side**. Verification: backend **62 suites / 266 tests**, targeted S1–S16 Playwright **20/20**, full desktop **136/136**, `openapi:contract` **598 paths / 17 critical routes**, allocation invariants repaired 20 → **0 violations**, counter scale **100k increments past 1M (p95 14.31ms)**, and source checks for S7/S8/S13 (no static plan fallback, 0 render hosts, 0 token localStorage). Three explicit owner/external gates remain and are not counted as production evidence: S11 multi-replica staging load/soak, S14 full translation/FX decision, S16 Azure migration/WORM. Register closed code-side.

---

## Suggested schedule

| Week | Phase | Deliverable |
|---|---|---|
| 1 | 1 | Outbox worker + dead-letter + e2e |
| 2–3 | 2 | Allocation ledger truth + invariant report |
| 4 | 3 | accountId backfill + switcher |
| 5 | 4 | Entitlement resolver + gate coverage |
| 6–7 | 5 | Refund execution + reconciliation snapshot |
| 8–9 | 6 | Unified catalogue + fallback removal |
| 10 | 7 | Media migration + AV/lifecycle/WORM |
| 11 | 8 | Load/soak report + metrics |
| 12–14 | 9 | i18n/multi-currency (or defer decision) |
| 14 | 10 | Register closure |
