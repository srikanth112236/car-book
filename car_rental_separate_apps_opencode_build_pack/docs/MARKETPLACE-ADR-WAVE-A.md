# Marketplace ADR - Wave A foundations

Date: 17 Dec 2026
Status: Accepted for the pilot slice

## Context

The platform today is a multi-tenant car rental management system with no marketplace layer. The India marketplace blueprint (`car-rental-frontend/application-india-marketplace-verification-payments-50-phase-plan*.html`) describes the full 50-phase program. This ADR records the decisions needed before any marketplace schema exists.

## Decisions

### D1. Seller types
A single `MarketplaceSeller` collection supports three shapes:
- `tenant` - an existing rental company opts in.
- `sub_vendor` - created under a tenant (`parentSellerId`).
- `independent` - a standalone company with its own workspace.

Rationale: one seller abstraction keeps listings, bookings and settlements identical for all three types. `ownerCompanyId` is the data-scope key, matching every other collection.

### D2. Naming
The existing `vendors` collection is supplier vendors (workshops, parts, fuel, towing, insurance). Marketplace entities are `MarketplaceSeller` in code. UI may say "partner" or "host", never reuse supplier vendor meaning.

### D3. Asset categories
Listings accept every asset class in the platform taxonomy (`car`, `bike`, `threeWheeler`, `tempo`, `bus`, `truck`, `trailer`, `jcb`, `crane`, `equipment`). Not car-only.

### D4. Inventory ownership
- Tenant sellers may link a real fleet `Vehicle`.
- Sub-vendors and independent sellers store a vehicle snapshot on the listing itself; they do not need the fleet module.

### D5. Commission basis
Percentage or flat on the rental subtotal; deposit excluded; taxes handled as separate ledger lines. The resolved rule is snapshotted on the booking at quote time and never recomputed.

### D6. Merchant of record (open for Wave E)
Recommended: platform collects and pays sellers via Razorpay Route. Alternatives: seller collects directly. Must be decided before settlement code; the ledger design supports either.

### D7. Payout cadence
Recommended: weekly settlement batches per seller for the pilot, with per-booking ledger entries.

### D8. Payout method changes
Admin-approved before the next batch (Wave E). Self-service can only request a change.

### D9. Catalog scope
Platform-wide public catalog plus tenant white-label catalog (`?tenant=slug`).

### D10. Cancellation policy
Seller-defined within platform bounds; one platform default for the pilot until legal review.

### D11. Workspace isolation for independent sellers
Independent sellers use their own company workspace (`ownerCompanyId` = their company). Vendor roles (`VENDOR_ADMIN`, `VENDOR_STAFF`) are workspace roles in the canonical role model, scoped by seller records - not by a new platform workspace.

### D12. Feature gating
`marketplace` is a single feature-catalogue key. Tenant opt-in endpoints are plan-gated (`@RequireFeature('marketplace')`). Vendor self-service endpoints are gated by role, permission and seller status instead of a tenant plan, because independent seller workspaces have no subscription plan.

### D13. Seller identity in the token
Wave A resolves the seller from workspace scope (`ownerCompanyId` / `tenantId`). Embedding `sellerId` in the JWT is deferred to Wave B, when vendor invites exist and a user can belong to exactly one seller.

## Consequences
- Every marketplace query must use `ownerCompanyId` (and branch where applicable) with the existing scope utilities.
- Permission additions must land in `ALL_PERMISSIONS`, default role seeds, `ROUTE_PERMISSIONS` and nav together, or the role-sync test fails.
- Admin lifecycle mutations are deny-by-default: they need explicit permission entries.

## Open questions
- Merchant of record (D6) - needed by Wave E.
- Whether the platform fee is taxed as a service to the seller or the customer.
- Tenant vs vendor tenancy model for the pilot: resolved as "sub-vendor rows inside the tenant scope" (D1/D11).
