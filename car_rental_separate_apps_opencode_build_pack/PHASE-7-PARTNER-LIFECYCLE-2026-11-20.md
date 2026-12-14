# Phase 7 — Partner lifecycle and commission statements

Date: 20 Nov 2026

## Implemented

### Partner statement and drill-down

New `/partner/statement` page backed by `GET /superadmin/partner-statement`:

- Partner account, tier, promo code and commission rule
- Current monthly commission, lifetime paid payouts, pending payout, clawback total and available balance
- Referral line for every tenant:
  - Tenant and company ID
  - Plan name and monthly plan price
  - Subscription status
  - Commission type and value
  - Commission amount
  - Explicit commission basis, e.g. `10% of ₹2,099/mo`
  - Reason the line is or is not earning
- Payout drill-down with settlement ID, amount, status and provider reference
- Clawback statement with date, amount and reason
- Rules block explaining eligibility and clawback policy

### KYC upload and status

- Partner uploads a KYC document through the authenticated multipart endpoint
- PDF, JPG, PNG and WebP are accepted with magic-byte validation
- Files are stored privately under KYC and only a signed URL is exposed
- Document reference submission remains available
- Upload resets verification to `pending`, records submission time and audit-logs the upload
- SuperAdmin continues to verify or reject KYC from the team roster
- Partner statement shows KYC status and verification timestamps

### Tiering

- Partner tier (`bronze`, `silver`, `gold`, `platinum`) shown on the statement
- SuperAdmin tier changes continue through the existing compliance endpoint
- Tier is shown alongside commission rule so the partner can see their current standing

### Payout method

- New `PATCH /superadmin/partner/payout-method`
- Supports bank or UPI
- Bank requires account number, IFSC and account holder name
- UPI requires a valid VPA
- Payout method is persisted on the partner record and audit-logged
- Payouts page now saves the method instead of only updating local state
- Payout ledger returns the saved method and masked details
- KYC status replaces the previous unconditional “Verified Account” label

### Commission correctness fixes

- Fixed the plan lookup bug in the SuperAdmin team/commission engine:
  - plans are now resolved by plan ID and plan code
  - previously the lookup used the tenant plan ID against a code-keyed map and could fall back to a default price
- Removed fabricated all-time commission values (`monthly × 3`) from partner analytics and SuperAdmin commission analytics
- “Lifetime paid” now comes from processed settlement records only
- Partner analytics no longer fabricates impressions, plan prices or commission values
- Empty partner analytics now shows zero instead of sample numbers

### Access policy

Explicit `SuperAdminGuard` entries were added for partner self-service:

- Partner statement
- KYC reference submission
- KYC document upload
- Payout-method update

Sales Partners remain unable to access tenant, platform, support, billing or compliance administration handlers.

## Honest boundaries

These remain external and are not claimed as fixed:

- Razorpay Route live beneficiary validation and actual bank transfer
- Automated KYC verification through a KYC provider
- Legal/DPDP review of KYC document retention
- Tax withholding and TDS statements
- Historical monthly commission ledger backfill for periods before this statement model
- Human UAT with a real Sales Partner and SuperAdmin finance user

## Files

- `src/superadmin/superadmin.service.ts`
- `src/superadmin/superadmin.controller.ts`
- `src/superadmin/schemas/superadmin-team.schema.ts`
- `src/common/guards/superadmin.guard.ts`
- `src/common/guards/superadmin.guard.spec.ts`
- `car-rental-frontend/src/features/partner/PartnerStatementPage.tsx`
- `car-rental-frontend/src/features/partner/PartnerPayoutsPage.tsx`
- `car-rental-frontend/src/features/partner/PartnerDashboardPage.tsx`
- `car-rental-frontend/src/features/partner/PartnerTenantsPage.tsx`
- `car-rental-frontend/src/features/partner/PartnerAnalyticsPage.tsx`
- `car-rental-frontend/src/features/superadmin/SuperadminPartnerCommissionsPage.tsx`
- `car-rental-frontend/src/app/router.tsx`
- `car-rental-frontend/src/app/nav.ts`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **464 paths**, **17 critical routes verified**.

## Phase 7 exit

Code-side complete. A partner can see referral → tenant → commission basis → payout and clawback history without fabricated totals. Remaining acceptance is staging UAT with a Sales Partner and SuperAdmin finance, plus provider-side Razorpay Route and KYC verification.

## Next

Phase 8 — Driver safety and duty console.
