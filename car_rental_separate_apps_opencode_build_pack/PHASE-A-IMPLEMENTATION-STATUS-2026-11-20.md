# Phase A implementation status — 20 Nov 2026

Scope: stop-the-bleeding security, billing truth, concurrency and release discipline from the complete audit.

## Completed in this pass

| # | Item | Change | Files |
|---|---|---|---|
| A1 | Platform authorization bypass | Replaced URL/path matching with an explicit controller+handler policy. Deny-by-default. Tenant admins keep only their own support/ticket/payout surfaces; support and billing roles are explicit. | `src/common/guards/superadmin.guard.ts`, `superadmin.guard.spec.ts` |
| A2 | Webhook signature correctness | Preserved the exact raw body for `/api/v1/saas/webhook`; the service now verifies raw bytes instead of `JSON.stringify(payload)`. Missing raw body is rejected. | `src/main.ts`, `saas-tenant-billing.controller.ts`, `saas-tenant-billing.service.ts`, `razorpay.spec.ts` |
| A3 | Lifecycle query-string bypass | Lifecycle whitelist now parses the pathname and matches path boundaries, not `url.includes(...)`. | `src/common/guards/tenant-lifecycle.guard.ts`, `tenant-lifecycle.guard.spec.ts` |
| A4 | Frozen tenant portal writes | Portal session validation accepts a `write` flag; all mutating portal routes now pass it, so Freeze Mode remains read-only. Reads still work. | `src/portal/portal.controller.ts`, `src/portal/portal.service.ts` |
| A5 | Booking concurrency | Added a crash-safe per-asset mutex (`asset_locks`) and wrapped booking create/assignment. Removed the O(n) booking-number scan in favour of an indexed last-number lookup. | `src/common/utils/asset-lock.util.ts`, `asset-lock.spec.ts`, `src/bookings/bookings.service.ts` |
| A6 | CaaS/rental double allocation | Booking availability now treats `Assigned`/`On Trip`/`Reserved` as unavailable for new rentals. CaaS subscribe/assign/swap checks active subscriptions and overlapping bookings before assigning a vehicle. Releasing a vehicle no longer frees one with an active booking or lease. | `src/bookings/bookings.service.ts`, `src/subscriptions/subscriptions.service.ts` |
| A7 | Billing truth | Removed destructive plan reseed; MRR is plan/tenant-derived; GMV uses aggregation; feature matrix is persisted on `SaaSPlan`; webhook log returns no fake rows and retry no longer fakes success; SaaS invoice uses the real plan id, a stable monthly number and configured platform/customer GSTIN. | `saas-tenant-billing.service.ts`, `saas-plan.schema.ts`, `superadmin.service.ts`, `.env.example` |

## Verification

- `npm run build` — backend build green.
- `npm test -- --runInBand` — **18 suites, 83 tests passed**.
- New regression tests: platform guard query-string bypass, tenant lifecycle query-string bypass, raw-body webhook HMAC, asset-lock acquire/release/conflict.
- No frontend build/test was needed for this pass (no frontend files changed).

## Still open in Phase A (next pass)

1. Persisted webhook events + real retry UI.
2. Full entitlement resolver and enforcement for booking/customer/lead/storage/API quotas.
3. Persistent SaaS invoices/credit notes and recurring mandates/proration/dunning.
4. Remove remaining hardcoded DLT templates and any other fake platform data.
5. Release discipline: commit/tag after the 335-file working tree is reviewed; do not commit unrelated in-progress changes.

## Notes

- The repository is shared with other in-progress work. These changes were not committed because the working tree contained 300+ unrelated modified/untracked files at the time of the pass.
- Re-run the full API/UI E2E suite against a disposable database before the pilot gate; this pass only ran the backend unit suite.
