# Phase 5 — Billing manager and subscription operations

Date: 20 Nov 2026

## Implemented

### Billing Operations console

New `/superadmin/billing-operations` page for the platform Billing Manager:

- Subscription summary: subscribers, active paid, trials, expired
- SaaS invoice list with status, plan, total, issue date and actions
- Invoice receipt view with vendor, customer, GSTIN, line items and totals
- Subscription payments list
- Dunning timeline with retry action
- Change orders with proration credit/charge/due amounts and apply action
- Plan-change panel with tenant, target plan, billing cycle and live proration preview
- Reconciliation summary: collected, open and dunning counts
- Links to roster, payouts, commissions and enterprise contracts

### Backend billing operations

Added Billing Manager endpoints:

- `GET /superadmin/billing/invoices`
- `GET /superadmin/billing/payments`
- `GET /superadmin/billing/dunning`
- `GET /superadmin/billing/change-orders`
- `GET /superadmin/billing/plans`
- `GET /superadmin/tenants/:id/billing/invoices/:invoiceId`
- `POST /superadmin/tenants/:id/billing/invoices/:invoiceId/mark-paid`
- `POST /superadmin/tenants/:id/billing/dunning/retry`
- `POST /superadmin/tenants/:id/billing/change-orders/preview`
- `POST /superadmin/tenants/:id/billing/change-orders`
- `POST /superadmin/tenants/:id/billing/change-orders/:orderId/apply`
- `POST /superadmin/tenants/:id/credit-notes` (existing, now audit-logged)

Added service operations:

- Tenant-scoped invoice receipt
- Manual finance reconciliation marks an invoice paid with a collection reference
- Dunning retry creates the next attempt and moves the subscription to past due
- Proration preview, change-order creation and application for a tenant
- Credit-note issue and invoice status update
- Platform payment history

### Audit

The following actions write append-only audit-log entries:

- `billing.invoice.mark_paid`
- `billing.dunning.retry`
- `billing.change_order.created`
- `billing.change_order.applied`
- `billing.credit_note.issued`

### Access policy

All new handlers are in the explicit `SuperAdminGuard` allow-list for `BILLING_MANAGER`. Billing Manager still cannot access tenant administration, support, plans management or platform settings unless a handler is explicitly granted.

### UI navigation

`BILLING_NAV` now starts with **Billing Operations** and remains limited to billing, payouts, commissions and subscription roster. The `/superadmin` portal boundary already admits `BILLING_MANAGER`.

## Honest boundaries

Code-side lifecycle operations are complete and actionable. These remain external and are **not** claimed as fixed:

- Live Razorpay capture, retry, refund, mandate and settlement behaviour
- Payment-provider failure codes and webhook signature verification against production credentials
- GST filing/e-invoice integration and legal sign-off
- Production bank reconciliation import

Manual reconciliation records a reference against an existing invoice. It does not capture money.

## Files

- `src/superadmin/superadmin.controller.ts`
- `src/superadmin/superadmin.service.ts`
- `src/superadmin/superadmin.module.ts`
- `src/common/guards/superadmin.guard.ts`
- `src/saas-billing/saas-tenant-billing.service.ts`
- `car-rental-frontend/src/features/superadmin/BillingOperationsPage.tsx`
- `car-rental-frontend/src/app/router.tsx`
- `car-rental-frontend/src/app/nav.ts`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 94 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **456 paths**, **17 critical routes verified**.

## Phase 5 exit

Code-side complete. Remaining acceptance is staging UAT with a Billing Manager account covering invoice receipt, manual reconciliation, credit note, dunning retry and a plan upgrade/downgrade.
