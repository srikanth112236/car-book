# Sync gaps S1–S16 — status after this pass

Scope: DB ↔ API server ↔ frontend ↔ external providers.

| ID | Gap | Status | What is fixed | What remains |
|---|---|---|---|---|
| S1 | Six overlapping plan/catalogue models | Partial | `SaaSPlan.version` increments on edit; tenant/admin UI reads plans from the API instead of a static list. | SaaS, CaaS, public pricing and offers are still separate domain models; a single cross-product catalogue is pending. |
| S2 | CaaS ↔ rental allocation | Partial | Availability blocks `Assigned`/`On Trip`/`Reserved`; CaaS assign/swap checks overlapping bookings; release refuses busy assets. | No unified `asset_allocations` ledger with date ranges. |
| S3 | Vehicle status vs allocation truth | Partial | Lock + status guards + release guard prevent the main double-allocation paths. | Status is still written by multiple modules; derive-from-allocation is pending. |
| S4 | Invoice vs payment vs deposit | Partial | Persisted deposit transactions, deposit order/verify, invoice deposit fields, rental credit notes, SaaS invoices/webhooks. | Gateway refund execution and three-way reconciliation remain. |
| S5 | Account / workspace / branch | Partial | Account model, accountId on tenant/membership, auto-account creation, consolidation API. | Backfill run and account UI/switcher pending. |
| S6 | Three entitlement sources | Partial | Persisted plan feature matrix, quota enforcement, tenant overrides, entitlement API. | Feature gates are not applied to every premium endpoint; branch flags still separate. |
| S7 | Hardcoded plan options in frontend | Fixed | Tenant admin plan selector now loads `/superadmin/saas-plans`; static list is only an offline fallback. | Remove the fallback after staging verification. |
| S8 | Hardcoded Render hosts | Fixed | API/socket clients use env or same-origin; CORS no longer hardcodes Render hostnames. | Deployment env must set `WEB_URL`, `CORS_EXTRA_ORIGINS`, `VITE_API_URL`, `VITE_SOCKET_URL`. |
| S9 | Fake/partial superadmin data | Fixed | MRR plan-derived, live Mongo/Redis health, persisted webhooks, persisted feature matrix, DLT templates in DB. | Deeper cohort/churn analytics and provider delivery receipts remain. |
| S10 | O(n) booking counter scan | Fixed | Indexed last-number lookup; counter self-heal no longer scans all bookings per create. | Counter perf at >1M bookings should be load-tested. |
| S11 | In-process scheduler/cache/metrics | Partial | BullMQ + Mongo job locks, Redis socket adapter. | Metrics still per-pod; distributed cache invalidation is partial. |
| S12 | No generated API contract | Fixed | Route generator, `openapi.json`, generated frontend `api-types.ts`, contract gate and Jest contract test. | None code-side. |
| S13 | Browser storage as second state | Fixed | HttpOnly access/refresh cookies, CSRF header, rotation, no token persistence, cookie-based reload and socket fallback. | None code-side. |
| S14 | Timezone and currency | Partial | Driver shift check now uses branch timezone; new booking flows store UTC. | INR-only and multi-currency/locale support remain. |
| S15 | No outbox | Partial | `outboxevents` persists every domain event for replay/reconciliation. | No outbox worker/replay consumer yet. |
| S16 | Local media transition | Partial | Azure Blob provider/gate + `npm run media:migrate:azure` migration script. | Run migration, verify retention/AV/WORM, remove production local fallback. |

## Summary

- Fixed: **6** (S7, S8, S9, S10, S12, S13)
- Partial: **10** (S1–S6, S11, S14, S15, S16)
- Pending: **0**

## Verification

- Backend build green; **20 suites / 90 tests passed**.
- Frontend build green; **3 files / 11 tests passed**.
- No production DB/provider was changed by this pass.
