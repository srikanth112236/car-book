# Phase B implementation status — 20 Nov 2026

Scope: SaaS engine, entitlements, persisted billing, GST correctness and webhook event persistence.

## Completed in this pass

| # | Item | Change | Files |
|---|---|---|---|
| B1 | Persisted SaaS subscriptions | New `saas-subscriptions` model with plan snapshot, period, status, billing cycle, auto-renew and cancel-at-period-end fields. Verify + webhook now share one activation path. | `schemas/saas-subscription.schema.ts`, `saas-tenant-billing.service.ts` |
| B2 | Persisted SaaS invoices | New `saas-invoices` model with GST split, period, plan snapshot, payment/order ids, place of supply and immutable invoice number sequence. Tenant and superadmin can read the same invoice. | `schemas/saas-invoice.schema.ts`, `saas-tenant-billing.service.ts`, `superadmin.service.ts` |
| B3 | Credit notes | New `saas-credit-notes` model + superadmin-only issue endpoint. Reverses CGST/SGST/IGST proportionally. | `schemas/saas-credit-note.schema.ts`, `superadmin.controller.ts` |
| B4 | Webhook event persistence | New `saas-webhook-events` model; every valid/invalid Razorpay event is recorded. Superadmin log reads real rows; retry marks a real event. | `schemas/saas-webhook-event.schema.ts`, `saas-tenant-billing.service.ts`, `superadmin.service.ts` |
| B5 | Plan limits | Added booking/month, customer, lead, storage and API-call limits to `SaaSPlan`; added per-tenant `limitOverrides` and `featureOverrides` to `Tenant`. | `saas-plan.schema.ts`, `tenant.schema.ts` |
| B6 | Quota enforcement | Central quota service now enforces bookings/month, customers, leads, vehicles, drivers, staff and branches, using plan limits, trial limits and tenant overrides. | `common/utils/quota.service.ts`, `bookings.service.ts`, `crm.service.ts` |
| B7 | Entitlement API | `GET /saas/entitlements` returns plan, limits, features and overrides. Superadmin can read/update tenant entitlements and issue credit notes. | `saas-tenant-billing.controller.ts`, `superadmin.controller.ts` |
| B8 | Superadmin plan editor | Plan form now edits vehicles, drivers, staff, bookings/month, customers, leads, storage and API calls, not just locations. | `SuperadminPlansPage.tsx` |
| B9 | Billing UI | Tenant SaaS page now shows persisted invoices and entitlement limits. | `AdminSaaSBillingPage.tsx` |
| B10 | GST correctness | Booking/quotes compute place of supply/interstate from customer GST state vs branch state; invoice uses the snapshot. Tax-inclusive rate cards now extract GST instead of adding it again. | `bookings.service.ts`, `quote.schema.ts`, `pricing.service.ts`, `rate-card.service.ts`, `finance.service.ts` |
| B11 | Invoice truth | Removed the old hardcoded superadmin invoice generator; it now delegates to persisted invoices with configured platform GSTIN, customer GSTIN, stable number and CGST/SGST/IGST. | `superadmin.service.ts`, `.env.example` |

## Verification

- Backend build: green.
- Backend tests: **19 suites, 87 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files, 11 tests passed**.
- New tests: tax-inclusive extraction, SaaS tax split (intrastate/interstate), webhook dedupe key.

## Still open for a full Phase B close

1. Recurring Razorpay mandates/auto-renew job.
2. Proration/upgrade/downgrade change-order endpoint and UI.
3. Dunning attempts/scheduler/recovery.
4. IRP e-invoice, e-way bill and GSTR export adapters (requires provider credentials).
5. Persisted webhook retry worker (current retry marks the event, but does not re-dispatch it).
6. Full entitlement guard on every premium endpoint (the service and key writes are enforced; feature gates still need decorators/guards on all premium routes).
7. End-to-end payment test with Razorpay sandbox credentials.

## Notes

- Invoice amounts treat displayed plan prices as tax-inclusive; GST is broken out at 18% for the invoice. Confirm this commercial policy before launch.
- The repository still contains 300+ unrelated modified/untracked files. These changes were not committed.
