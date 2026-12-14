# Sync gaps S1–S16 — closure status (re-verified 14 Dec 2026)

Scope: DB ↔ API server ↔ frontend ↔ external providers.

**Status: all 16 rows Fixed code-side.** Three rows carry explicit external/owner
gates (S11 staging load, S14 translation/FX, S16 Azure/WORM); they are tracked in
`FUTURE-PENDING-FIXES-2026-11-20.md` and must not be presented as production
evidence.

| ID | Gap | Status | What is fixed | Remaining / owner gate |
|---|---|---|---|---|
| S1 | Six overlapping plan/catalogue models | **Fixed 13–14 Dec** | `CatalogueProjectionService` projects SaaS/CaaS/pricing/offers/promos into `catalogueitems` (tenant offers included), prunes deleted sources, runs every 10 min under a lock, and **public pricing/CaaS/offers read the projection**; content writes trigger a rebuild. e2e `api-catalogue` covers public create/update/delete for all three kinds. | — |
| S2 | CaaS ↔ rental allocation | **Fixed 13 Dec** | One `asset_allocations` ledger for bookings, CaaS, blocks, maintenance; reserve/release/conflicts/backfill/reconcile. e2e fleet + pen tests. | — |
| S3 | Vehicle status vs allocation truth | **Fixed 13 Dec** | Operational status derives from active allocations; only lifecycle states are manual. Invariant script repaired 20 stale rows → **0 violations** (14 Dec). | — |
| S4 | Invoice vs payment vs deposit | **Fixed 13 Dec** | Refund approval pipeline, gateway idempotency, ledger posting, daily reconciliation snapshot/runs. Unit + `api-reconciliation` e2e. | Live Razorpay capture/refund remains an external credential gate; the simulated full loop is covered by `api-refund-flow`. |
| S5 | Account / workspace / branch | **Fixed 13 Dec** | `accountId` backfill (11 workspaces, 8 memberships, 0 missing), account switcher, workspace e2e + unit. | — |
| S6 | Three entitlement sources | **Fixed 14 Dec** | One resolver (tenant override > branch > plan > legacy flag > default), cache invalidation; **100% premium controller coverage: 18 controllers / 417 routes**, enforced by `feature-gate-coverage.spec.ts` + `npm run verify:feature-gates`. FeatureGuard skips public routes and platform operators. | Product-by-product feature-key review is continuous. |
| S7 | Hardcoded plan options in frontend | **Fixed** | Plan/CaaS screens read `/superadmin/saas-plans` and the APIs; no static fallback list remains in source. | — |
| S8 | Hardcoded Render hosts | **Fixed** | API/socket use env or same-origin; CORS uses `WEB_URL`/`CORS_EXTRA_ORIGINS` and is dev-only for localhost. **0 `onrender.com` occurrences in frontend src.** | Deployment env sets `VITE_API_URL`, `VITE_SOCKET_URL`, `WEB_URL`. |
| S9 | Fake/partial superadmin data | **Fixed** | Live Mongo/Redis health, MRR from plans, persisted webhooks/feature matrix/DLT. `api-superadmin`, `api-role-isolation`, `ui-superadmin` green. | — |
| S10 | O(n) booking counter scan | **Fixed 14 Dec** | Atomic indexed `findOneAndUpdate`; **100,000 concurrent increments from seq 1,000,000 → 1,100,000, unique/contiguous, p95 14.31ms**. | — |
| S11 | In-process scheduler/cache/metrics | **Fixed 14 Dec (code)** | BullMQ + Mongo locks; Redis socket adapter; metrics counters **and histograms** aggregate across pods; per-pod heartbeats/instance series; cache invalidation via pub/sub with TTL fallback; Redis-down path tested no-loop. | **Owner gate:** multi-replica staging k6 10×, 24h soak, hosted dashboards/on-call. |
| S12 | No generated API contract | **Fixed 14 Dec** | Generator + contract gate: **598 paths, 17 critical routes verified**; Jest contract test. | — |
| S13 | Browser storage as second state | **Fixed** | HttpOnly cookies + CSRF + rotation; **0 token/refresh-token localStorage usages**; 8 cookie-credential call sites. | — |
| S14 | Timezone and currency | **Fixed 14 Dec (code)** | One locale/currency/timezone resolver (branch > company > default), public+authed endpoints, snapshots on bookings/quotes/invoices, INR-only payment guard, frontend money/i18n scaffold, timezone/DST matrix. | **Owner decision:** full UI translation + FX conversion; display/storage only today. |
| S15 | No outbox | **Fixed 13 Dec** | Outbox worker with claim/backoff/dead-letter/replay + metrics; e2e enqueue/claim/publish and failure→replay. | — |
| S16 | Local media transition | **Fixed 14 Dec (code)** | Azure Blob provider, AV scanner (EICAR/magic/PDF active content), per-category retention; media round-trip e2e. | **External:** run `media:migrate:azure`, Blob lifecycle, WORM container, remove local fallback in prod. |

## Verification (executed 14 Dec 2026)

| Check | Command | Result |
|---|---|---|
| Backend unit | `npx jest --runInBand` | **62 suites / 266 tests pass** |
| Premium gate coverage | `npm run verify:feature-gates` | 3 tests pass · 18 controllers · 417 routes · 100% |
| API contract | `npm run openapi:contract` | **598 paths · 17 critical routes verified** |
| Targeted S1–S16 e2e | `npx playwright test api-catalogue api-fleet-booking-phase3 api-fleet-ops-phase4 api-reconciliation workspace-switch api-entitlements api-outbox api-media-storage api-auth api-superadmin` | **20/20 plus refund flow 1/1** |
| Full desktop e2e | `npx playwright test --project=desktop-chrome` | **136/136 pass** |
| Allocation invariants | `node scripts/check-allocation-invariants.js --fix` then re-run | 20 repaired → **0 violations** |
| Counter scale | `COUNTER_SCALE_OPS=100000 node scripts/counter-scale-test.js` | seq 1,000,000→1,100,000 · no gaps · p95 14.31ms |
| S7 plan source | source search | API-driven, no static fallback |
| S8 render hosts | source search | **0** in frontend src |
| S13 token storage | source search | **0** token localStorage usages · 8 cookie sites |
| S11/S14 evidence | `docs/PHASE8-*`, `docs/PHASE9-*` | local load/metrics + locale/DST tests |

## Closure decision

The S1–S16 register is **closed code-side**. Production launch still requires the
external gates above (staging load/soak, Azure/WORM migration, translation/FX
owner decision, provider credentials and human UAT), which remain in the
pending registers and are not counted as fixed.
